import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { deleteNode } from '../src/services/nodes.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv } from '../src/types.ts';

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

test('resource threshold alerts honor sustain_samples, 5% hysteresis, snapshot badges, disable reset, and deleteNode cleanup', async () => {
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
    ADMIN_PASSWORD: 'res-admin-pass',
    PUBLIC_DASHBOARD: 'true',
    CPU_ALERT_THRESHOLD: '85',
    RAM_ALERT_THRESHOLD: '90',
    DISK_ALERT_THRESHOLD: '80',
    ALERT_SUSTAIN_SAMPLES: '2',
    TELEGRAM_BOT_TOKEN: '777:tg-res',
    TELEGRAM_CHAT_ID: '-100222',
    ALERT_WEBHOOK_URL: 'https://hooks.example.com/res',
  };

  const app = createApp({ storage, env, fetchFn: mockFetch });
  const cookie = await loginCookie(app, 'res-admin-pass');

  const createRes = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'hot-vps', name: 'Hot VPS', region: 'SG' }),
    })
  );
  assert.equal(createRes.status, 201);
  const { token } = (await createRes.json()) as { token: string };

  const ingest = async (payload: Record<string, unknown>) => {
    const res = await app(
      new Request('https://edge.example.com/api/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ram_total_mb: 1000,
          ram_used_mb: 400,
          disk_total_gb: 100,
          disk_used_gb: 40,
          ...payload,
        }),
      })
    );
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 20));
  };

  // Breach #1 (sustain=2) must NOT alert yet
  await ingest({ cpu: 91 });
  assert.equal(dispatched.length, 0);

  // Breach #2 fires CPU high alert once (Telegram + Webhook = 2 dispatches)
  await ingest({ cpu: 92 });
  assert.equal(dispatched.length, 2);
  assert.match(String(dispatched[0]?.body.text), /HIGH CPU: Hot VPS \[SG\]/);
  assert.equal(dispatched[1]?.body.event, 'resource_high');

  // Breach #3 must NOT spam duplicate alert
  await ingest({ cpu: 95, ram_used_mb: 950 }); // RAM breach #1 (sustain=2)
  assert.equal(dispatched.length, 2);

  // Drop CPU to 82% (inside hysteresis band [80, 85)): stays firing, no recovery!
  // Meanwhile RAM breach #2 (94%) fires RAM high alert
  await ingest({ cpu: 82, ram_used_mb: 940 });
  assert.equal(dispatched.length, 4);
  assert.match(String(dispatched[2]?.body.text), /HIGH RAM: Hot VPS \[SG\]/);

  // Snapshot exposes both active alerts ('cpu', 'ram')
  const snapFiring = (await app(new Request('https://edge.example.com/api/v1/snapshot')).then((r) =>
    r.json()
  )) as { nodes: Array<{ id: string; active_alerts: string[] }> };
  assert.deepEqual(snapFiring.nodes[0]?.active_alerts.sort(), ['cpu', 'ram']);

  // Drop CPU below recovery cutoff (< 80%, i.e., 79%) -> fires resource_recovery for CPU
  await ingest({ cpu: 79, ram_used_mb: 940 });
  assert.equal(dispatched.length, 6);
  assert.match(String(dispatched[4]?.body.text), /NORMAL CPU: Hot VPS \[SG\]/);
  assert.equal(dispatched[5]?.body.event, 'resource_recovery');

  // Snapshot now shows only 'ram' firing
  const snapOnlyRam = (await app(new Request('https://edge.example.com/api/v1/snapshot')).then((r) =>
    r.json()
  )) as { nodes: Array<{ id: string; active_alerts: string[] }> };
  assert.deepEqual(snapOnlyRam.nodes[0]?.active_alerts, ['ram']);

  // Admin disables RAM threshold (= 0) -> clears active alert immediately in snapshot
  const disableRam = await app(
    new Request('https://edge.example.com/api/v1/admin/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ram_alert_threshold: 0 }),
    })
  );
  assert.equal(disableRam.status, 200);

  const snapCleared = (await app(new Request('https://edge.example.com/api/v1/snapshot')).then((r) =>
    r.json()
  )) as { nodes: Array<{ id: string; active_alerts: string[] }> };
  assert.deepEqual(snapCleared.nodes[0]?.active_alerts, []);

  // Trigger Disk alert (sustain=2) then verify deleteNode cleans up node_alert_states
  await ingest({ cpu: 20, disk_used_gb: 85 });
  await ingest({ cpu: 20, disk_used_gb: 88 });
  const beforeDel = await storage.query<{ node_id: string; metric: string }>(
    `SELECT node_id, metric FROM node_alert_states WHERE node_id = 'hot-vps'`
  );
  assert.ok(beforeDel.some((r) => r.metric === 'disk'));

  const deleted = await deleteNode(storage, 'hot-vps');
  assert.equal(deleted, true);
  const afterDel = await storage.query(
    `SELECT * FROM node_alert_states WHERE node_id = 'hot-vps'`
  );
  assert.equal(afterDel.length, 0);

  storage.close();
});
