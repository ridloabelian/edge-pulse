import { initSchema } from './schema.ts';
import type { ExecuteResult, SqlParam, SqlStatement, StorageAdapter } from './types.ts';

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; meta?: { changes?: number } }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

function normalizeParams(params: readonly SqlParam[] = []): SqlParam[] {
  return params.map((value) => (value === undefined ? null : value));
}

export class D1StorageAdapter implements StorageAdapter {
  readonly kind = 'd1' as const;
  private initialized = false;
  private readonly db: D1DatabaseLike;

  constructor(db: D1DatabaseLike) {
    this.db = db;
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
    const bound = params.length > 0 ? stmt.bind(...normalizeParams(params)) : stmt;
    const res = await bound.all<T>();
    return Array.isArray(res.results) ? res.results : [];
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const bound = params.length > 0 ? stmt.bind(...normalizeParams(params)) : stmt;
    const row = await bound.first<T>();
    return row ?? null;
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<ExecuteResult> {
    const stmt = this.db.prepare(sql);
    const bound = params.length > 0 ? stmt.bind(...normalizeParams(params)) : stmt;
    const res = await bound.run();
    return { changes: Number(res?.meta?.changes ?? 0) };
  }

  async batch(statements: readonly SqlStatement[]): Promise<void> {
    if (statements.length === 0) return;
    const prepared = statements.map((item) => {
      const stmt = this.db.prepare(item.sql);
      return item.params && item.params.length > 0
        ? stmt.bind(...normalizeParams(item.params))
        : stmt;
    });
    await this.db.batch(prepared);
  }
}
