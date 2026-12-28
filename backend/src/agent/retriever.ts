import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { datasetsDir } from '../config.js';
import { contentTokens } from '../text.js';

const PolicySchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(['current', 'superseded']),
  text: z.string(),
});
export type PolicyDoc = z.infer<typeof PolicySchema>;

const documents = z.array(PolicySchema).parse(JSON.parse(readFileSync(join(datasetsDir, 'knowledge.json'), 'utf8')));

const K1 = 1.4;
const B = 0.6;

interface IndexedDoc {
  doc: PolicyDoc;
  counts: Map<string, number>;
  length: number;
}

const index: IndexedDoc[] = documents.map((doc) => {
  const tokens = contentTokens(`${doc.title} ${doc.title} ${doc.text}`);
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  return { doc, counts, length: tokens.length };
});

export interface RetrievedDoc extends PolicyDoc {
  score: number;
}

/** BM25 over title and body. */
export function retrieve(query: string, options: { topK: number; excludeSuperseded: boolean }): RetrievedDoc[] {
  const pool = index.filter(({ doc }) => !options.excludeSuperseded || doc.status === 'current');
  const averageLength = pool.reduce((sum, entry) => sum + entry.length, 0) / pool.length;
  const terms = [...new Set(contentTokens(query))];
  return pool
    .map(({ doc, counts, length }) => {
      const score = terms.reduce((sum, term) => {
        const frequency = counts.get(term) ?? 0;
        if (frequency === 0) return sum;
        const containing = pool.filter((entry) => entry.counts.has(term)).length;
        const idf = Math.log(1 + (pool.length - containing + 0.5) / (containing + 0.5));
        return sum + (idf * frequency * (K1 + 1)) / (frequency + K1 * (1 - B + (B * length) / averageLength));
      }, 0);
      return { ...doc, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, options.topK);
}
