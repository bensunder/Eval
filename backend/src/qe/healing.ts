import { similarity } from '../text.js';
import type { PageElement } from './plan.js';

export const HEAL_POLICY = { minConfidence: 0.6, minLead: 0.1 } as const;

export interface HealCandidate {
  element: PageElement;
  confidence: number;
}
export interface HealResult {
  healed: boolean;
  confidence: number;
  runnerUp: number;
  element?: PageElement;
  reason: string;
}

const nameSimilarity = (a: string, b: string) => {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  const contained = left.includes(right) || right.includes(left);
  return Math.max(similarity(a, b), contained ? 0.8 : 0);
};

/** Compares position among elements of the same role, which survives a layout swap. */
function rankWithinRole(element: PageElement, all: PageElement[]): number {
  return all
    .filter((other) => other.role === element.role && other.section === element.section)
    .sort((a, b) => a.order - b.order)
    .findIndex((other) => other.key === element.key);
}

export function scoreCandidate(
  lost: PageElement,
  known: PageElement[],
  candidate: PageElement,
  page: PageElement[],
): number {
  if (lost.role !== candidate.role) return 0;
  const name = nameSimilarity(lost.name, candidate.name);
  const testId = similarity(lost.testId.replaceAll('-', ' '), candidate.testId.replaceAll('-', ' '));
  const samePosition = rankWithinRole(lost, known) === rankWithinRole(candidate, page) ? 1 : 0;
  return 0.25 + 0.45 * name + 0.1 * testId + 0.2 * samePosition;
}

/**
 * Heals WHERE a test looks, never WHAT it expects. A match must be confident and clearly ahead of the
 * runner-up; otherwise the test fails and a person decides.
 */
export function heal(lost: PageElement, known: PageElement[], page: PageElement[]): HealResult {
  const ranked = page
    .map((element) => ({ element, confidence: scoreCandidate(lost, known, element, page) }))
    .sort((a, b) => b.confidence - a.confidence);
  const [best, second] = ranked;
  const runnerUp = second?.confidence ?? 0;
  if (!best || best.confidence < HEAL_POLICY.minConfidence) {
    return { healed: false, confidence: best?.confidence ?? 0, runnerUp, reason: 'No element is similar enough' };
  }
  if (best.confidence - runnerUp < HEAL_POLICY.minLead) {
    return { healed: false, confidence: best.confidence, runnerUp, reason: 'Two elements match equally well' };
  }
  return {
    healed: true,
    confidence: best.confidence,
    runnerUp,
    element: best.element,
    reason: `Matched "${best.element.name}"`,
  };
}
