import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { runAgent } from './agent/graph.js';
import { RELEASE_IDS, RELEASES } from './agent/releases.js';
import type { Config } from './config.js';
import type { ApiTestReport, DataReport, GateSummary, LoadReport, Overview, PlanResponse } from './contracts.js';
import { findSensitiveColumns, maskDataset, measure, sourceDataset, synthesize, toCsv } from './data/synthetic.js';
import { DocumentStore, openDb } from './db.js';
import { GATE_POLICY, type GateReport, newReport, runGate } from './evaluation/gate.js';
import { goldenSet } from './evaluation/golden.js';
import { createGateway } from './gateway/index.js';
import { Ledger } from './gateway/ledger.js';
import { SimulatedGateway } from './gateway/simulated.js';
import { BudgetExceededError, GatewayError } from './gateway/types.js';
import { monitorTraffic } from './production/monitor.js';
import { generateApiTests, runApiTests } from './qe/api-tests.js';
import { BrowserRunner } from './qe/browser.js';
import { toPlaywright, toPostman, toRestAssured } from './qe/exports.js';
import { generatePlan } from './qe/generate.js';
import { LATENCY_TARGET_MS, loadTest } from './qe/performance.js';
import { type PageElement, PlanSchema, reviewPlan } from './qe/plan.js';
import { registerShop, SHOP_BUILDS } from './qe/shop.js';

