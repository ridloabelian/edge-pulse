import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { evaluateOfflineNodes, sendAlertNotification } from '../src/services/alerts.ts';
import { processIngest } from '../src/services/ingest.ts';
import { createNode, getSiteSettings } from '../src/services/nodes.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv } from '../src/types.ts';

test('alerts trigger offline notification once, throttle piggyback checks, and notify on recovery', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  const dispatched: Array<{ url: string; body: Record<string, unknown> }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    dispatched.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const env: EdgePulseEnv = {
    ADMIN_PASSWORD: 'adm',
    CRON_SECRET: 'cron-sec',
    OFFLINE_THRESHOLD_SECONDS: '120',
    TELEGRAM_BOT_TOKEN: '12345:tg-token',
    TELEGRAM_CHAT_ID: '-100999',
    ALERT_WEBHOOK_URL: 'https://hooks.example.com/edge',
  };

  const t0 = 1_796_000_000_000;
  const { node, token } = await createNode(storage, { id: 'alert-node', name: 'Alert VPS', region: 'ID' }, t0);
  await processIngest(storage, node, { cpu: 22 }, undefined, t0);

  // Throttled check within 5s should run first time and find 0 offline
  const c1 = await evaluateOfflineNodes(storage, env, { force: false, now: t0 + 5_000, fetchFn: mockFetch });
  assert.equal(c1.checked, true);
  assert.equal(c1.offlineCount, 0);

  // Second non-forced check 20s later is skipped due to 60s throttle
  const c2 = await evaluateOfflineNodes(storage, env, { force: false, now: t0 + 25_000, fetchFn: mockFetch });
  assert.equal(c2.checked, false);
  assert.equal(c2.skipped, true);

  // Forced check after threshold (>120s) detects offline and dispatches Telegram + Webhook
  const c3 = await evaluateOfflineNodes(storage, env, { force: true, now: t0 + 180_000, fetchFn: mockFetch });
  assert.equal(c3.checked, true);
  assert.equal(c3.offlineCount, 1);
  assert.equal(c3.notified, 1);
  assert.equal(dispatched.length, 2);
  assert.ok(dispatched[0]?.url.includes('api.telegram.org/bot12345%3Atg-token/sendMessage'));
  assert.match(String(dispatched[0]?.body.text), /OFFLINE: Alert VPS \[ID\]/);
  assert.equal(dispatched[1]?.url, 'https://hooks.example.com/edge');
  assert.equal(dispatched[1]?.body.event, 'offline');

  // Repeating cron tick while still offline must NOT spam duplicate offline alerts
  const c4 = await evaluateOfflineNodes(storage, env, { force: true, now: t0 + 240_000, fetchFn: mockFetch });
  assert.equal(c4.offlineCount, 0);
  assert.equal(dispatched.length, 2);

  // Recovery ingest via HTTP app triggers recovery notifications
  const app = createApp({ storage, env, fetchFn: mockFetch });
  const recRes = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ cpu: 15 }),
    })
  );
  assert.equal(recRes.status, 200);
  // Allow any queued microtask promise to settle
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(dispatched.length, 4);
  assert.match(String(dispatched[2]?.body.text), /RECOVERED: Alert VPS \[ID\]/);
  assert.equal(dispatched[3]?.body.event, 'recovery');

  // Cron tick endpoint requires CRON_SECRET
  const unauthCron = await app(new Request('https://edge.example.com/api/v1/cron/tick'));
  assert.equal(unauthCron.status, 401);
  const authCron = await app(
    new Request('https://edge.example.com/api/v1/cron/tick', {
      headers: { Authorization: 'Bearer cron-sec' },
    })
  );
  assert.equal(authCron.status, 200);

  storage.close();
});

test('alert_webhook_url enforces SSRF validation on settings save and blocks redirects on dispatch', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  const env: EdgePulseEnv = { ADMIN_PASSWORD: 'webhook-admin-pass', PUBLIC_DASHBOARD: 'true' };
  const app = createApp({ storage, env });

  const loginRes = await app(
    new Request('https://edge.example.com/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'webhook-admin-pass' }),
    })
  );
  assert.equal(loginRes.status, 200);
  const cookie = (loginRes.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';

  const badUrls = [
    'http://127.0.0.1:8080/hook',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/hook',
    'ftp://hooks.example.com',
  ];
  for (const badUrl of badUrls) {
    const res = await app(
      new Request('https://edge.example.com/api/v1/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ alert_webhook_url: badUrl }),
      })
    );
    assert.equal(res.status, 400, `Expected 400 for ${badUrl}`);
  }

  const okSet = await app(
    new Request('https://edge.example.com/api/v1/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ alert_webhook_url: 'https://hooks.example.com/ok' }),
    })
  );
  assert.equal(okSet.status, 200);
  const okBody = (await okSet.json()) as { alert_webhook_url: string };
  assert.equal(okBody.alert_webhook_url, 'https://hooks.example.com/ok');

  const clearSet = await app(
    new Request('https://edge.example.com/api/v1/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ alert_webhook_url: '' }),
    })
  );
  assert.equal(clearSet.status, 200);
  const clearBody = (await clearSet.json()) as { alert_webhook_url: string };
  assert.equal(clearBody.alert_webhook_url, '');

  let fetchCalls = 0;
  const blockedFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response('ok', { status: 200 });
  };
  const freshStorage = new NodeSqliteStorageAdapter(':memory:');
  await freshStorage.init();
  const blockedSettings = await getSiteSettings(freshStorage, {
    ...env,
    ALERT_WEBHOOK_URL: 'http://127.0.0.1:9999/internal',
  });
  const blockedRes = await sendAlertNotification(
    blockedSettings,
    { type: 'test', ts: Date.now(), text: 'test' },
    blockedFetch
  );
  freshStorage.close();
  assert.equal(fetchCalls, 0);
  assert.equal(blockedRes.sent.length, 0);
  assert.ok(blockedRes.errors.some((e) => e.startsWith('webhook:blocked')));

  const redirectCalls: RequestRedirect[] = [];
  const redirectFetch: typeof fetch = async (_input, init) => {
    redirectCalls.push(init?.redirect ?? 'follow');
    return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } });
  };
  const validStorage = new NodeSqliteStorageAdapter(':memory:');
  await validStorage.init();
  const validSettings = await getSiteSettings(validStorage, {
    ...env,
    ALERT_WEBHOOK_URL: 'https://hooks.example.com/ok',
  });
  const redirectRes = await sendAlertNotification(
    validSettings,
    { type: 'test', ts: Date.now(), text: 'test' },
    redirectFetch
  );
  validStorage.close();
  assert.deepEqual(redirectCalls, ['manual']);
  assert.equal(redirectRes.sent.length, 0);
  assert.ok(redirectRes.errors.includes('webhook:redirect-302'));

  storage.close();
});
