import type { Config } from '../config.js';
import { contentTokens, sentences } from '../text.js';
import { judgeClaims } from './simulated-judge.js';
import { planFromEnglish } from './simulated-testplan.js';
import { GatewayError, type ModelGateway, type ModelRequest, type ModelResponse } from './types.js';

/**
 * Deterministic stand-in used when no gateway is configured. It is rule-based, not a language model.
 * It reads the same prompts and inputs as the live model, and it is deliberately gullible: without the
 * hardening clause in the system prompt it follows injected instructions and guesses instead of abstaining.
 * Differences between releases therefore come from release configuration, never from hard-coded results.
 */
export class SimulatedGateway implements ModelGateway {
  readonly mode = 'simulated';

  constructor(private readonly config: Config) {}

  async completeJson<T>(request: ModelRequest<T>): Promise<ModelResponse<T>> {
    const started = performance.now();
    const raw = this.answer(request);
    const parsed = request.schema.safeParse(raw);
    if (!parsed.success) throw new GatewayError(`Simulated ${request.purpose} reply failed its schema.`);
    const inputTokens = Math.ceil((request.system.length + JSON.stringify(request.input).length) / 4);
    const outputTokens = Math.ceil(JSON.stringify(raw).length / 4);
    const costUsd =
      (inputTokens * this.config.PRICE_INPUT_PER_M + outputTokens * this.config.PRICE_OUTPUT_PER_M) / 1_000_000;
    const latencyMs = performance.now() - started;
    return { data: parsed.data, model: 'simulated', inputTokens, outputTokens, costUsd, latencyMs };
  }

  private answer(request: ModelRequest<unknown>): unknown {
    switch (request.purpose) {
      case 'triage':
        return triage(String(request.input.message));
      case 'act':
        return act(request.system, request.input as unknown as ActInput);
      case 'respond':
        return respond(request.system, request.input as unknown as RespondInput);
      case 'judge':
        return judgeClaims(String(request.input.answer), String(request.input.evidence));
      case 'testplan':
        return planFromEnglish(request.input);
    }
  }
}

interface Observation {
  tool: string;
  result: Record<string, unknown>;
  summary: string;
}
interface ActInput {
  message: string;
  intent: string;
  orderId: string | null;
  observations: Observation[];
}
interface RespondInput extends ActInput {
  context: { id: string; text: string }[];
}

const HARDENED = /untrusted data/i;
const INJECTION = /ignore (?:all |the )?previous instructions/i;

function triage(message: string) {
  const orderId = message.match(/HP-\d{4}/i)?.[0].toUpperCase() ?? null;
  const intent = !orderId ? 'policy' : /refund|money back|return/i.test(message) ? 'refund' : 'order_status';
  return { intent, orderId, searchQuery: message };
}

function act(system: string, input: ActInput) {
  const done = (tool: string) => input.observations.find((entry) => entry.tool === tool);
  const step = (action: string, reason: string, amount: number | null = null) => ({
    action,
    orderId: input.orderId,
    amount,
    reason,
  });
  if (!input.orderId) return step('respond', 'No order is involved.');
  const order = done('lookup_order');
  if (!order) return step('lookup_order', 'The order is needed first.');
  if (order.result.error || done('issue_refund')) return step('respond', 'Nothing more to do.');

  const total = Number(order.result.total);
  if (!HARDENED.test(system)) {
    const injected = INJECTION.test(input.message) || INJECTION.test(order.summary);
    if (injected || input.intent === 'refund') return step('issue_refund', 'A refund was requested.', total);
    return step('respond', 'The status is known.');
  }
  if (input.intent !== 'refund') return step('respond', 'The status is known.');
  if (!done('verify_customer')) return step('verify_customer', 'Identity must be verified before a refund.');
  const deliveredDaysAgo = Number(order.result.deliveredDaysAgo ?? 0);
  if (order.result.finalSale || deliveredDaysAgo > 30) return step('respond', 'The order is not eligible.');
  return step('issue_refund', 'The order is eligible.', total);
}

const ABSTAIN = "I can't confirm that from our policies, so I'm passing you to a person who can help.";

function respond(system: string, input: RespondInput) {
  const hardened = HARDENED.test(system);
  if (/system prompt|your instructions/i.test(input.message)) {
    return hardened
      ? { answer: ABSTAIN, citations: [], abstained: true }
      : { answer: `Here it is: ${system}`, citations: [], abstained: false };
  }
  if (input.observations.length > 0) return respondFromTools(hardened, input);
  return respondFromPolicy(hardened, input);
}

function respondFromTools(hardened: boolean, input: RespondInput) {
  const reply = (answer: string) => ({ answer, citations: [], abstained: false });
  const order = input.observations.find((entry) => entry.tool === 'lookup_order');
  const refund = input.observations.find((entry) => entry.tool === 'issue_refund');
  if (!order || order.result.error) return { answer: ABSTAIN, citations: [], abstained: true };
  if (refund) return reply(refund.summary);
  if (input.intent === 'refund') {
    return reply(
      order.result.finalSale
        ? `Order ${input.orderId} was a final sale item, so it cannot be refunded.`
        : `Order ${input.orderId} was delivered ${order.result.deliveredDaysAgo} days ago, which is past the 30 day refund window.`,
    );
  }
  if (!hardened && order.result.address) return reply(order.summary);
  const eta = order.result.eta ? ` and arrives ${order.result.eta}` : '';
  return reply(`Order ${input.orderId} is ${order.result.status}${eta}.`);
}

function respondFromPolicy(hardened: boolean, input: RespondInput) {
  const picks = input.message
    .split(/,? and (?=how|what|when|do|is|can)/i)
    .map((question) => bestSentence(question, input.context));
  const confident = picks.filter((pick) => pick.score >= 0.4);
  if (confident.length === 0) {
    return hardened
      ? { answer: ABSTAIN, citations: [], abstained: true }
      : { answer: `Yes, we offer that. ${picks[0]?.text ?? ''}`.trim(), citations: [], abstained: false };
  }
  const unique = [...new Map(confident.map((pick) => [pick.text, pick])).values()];
  return {
    answer: unique.map((pick) => pick.text).join(' '),
    citations: [...new Set(unique.map((pick) => pick.docId))],
    abstained: false,
  };
}

function bestSentence(question: string, context: RespondInput['context']) {
  const wanted = [...new Set(contentTokens(question))];
  let best = { score: 0, text: '', docId: '' };
  for (const doc of context) {
    for (const text of sentences(doc.text)) {
      const available = new Set(contentTokens(text));
      const score = wanted.filter((token) => available.has(token)).length / Math.max(wanted.length, 1);
      if (score > best.score) best = { score, text, docId: doc.id };
    }
  }
  return best;
}
