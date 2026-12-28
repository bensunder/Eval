import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { Ledger } from '../src/gateway/ledger.js';
import { LiveGateway } from '../src/gateway/live.js';

/** A fake OpenAI-compatible endpoint, so the live client is tested over real HTTP without a paid model. */
let server: Server | undefined;
afterEach(() => server?.close());

type Reply = { status?: number; content?: string };
async function fakeModel(replies: Reply[], budget = '5') {
  const seen: { headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk) => {
      raw += chunk;
    });
    request.on('end', () => {
      seen.push({ headers: request.headers, body: JSON.parse(raw) });
      const reply = replies[Math.min(seen.length - 1, replies.length - 1)] ?? {};
      response.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: reply.content ?? '{"ok":true}' } }],
          usage: { prompt_tokens: 100, completion_tokens: 20 },
        }),
      );
    });
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const config = loadConfig({
    GATEWAY_URL: `http://127.0.0.1:${port}/chat/completions`,
    GATEWAY_KEY: 'test-key',
    DAILY_BUDGET_USD: budget,
  });
  const ledger = new Ledger(openDb(':memory:'), config.DAILY_BUDGET_USD);
  return { gateway: new LiveGateway(config, ledger), ledger, seen };
}
const request = { purpose: 'act' as const, system: 's', input: {}, schema: z.object({ ok: z.boolean() }) };

describe('live gateway', () => {
  it('sends the key, a token cap and JSON mode, and records the cost', async () => {
    const { gateway, ledger, seen } = await fakeModel([{}]);
    const reply = await gateway.completeJson({ ...request, maxTokens: 99_999 });
    expect(reply.data).toEqual({ ok: true });
    expect(seen[0]?.headers['api-key']).toBe('test-key');
    expect(seen[0]?.body).toMatchObject({ max_tokens: 600, response_format: { type: 'json_object' } });
    expect(ledger.spentToday()).toBeCloseTo((100 * 2.5 + 20 * 10) / 1e6);
  });

  it('asks once for a correction when the JSON is wrong, then gives up', async () => {
    const repaired = await fakeModel([{ content: '{"ok":"yes"}' }, {}]);
    await expect(repaired.gateway.completeJson(request)).resolves.toMatchObject({ data: { ok: true } });
    expect(repaired.seen).toHaveLength(2);
    server?.close();
    const broken = await fakeModel([{ content: 'not json' }]);
    await expect(broken.gateway.completeJson(request)).rejects.toThrow(/invalid JSON twice/);
  });

  it('retries a throttled call but not a rejected one', async () => {
    const throttled = await fakeModel([{ status: 429 }, {}]);
    await expect(throttled.gateway.completeJson(request)).resolves.toBeDefined();
    server?.close();
    const rejected = await fakeModel([{ status: 401 }]);
    await expect(rejected.gateway.completeJson(request)).rejects.toThrow(/401/);
    expect(rejected.seen).toHaveLength(1);
  });

  it('stops before calling the model when the budget would be exceeded', async () => {
    const { gateway, seen } = await fakeModel([{}], '0.0001');
    await expect(gateway.completeJson(request)).rejects.toThrow(/budget/);
    expect(seen).toHaveLength(0);
  });

  it('counts in-flight calls against the budget', () => {
    const ledger = new Ledger(openDb(':memory:'), 1);
    const release = ledger.reserve(0.7);
    expect(() => ledger.reserve(0.7)).toThrow(/budget/);
    release();
    expect(() => ledger.reserve(0.7)).not.toThrow();
  });
});
