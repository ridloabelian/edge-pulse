import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { MAX_INGEST_BYTES } from '../src/security/auth.ts';
import { signJwt } from '../src/security/crypto.ts';
import { processIngest } from '../src/services/ingest.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, NodeRecord } from '../src/types.ts';

function setupEnv(overrides: Partial<EdgePulseEnv> = {}): {
  storage: NodeSqliteStorageAdapter;
  env: EdgePulseEnv;
  app: ReturnType<typeof createApp>;
} {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  const env: EdgePulseEnv = {
    ADMIN_PASSWORD: 'super-secret-admin-pass',
    PUBLIC_DASHBOARD: 'true',
    ...overrides,
  };
  const app = createApp({ storage, env, runtime: 'node-test' });
  return { storage, env, app };
}

async function loginCookie(app: ReturnType<typeof createApp>, password: string): Promise<string> {
  const res = await app(
    new Request('https://edge.example.com/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
  );
  assert.equal(res.status, 200);
  const setCookie = res.headers.get('Set-Cookie') ?? '';
  assert.ok(setCookie.includes('HttpOnly'));
  assert.ok(setCookie.includes('SameSite=Strict'));
  return setCookie.split(';')[0] ?? '';
}

test('per-node scoped tokens isolate nodes and rotation invalidates old token', async () => {
  const { storage, app } = setupEnv();
  await storage.init();
  const cookie = await loginCookie(app, 'super-secret-admin-pass');

  const createA = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'node-a', name: 'Node A' }),
    })
  );
  assert.equal(createA.status, 201);
  const bodyA = (await createA.json()) as { token: string };
  assert.ok(bodyA.token.startsWith('ep_node-a_'));

  const createB = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'node-b', name: 'Node B' }),
    })
  );
  const bodyB = (await createB.json()) as { token: string };

  // Token A succeeds on ingest and only updates node-a
  const okIngest = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bodyA.token}` },
      body: JSON.stringify({ cpu: 44.5, ram_total_mb: 1024, ram_used_mb: 512 }),
    })
  );
  assert.equal(okIngest.status, 200);

  const rowA = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = 'node-a'`);
  const rowB = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = 'node-b'`);
  assert.ok((rowA?.last_seen_at ?? 0) > 0);
  assert.equal(rowB?.last_seen_at, 0);

  // Forged composite token pairing node-b ID with node-a's secret is rejected
  const secretPartA = bodyA.token.split('_').pop() ?? '';
  const forged = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ep_node-b_${secretPartA}` },
      body: JSON.stringify({ cpu: 99 }),
    })
  );
  assert.equal(forged.status, 401);

  // Rotating node-a token revokes old token immediately
  const rotateRes = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes/node-a/rotate-token', {
      method: 'POST',
      headers: { Cookie: cookie },
    })
  );
  assert.equal(rotateRes.status, 200);
  const rotated = (await rotateRes.json()) as { token: string };
  assert.notEqual(rotated.token, bodyA.token);

  const oldRes = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bodyA.token}` },
      body: JSON.stringify({ cpu: 10 }),
    })
  );
  assert.equal(oldRes.status, 401);

  const newRes = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rotated.token}` },
      body: JSON.stringify({ cpu: 12 }),
    })
  );
  assert.equal(newRes.status, 200);

  // Valid token B still works independently
  const bRes = await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bodyB.token}` },
      body: JSON.stringify({ cpu: 15 }),
    })
  );
  assert.equal(bRes.status, 200);

  storage.close();
});

test('JWT secret is isolated from ADMIN_PASSWORD and node tokens', async () => {
  const { storage, env, app } = setupEnv();
  await storage.init();
  await loginCookie(app, 'super-secret-admin-pass');

  const stored = await storage.queryOne<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'jwt_secret'`
  );
  assert.ok(stored && stored.value.length >= 64);
  assert.notEqual(stored.value, env.ADMIN_PASSWORD);

  // Attempting to forge admin JWT signed with ADMIN_PASSWORD fails
  const forgedJwt = await signJwt({ sub: 'admin' }, env.ADMIN_PASSWORD!);
  const res = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      headers: { Authorization: `Bearer ${forgedJwt}` },
    })
  );
  assert.equal(res.status, 401);
  storage.close();
});

test('readBoundedJson enforces 128 KB byte cap even for chunked streams without Content-Length', async () => {
  const { storage, app } = setupEnv();
  await storage.init();
  const cookie = await loginCookie(app, 'super-secret-admin-pass');

  const createRes = await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'cap-node', name: 'Cap Node' }),
    })
  );
  const { token } = (await createRes.json()) as { token: string };

  const bigPayload = JSON.stringify({ cpu: 10, os: 'A'.repeat(MAX_INGEST_BYTES + 2048) });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const bytes = new TextEncoder().encode(bigPayload);
      controller.enqueue(bytes.subarray(0, 65536));
      controller.enqueue(bytes.subarray(65536));
      controller.close();
    },
  });

  const req = new Request('https://edge.example.com/api/v1/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: stream,
    duplex: 'half',
  } as RequestInit);

  const res = await app(req);
  assert.equal(res.status, 413);
  storage.close();
});

test('public snapshot redacts IPs and private nodes while admin view sees full metadata', async () => {
  const { storage, app } = setupEnv();
  await storage.init();
  const cookie = await loginCookie(app, 'super-secret-admin-pass');

  await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'pub-node', name: 'Public Node', is_public: true }),
    })
  );
  await app(
    new Request('https://edge.example.com/api/v1/admin/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'priv-node', name: 'Hidden Node', is_public: false }),
    })
  );

  const pubNodeRow = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = 'pub-node'`);
  assert.ok(pubNodeRow);
  await processIngest(
    storage,
    pubNodeRow,
    { cpu: 20, ip_v4: '203.0.113.10', ip_v6: '2001:db8::1' },
    undefined,
    Date.now()
  );

  const pubRes = await app(new Request('https://edge.example.com/api/v1/snapshot'));
  assert.equal(pubRes.status, 200);
  const pubJson = (await pubRes.json()) as {
    nodes: Array<{ id: string; ip_v4?: string; ip_v6?: string; has_ipv4: boolean; has_ipv6: boolean }>;
  };
  assert.equal(pubJson.nodes.length, 1);
  assert.equal(pubJson.nodes[0]?.id, 'pub-node');
  assert.equal(pubJson.nodes[0]?.ip_v4, undefined);
  assert.equal(pubJson.nodes[0]?.ip_v6, undefined);
  assert.equal(pubJson.nodes[0]?.has_ipv4, true);
  assert.equal(pubJson.nodes[0]?.has_ipv6, true);

  const admRes = await app(
    new Request('https://edge.example.com/api/v1/snapshot', { headers: { Cookie: cookie } })
  );
  const admJson = (await admRes.json()) as {
    nodes: Array<{ id: string; ip_v4?: string; token_hint?: string }>;
  };
  assert.equal(admJson.nodes.length, 2);
  assert.equal(admJson.nodes[0]?.ip_v4, '203.0.113.10');
  assert.ok(admJson.nodes[0]?.token_hint?.startsWith('ep_pub-node'));

  storage.close();
});
