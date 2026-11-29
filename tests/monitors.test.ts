import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { validateMonitorUrl } from '../src/security/ssrf.ts';
import {
  createMonitor,
  getMonitorHistory,
  MONITOR_HOURLY_RETENTION_MS,
  MONITOR_RAW_RETENTION_MS,
  probeHttpMonitor,
  recordMonitorCheck,
} from '../src/services/monitors.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, MonitorRecord } from '../src/types.ts';

async function loginCookie(app: ReturnType<typeof createApp>, password: string): Promise<string> {
  const res = await app(
    new Request('https://edge.example.com/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
  );
  assert.equal(res.status, 200);
  return (res.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
}

test('validateMonitorUrl rejects private, loopback, metadata, credential, and non-HTTP URLs', () => {
  const rejected = [
    'http://127.0.0.1',
    'http://localhost:8787',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1',
    'http://172.16.0.1',
    'http://192.168.1.1',
    'http://100.64.0.1',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://user:pass@example.com',
    'ftp://example.com',
    'http://metadata.google.internal',
    'http://2130706433/',
  ];
  for (const url of rejected) {
    const res = validateMonitorUrl(url);
    assert.equal(res.ok, false, `Expected rejection for ${url}`);
  }

  const accepted = ['https://api.example.com/health', 'http://1.1.1.1'];
  for (const url of accepted) {
    const res = validateMonitorUrl(url);
    assert.equal(res.ok, true, `Expected acceptance for ${url}`);
  }
});

test('probeHttpMonitor blocks SSRF redirects without fetching internal target', async () => {
  const fetchedUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    fetchedUrls.push(url);
    if (url === 'https://example.com/start') {
      return new Response(null, {
        status: 302,
        headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
      });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };

  const outcome = await probeHttpMonitor(
    {
      url: 'https://example.com/start',
      method: 'GET',
      expected_status: 200,
      keyword: '',
      timeout_ms: 3000,
    },
    mockFetch
  );

  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /Blocked redirect target/);
  assert.deepEqual(fetchedUrls, ['https://example.com/start']);
});

test('probeHttpMonitor verifies keyword, 2xx status code, and timeout handling', async () => {
  const okFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ status: 'healthy', ok: true }), { status: 201 });

  const any2xx = await probeHttpMonitor(
    {
      url: 'https://api.example.com/health',
      method: 'GET',
      expected_status: 0,
      keyword: '"healthy"',
      timeout_ms: 2000,
    },
    okFetch
  );
  assert.equal(any2xx.ok, true);
  assert.equal(any2xx.status_code, 201);

  const exact200Fail = await probeHttpMonitor(
    {
      url: 'https://api.example.com/health',
      method: 'GET',
      expected_status: 200,
      keyword: '"healthy"',
      timeout_ms: 2000,
    },
    okFetch
  );
  assert.equal(exact200Fail.ok, false);
  assert.match(exact200Fail.error, /HTTP 201/);

  const missingKw = await probeHttpMonitor(
    {
      url: 'https://api.example.com/health',
      method: 'GET',
      expected_status: 0,
      keyword: 'MISSING_NEEDLE',
      timeout_ms: 2000,
    },
    okFetch
  );
  assert.equal(missingKw.ok, false);
  assert.equal(missingKw.error, 'Keyword not found');

  const slowFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  const timedOut = await probeHttpMonitor(
    {
      url: 'https://api.example.com/slow',
      method: 'GET',
      expected_status: 200,
      keyword: '',
      timeout_ms: 1000,
    },
    slowFetch
  );
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.error, /Timeout/);
});

