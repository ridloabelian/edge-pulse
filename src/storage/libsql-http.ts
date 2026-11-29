import { initSchema } from './schema.ts';
import type { ExecuteResult, SqlParam, SqlStatement, StorageAdapter } from './types.ts';

type HranaArg =
  | { type: 'null' }
  | { type: 'integer'; value: string }
  | { type: 'float'; value: number }
  | { type: 'text'; value: string };

interface HranaCell {
  type: 'null' | 'integer' | 'float' | 'text' | 'blob';
  value?: string | number;
  base64?: string;
}

interface HranaExecuteResult {
  cols: Array<{ name: string }>;
  rows: HranaCell[][];
  affected_row_count?: number;
}

interface HranaPipelineResponseItem {
  type: 'ok' | 'error';
  response?: {
    type: string;
    result?: HranaExecuteResult;
  };
  error?: {
    message?: string;
    code?: string;
  };
}

export interface LibSqlHttpOptions {
  url: string;
  authToken?: string;
  fetchFn?: typeof fetch;
}

export function normalizeLibSqlEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('TURSO_DATABASE_URL is empty');
  }
  const httpBase = trimmed.startsWith('libsql://')
    ? `https://${trimmed.slice('libsql://'.length)}`
    : trimmed;
  if (httpBase.endsWith('/v2/pipeline')) {
    return httpBase;
  }
  return `${httpBase}/v2/pipeline`;
}

export function encodeHranaArg(value: SqlParam | undefined): HranaArg {
  if (value === null || value === undefined) {
    return { type: 'null' };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return { type: 'null' };
    }
    if (Number.isSafeInteger(value)) {
      return { type: 'integer', value: String(value) };
    }
    return { type: 'float', value };
  }
  return { type: 'text', value: String(value) };
}

function decodeHranaCell(cell: HranaCell | undefined): unknown {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer' || cell.type === 'float') {
    return Number(cell.value);
  }
  if (cell.type === 'text') {
    return String(cell.value ?? '');
  }
  return cell.base64 ?? null;
}

function decodeHranaRows<T>(result?: HranaExecuteResult): T[] {
  if (!result || !Array.isArray(result.rows) || !Array.isArray(result.cols)) {
    return [];
  }
  return result.rows.map((row) => {
    const record: Record<string, unknown> = {};
    for (let i = 0; i < result.cols.length; i += 1) {
      const col = result.cols[i];
      if (!col) continue;
      record[col.name] = decodeHranaCell(row[i]);
    }
    return record as T;
  });
}

export class LibSqlHttpStorageAdapter implements StorageAdapter {
  readonly kind = 'libsql' as const;
  private initialized = false;
  private readonly endpoint: string;
  private readonly authToken: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: LibSqlHttpOptions) {
    this.endpoint = normalizeLibSqlEndpoint(options.url);
    this.authToken = (options.authToken ?? '').trim();
    this.fetchFn = options.fetchFn ?? fetch;
  }

  private async runPipeline(statements: readonly SqlStatement[]): Promise<HranaExecuteResult[]> {
    if (statements.length === 0) return [];

    const requests: Array<Record<string, unknown>> = statements.map((stmt) => ({
      type: 'execute',
      stmt: {
        sql: stmt.sql,
        args: (stmt.params ?? []).map((p) => encodeHranaArg(p)),
      },
    }));
    requests.push({ type: 'close' });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    const res = await this.fetchFn(this.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ requests }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`libSQL HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    const payload = (await res.json()) as { results?: HranaPipelineResponseItem[] };
    const items = Array.isArray(payload.results) ? payload.results : [];
    const results: HranaExecuteResult[] = [];

    for (let i = 0; i < statements.length; i += 1) {
      const item = items[i];
      if (!item) {
        throw new Error(`libSQL pipeline missing result at index ${i}`);
      }
      if (item.type === 'error') {
        throw new Error(`libSQL query failed: ${item.error?.message ?? 'unknown error'}`);
      }
      results.push(
        item.response?.result ?? { cols: [], rows: [], affected_row_count: 0 }
      );
    }

    return results;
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
    const [res] = await this.runPipeline([{ sql, params }]);
    return decodeHranaRows<T>(res);
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params: readonly SqlParam[] = []
  ): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<ExecuteResult> {
    const [res] = await this.runPipeline([{ sql, params }]);
    return { changes: Number(res?.affected_row_count ?? 0) };
  }

  async batch(statements: readonly SqlStatement[]): Promise<void> {
    await this.runPipeline(statements);
  }
}
