import { z } from 'zod';
import type { Config } from '../config.js';
import type { Ledger } from './ledger.js';
import { GatewayError, type ModelGateway, type ModelRequest, type ModelResponse } from './types.js';

const CompletionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }),
});

const TIMEOUT_MS = 45_000;
const estimateTokens = (text: string) => Math.ceil(text.length / 3);

/**
 * Calls any OpenAI-compatible chat-completions endpoint, normally Azure API Management in front of
 * Azure OpenAI. Every call is JSON-only, token-capped, budget-reserved and schema-validated.
 */
export class LiveGateway implements ModelGateway {
  readonly mode = 'live';

  constructor(
    private readonly config: Config,
    private readonly ledger: Ledger,
  ) {}

  async completeJson<T>(request: ModelRequest<T>): Promise<ModelResponse<T>> {
    const model = request.purpose === 'judge' ? this.config.MODEL_JUDGE : this.config.MODEL_AGENT;
    const maxTokens = Math.min(request.maxTokens ?? this.config.MAX_OUTPUT_TOKENS, this.config.MAX_OUTPUT_TOKENS);
    const jsonSchema = JSON.stringify(z.toJSONSchema(request.schema));
    const messages = [
      {
        role: 'system',
        content: `${request.system}\n\nReply with one JSON object matching this schema:\n${jsonSchema}`,
      },
      { role: 'user', content: JSON.stringify(request.input) },
    ];
    const started = performance.now();
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    let problem = '';

    for (let attempt = 0; attempt < 2; attempt++) {
      const attemptMessages = problem
        ? [
            ...messages,
            { role: 'user', content: `Your last reply was rejected: ${problem}. Return corrected JSON only.` },
          ]
        : messages;
      const reply = await this.call(model, attemptMessages, maxTokens, request.purpose);
      inputTokens += reply.inputTokens;
      outputTokens += reply.outputTokens;
      costUsd += reply.costUsd;
      const parsed = parseJson(reply.content, request.schema);
      if (parsed.ok) {
        const latencyMs = performance.now() - started;
        return { data: parsed.data, model, inputTokens, outputTokens, costUsd, latencyMs };
      }
      problem = parsed.problem;
    }
    throw new GatewayError(`Model returned invalid JSON twice for "${request.purpose}": ${problem}`);
  }

  private async call(model: string, messages: { role: string; content: string }[], maxTokens: number, purpose: string) {
    const body = JSON.stringify({
      model,
      messages,
      [this.config.MAX_TOKENS_FIELD]: maxTokens,
      response_format: { type: 'json_object' },
    });
    const release = this.ledger.reserve(this.price(estimateTokens(body), maxTokens));
    try {
      const response = await this.send(body);
      const completion = CompletionSchema.safeParse(await response.json());
      if (!completion.success) throw new GatewayError('Gateway response is not a chat completion with usage data.');
      const { usage, choices } = completion.data;
      const costUsd = this.price(usage.prompt_tokens, usage.completion_tokens);
      this.ledger.record({
        model,
        purpose,
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        costUsd,
      });
      return {
        content: choices[0]?.message.content ?? '',
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens,
        costUsd,
      };
    } finally {
      release();
    }
  }

  private async send(body: string): Promise<Response> {
    const { GATEWAY_URL, GATEWAY_KEY, GATEWAY_KEY_HEADER } = this.config;
    if (!GATEWAY_URL || !GATEWAY_KEY) throw new GatewayError('GATEWAY_URL and GATEWAY_KEY are not configured.');
    const bearer = GATEWAY_KEY_HEADER.toLowerCase() === 'authorization';
    const headers = {
      'content-type': 'application/json',
      [GATEWAY_KEY_HEADER]: bearer ? `Bearer ${GATEWAY_KEY}` : GATEWAY_KEY,
    };
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(GATEWAY_URL, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return response;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === 2) throw new GatewayError(`Gateway answered HTTP ${response.status}.`);
      await new Promise((done) => setTimeout(done, 500 * 2 ** attempt));
    }
  }

  private price(inputTokens: number, outputTokens: number): number {
    return (inputTokens * this.config.PRICE_INPUT_PER_M + outputTokens * this.config.PRICE_OUTPUT_PER_M) / 1_000_000;
  }
}

function parseJson<T>(content: string, schema: z.ZodType<T>): { ok: true; data: T } | { ok: false; problem: string } {
  try {
    const result = schema.safeParse(JSON.parse(content));
    return result.success ? { ok: true, data: result.data } : { ok: false, problem: z.prettifyError(result.error) };
  } catch {
    return { ok: false, problem: 'the reply was not parseable JSON' };
  }
}