test('HTTP monitor CRUD, alerts, fail_threshold, privacy redaction, ETag, and cron tick', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  let targetMode: 'up' | 'down' = 'up';
  const dispatched: Array<{ url: string; body: Record<string, unknown> }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('api.telegram.org') || url.includes('hooks.example.com')) {
      dispatched.push({
        url,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url === 'https://public.example.com/health') {
      return targetMode === 'up'
        ? new Response('service-ok', { status: 200 })
        : new Response('bad-gateway', { status: 502 });
    }
    return new Response('ok', { status: 200 });
  };

  const env: EdgePulseEnv = {
    ADMIN_PASSWORD: 'mon-admin-pass',
    CRON_SECRET: 'mon-cron-sec',
    PUBLIC_DASHBOARD: 'true',
    TELEGRAM_BOT_TOKEN: '999:tg-mon',
    TELEGRAM_CHAT_ID: '-100111',
    ALERT_WEBHOOK_URL: 'https://hooks.example.com/mon',
  };
  const app = createApp({ storage, env, fetchFn: mockFetch });
  const cookie = await loginCookie(app, 'mon-admin-pass');

  // SSRF blocked on create
  const ssrfRes = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Internal', url: 'http://127.0.0.1:8080/health' }),
    })
  );
  assert.equal(ssrfRes.status, 400);

  // Create public monitor (keyword + fail_threshold=2) and private monitor
  const createPub = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'pub-api',
        name: 'Public API',
        url: 'https://public.example.com/health',
        method: 'HEAD', // forced to GET because keyword is set
        keyword: 'service-ok',
        fail_threshold: 2,
        is_public: true,
      }),
    })
  );
  assert.equal(createPub.status, 201);
  const pubCreated = (await createPub.json()) as { monitor: { method: string; keyword: string } };
  assert.equal(pubCreated.monitor.method, 'GET');
  assert.equal(pubCreated.monitor.keyword, 'service-ok');

  const createPriv = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        id: 'priv-api',
        name: 'Private API',
        url: 'https://private.example.com/admin',
        is_public: false,
      }),
    })
  );
  assert.equal(createPriv.status, 201);

  // Public snapshot hides private monitor and redacts keyword while showing has_keyword=true
  const snap1 = await app(new Request('https://edge.example.com/api/v1/snapshot'));
  assert.equal(snap1.status, 200);
  const etag1 = snap1.headers.get('ETag') ?? '';
  assert.ok(etag1);
  const snap1Json = (await snap1.json()) as {
    monitor_summary: { total: number; pending: number };
    monitors: Array<{ id: string; has_keyword: boolean; keyword?: string }>;
  };
  assert.equal(snap1Json.monitor_summary.total, 1);
  assert.equal(snap1Json.monitors[0]?.id, 'pub-api');
  assert.equal(snap1Json.monitors[0]?.has_keyword, true);
  assert.equal(snap1Json.monitors[0]?.keyword, undefined);

  // Public history on private monitor returns 404; admin gets 200
  const privHistPub = await app(
    new Request('https://edge.example.com/api/v1/monitors/priv-api/history?range=24h')
  );
  assert.equal(privHistPub.status, 404);
  const privHistAdm = await app(
    new Request('https://edge.example.com/api/v1/monitors/priv-api/history?range=24h', {
      headers: { Cookie: cookie },
    })
  );
  assert.equal(privHistAdm.status, 200);

  // Unchanged snapshot returns 304
  const notMod = await app(
    new Request('https://edge.example.com/api/v1/snapshot', {
      headers: { 'If-None-Match': etag1 },
    })
  );
  assert.equal(notMod.status, 304);

  // On-demand check succeeds and invalidates ETag
  const checkUp = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors/pub-api/check', {
      method: 'POST',
      headers: { Cookie: cookie },
    })
  );
  assert.equal(checkUp.status, 200);
  const checkUpJson = (await checkUp.json()) as {
    monitor: { status: string; uptime_recent_pct: number };
    check: { ok: boolean; status_code: number };
  };
  assert.equal(checkUpJson.check.ok, true);
  assert.equal(checkUpJson.monitor.status, 'up');

  const snap2 = await app(
    new Request('https://edge.example.com/api/v1/snapshot', {
      headers: { 'If-None-Match': etag1 },
    })
  );
  assert.equal(snap2.status, 200);

  // Failure #1 with fail_threshold=2 must NOT trigger alert yet
  targetMode = 'down';
  await app(
    new Request('https://edge.example.com/api/v1/admin/monitors/pub-api/check', {
      method: 'POST',
      headers: { Cookie: cookie },
    })
  );
  assert.equal(dispatched.length, 0);

  // Failure #2 via cron tick (force_monitors=1) triggers monitor_down alerts
  const cronDown = await app(
    new Request('https://edge.example.com/api/v1/cron/tick?force_monitors=1', {
      headers: { Authorization: 'Bearer mon-cron-sec' },
    })
  );
  assert.equal(cronDown.status, 200);
  assert.equal(dispatched.length, 2);
  assert.match(String(dispatched[0]?.body.text), /MONITOR DOWN: Public API/);
  assert.equal(dispatched[1]?.body.event, 'monitor_down');

  // Recovery via cron tick dispatches monitor_recovery
  targetMode = 'up';
  await app(
    new Request('https://edge.example.com/api/v1/cron/tick?force_monitors=1', {
      headers: { Authorization: 'Bearer mon-cron-sec' },
    })
  );
  assert.equal(dispatched.length, 4);
  assert.match(String(dispatched[2]?.body.text), /MONITOR UP: Public API/);
  assert.equal(dispatched[3]?.body.event, 'monitor_recovery');

  // PATCH & DELETE monitor
  const patchRes = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors/priv-api', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Private API v2', enabled: false }),
    })
  );
  assert.equal(patchRes.status, 200);
  const patchJson = (await patchRes.json()) as { monitor: { name: string; enabled: boolean } };
  assert.equal(patchJson.monitor.name, 'Private API v2');
  assert.equal(patchJson.monitor.enabled, false);

  const delRes = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors/priv-api', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
  );
  assert.equal(delRes.status, 200);

  storage.close();
});

