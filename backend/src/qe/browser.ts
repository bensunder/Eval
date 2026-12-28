import { type Browser, chromium, type Page } from 'playwright';
import type { Config } from '../config.js';
import { type HealResult, heal } from './healing.js';
import type { PageElement, Step, TestPlan } from './plan.js';
import type { ShopBuild } from './shop.js';

export interface StepResult extends Step {
  status: 'passed' | 'healed' | 'failed' | 'skipped';
  detail: string;
  healing?: HealResult;
}
export interface BrowserRun {
  build: ShopBuild;
  verdict: 'passed' | 'passed_with_healing' | 'failed';
  durationMs: number;
  steps: StepResult[];
  screenshot: string;
}

const STEP_TIMEOUT_MS = 2500;
const camel = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, next: string | undefined) => next?.toUpperCase() ?? '');

export async function crawl(page: Page): Promise<PageElement[]> {
  const raw = await page.locator('[data-testid]').evaluateAll((nodes) =>
    nodes.map((node, order) => {
      const tag = node.tagName.toLowerCase();
      const role = tag === 'button' ? 'button' : tag === 'input' ? 'textbox' : 'status';
      return {
        testId: node.getAttribute('data-testid') ?? '',
        role,
        name: node.getAttribute('aria-label') ?? node.textContent?.trim() ?? '',
        section: String(
          node.closest('section')?.contains(document.getElementById('products')) ? 'catalog' : 'checkout',
        ),
        order,
      };
    }),
  );
  return raw.map((entry) => ({ ...entry, key: camel(entry.name) || camel(entry.testId) }));
}

/** One shared browser, one test at a time: predictable memory on a small server. */
export class BrowserRunner {
  private browser: Browser | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly config: Config,
    private readonly origin: string,
  ) {}

  elements(build: ShopBuild): Promise<PageElement[]> {
    return this.withPage(build, crawl);
  }

  run(plan: TestPlan, known: PageElement[], build: ShopBuild): Promise<BrowserRun> {
    return this.withPage(build, async (page) => {
      const started = performance.now();
      const current = await crawl(page);
      const steps: StepResult[] = [];
      let failed = false;
      for (const step of plan.steps) {
        if (failed) {
          steps.push({ ...step, status: 'skipped', detail: 'Not run' });
          continue;
        }
        const result = await this.runStep(page, step, known, current);
        steps.push(result);
        failed = result.status === 'failed';
      }
      const healed = steps.some((step) => step.status === 'healed');
      const image = await page.screenshot({ type: 'jpeg', quality: 70 });
      return {
        build,
        verdict: failed ? 'failed' : healed ? 'passed_with_healing' : 'passed',
        durationMs: Math.round(performance.now() - started),
        steps,
        screenshot: `data:image/jpeg;base64,${image.toString('base64')}`,
      };
    });
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }

  private async runStep(page: Page, step: Step, known: PageElement[], current: PageElement[]): Promise<StepResult> {
    const target = known.find((element) => element.key === step.target);
    if (!target) return { ...step, status: 'failed', detail: 'Unknown element' };
    let testId = target.testId;
    let healing: HealResult | undefined;
    if (!current.some((element) => element.testId === testId)) {
      healing = heal(target, known, current);
      if (!healing.element) return { ...step, status: 'failed', detail: healing.reason, healing };
      testId = healing.element.testId;
    }
    const outcome = await perform(page, step, testId);
    return {
      ...step,
      status: outcome.ok ? (healing ? 'healed' : 'passed') : 'failed',
      detail: outcome.detail,
      ...(healing ? { healing } : {}),
    };
  }

  private withPage<T>(build: ShopBuild, work: (page: Page) => Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      if (!this.browser?.isConnected()) {
        const { CHROMIUM_PATH } = this.config;
        this.browser = await chromium.launch(CHROMIUM_PATH ? { executablePath: CHROMIUM_PATH } : {});
      }
      const context = await this.browser.newContext({ viewport: { width: 1100, height: 720 } });
      // The runner may only ever talk to the shop on this server.
      await context.route('**/*', (route) =>
        route.request().url().startsWith(`${this.origin}/shop/`) ? route.continue() : route.abort(),
      );
      try {
        const page = await context.newPage();
        await page.goto(`${this.origin}/shop/${build}/`);
        return await work(page);
      } finally {
        await context.close();
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }
}

async function perform(page: Page, step: Step, testId: string): Promise<{ ok: boolean; detail: string }> {
  const locator = page.getByTestId(testId);
  const options = { timeout: STEP_TIMEOUT_MS };
  try {
    switch (step.action) {
      case 'fill':
        await locator.fill(step.value ?? '', options);
        return { ok: true, detail: `Entered "${step.value}"` };
      case 'click':
        await locator.click(options);
        return { ok: true, detail: 'Clicked' };
      case 'expectVisible':
        await locator.waitFor({ state: 'visible', ...options });
        return { ok: true, detail: 'Visible' };
      case 'expectHidden':
        await locator.waitFor({ state: 'hidden', ...options });
        return { ok: true, detail: 'Hidden' };
      case 'expectText':
        return await expectText(page, testId, step.value ?? '');
    }
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? (error.message.split('\n')[0] ?? 'Failed') : 'Failed' };
  }
}

async function expectText(page: Page, testId: string, expected: string) {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  let actual = '';
  while (Date.now() < deadline) {
    actual = (await page.getByTestId(testId).textContent({ timeout: STEP_TIMEOUT_MS }))?.trim() ?? '';
    if (actual === expected || (!expected.startsWith('$') && actual.includes(expected))) {
      return { ok: true, detail: `Shows ${actual}` };
    }
    await page.waitForTimeout(80);
  }
  return { ok: false, detail: `Expected ${expected}, but the page shows ${actual || 'nothing'}` };
}
