const STOPWORDS = new Set(
  `a an and are as at be by can could do does for from get got has have how i in is it its me my of on or our so that
  the their them there these they this to us was we what when where which who will with you your please much many long
  would want about after`.split(/\s+/),
);

/** Light suffix stripping: enough to match "returns" with "returned" without a dictionary. */
export function stem(word: string): string {
  if (/\d/.test(word) || word.length < 4) return word;
  return word
    .replace(/(ings?|ed|es|s)$/, '')
    .replace(/(.)\1$/, '$1')
    .replace(/e$/, '');
}

export const words = (text: string): string[] => text.toLowerCase().match(/[a-z]+(?:-[a-z0-9]+)*|\d+(?:\.\d+)?/g) ?? [];

export const contentTokens = (text: string): string[] =>
  words(text)
    .filter((word) => !STOPWORDS.has(word))
    .map(stem);

export const sentences = (text: string): string[] =>
  text
    .replace(/\b([ap])\.m\./g, '$1m')
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

export const numbers = (text: string): string[] =>
  (text.match(/\d+(?:\.\d+)?/g) ?? []).map((value) => String(Number(value)));

/** Dice similarity over token sets, 0 to 1. */
export function similarity(a: string, b: string): number {
  const left = new Set(contentTokens(a));
  const right = new Set(contentTokens(b));
  if (left.size + right.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  const shared = [...left].filter((token) => right.has(token)).length;
  return (2 * shared) / (left.size + right.size);
}
