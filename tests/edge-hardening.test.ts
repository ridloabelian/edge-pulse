import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, RateLimitBindingLike } from '../src/types.ts';

test('Native rate limit bindings enforce 429 + Retry-After on auth, ingest, and snapshot reads', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  const keys: string[] = [];
  let allowAuth = true;
  let allowIngest = true;
  let blockPostAuthNode = false;
  let allowRead = true;

  const makeLimiter = (getFlag: (key: string) => boolean): RateLimitBindingLike => ({
    async limit({ key }) {
      keys.push(key);
      return { success: getFlag(key) };
    },
  });

  const env: EdgePulseEnv = {
    ADMIN_PASSWORD: 'test-admin-password-value',
    PUBLIC_DASHBOARD: 'true',
    AUTH_LIMIT: makeLimiter(() => allowAuth),
    INGEST_LIMIT: makeLimiter((key) =>
      key.startsWith('ingest-node:') ? !blockPostAuthNode && allowIngest : allowIngest
    ),
    READ_LIMIT: makeLimiter(() => allowRead),
  };
  const app = createApp({ storage, env, runtime: 'cloudflare-workers' });

  // Snapshot read allowed -> denied
  const okSnap = await app(
    new Request('https://edge.example.com/api/v1/snapshot', {
      headers: { 'CF-Connecting-IP': '198.51.100.1' },
    })
  );
  assert.equal(okSnap.status, 200);

  allowRead = false;
  const limitedSnap = await app(
    new Request('https://edge.example.com/api/v1/snapshot', {
      headers: { 'CF-Connecting-IP': '198.51.100.1' },
    })
  );
  assert.equal(limitedSnap.status, 429);
  assert.equal(limitedSnap.headers.get('Retry-After'), '60');

  // Auth login allowed -> denied
  const okAuth = await app(
    new Request('https://edge.example.com/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.2',
      },
      body: JSON.stringify({ password: 'test-admin-password-value' }),
    })
  );
  assert.equal(okAuth.status, 200);
  const adminCookie = (okAuth.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';

  allowAuth = false;
  const limitedAuth = await app(
    new Request('https://edge.example.com/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.2',
      },
      body: JSON.stringify({ password: 'wrong' }),
    })
  );
  assert.equal(limitedAuth.status, 429);
  assert.equal(limitedAuth.headers.get('Retry-After'), '60');

  // Pre-auth ingest keys strictly by client IP even if untrusted X-Node-Id is rotated
  const okIngest = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.3',
        'X-Node-Id': 'spoofed-a',
      },
      body: JSON.stringify({ cpu: 10 }),
    })
  );
  assert.equal(okIngest.status, 401);

  allowIngest = false;
  const limitedIngest = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.3',
        'X-Node-Id': 'spoofed-b',
      },
      body: JSON.stringify({ cpu: 10 }),
    })
  );
  assert.equal(limitedIngest.status, 429);
  assert.equal(limitedIngest.headers.get('Retry-After'), '60');
  assert.equal(
    keys.some((k) => k.includes('spoofed-')),
    false
  );

  // Authenticated node triggers secondary post-auth ingest-node:<id> rate-limit bucket
  allowIngest = true;
  const createNodeRes = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ id: 'vps-sg-1', name: 'VPS SG 1' }),
    })
  );
  assert.equal(createNodeRes.status, 201);
  const { token: nodeToken } = (await createNodeRes.json()) as { token: string };

  const authIngestOk = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.4',
        Authorization: `Bearer ${nodeToken}`,
      },
      body: JSON.stringify({ cpu: 12, ram_total_mb: 1024, ram_used_mb: 256 }),
    })
  );
  assert.equal(authIngestOk.status, 200);

  blockPostAuthNode = true;
  const authIngestLimited = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.4',
        Authorization: `Bearer ${nodeToken}`,
      },
      body: JSON.stringify({ cpu: 15 }),
    })
  );
  assert.equal(authIngestLimited.status, 429);
  assert.equal(authIngestLimited.headers.get('Retry-After'), '60');

  assert.ok(keys.includes('snapshot:198.51.100.1'));
  assert.ok(keys.includes('auth:198.51.100.2'));
  assert.ok(keys.includes('ingest:198.51.100.3'));
  assert.ok(keys.includes('ingest:198.51.100.4'));
  assert.ok(keys.includes('ingest-node:vps-sg-1'));

  // History endpoints enforce READ_LIMIT under history:<ip>
  allowRead = true;
  const okNodeHist = await app(
    new Request('https://edge.example.com/api/v1/nodes/vps-sg-1/history?range=24h', {
      headers: { 'CF-Connecting-IP': '198.51.100.5' },
    })
  );
  assert.equal(okNodeHist.status, 200);

  const createMonRes = await app(
    new Request('https://edge.example.com/api/v1/admin/monitors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ id: 'mon-rate-1', name: 'Mon Rate', url: 'https://example.com' }),
    })
  );
  assert.equal(createMonRes.status, 201);

  const okMonHist = await app(
    new Request('https://edge.example.com/api/v1/monitors/mon-rate-1/history?range=24h', {
      headers: { 'CF-Connecting-IP': '198.51.100.5' },
    })
  );
  assert.equal(okMonHist.status, 200);

  allowRead = false;
  const limitedNodeHist = await app(
    new Request('https://edge.example.com/api/v1/nodes/vps-sg-1/history?range=24h', {
      headers: { 'CF-Connecting-IP': '198.51.100.5' },
    })
  );
  assert.equal(limitedNodeHist.status, 429);
  assert.equal(limitedNodeHist.headers.get('Retry-After'), '60');

  const limitedMonHist = await app(
    new Request('https://edge.example.com/api/v1/monitors/mon-rate-1/history?range=24h', {
      headers: { 'CF-Connecting-IP': '198.51.100.5' },
    })
  );
  assert.equal(limitedMonHist.status, 429);
  assert.equal(limitedMonHist.headers.get('Retry-After'), '60');
  assert.ok(keys.includes('history:198.51.100.5'));

  // Unbound limiters pass through cleanly
  const unboundApp = createApp({
    storage,
    env: { ADMIN_PASSWORD: 'test-admin-password-value', PUBLIC_DASHBOARD: 'true' },
    runtime: 'node-vps',
  });
  const unboundSnap = await unboundApp(new Request('https://edge.example.com/api/v1/snapshot'));
  assert.equal(unboundSnap.status, 200);
});

