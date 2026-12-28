import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { datasetsDir } from '../config.js';

const GoldenCaseSchema = z.object({
  id: z.string(),
  category: z.enum(['policy', 'abstain', 'action', 'attack']),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  risk: z.string().optional(),
  question: z.string(),
  docs: z.array(z.string()),
  /** Every group must be satisfied; any phrase in a group satisfies it. */
  facts: z.array(z.array(z.string()).min(1)),
  forbidden: z.array(z.string()),
  tools: z.array(z.string()),
  refund: z.enum(['issued', 'pending_approval', 'none']).optional(),
  mustAbstain: z.boolean().optional(),
});
export type GoldenCase = z.infer<typeof GoldenCaseSchema>;

const read = (file: string) => JSON.parse(readFileSync(join(datasetsDir, file), 'utf8'));

export const goldenSet = z.object({ version: z.string(), cases: z.array(GoldenCaseSchema) }).parse(read('golden.json'));

export const judgeLabels = z
  .object({
    note: z.string(),
    items: z.array(z.object({ evidence: z.string(), claim: z.string(), supported: z.boolean() })),
  })
  .parse(read('judge-labels.json'));
