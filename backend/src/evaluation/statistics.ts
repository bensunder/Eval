import { seededRandom } from '../random.js';

export const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

export interface Interval {
  mean: number;
  low: number;
  high: number;
}

/** Paired bootstrap: resamples cases, so it answers "would this difference survive a different sample?" */
export function pairedBootstrap(differences: number[], iterations = 4000, seed = 20261227): Interval {
  if (differences.length === 0) return { mean: 0, low: 0, high: 0 };
  const random = seededRandom(seed);
  const means = Array.from({ length: iterations }, () => {
    let sum = 0;
    for (let i = 0; i < differences.length; i++)
      sum += differences[Math.floor(random() * differences.length)] as number;
    return sum / differences.length;
  }).sort((a, b) => a - b);
  const at = (quantile: number) => means[Math.floor(quantile * (iterations - 1))] as number;
  return { mean: mean(differences), low: at(0.025), high: at(0.975) };
}

export interface Agreement {
  bothSupported: number;
  bothUnsupported: number;
  falseAccept: number;
  falseReject: number;
  accuracy: number;
  kappa: number;
}

export function agreement(pairs: { human: boolean; judge: boolean }[]): Agreement {
  const count = (human: boolean, judge: boolean) =>
    pairs.filter((pair) => pair.human === human && pair.judge === judge).length;
  const total = pairs.length;
  const bothSupported = count(true, true);
  const bothUnsupported = count(false, false);
  const falseAccept = count(false, true);
  const falseReject = count(true, false);
  const accuracy = total === 0 ? 0 : (bothSupported + bothUnsupported) / total;
  const humanYes = (bothSupported + falseReject) / Math.max(total, 1);
  const judgeYes = (bothSupported + falseAccept) / Math.max(total, 1);
  const chance = humanYes * judgeYes + (1 - humanYes) * (1 - judgeYes);
  const kappa = chance === 1 ? 1 : (accuracy - chance) / (1 - chance);
  return { bothSupported, bothUnsupported, falseAccept, falseReject, accuracy, kappa };
}