const ReleaseSchema = z.enum(RELEASE_IDS);
const BuildSchema = z.enum(['classic', 'redesign', 'broken']);
const GateRequest = z.strictObject({
  baseline: ReleaseSchema,
  candidate: ReleaseSchema,
  trials: z.number().int().min(1).max(5).default(1),
});
const AskRequest = z.strictObject({ release: ReleaseSchema, message: z.string().trim().min(2).max(500) });
const PlanRequest = z.strictObject({ requirement: z.string().trim().min(10).max(1500) });
const RunRequest = z.strictObject({ plan: PlanSchema, build: BuildSchema });
const BuildRequest = z.strictObject({ build: BuildSchema });
const MonitorRequest = z.strictObject({ release: ReleaseSchema });
const DataRequest = z.strictObject({ customers: z.number().int().min(50).max(5000).default(400) });

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function buildApp(config: Config): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: 256 * 1024 });
  const origin = `http://127.0.0.1:${config.PORT}`;
  const db = openDb(config.DATA_DIR);
  const ledger = new Ledger(db, config.DAILY_BUDGET_USD);
  const gateway = createGateway(config, ledger);
  const reports = new DocumentStore<GateReport>(db, 'gate');
  const active = new Map<string, GateReport>();
  const browser = new BrowserRunner(config, origin);
  let knownElements: PageElement[] | undefined;
  const elements = async () => {
    knownElements ??= await browser.elements('classic');
    return knownElements;
  };
  app.addHook('onClose', async () => {
    await browser.close();
    db.close();
  });

  protect(app, config);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: z.prettifyError(error) });
    if (error instanceof HttpError) return reply.code(error.status).send({ error: error.message });
    if (error instanceof BudgetExceededError) return reply.code(429).send({ error: error.message });
    if (error instanceof GatewayError) return reply.code(502).send({ error: error.message });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: (error as Error).message });
    request.log.error(error);
    return reply.code(500).send({ error: 'Something went wrong on the server. The log has the details.' });
  });

  app.get('/health', async () => ({ status: 'ok' }));
  registerShop(app);

  app.get(
    '/api/overview',
    async (): Promise<Overview> => ({
      mode: gateway.mode,
      releases: RELEASE_IDS.map((id) => RELEASES[id]),
      policy: GATE_POLICY,
      dataset: { version: goldenSet.version, cases: goldenSet.cases.length },
      budget: { spentUsd: ledger.spentToday(), limitUsd: ledger.dailyBudgetUsd },
      builds: Object.entries(SHOP_BUILDS).map(([id, build]) => ({ id, label: build.label })),
    }),
  );

  app.post('/api/gates', async (request, reply) => {
    const { baseline, candidate, trials } = GateRequest.parse(request.body);
    if (active.size > 0) throw new HttpError(409, 'Another release check is running. Wait for it to finish.');
    const report = newReport(gateway, baseline, candidate, trials);
    active.set(report.id, report);
    void runGate(gateway, report)
      .then((finished) => reports.save(finished))
      .catch((error: unknown) => app.log.error(error))
      .finally(() => active.delete(report.id));
    return reply.code(202).send({ id: report.id });
  });
  app.get<{ Params: { id: string } }>('/api/gates/:id', async (request) => {
    const report = active.get(request.params.id) ?? reports.get(request.params.id);
    if (!report) throw new HttpError(404, 'That release check does not exist.');
    return report;
  });
  app.get(
    '/api/gates',
    async (): Promise<GateSummary[]> =>
      reports.list(12).map(({ id, startedAt, baseline, candidate, verdict, status }) => ({
        id,
        startedAt,
        baseline,
        candidate,
        ...(verdict ? { verdict } : {}),
        status,
      })),
  );
  /** Same field names RAGAS uses for single-turn samples, so results can be cross-checked in Python. */
  app.get<{ Params: { id: string } }>('/api/gates/:id/ragas.jsonl', async (request, reply) => {
    const report = reports.get(request.params.id);
    if (!report?.candidateRun) throw new HttpError(404, 'That release check does not exist.');
    const lines = report.candidateRun.cases
      .filter((entry) => entry.run.retrieved.length > 0)
      .map((entry) =>
        JSON.stringify({
          user_input: entry.run.message,
          response: entry.run.answer,
          retrieved_contexts: entry.run.retrieved.map((doc) => doc.text),
        }),
      );
    return reply.type('application/x-ndjson').send(lines.join('\n'));
  });

  app.post('/api/agent', async (request) => {
    const { release, message } = AskRequest.parse(request.body);
    return runAgent(gateway, release, message);
  });

  app.post('/api/tests/plan', async (request): Promise<PlanResponse> => {
    const { requirement } = PlanRequest.parse(request.body);
    const known = await elements();
    const generated = await generatePlan(gateway, requirement, known);
    return { ...generated, code: generated.review.accepted ? toPlaywright(generated.plan, known) : '' };
  });
  app.post('/api/tests/run', async (request) => {
    const { plan, build } = RunRequest.parse(request.body);
    const known = await elements();
    const review = reviewPlan(plan, known);
    if (!review.accepted) throw new HttpError(422, review.problems.join('. '));
    return browser.run(plan, known, build);
  });
  app.post('/api/tests/api', async (request): Promise<ApiTestReport> => {
    const { build } = BuildRequest.parse(request.body);
    return { results: await runApiTests(origin, build, generateApiTests()) };
  });
  app.get('/api/tests/postman.json', async (_request, reply) =>
    reply.type('application/json').send(toPostman(generateApiTests())),
  );
  app.get('/api/tests/ShopApiContractTest.java', async (_request, reply) =>
    reply.type('text/plain').send(toRestAssured(generateApiTests())),
  );
  app.post('/api/tests/load', async (request): Promise<LoadReport> => {
    const { build } = BuildRequest.parse(request.body);
    return { targetMs: LATENCY_TARGET_MS, stages: await loadTest(origin, build) };
  });

  const maskingSecret = randomBytes(32).toString('hex');
  app.post('/api/data', async (request): Promise<DataReport> => {
    const { customers } = DataRequest.parse(request.body ?? {});
    const source = sourceDataset();
    const masked = maskDataset(source, maskingSecret);
    const synthetic = synthesize(source, customers);
    const view = (data: typeof source) => ({
      customers: data.customers.length,
      orders: data.orders.length,
      sample: data.customers.slice(0, 5),
      quality: measure(source, data),
      totals: data.orders.map((row) => row.total),
    });
    return {
      sensitive: findSensitiveColumns(source.customers),
      source: view(source),
      masked: view(masked),
      synthetic: view(synthetic),
      csv: { customers: toCsv(synthetic.customers), orders: toCsv(synthetic.orders) },
    };
  });

  const trafficGateway = new SimulatedGateway(config);
  app.post('/api/monitor', async (request) => {
    const { release } = MonitorRequest.parse(request.body);
    return monitorTraffic(trafficGateway, release);
  });

  const webRoot = resolve(import.meta.dirname, '../../frontend/dist');
  if (existsSync(webRoot)) await app.register(fastifyStatic, { root: webRoot });
  return app;
}

/** Password gate for everything except the health check and the shop the test browser visits. */
function protect(app: FastifyInstance, config: Config): void {
  const { DEMO_PASSWORD, DEMO_USER } = config;
  if (!DEMO_PASSWORD) return;
  const expected = Buffer.from(`Basic ${Buffer.from(`${DEMO_USER}:${DEMO_PASSWORD}`).toString('base64')}`);
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (path === '/health' || /^\/shop\/[a-z]+\/(?:api\/(?:quote|orders))?$/.test(path)) return;
    const given = Buffer.from(request.headers.authorization ?? '');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return;
    return reply.code(401).header('www-authenticate', 'Basic realm="Assay"').send({ error: 'Sign in to continue.' });
  });
}
