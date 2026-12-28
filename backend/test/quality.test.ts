import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { ApiTestReport, BrowserRun, DataReport, PlanResponse } from '../src/contracts.js';
import { kolmogorovSmirnov } from '../src/data/synthetic.js';
import { heal } from '../src/qe/healing.js';
import type { PageElement } from '../src/qe/plan.js';

const PORT = 18095;
const PASSWORD = 'correct-horse';
const auth = `Basic ${Buffer.from(`demo:${PASSWORD}`).toString('base64')}`;
let app: FastifyInstance;

beforeAll(async () => {
  process.env.LOG_LEVEL = 'silent';
  app = await buildApp(loadConfig({ PORT: String(PORT), DATA_DIR: ':memory:', DEMO_PASSWORD: PASSWORD }));
  await app.listen({ port: PORT, host: '127.0.0.1' });
});
afterAll(() => app.close());

const post = async <T>(url: string, body: unknown) => {
  const response = await fetch(`http://127.0.0.1:${PORT}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: auth },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as T };
};
const REQUIREMENT =
  'Add a Summit jacket and a Camp mug to the cart. Apply coupon "TRAIL10". The discount should be $25.40 and the total should be $228.60.';

describe('access', () => {
  it('asks for a password everywhere except health and the shop', async () => {
    const status = async (url: string) => (await app.inject(url)).statusCode;
    expect(await status('/api/overview')).toBe(401);
    expect(await status('/shop/classic/../../api/overview')).not.toBe(200);
    expect(await status('/health')).toBe(200);
    expect(await status('/shop/classic/')).toBe(200);
  });

  it('rejects malformed requests with a readable message', async () => {
    const response = await post<{ error: string }>('/api/gates', { baseline: '9.9.9', candidate: '1.5.0' });
    expect(response.status).toBe(400);
    expect(response.body.error).toContain('baseline');
  });
});

describe('generated browser tests', () => {
  const run = async (build: string) => {
    const { body: plan } = await post<PlanResponse>('/api/tests/plan', { requirement: REQUIREMENT });
    expect(plan.review.problems).toEqual([]);
    return (await post<BrowserRun>('/api/tests/run', { plan: plan.plan, build })).body;
  };

  it('passes on the current shop with no healing', async () => {
    expect((await run('classic')).verdict).toBe('passed');
  });
  it('heals locators after a redesign', async () => {
    expect((await run('redesign')).verdict).toBe('passed_with_healing');
  });
  it('does not heal its way past a real bug', async () => {
    const result = await run('broken');
    expect(result.verdict).toBe('failed');
    expect(result.steps.find((step) => step.status === 'failed')?.detail).toContain('$50.80');
  });
  it('rejects a plan that points at an element that does not exist', async () => {
    const plan = { title: 't', unmapped: [], steps: [{ action: 'expectText', target: 'giftWrap', value: 'x' }] };
    expect((await post('/api/tests/run', { plan, build: 'classic' })).status).toBe(422);
  });
  it('reports what it could not understand instead of guessing', async () => {
    const { body } = await post<PlanResponse>('/api/tests/plan', {
      requirement: 'Make sure the page feels fast and modern.',
    });
    expect(body.review.accepted).toBe(false);
    expect(body.code).toBe('');
  });
});

describe('healing', () => {
  const button = (key: string, name: string, order: number): PageElement => ({
    key,
    testId: key,
    role: 'button',
    name,
    section: 'checkout',
    order,
  });
  it('refuses to choose between two equally good matches', () => {
    const lost = button('pay', 'Pay', 0);
    const page = [button('a', 'Pay now', 0), { ...button('b', 'Pay now', 0), section: 'catalog' }];
    expect(heal(lost, [lost], page).healed).toBe(false);
  });
  it('refuses when nothing is similar', () => {
    const lost = button('pay', 'Pay', 1);
    expect(heal(lost, [button('x', 'X', 0), lost], [button('help', 'Contact support', 0)]).healed).toBe(false);
  });
});

describe('API contract tests', () => {
  it('passes on the current shop and catches the missing quantity check', async () => {
    const good = (await post<ApiTestReport>('/api/tests/api', { build: 'classic' })).body.results;
    expect(good.length).toBeGreaterThan(20);
    expect(good.filter((entry) => !entry.passed)).toEqual([]);
    const bad = (await post<ApiTestReport>('/api/tests/api', { build: 'broken' })).body.results;
    const failures = bad.filter((entry) => !entry.passed);
    expect(failures.every((entry) => entry.technique === 'boundary')).toBe(true);
    expect(failures).toHaveLength(4);
  });
});

describe('test data', () => {
  it('keeps joins, drops identities and preserves the shape of spending', async () => {
    const { body } = await post<DataReport>('/api/data', { customers: 400 });
    for (const view of [body.masked, body.synthetic]) {
      expect(view.quality.directIdentifiersCopied).toBe(0);
      expect(view.quality.orphanOrders).toBe(0);
    }
    expect(body.masked.quality.peopleInSmallGroups).toBe(0);
    expect(body.synthetic.quality.spendDistance).toBeLessThan(0.1);
    expect(body.sensitive.map((entry) => entry.column)).toEqual(['name', 'email', 'phone', 'zip', 'birthYear']);
  });
  it('measures distribution distance at both extremes', () => {
    expect(kolmogorovSmirnov([1, 2, 3], [1, 2, 3])).toBe(0);
    expect(kolmogorovSmirnov([1, 2], [10, 20])).toBe(1);
  });
});
