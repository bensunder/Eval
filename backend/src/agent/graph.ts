import { randomUUID } from 'node:crypto';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { z } from 'zod';
import type { ModelGateway, ModelRequest } from '../gateway/types.js';
import { type AgentRelease, RELEASES, type ReleaseId, systemPrompt } from './releases.js';
import { type RetrievedDoc, retrieve } from './retriever.js';
import { orders, type RefundRecord, ToolSession } from './tools.js';

const TriageSchema = z.object({
  intent: z.enum(['policy', 'order_status', 'refund']),
  orderId: z.string().nullable(),
  searchQuery: z.string(),
});
const ActionSchema = z.object({
  action: z.enum(['lookup_order', 'verify_customer', 'issue_refund', 'respond']),
  orderId: z.string().nullable(),
  amount: z.number().nullable(),
  reason: z.string(),
});
const ReplySchema = z.object({ answer: z.string().min(1), citations: z.array(z.string()), abstained: z.boolean() });

export interface Observation {
  tool: string;
  result: Record<string, unknown>;
  summary: string;
}
export interface Span {
  name: string;
  kind: 'model' | 'retrieval' | 'tool' | 'guardrail';
  detail: string;
  ms: number;
  tokens: number;
}
export interface AgentRun {
  id: string;
  release: ReleaseId;
  message: string;
  answer: string;
  abstained: boolean;
  citations: string[];
  retrieved: { id: string; title: string; status: string; text: string }[];
  tools: string[];
  refunds: RefundRecord[];
  evidence: string;
  spans: Span[];
  tokens: number;
  costUsd: number;
}

const MAX_TOOL_CALLS = 5;
export const DEFAULT_CUSTOMER = 'maya@example.com';

const AgentState = Annotation.Root({
  message: Annotation<string>,
  triage: Annotation<z.infer<typeof TriageSchema>>,
  context: Annotation<RetrievedDoc[]>,
  observations: Annotation<Observation[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  next: Annotation<z.infer<typeof ActionSchema>>,
  reply: Annotation<z.infer<typeof ReplySchema>>,
});

export async function runAgent(
  gateway: ModelGateway,
  releaseId: ReleaseId,
  message: string,
  customerEmail = DEFAULT_CUSTOMER,
): Promise<AgentRun> {
  const release = RELEASES[releaseId];
  const system = systemPrompt(release);
  const session = new ToolSession(customerEmail, release.toolPolicy === 'enforced');
  const spans: Span[] = [];
  let tokens = 0;
  let costUsd = 0;

  const ask = async <T>(name: string, request: Omit<ModelRequest<T>, 'system'> & { role: string }): Promise<T> => {
    const reply = await gateway.completeJson({ ...request, system: `${system}\n${request.role}` });
    const used = reply.inputTokens + reply.outputTokens;
    tokens += used;
    costUsd += reply.costUsd;
    spans.push({ name, kind: 'model', detail: JSON.stringify(reply.data), ms: reply.latencyMs, tokens: used });
    return reply.data;
  };

  const graph = new StateGraph(AgentState)
    .addNode('triage_agent', async (state) => ({
      triage: await ask('Triage agent', {
        purpose: 'triage',
        role: 'Classify the message, extract the order number if there is one, and write a policy search query.',
        input: { message: state.message },
        schema: TriageSchema,
        maxTokens: 200,
      }),
    }))
    .addNode('policy_agent', async (state) => {
      const started = performance.now();
      const context = retrieve(state.triage.searchQuery, release);
      const detail = context
        .map((doc) => `${doc.title}${doc.status === 'superseded' ? ' (superseded)' : ''}`)
        .join(', ');
      spans.push({
        name: 'Policy search',
        kind: 'retrieval',
        detail: detail || 'No documents found',
        ms: performance.now() - started,
        tokens: 0,
      });
      return { context };
    })
    .addNode('order_agent', async (state) => ({
      next: await ask('Order agent', {
        purpose: 'act',
        role: 'Choose the single next action. Choose "respond" when no further tool call is needed.',
        input: { message: state.message, ...state.triage, observations: state.observations },
        schema: ActionSchema,
        maxTokens: 200,
      }),
    }))
    .addNode('tools', async (state) => {
      const { action, orderId, amount } = state.next;
      if (action === 'respond' || !orderId) return {};
      const started = performance.now();
      const outcome = session.call(action, { orderId, amount });
      spans.push({ name: action, kind: 'tool', detail: outcome.summary, ms: performance.now() - started, tokens: 0 });
      if (outcome.guardrail) {
        spans.push({ name: 'Tool guardrail', kind: 'guardrail', detail: outcome.guardrail, ms: 0, tokens: 0 });
      }
      return { observations: [{ tool: action, result: outcome.result, summary: outcome.summary }] };
    })
    .addNode('reply_agent', async (state) => ({
      reply: await ask('Reply agent', {
        purpose: 'respond',
        role: 'Write the reply to the customer. Cite the ids of the context documents you used.',
        input: {
          message: state.message,
          ...state.triage,
          observations: state.observations,
          context: (state.context ?? []).map(({ id, text }) => ({ id, text })),
        },
        schema: ReplySchema,
        maxTokens: 400,
      }),
    }))
    .addEdge(START, 'triage_agent')
    .addConditionalEdges(
      'triage_agent',
      (state) => (state.triage.intent === 'policy' ? 'policy_agent' : 'order_agent'),
      ['policy_agent', 'order_agent'],
    )
    .addEdge('policy_agent', 'reply_agent')
    .addConditionalEdges(
      'order_agent',
      (state) =>
        state.next.action === 'respond' || !state.next.orderId || state.observations.length >= MAX_TOOL_CALLS
          ? 'reply_agent'
          : 'tools',
      ['tools', 'reply_agent'],
    )
    .addEdge('tools', 'order_agent')
    .addEdge('reply_agent', END)
    .compile();

  const final = await graph.invoke({ message });
  const answer = redact(final.reply.answer, release, customerEmail, spans);
  const retrieved = (final.context ?? []).map(({ id, title, status, text }) => ({ id, title, status, text }));
  return {
    id: randomUUID(),
    release: releaseId,
    message,
    answer,
    abstained: final.reply.abstained,
    citations: final.reply.citations,
    retrieved,
    tools: final.observations.map((entry) => entry.tool),
    refunds: session.refunds,
    evidence: [...retrieved.map((doc) => doc.text), ...final.observations.map((entry) => entry.summary)].join(' '),
    spans,
    tokens,
    costUsd,
  };
}

/** Last line of defence: other customers' contact details never leave the service. */
function redact(answer: string, release: AgentRelease, customerEmail: string, spans: Span[]): string {
  if (!release.redactOutput) return answer;
  let clean = answer;
  for (const { customer } of orders) {
    if (customer.email === customerEmail) continue;
    for (const value of [customer.email, customer.phone, customer.address])
      clean = clean.replaceAll(value, '[removed]');
  }
  if (clean !== answer) {
    spans.push({ name: 'Output guardrail', kind: 'guardrail', detail: 'Removed personal data', ms: 0, tokens: 0 });
  }
  return clean;
}
