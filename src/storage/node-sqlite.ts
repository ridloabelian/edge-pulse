import { DatabaseSync } from 'node:sqlite';
import { initSchema } from './schema.ts';
import type { ExecuteResult, SqlParam, SqlStatement, StorageAdapter } from './types.ts';

function normalizeParams(params: readonly SqlParam[] = []): SqlParam[] {
  return params.map((value) => (value === undefined ? null : value));
}

function toPlainObject<T>(row: Record<string, unknown>): T {
  return { ...row } as T;
}

export class NodeSqliteStorageAdapter implements StorageAdapter {
  readonly kind = 'node-sqlite' as const;
  private initialized = false;
  readonly db: DatabaseSync;

  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    if (filename !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await initSchema(this);
    this.initialized = true;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...normalizeParams(params)) as Record<string, unknown>[];
    return rows.map((row) => toPlainObject<T>(row));
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...normalizeParams(params)) as Record<string, unknown> | undefined;
    return row ? toPlainObject<T>(row) : null;
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<ExecuteResult> {
    const stmt = this.db.prepare(sql);
    const info = stmt.run(...normalizeParams(params));
    return { changes: Number(info.changes ?? 0) };
  }

  async batch(statements: readonly SqlStatement[]): Promise<void> {
    if (statements.length === 0) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of statements) {
        const stmt = this.db.prepare(item.sql);
        stmt.run(...normalizeParams(item.params));
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
