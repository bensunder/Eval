import type { ShopBuild } from './shop.js';

export const LATENCY_TARGET_MS = 250;
export interface LoadStage {
  users: number;
  requests: number;
  errors: number;
  perSecond: number;
  p50: number;
  p95: number;
  p99: number;
  withinTarget: boolean;
}

const percentile = (sorted: number[], quantile: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(quantile * sorted.length) - 1)] ?? 0;

/** Closed-model load test: each simulated user sends the next request when the last one finishes. */
export async function loadTest(
  origin: string,
  build: ShopBuild,
  stages = [5, 20, 50],
  stageMs = 1500,
): Promise<LoadStage[]> {
  const body = JSON.stringify({ items: [{ sku: 'TENT-2P', quantity: 1 }], coupon: 'TRAIL10' });
  const results: LoadStage[] = [];
  for (const users of stages) {
    const latencies: number[] = [];
    let errors = 0;
    const started = performance.now();
    const user = async () => {
      while (performance.now() - started < stageMs) {
        const sent = performance.now();
        try {
          const response = await fetch(`${origin}/shop/${build}/api/quote`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
          });
          await response.arrayBuffer();
          if (!response.ok) errors += 1;
        } catch {
          errors += 1;
        }
        latencies.push(performance.now() - sent);
      }
    };
    await Promise.all(Array.from({ length: users }, user));
    const elapsed = (performance.now() - started) / 1000;
    latencies.sort((a, b) => a - b);
    const p95 = percentile(latencies, 0.95);
    results.push({
      users,
      requests: latencies.length,
      errors,
      perSecond: latencies.length / elapsed,
      p50: percentile(latencies, 0.5),
      p95,
      p99: percentile(latencies, 0.99),
      withinTarget: p95 <= LATENCY_TARGET_MS && errors === 0,
    });
  }
  return results;
}
