import { contentTokens, numbers, sentences } from '../text.js';

const NEGATION = /\b(?:not|never|no|cannot|can't|isn't|doesn't)\b/i;
const SUPPORT_THRESHOLD = 0.6;

/** Lexical groundedness check. Known blind spot: paraphrase. The calibration set exists to measure that. */
export function judgeClaims(answer: string, evidence: string) {
  const sources = sentences(evidence);
  const claims = sentences(answer).map((text) => {
    const tokens = contentTokens(text);
    let best = { score: 0, source: '' };
    for (const source of sources) {
      const available = new Set(contentTokens(source));
      const score = tokens.filter((token) => available.has(token)).length / Math.max(tokens.length, 1);
      if (score > best.score) best = { score, source };
    }
    const known = new Set(numbers(best.source));
    const numbersMatch = numbers(text).every((value) => known.has(value));
    const polarityMatches = NEGATION.test(text) === NEGATION.test(best.source);
    const supported = best.score >= SUPPORT_THRESHOLD && numbersMatch && polarityMatches;
    const reason = supported
      ? 'Found in the evidence.'
      : !numbersMatch
        ? 'A number does not match the evidence.'
        : best.score < SUPPORT_THRESHOLD
          ? 'Not found in the evidence.'
          : 'The evidence says the opposite.';
    return { text, supported, reason };
  });
  return { claims };
}
