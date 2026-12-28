import type { z } from 'zod';

export type Purpose = 'triage' | 'act' | 'respond' | 'judge' | 'testplan';

export interface ModelRequest<T> {
  purpose: Purpose;
  system: string;
  input: Record<string, unknown>;
  schema: z.ZodType<T>;
  maxTokens?: number;
}

export interface ModelResponse<T> {
  data: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface ModelGateway {
  readonly mode: 'simulated' | 'live';
  completeJson<T>(request: ModelRequest<T>): Promise<ModelResponse<T>>;
}

export class BudgetExceededError extends Error {
  override name = 'BudgetExceededError';
}
export class GatewayError extends Error {
  override name = 'GatewayError';
}
