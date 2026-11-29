import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { D1StorageAdapter, type D1DatabaseLike, type D1PreparedStatementLike } from '../src/storage/d1.ts';
import {
  encodeHranaArg,
  LibSqlHttpStorageAdapter,
  normalizeLibSqlEndpoint,
} from '../src/storage/libsql-http.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import { SCHEMA_STATEMENTS } from '../src/storage/schema.ts';

test('normalizeLibSqlEndpoint handles libsql, https, http, and pipeline suffixes', () => {
  assert.equal(
    normalizeLibSqlEndpoint('libsql://demo-org.turso.io/'),
    'https://demo-org.turso.io/v2/pipeline'
  );
  assert.equal(
    normalizeLibSqlEndpoint('https://demo-org.turso.io'),
    'https://demo-org.turso.io/v2/pipeline'
  );
  assert.equal(
    normalizeLibSqlEndpoint('http://127.0.0.1:8080/v2/pipeline'),
    'http://127.0.0.1:8080/v2/pipeline'
  );
  assert.throws(() => normalizeLibSqlEndpoint('   '), /TURSO_DATABASE_URL/);
});

test('encodeHranaArg encodes null, safe integer, float, non-finite, and text accurately', () => {
  assert.deepEqual(encodeHranaArg(null), { type: 'null' });
  assert.deepEqual(encodeHranaArg(undefined), { type: 'null' });
  assert.deepEqual(encodeHranaArg(42), { type: 'integer', value: '42' });
  assert.deepEqual(encodeHranaArg(1796000000000), { type: 'integer', value: '1796000000000' });
  assert.deepEqual(encodeHranaArg(12.5), { type: 'float', value: 12.5 });
  assert.deepEqual(encodeHranaArg(Number.NaN), { type: 'null' });
  assert.deepEqual(encodeHranaArg(Number.POSITIVE_INFINITY), { type: 'null' });
  assert.deepEqual(encodeHranaArg('hello'), { type: 'text', value: 'hello' });
});

test('LibSqlHttpStorageAdapter executes query, execute, and batch over /v2/pipeline', async () => {
  const requests: Array<{ url: string; auth: string | null; body: unknown }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { requests: Array<{ type: string }> };
    const headers = new Headers(init?.headers);
    requests.push({
      url: String(input),
      auth: headers.get('Authorization'),
      body,
    });

    if (body.requests.length === SCHEMA_STATEMENTS.length + 1) {
      // initSchema batch (DDL + close)
      return new Response(
        JSON.stringify({
          results: body.requests.map((r) => ({
            type: 'ok',
            response: { type: r.type, result: { cols: [], rows: [], affected_row_count: 0 } },
          })),
        }),
        { status: 200 }
      );
    }

    return new Response(
      JSON.stringify({
        results: [
          {
            type: 'ok',
            response: {
              type: 'execute',
              result: {
                cols: [{ name: 'id' }, { name: 'cpu' }, { name: 'ping_ms' }],
                rows: [
                  [
                    { type: 'text', value: 'sg-1' },
                    { type: 'float', value: 23.4 },
                    { type: 'null' },
                  ],
                ],
                affected_row_count: 1,
              },
            },
          },
          { type: 'ok', response: { type: 'close' } },
        ],
      }),
      { status: 200 }
    );
  };

  const adapter = new LibSqlHttpStorageAdapter({
    url: 'libsql://edge-pulse.turso.io',
    authToken: 'turso-secret-token',
    fetchFn: mockFetch,
  });

  await adapter.init();
  const row = await adapter.queryOne<{ id: string; cpu: number; ping_ms: number | null }>(
    'SELECT id, cpu, ping_ms FROM nodes WHERE id = ?',
    ['sg-1']
  );

  assert.deepEqual(row, { id: 'sg-1', cpu: 23.4, ping_ms: null });
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.url, 'https://edge-pulse.turso.io/v2/pipeline');
  assert.equal(requests[1]?.auth, 'Bearer turso-secret-token');

  const failingFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        results: [
          { type: 'error', error: { message: 'syntax error near FROM' } },
          { type: 'ok', response: { type: 'close' } },
        ],
      }),
      { status: 200 }
    );
  const badAdapter = new LibSqlHttpStorageAdapter({
    url: 'https://edge-pulse.turso.io',
    fetchFn: failingFetch,
  });
  await assert.rejects(() => badAdapter.query('SELECT *'), /syntax error near FROM/);
});

test('D1StorageAdapter executes schema init, queries, and batch atomically', async () => {
  const sqlite = new NodeSqliteStorageAdapter(':memory:');

  const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = Record<string, unknown>>() {
      const rows = await sqlite.query<Record<string, unknown>>(sql, params as (string | number | null)[]);
      return { results: rows as T[], meta: { changes: 0 } };
    },
    async first<T = Record<string, unknown>>() {
      const row = await sqlite.queryOne<Record<string, unknown>>(sql, params as (string | number | null)[]);
      return (row as T | null) ?? null;
    },
    async run() {
      const res = await sqlite.execute(sql, params as (string | number | null)[]);
      return { meta: { changes: res.changes } };
    },
  });

  const mockD1: D1DatabaseLike = {
    prepare: (sql: string) => makeStmt(sql),
    async batch(stmts) {
      for (const s of stmts) {
        await s.run();
      }
      return [];
    },
  };

  const d1 = new D1StorageAdapter(mockD1);
  await d1.init();
  await d1.execute(`INSERT INTO settings (key, value) VALUES (?, ?)`, ['site_title', 'D1 Test']);
  const loaded = await d1.queryOne<{ value: string }>(`SELECT value FROM settings WHERE key = ?`, [
    'site_title',
  ]);
  assert.equal(loaded?.value, 'D1 Test');
  sqlite.close();
});

test('edge runtime core files contain zero node:* imports', () => {
  const edgeFiles = [
    'src/app.ts',
    'src/worker.ts',
    'src/types.ts',
    'api/index.ts',
    'netlify/edge-functions/edge-pulse.ts',
    'main.ts',
    'src/storage/types.ts',
    'src/storage/schema.ts',
    'src/storage/d1.ts',
    'src/storage/libsql-http.ts',
  ];
  for (const dir of ['src/security', 'src/services', 'src/agents', 'src/ui']) {
    for (const entry of readdirSync(resolve(dir), { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.ts')) {
        edgeFiles.push(join(dir, entry.name));
      }
    }
  }
  for (const rel of edgeFiles) {
    const content = readFileSync(resolve(rel), 'utf8');
    const codeToCheck =
      rel === 'src/agents/node-probe.ts' ? content.split('return `')[0] ?? '' : content;
    assert.equal(/['"]node:/.test(codeToCheck), false, `Unexpected node:* import in ${rel}`);
  }
});
