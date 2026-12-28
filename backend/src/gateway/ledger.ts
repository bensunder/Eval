import type { Db } from '../db.js';
import { BudgetExceededError } from './types.js';

export interface LedgerEntry {
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Hard daily spend cap. Worst-case cost is reserved BEFORE a call leaves the process,
 * so concurrent calls cannot overshoot the budget together.
 */
export class Ledger {
  private reserved = 0;

  constructor(
    private readonly db: Db,
    readonly dailyBudgetUsd: number,
  ) {}

  spentToday(): number {
    const row = this.db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM ledger WHERE day = ?').get(today());
    return Number(row?.spent ?? 0);
  }

  reserve(worstCaseUsd: number): () => void {
    const committed = this.spentToday() + this.reserved;
    if (committed + worstCaseUsd > this.dailyBudgetUsd) {
      throw new BudgetExceededError(
        `Daily model budget of $${this.dailyBudgetUsd.toFixed(2)} would be exceeded ($${committed.toFixed(4)} committed).`,
      );
    }
    this.reserved += worstCaseUsd;
    let released = false;
    return () => {
      if (!released) this.reserved -= worstCaseUsd;
      released = true;
    };
  }

  record(entry: LedgerEntry): void {
    this.db
      .prepare(
        'INSERT INTO ledger (day, model, purpose, input_tokens, output_tokens, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(today(), entry.model, entry.purpose, entry.inputTokens, entry.outputTokens, entry.costUsd);
  }
}
