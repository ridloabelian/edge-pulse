import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { processIngest } from '../src/services/ingest.ts';
import { createMonitor, recordMonitorCheck } from '../src/services/monitors.ts';
import { createNode, saveSiteSettings } from '../src/services/nodes.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, RateLimitBindingLike } from '../src/types.ts';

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

test('SVG status badge endpoints render fleet/node/monitor states, escape XML, enforce privacy & READ_LIMIT', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  let allowRead = true;
  const keys: string[] = [];
  const readLimiter: RateLimitBindingLike = {
    async limit({ key }) {
      keys.push(key);
      return { success: allowRead };
    },
  };

  const env: EdgePulseEnv = {
    ADMIN_PASSWORD: 'badge-admin-pass',
    PUBLIC_DASHBOARD: 'true',
    CPU_ALERT_THRESHOLD: '85',
    ALERT_SUSTAIN_SAMPLES: '1',
    READ_LIMIT: readLimiter,
  };
  const app = createApp({ storage, env });
  const cookie = await loginCookie(app, 'badge-admin-pass');

  // Empty fleet renders gray "no targets" badge
  const emptyFleet = await app(new Request('https://edge.example.com/api/v1/badges/fleet.svg'));
  assert.equal(emptyFleet.status, 200);
  assert.match(emptyFleet.headers.get('Content-Type') ?? '', /^image\/svg\+xml/i);
  const emptySvg = await emptyFleet.text();
  assert.ok(emptySvg.includes('<svg'));
  assert.ok(emptySvg.includes('no targets'));
  assert.ok(emptySvg.includes('#64748b'));

  // Create public & private nodes + monitors
  const pubNode = await createNode(storage, { id: 'edge-sg', name: 'SG Edge', is_public: true });
  const privNode = await createNode(storage, {
    id: 'edge-priv',
    name: 'Private Edge',
    is_public: false,
  });
  const pubMon = await createMonitor(storage, {
    id: 'api-ok',
    name: 'API OK',
    url: 'https://example.com/health',
    is_public: true,
  });
  const privMon = await createMonitor(storage, {
    id: 'api-priv',
    name: 'Private API',
    url: 'https://example.com/internal',
    is_public: false,
  });

  // Pending node & monitor show amber
  const pendingNodeSvg = await app(
    new Request('https://edge.example.com/api/v1/badges/node/edge-sg.svg')
  ).then((r) => r.text());
  assert.ok(pendingNodeSvg.includes('pending'));
  assert.ok(pendingNodeSvg.includes('#f59e0b'));

  // Online healthy node -> green
  const ingestOk = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pubNode.token}` },
      body: JSON.stringify({ cpu: 23.4, ram_total_mb: 1024, ram_used_mb: 256 }),
    })
  );
  assert.equal(ingestOk.status, 200);

  const onlineNodeSvg = await app(
    new Request('https://edge.example.com/api/v1/badges/node/edge-sg.svg')
  ).then((r) => r.text());
  assert.ok(onlineNodeSvg.includes('online · 23.4%'));
  assert.ok(onlineNodeSvg.includes('#22c55e'));

  // Monitor UP -> green
  await recordMonitorCheck(
    storage,
    'Edge Pulse',
    pubMon,
    { ok: true, status_code: 200, latency_ms: 42, error: '' },
    Date.now()
  );
  const upMonSvg = await app(
    new Request('https://edge.example.com/api/v1/badges/monitor/api-ok.svg')
  ).then((r) => r.text());
  assert.ok(upMonSvg.includes('up · 100%'));
  assert.ok(upMonSvg.includes('#22c55e'));

  // Fleet badge reflects 1/1 nodes · 1/1 up -> green
  const healthyFleetSvg = await app(
    new Request('https://edge.example.com/api/v1/badges/fleet.svg')
  ).then((r) => r.text());
  assert.ok(healthyFleetSvg.includes('1/1 nodes · 1/1 up'));
  assert.ok(healthyFleetSvg.includes('#22c55e'));

  // XML escaping on custom ?label=
  const xssRes = await app(
    new Request(
      'https://edge.example.com/api/v1/badges/fleet.svg?label=%3Cscript%3Ealert(1)%3C%2Fscript%3E'
    )
  );
  const xssSvg = await xssRes.text();
  assert.equal(xssSvg.includes('<script>'), false);
  assert.ok(xssSvg.includes('&lt;script&gt;'));

  // Resource alert firing turns online node badge amber
  await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pubNode.token}` },
      body: JSON.stringify({ cpu: 93, ram_total_mb: 1024, ram_used_mb: 256 }),
    })
  );
  const alertNodeSvg = await app(
    new Request('https://edge.example.com/api/v1/badges/node/edge-sg.svg')
  ).then((r) => r.text());
  assert.ok(alertNodeSvg.includes('online · 93%'));
  assert.ok(alertNodeSvg.includes('#f59e0b'));

  // Monitor DOWN -> red
  await recordMonitorCheck(
    storage,
    'Edge Pulse',
    pubMon,
    { ok: false, status_code: 503, latency_ms: 120, error: 'HTTP 503' },
    Date.now()
  );
  const downMonSvg = await app(
    new Request('https://edge.example.com/api/v1/badges/monitor/api-ok.svg')
  ).then((r) => r.text());
  assert.ok(downMonSvg.includes('down'));
  assert.ok(downMonSvg.includes('#ef4444'));

  // Offline node -> red
  await processIngest(storage, privNode.node, { cpu: 10 }, undefined, Date.now() - 600_000);
  const privNodeAdmRes = await app(
    new Request('https://edge.example.com/api/v1/badges/node/edge-priv.svg', {
      headers: { Cookie: cookie },
    })
  );
  assert.equal(privNodeAdmRes.status, 200);
  const privNodeAdmSvg = await privNodeAdmRes.text();
  assert.ok(privNodeAdmSvg.includes('offline'));
  assert.ok(privNodeAdmSvg.includes('#ef4444'));

  // Private node & monitor return 404 to unauthenticated viewers
  const privNodePub = await app(
    new Request('https://edge.example.com/api/v1/badges/node/edge-priv.svg')
  );
  assert.equal(privNodePub.status, 404);
  assert.ok((await privNodePub.text()).includes('not found'));

  const privMonPub = await app(
    new Request('https://edge.example.com/api/v1/badges/monitor/api-priv.svg')
  );
  assert.equal(privMonPub.status, 404);

  // Private dashboard returns 401 private badge for unauthenticated viewers
  await saveSiteSettings(storage, { public_dashboard: false });
  const privFleet = await app(new Request('https://edge.example.com/api/v1/badges/fleet.svg'));
  assert.equal(privFleet.status, 401);
  assert.ok((await privFleet.text()).includes('private'));

  // READ_LIMIT blocks badge requests with 429
  allowRead = false;
  const limited = await app(
    new Request('https://edge.example.com/api/v1/badges/fleet.svg', {
      headers: { 'CF-Connecting-IP': '198.51.100.77' },
    })
  );
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '60');
  assert.ok(keys.includes('badge:198.51.100.77'));

  // Unused variable sanity
  assert.ok(privMon.id === 'api-priv');

  storage.close();
});
