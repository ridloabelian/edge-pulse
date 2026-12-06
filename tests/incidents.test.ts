import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { evaluateOfflineNodes } from '../src/services/alerts.ts';
import { processIngest } from '../src/services/ingest.ts';
import { createNode } from '../src/services/nodes.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, PublicAlertEventView, RateLimitBindingLike } from '../src/types.ts';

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

test('alert_events persist without notification channels, honor privacy & cleanup, and enforce READ_LIMIT', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  let allowRead = true;
  const readKeys: string[] = [];
  const readLimiter: RateLimitBindingLike = {
    async limit({ key }) {
      readKeys.push(key);
      return { success: allowRead };
    },
  };

  let monitorFail = false;
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes('public.example.com') || url.includes('private.example.com')) {
      return monitorFail
        ? new Response('down', { status: 503 })
        : new Response('ok', { status: 200 });
    }
    return new Response('ok', { status: 200 });
  };

  const env: EdgePulseEnv = {
    ADMIN_PASSWORD: 'inc-admin-pass',
    CRON_SECRET: 'inc-cron-sec',
    PUBLIC_DASHBOARD: 'true',
    OFFLINE_THRESHOLD_SECONDS: '120',
    CPU_ALERT_THRESHOLD: '85',
    ALERT_SUSTAIN_SAMPLES: '1',
    READ_LIMIT: readLimiter,
  };
  const app = createApp({ storage, env, fetchFn: mockFetch });
  const cookie = await loginCookie(app, 'inc-admin-pass');

  // Create a public node and a private node
  const pubNode = await createNode(storage, { id: 'pub-node', name: 'Public Node', is_public: true });
  const privNode = await createNode(storage, {
    id: 'priv-node',
    name: 'Private Node',
    is_public: false,
  });

  // Ingest offline -> recovery on pub-node, plus CPU high -> CPU normal
  const t0 = Date.now() - 300_000;
  await processIngest(storage, pubNode.node, { cpu: 20 }, undefined, t0);
  await processIngest(storage, privNode.node, { cpu: 92 }, undefined, t0);

  // Trigger offline check on both nodes
  const offRes = await evaluateOfflineNodes(storage, env, {
    force: true,
    now: t0 + 200_000,
    fetchFn: mockFetch,
  });
  assert.equal(offRes.offlineCount, 2);

  // Recover pub-node via HTTP ingest, then trigger CPU high and recovery
  const recPub = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pubNode.token}` },
      body: JSON.stringify({ cpu: 91, ram_total_mb: 1000, ram_used_mb: 200 }),
    })
  );
  assert.equal(recPub.status, 200);
  await new Promise((r) => setTimeout(r, 20));

  // Public resource recovery
  await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pubNode.token}` },
      body: JSON.stringify({ cpu: 50, ram_total_mb: 1000, ram_used_mb: 200 }),
    })
  );
  await new Promise((r) => setTimeout(r, 20));

  // Create public & private HTTP monitors, fail both, then recover
  for (const spec of [
    { id: 'pub-mon', name: 'Public Mon', url: 'https://public.example.com/h', is_public: true },
    { id: 'priv-mon', name: 'Private Mon', url: 'https://private.example.com/h', is_public: false },
  ]) {
    const res = await app(
      new Request('https://edge.example.com/api/v1/admin/monitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(spec),
      })
    );
    assert.equal(res.status, 201);
  }

  monitorFail = true;
  await app(
    new Request('https://edge.example.com/api/v1/cron/tick?force_monitors=1', {
      headers: { Authorization: 'Bearer inc-cron-sec' },
    })
  );
  monitorFail = false;
  await app(
    new Request('https://edge.example.com/api/v1/cron/tick?force_monitors=1', {
      headers: { Authorization: 'Bearer inc-cron-sec' },
    })
  );

  // Public /api/v1/incidents excludes private node & private monitor events
  const pubIncRes = await app(
    new Request('https://edge.example.com/api/v1/incidents?limit=50', {
      headers: { 'CF-Connecting-IP': '198.51.100.11' },
    })
  );
  assert.equal(pubIncRes.status, 200);
  const pubInc = (await pubIncRes.json()) as { incidents: PublicAlertEventView[] };
  assert.ok(pubInc.incidents.some((e) => e.target_id === 'pub-node' && e.event_type === 'offline'));
  assert.ok(pubInc.incidents.some((e) => e.target_id === 'pub-node' && e.event_type === 'recovery'));
  assert.ok(pubInc.incidents.some((e) => e.target_id === 'pub-node' && e.event_type === 'resource_high'));
  assert.ok(pubInc.incidents.some((e) => e.target_id === 'pub-node' && e.event_type === 'resource_recovery'));
  assert.ok(pubInc.incidents.some((e) => e.target_id === 'pub-mon' && e.event_type === 'monitor_down'));
  assert.ok(pubInc.incidents.some((e) => e.target_id === 'pub-mon' && e.event_type === 'monitor_recovery'));
  assert.equal(
    pubInc.incidents.some((e) => e.target_id === 'priv-node' || e.target_id === 'priv-mon'),
    false
  );

  // Admin sees all including private node & private monitor
  const admIncRes = await app(
    new Request('https://edge.example.com/api/v1/incidents?limit=50', {
      headers: { Cookie: cookie },
    })
  );
  assert.equal(admIncRes.status, 200);
  const admInc = (await admIncRes.json()) as { incidents: PublicAlertEventView[] };
  assert.ok(admInc.incidents.some((e) => e.target_id === 'priv-node'));
  assert.ok(admInc.incidents.some((e) => e.target_id === 'priv-mon'));

  // Snapshot also exposes public vs admin incidents
  const snapPub = (await app(new Request('https://edge.example.com/api/v1/snapshot')).then((r) =>
    r.json()
  )) as { incidents: PublicAlertEventView[] };
  assert.ok(snapPub.incidents.length > 0);
  assert.equal(
    snapPub.incidents.some((e) => e.target_id === 'priv-node' || e.target_id === 'priv-mon'),
    false
  );

  // Query filter by kind + target_id works
  const filteredRes = await app(
    new Request('https://edge.example.com/api/v1/incidents?kind=monitor&target_id=pub-mon&limit=5')
  );
  assert.equal(filteredRes.status, 200);
  const filtered = (await filteredRes.json()) as { incidents: PublicAlertEventView[] };
  assert.equal(filtered.incidents.length, 2);
  assert.ok(filtered.incidents.every((e) => e.target_kind === 'monitor' && e.target_id === 'pub-mon'));

  // PATCH toggling is_public: false hides historical events from public viewers
  const hideNodeRes = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes/pub-node', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ is_public: false }),
    })
  );
  assert.equal(hideNodeRes.status, 200);

  const afterHideRes = await app(new Request('https://edge.example.com/api/v1/incidents'));
  const afterHide = (await afterHideRes.json()) as { incidents: PublicAlertEventView[] };
  assert.equal(
    afterHide.incidents.some((e) => e.target_id === 'pub-node'),
    false
  );

  // DELETE node & monitor cleans up alert_events
  await app(
    new Request('https://edge.example.com/api/v1/admin/nodes/pub-node', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
  );
  await app(
    new Request('https://edge.example.com/api/v1/admin/monitors/pub-mon', {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
  );
  const remaining = await storage.query<{ target_id: string }>(
    `SELECT target_id FROM alert_events WHERE target_id IN ('pub-node', 'pub-mon')`
  );
  assert.equal(remaining.length, 0);

  // READ_LIMIT enforces 429 on /api/v1/incidents
  allowRead = false;
  const limited = await app(
    new Request('https://edge.example.com/api/v1/incidents', {
      headers: { 'CF-Connecting-IP': '198.51.100.11' },
    })
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.ok(readKeys.includes('incidents:198.51.100.11'));

  storage.close();
});
