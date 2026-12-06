import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv } from '../src/types.ts';
import { renderDashboardHtml } from '../src/ui/dashboard.ts';

function runAsync(file: string, args: readonly string[], timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', timeout }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${file} failed: ${err.message}\n${stderr}`));
        return;
      }
      resolve(stdout);
    });
  });
}

test('embedded dashboard HTML stays strictly under 35 KB', () => {
  const html = renderDashboardHtml('Edge Pulse');
  const bytes = new TextEncoder().encode(html).byteLength;
  assert.ok(bytes < 35 * 1024, `Expected HTML < 35840 bytes, got ${bytes}`);
  const match = /<script>([\s\S]+)<\/script>/.exec(html);
  assert.ok(match && match[1], 'Expected inline script block');
  // Verify embedded dashboard script parses with zero syntax errors
  new Function(match[1]);
  for (const token of ['Net TX', 'incSec', 'copyBadgeBtn', 'data-edit', 'data-medit', 'data-mtog']) {
    assert.ok(html.includes(token), `Expected dashboard HTML to include ${token}`);
  }
});

test('POSIX agent/installer pass sh -n and real agents (--once) report live Linux metrics E2E', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();
  const env: EdgePulseEnv = { ADMIN_PASSWORD: 'e2e-password', PUBLIC_DASHBOARD: 'true' };
  const app = createApp({ storage, env, runtime: 'node-e2e' });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
    }
    const method = (req.method || 'GET').toUpperCase();
    const chunks: Uint8Array[] = [];
    if (method !== 'GET' && method !== 'HEAD') {
      for await (const chunk of req) chunks.push(chunk);
    }
    const total = chunks.reduce((a, c) => a + c.byteLength, 0);
    const body = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      body.set(c, offset);
      offset += c.byteLength;
    }

    const webRes = await app(
      new Request(url.toString(), {
        method,
        headers,
        body: method !== 'GET' && method !== 'HEAD' ? (body as BodyInit) : undefined,
      })
    );
    res.statusCode = webRes.status;
    const cookies = (webRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const [k, v] of webRes.headers.entries()) {
      if (k.toLowerCase() !== 'set-cookie') res.setHeader(k, v);
    }
    if (cookies.length > 0) res.setHeader('set-cookie', cookies);
    if (webRes.status === 204 || webRes.status === 304) {
      res.end();
      return;
    }
    res.end(new Uint8Array(await webRes.arrayBuffer()));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = `http://127.0.0.1:${addr.port}`;
  const tmpDir = mkdtempSync(join(tmpdir(), 'edge-pulse-e2e-'));

  try {
    // 1. Fetch dashboard HTML
    const homeRes = await fetch(`${origin}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('Edge Pulse'));

    // 2. Fetch scripts & validate POSIX shell syntax
    const [agentSh, installSh, probeMjs, ps1] = await Promise.all([
      fetch(`${origin}/agent/edge-pulse-agent.sh`).then((r) => r.text()),
      fetch(`${origin}/agent/install.sh`).then((r) => r.text()),
      fetch(`${origin}/agent/probe.mjs`).then((r) => r.text()),
      fetch(`${origin}/agent/install.ps1`).then((r) => r.text()),
    ]);
    assert.ok(ps1.includes('/api/v1/ingest'));
    assert.ok(ps1.includes('report_interval_s'));
    assert.ok(ps1.includes('ping_targets'));
    assert.equal(ps1.includes('[scriptblock]::Create'), false);
    assert.ok(agentSh.includes('curl -fsS -m 12 -K -'));
    assert.ok(agentSh.includes('ping_targets'));
    assert.ok(probeMjs.includes('ping_targets'));
    assert.ok(installSh.includes('--iface "\\$EP_IFACE" --targets "\\$EP_TARGETS"'));
    assert.ok(installSh.includes("nohup /bin/sh -c '. \"$1\" && exec \"$2\"' _ \"$ENV_FILE\" \"$BIN_PATH\""));

    for (const badOrigin of ['https://x$(id).com', "https://x';id;'.com"]) {
      for (const ep of ['/agent/install.sh', '/agent/install.ps1', '/agent/probe.mjs']) {
        const badRes = await app(new Request(`${badOrigin}${ep}`));
        assert.equal(badRes.status, 400, `Expected 400 for ${badOrigin}${ep}`);
      }
    }

    const agentPath = join(tmpDir, 'edge-pulse-agent.sh');
    const installPath = join(tmpDir, 'install.sh');
    const probePath = join(tmpDir, 'probe.mjs');
    writeFileSync(agentPath, agentSh, { mode: 0o755 });
    writeFileSync(installPath, installSh, { mode: 0o755 });
    writeFileSync(probePath, probeMjs, { mode: 0o755 });

    await runAsync('sh', ['-n', agentPath]);
    await runAsync('sh', ['-n', installPath]);

    // 3. Login & create two nodes
    const loginRes = await fetch(`${origin}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'e2e-password' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

    const n1 = (await fetch(`${origin}/api/v1/admin/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'sh-live', name: 'Shell Live Node', region: 'ID' }),
    }).then((r) => r.json())) as { token: string };

    const n2 = (await fetch(`${origin}/api/v1/admin/nodes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'node-live', name: 'Node Probe Live', region: 'SG' }),
    }).then((r) => r.json())) as { token: string };

    // 4. Execute real POSIX shell agent (--once) and Node probe (--once)
    await runAsync('sh', [agentPath, '--url', origin, '--token', n1.token, '--once']);
    await runAsync('node', [probePath, '--url', origin, '--token', n2.token, '--once']);

    // 5. Verify both nodes appear online with real host metrics & ETag 304 works
    const snapRes = await fetch(`${origin}/api/v1/snapshot`);
    assert.equal(snapRes.status, 200);
    const etag = snapRes.headers.get('etag');
    assert.ok(etag);
    const snap = (await snapRes.json()) as {
      summary: { total: number; online: number };
      nodes: Array<{ id: string; online: boolean; cpu_cores: number; ram_total_mb: number }>;
    };
    assert.equal(snap.summary.total, 2);
    assert.equal(snap.summary.online, 2);
    for (const n of snap.nodes) {
      assert.equal(n.online, true);
      assert.ok(n.cpu_cores >= 1);
      assert.ok(n.ram_total_mb > 0);
    }

    const res304 = await fetch(`${origin}/api/v1/snapshot`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(res304.status, 304);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    storage.close();
  }
});