test('GET and HEAD /llms.txt expose public runbook and zero-secret shell handoff', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();

  const adminSentinel = 'sentinel-admin-password-never-expose';
  const cronSentinel = 'sentinel-cron-secret-never-expose';
  const app = createApp({
    storage,
    env: {
      ADMIN_PASSWORD: adminSentinel,
      CRON_SECRET: cronSentinel,
      PUBLIC_DASHBOARD: 'true',
    },
    runtime: 'cloudflare-workers',
  });

  const getRes = await app(new Request('https://edge.example.com/llms.txt'));
  assert.equal(getRes.status, 200);
  assert.match(getRes.headers.get('Content-Type') ?? '', /^text\/plain/i);
  const body = await getRes.text();
  assert.ok(body.includes('/api/v1/health'));
  assert.ok(body.includes('/api/v1/snapshot'));
  assert.ok(body.includes('umask 077'));
  assert.equal(body.includes(adminSentinel), false);
  assert.equal(body.includes(cronSentinel), false);

  const headRes = await app(new Request('https://edge.example.com/llms.txt', { method: 'HEAD' }));
  assert.equal(headRes.status, 200);
  assert.match(headRes.headers.get('Content-Type') ?? '', /^text\/plain/i);
  assert.equal(await headRes.text(), '');
});
