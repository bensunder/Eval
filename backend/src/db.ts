import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

export function openDb(dataDir: string): Db {
  const inMemory = dataDir === ':memory:';
  if (!inMemory) mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(inMemory ? ':memory:' : join(dataDir, 'assay.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY, day TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
      input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ledger_day ON ledger(day);
    CREATE TABLE IF NOT EXISTS documents (
      kind TEXT NOT NULL, id TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY (kind, id)
    );
  `);
  return db;
}

/** Small typed document store: every stored kind has exactly one writer module. */
export class DocumentStore<T extends { id: string }> {
  constructor(
    private readonly db: Db,
    private readonly kind: string,
  ) {}

  save(doc: T): void {
    this.db
      .prepare(
        `INSERT INTO documents (kind, id, created_at, body) VALUES (?, ?, ?, ?)
         ON CONFLICT (kind, id) DO UPDATE SET body = excluded.body`,
      )
      .run(this.kind, doc.id, new Date().toISOString(), JSON.stringify(doc));
  }

  get(id: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM documents WHERE kind = ? AND id = ?').get(this.kind, id);
    return row ? (JSON.parse(String(row.body)) as T) : undefined;
  }

  list(limit = 20): T[] {
    return this.db
      .prepare('SELECT body FROM documents WHERE kind = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(this.kind, limit)
      .map((row) => JSON.parse(String(row.body)) as T);
  }
}