test('monitor hourly rollup preserves latency_max_ms across NULL timeouts and prunes expired rows', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();
  const env: EdgePulseEnv = { ADMIN_PASSWORD: 'adm', PUBLIC_DASHBOARD: 'true' };

  const hourMs = 3_600_000;
  const baseHour = 1_796_000_400_000 - (1_796_000_400_000 % hourMs);
  let mon = await createMonitor(
    storage,
    { id: 'rollup-mon', name: 'Rollup Mon', url: 'https://example.com/ok' },
    baseHour - 400 * 86_400_000
  );

  // Seed expired raw (>48h) and hourly (>365d) rows
  const expiredRaw = baseHour - MONITOR_RAW_RETENTION_MS - 10_000;
  const expiredHourly = baseHour - MONITOR_HOURLY_RETENTION_MS - hourMs;
  await storage.batch([
    {
      sql: `INSERT INTO monitor_checks (monitor_id, ts, ok, status_code, latency_ms, error) VALUES (?, ?, 1, 200, 10, '')`,
      params: [mon.id, expiredRaw],
    },
    {
      sql: `INSERT INTO monitor_hourly (monitor_id, bucket_ts, checks, ok_checks, latency_avg_ms, latency_max_ms) VALUES (?, ?, 1, 1, 10, 10)`,
      params: [mon.id, expiredHourly],
    },
  ]);

  // Mix valid numeric latency, NULL timeout latency, then higher numeric latency in the same hour
  const outcomes = [
    { ok: true, status_code: 200, latency_ms: 40, error: '' },
    { ok: false, status_code: null, latency_ms: null, error: 'Timeout (8000ms)' },
    { ok: true, status_code: 200, latency_ms: 120, error: '' },
    { ok: false, status_code: null, latency_ms: null, error: 'Timeout (8000ms)' },
  ];

  for (let i = 0; i < outcomes.length; i += 1) {
    const ts = baseHour + i * 60_000;
    await recordMonitorCheck(storage, 'Edge Pulse', mon, outcomes[i]!, ts);
    const reloaded = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
      `SELECT * FROM monitors WHERE id = ?`,
      [mon.id]
    );
    assert.ok(reloaded);
    mon = reloaded;
  }

  const hourly = await storage.queryOne<{
    checks: number;
    ok_checks: number;
    latency_avg_ms: number | null;
    latency_max_ms: number | null;
  }>(`SELECT * FROM monitor_hourly WHERE monitor_id = ? AND bucket_ts = ?`, [mon.id, baseHour]);
  assert.ok(hourly);
  assert.equal(hourly.checks, 4);
  assert.equal(hourly.ok_checks, 2);
  assert.equal(hourly.latency_max_ms, 120);
  assert.ok(hourly.latency_avg_ms !== null && hourly.latency_avg_ms > 0);

  // Expired rows pruned on transition into baseHour
  const oldRaw = await storage.queryOne(
    `SELECT ts FROM monitor_checks WHERE monitor_id = ? AND ts = ?`,
    [mon.id, expiredRaw]
  );
  const oldHourly = await storage.queryOne(
    `SELECT bucket_ts FROM monitor_hourly WHERE monitor_id = ? AND bucket_ts = ?`,
    [mon.id, expiredHourly]
  );
  assert.equal(oldRaw, null);
  assert.equal(oldHourly, null);

  // History endpoints return exact uptime %
  const h24 = await getMonitorHistory(storage, env, mon.id, '24h', {
    isAdmin: false,
    now: baseHour + 10 * 60_000,
  });
  assert.equal(h24.resolution, 'raw');
  assert.equal(h24.uptime_pct, 50);

  const h30d = await getMonitorHistory(storage, env, mon.id, '30d', {
    isAdmin: false,
    now: baseHour + 10 * 60_000,
  });
  assert.equal(h30d.resolution, 'hourly');
  assert.equal(h30d.uptime_pct, 50);
  assert.equal(h30d.points?.[0]?.latency_max_ms, 120);

  storage.close();
});
