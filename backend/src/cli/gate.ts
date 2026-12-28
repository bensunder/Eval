import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { RELEASE_IDS } from '../agent/releases.js';
import { loadConfig } from '../config.js';
import { openDb } from '../db.js';
import { newReport, runGate } from '../evaluation/gate.js';
import { createGateway } from '../gateway/index.js';
import { Ledger } from '../gateway/ledger.js';
import { toJUnit, toMarkdown } from './report.js';

/** CI entry point. Exit code 0 ships, 1 blocks, 2 means the check itself could not run. */
const { values } = parseArgs({
  options: {
    baseline: { type: 'string', default: '1.4.0' },
    candidate: { type: 'string' },
    trials: { type: 'string', default: '1' },
    out: { type: 'string', default: 'reports' },
  },
});
const options = z
  .object({
    baseline: z.enum(RELEASE_IDS),
    candidate: z.enum(RELEASE_IDS),
    trials: z.coerce.number().int().min(1).max(5),
    out: z.string(),
  })
  .safeParse(values);
if (!options.success) {
  console.error(z.prettifyError(options.error));
  process.exit(2);
}
const { baseline, candidate, trials, out } = options.data;
const config = loadConfig();
const gateway = createGateway(config, new Ledger(openDb(config.DATA_DIR), config.DAILY_BUDGET_USD));
const report = await runGate(gateway, newReport(gateway, baseline, candidate, trials));
if (report.status === 'failed') {
  console.error(`The release check could not finish: ${report.error}`);
  process.exit(2);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'gate.xml'), toJUnit(report));
writeFileSync(join(out, 'gate.md'), toMarkdown(report));
console.log(toMarkdown(report));
process.exit(report.verdict === 'ship' ? 0 : 1);
