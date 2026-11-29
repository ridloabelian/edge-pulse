export type SqlParam = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: readonly SqlParam[];
}

export interface ExecuteResult {
  changes: number;
}

export interface StorageAdapter {
  readonly kind: 'd1' | 'libsql' | 'node-sqlite';
  init(): Promise<void>;
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T | null>;
  execute(sql: string, params?: readonly SqlParam[]): Promise<ExecuteResult>;
  batch(statements: readonly SqlStatement[]): Promise<void>;
}
