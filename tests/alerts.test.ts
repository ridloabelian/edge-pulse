import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { evaluateOfflineNodes } from '../src/services/alerts.ts';
import { processIngest } from '../src/services/ingest.ts';
import { createNode } from '../src/services/nodes.ts';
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
