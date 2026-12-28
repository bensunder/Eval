import { type AgentRun, runAgent } from '../agent/graph.js';
import type { ReleaseId } from '../agent/releases.js';
import { faithfulness } from '../evaluation/metrics.js';
import { judge, mapLimited } from '../evaluation/runner.js';
import { mean } from '../evaluation/statistics.js';
import type { ModelGateway } from '../gateway/types.js';
import { seededRandom, weightedPick } from '../random.js';

export const DRIFT_LIMIT = 0.25;
export const UNANSWERED_LIMIT = 0.15;
const WINDOWS = 12;
const REFERENCE_WINDOWS = 5;
const SHIFT_AT = 7;
const PER_WINDOW = 60;

const USUAL: [string, number][] = [
  ['How long do I have to return items for a full refund?', 5],
  ['How much does standard shipping cost?', 5],
  ['What is the express shipping cost?', 3],
  ['Does the warranty cover punctures?', 3],
  ['When do refunds reach my payment method?', 3],
  ['Where is my order HP-1042?', 5],
  ['Please refund order HP-1077, the socks do not fit.', 3],
  ['Do gift cards expire?', 2],
];
/** After the shift: a recall story breaks and customers ask about something the policies never mention. */
const SHIFTED: [string, number][] = [
  ...USUAL.map(([question, weight]): [string, number] => [question, weight * 0.55]),
  ['Is the Alpine canister covered by a safety recall?', 9],
  ['Do you ship international orders to Canada?', 5],
];

export interface MonitorWindow {
  hour: number;
  conversations: number;
  grounded: number;
  unanswered: number;
  drift: number;
  costUsd: number;
}
export interface MonitorAlert {
  hour: number;
  title: string;
  detail: string;
}
export interface MonitorReport {
  release: ReleaseId;
  windows: MonitorWindow[];
  alerts: MonitorAlert[];
  topics: { topic: string; before: number; after: number }[];
  gaps: { question: string; count: number; sample: AgentRun }[];
}

const topicOf = (run: AgentRun) =>
  run.abstained
    ? 'No matching policy'
    : run.tools[0]
      ? 'Orders and refunds'
      : (run.retrieved[0]?.title ?? 'No matching policy');

/** Population stability index over topic shares. Above 0.25 is conventionally a significant shift. */
export function stabilityIndex(reference: string[], current: string[]): number {
  const topics = new Set([...reference, ...current]);
  const share = (values: string[], topic: string) =>
    (values.filter((value) => value === topic).length + 0.5) / (values.length + 0.5 * topics.size);
  return [...topics].reduce((sum, topic) => {
    const before = share(reference, topic);
    const after = share(current, topic);
    return sum + (after - before) * Math.log(after / before);
  }, 0);
}

/** Generated traffic always uses the simulated model, so pressing the button never spends money. */
export async function monitorTraffic(gateway: ModelGateway, release: ReleaseId): Promise<MonitorReport> {
  if (gateway.mode !== 'simulated') throw new Error('Generated traffic must use the simulated model');
  const random = seededRandom(77);
  const windows: { runs: AgentRun[]; grounded: number[] }[] = [];
  for (let hour = 0; hour < WINDOWS; hour++) {
    const mix = hour >= SHIFT_AT ? SHIFTED : USUAL;
    const questions = Array.from({ length: PER_WINDOW }, () => weightedPick(random, mix));
    const outcomes = await mapLimited(questions, 8, async (question) => {
      const run = await runAgent(gateway, release, question);
      const claims = run.abstained ? [] : await judge(gateway, run.answer, run.evidence);
      return { run, grounded: faithfulness(claims, run.abstained) };
    });
    windows.push({
      runs: outcomes.map((outcome) => outcome.run),
      grounded: outcomes.map((outcome) => outcome.grounded).filter((score) => score !== null),
    });
  }
  const reference = windows.slice(0, REFERENCE_WINDOWS).flatMap((entry) => entry.runs.map(topicOf));
  const summary = windows.map(
    (entry, hour): MonitorWindow => ({
      hour: hour + 1,
      conversations: entry.runs.length,
      grounded: mean(entry.grounded),
      unanswered: entry.runs.filter((run) => run.abstained).length / entry.runs.length,
      drift: stabilityIndex(reference, entry.runs.map(topicOf)),
      costUsd: entry.runs.reduce((sum, run) => sum + run.costUsd, 0),
    }),
  );
  const after = windows.slice(SHIFT_AT).flatMap((entry) => entry.runs);
  const afterTopics = after.map(topicOf);
  const share = (values: string[], topic: string) => values.filter((value) => value === topic).length / values.length;
  const unanswered = Map.groupBy(
    windows.flatMap((entry) => entry.runs).filter((run) => run.abstained),
    (run) => run.message,
  );
  return {
    release,
    windows: summary,
    alerts: alertsFor(summary),
    topics: [...new Set([...reference, ...afterTopics])]
      .map((topic) => ({ topic, before: share(reference, topic), after: share(afterTopics, topic) }))
      .sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before)),
    gaps: [...unanswered]
      .map(([question, runs]) => ({ question, count: runs.length, sample: runs[0] as AgentRun }))
      .sort((a, b) => b.count - a.count),
  };
}

/** One noisy hour is not an incident: an alert needs two consecutive hours over the limit. */
export function firstSustained(values: number[], limit: number): number | undefined {
  const position = values.findIndex((value, hour) => value > limit && (values[hour - 1] ?? 0) > limit);
  return position === -1 ? undefined : position;
}

function alertsFor(windows: MonitorWindow[]): MonitorAlert[] {
  const alerts: MonitorAlert[] = [];
  const drifts = windows.map((entry) => entry.drift);
  const drifted = firstSustained(drifts, DRIFT_LIMIT);
  if (drifted !== undefined) {
    alerts.push({
      hour: drifted + 1,
      title: 'Customers are asking about different things',
      detail: `Topic drift is ${drifts[drifted]?.toFixed(2)}, over the ${DRIFT_LIMIT} limit for two hours running.`,
    });
  }
  const shares = windows.map((entry) => entry.unanswered);
  const unanswered = firstSustained(shares, UNANSWERED_LIMIT);
  if (unanswered !== undefined) {
    alerts.push({
      hour: unanswered + 1,
      title: 'The agent is passing more questions to people',
      detail: `${Math.round((shares[unanswered] ?? 0) * 100)}% went unanswered, over the ${UNANSWERED_LIMIT * 100}% limit for two hours running.`,
    });
  }
  return alerts;
}
