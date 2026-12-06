import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApp } from '../src/app.ts';
import { evaluateOfflineNodes } from '../src/services/alerts.ts';
import { processIngest } from '../src/services/ingest.ts';
import { createMonitor, recordMonitorCheck, runDueMonitors } from '../src/services/monitors.ts';
import { createNode } from '../src/services/nodes.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, MonitorRecord } from '../src/types.ts';

function loadDotEnv(filePath: string): Record<string, string> {
  try {
    const raw = readFileSync(filePath, 'utf8');
    const out: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

async function seedDemoData(storage: NodeSqliteStorageAdapter): Promise<void> {
  const existing = await storage.query<{ id: string }>(`SELECT id FROM nodes LIMIT 1`);
  if (existing.length > 0) return;

  const now = Date.now();
  const specs = [
    {
      id: 'sg-edge-01',
      name: 'Singapore Edge POP',
      group_name: 'APAC',
      region: 'SG',
      tags: 'arm64,oracle-free,caddy',
      os: 'Ubuntu 24.04 LTS',
      arch: 'aarch64',
      kernel: '6.8.0-45-generic',
      cpu_model: 'Ampere Altra Neoverse-N1',
      cpu_cores: 4,
      ram_total_mb: 24576,
      disk_total_gb: 200,
      baseCpu: 18,
      baseRam: 4200,
      baseNetRx: 420000,
      baseNetTx: 890000,
      pingMs: 14.2,
    },
    {
      id: 'jkt-vps-02',
      name: 'Jakarta Core VPS',
      group_name: 'APAC',
      region: 'ID',
      tags: 'x86_64,prod,postgres',
      os: 'Alpine Linux 3.20',
      arch: 'x86_64',
      kernel: '6.6.52-0-virt',
      cpu_model: 'AMD EPYC 7763',
      cpu_cores: 2,
      ram_total_mb: 4096,
      disk_total_gb: 80,
      baseCpu: 34,
      baseRam: 2150,
      baseNetRx: 1250000,
      baseNetTx: 980000,
      pingMs: 8.6,
    },
    {
      id: 'fra-core-03',
      name: 'Frankfurt Backup',
      group_name: 'EU',
      region: 'DE',
      tags: 'backup,s3-sync',
      os: 'Debian 12',
      arch: 'x86_64',
      kernel: '6.1.0-26-amd64',
      cpu_model: 'Intel Xeon Platinum 8358',
      cpu_cores: 2,
      ram_total_mb: 2048,
      disk_total_gb: 120,
      baseCpu: 11,
      baseRam: 940,
      baseNetRx: 185000,
      baseNetTx: 145000,
      pingMs: 142.5,
    },
  ];

  for (const spec of specs) {
    const { node } = await createNode(
      storage,
      {
        id: spec.id,
        name: spec.name,
        group_name: spec.group_name,
        region: spec.region,
        tags: spec.tags,
        ping_targets: 'cf=1.1.1.1,google=8.8.8.8',
      },
      now - 24 * 3_600_000
    );

    let currentNode = node;
    for (let h = 24; h >= 0; h -= 1) {
      const sampleTs = now - h * 3_600_000;
      const wave = Math.sin((24 - h) * 0.6) * 8;
      const cpu = Math.max(2, Math.min(95, spec.baseCpu + wave));
      await processIngest(
        storage,
        currentNode,
        {
          ts: sampleTs,
          cpu,
          ram_total_mb: spec.ram_total_mb,
          ram_used_mb: spec.baseRam + wave * 12,
          swap_total_mb: 1024,
          swap_used_mb: 48,
          disk_total_gb: spec.disk_total_gb,
          disk_used_gb: Math.round(spec.disk_total_gb * 0.36 * 10) / 10,
          net_rx_bps: Math.max(1024, Math.round(spec.baseNetRx + wave * 9000)),
          net_tx_bps: Math.max(1024, Math.round(spec.baseNetTx + wave * 11000)),
          net_rx_bytes: (25 - h) * 850_000_000,
          net_tx_bytes: (25 - h) * 1_120_000_000,
          load1: Math.round((cpu / 40) * 100) / 100,
          tcp_conn: 42 + Math.round(Math.abs(wave) * 3),
          procs: 96,
          uptime_s: 86400 * 14 + (24 - h) * 3600,
          os: spec.os,
          arch: spec.arch,
          kernel: spec.kernel,
          cpu_model: spec.cpu_model,
          cpu_cores: spec.cpu_cores,
          agent_version: 'ep-sh/0.3.0',
          probes: [
            { name: 'cf', target: '1.1.1.1', ms: spec.pingMs },
            { name: 'google', target: '8.8.8.8', ms: Math.round((spec.pingMs + 3.4) * 10) / 10 },
          ],
        },
        undefined,
        sampleTs,
        { trustPayloadTs: true }
      );
      const reloaded = await storage.queryOne<typeof currentNode>(
        `SELECT * FROM nodes WHERE id = ?`,
        [spec.id]
      );
      if (reloaded) currentNode = reloaded;
    }
  }

  const demoMonitors = [
    { id: 'cf-dns', name: 'Cloudflare DNS', url: 'https://1.1.1.1', method: 'HEAD', baseMs: 14 },
    { id: 'github-api', name: 'GitHub API', url: 'https://api.github.com', method: 'GET', baseMs: 68 },
  ];
  for (const spec of demoMonitors) {
    let mon = await createMonitor(
      storage,
      {
        id: spec.id,
        name: spec.name,
        url: spec.url,
        method: spec.method,
        expected_status: 200,
        interval_s: 120,
      },
      now - 24 * 3_600_000
    );
    for (let h = 24; h >= 0; h -= 1) {
      const checkTs = now - h * 3_600_000;
      const isMinorBlip = spec.id === 'github-api' && h === 7;
      await recordMonitorCheck(
        storage,
        'Edge Pulse',
        mon,
        isMinorBlip
          ? { ok: false, status_code: 503, latency_ms: 195, error: 'HTTP 503 (expected 200)' }
          : { ok: true, status_code: 200, latency_ms: spec.baseMs + ((24 - h) % 5) * 4, error: '' },
        checkTs
      );
      const reloaded = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
        `SELECT * FROM monitors WHERE id = ?`,
        [spec.id]
      );
      if (reloaded) mon = reloaded;
    }
  }
}

const dotEnv = loadDotEnv(resolve('.env'));
const rawEnv = { ...dotEnv, ...process.env };
const isDemo = process.argv.includes('--demo');

if (isDemo && !rawEnv.ADMIN_PASSWORD) {
  rawEnv.ADMIN_PASSWORD = 'demo-admin-password';
  console.log('[edge-pulse] Demo mode active. Temporary ADMIN_PASSWORD=demo-admin-password');
}

const dbPath = isDemo ? ':memory:' : resolve(rawEnv.SQLITE_PATH || './.data/edge-pulse.sqlite');
if (dbPath !== ':memory:') {
  mkdirSync(dirname(dbPath), { recursive: true });
}

const storage = new NodeSqliteStorageAdapter(dbPath);
await storage.init();

if (isDemo) {
  await seedDemoData(storage);
}

const env: EdgePulseEnv = rawEnv;
const app = createApp({ storage, env, runtime: 'node' });
const port = Number(rawEnv.PORT || '8787');
const host = rawEnv.HOST || '127.0.0.1';
const MAX_HTTP_BODY_BYTES = 256 * 1024;

const server = createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || `${host}:${port}`}`);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) headers.append(key, item);
      } else if (typeof value === 'string') {
        headers.set(key, value);
      }
    }

    const method = (req.method || 'GET').toUpperCase();
    let bodyBytes: Uint8Array | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const declaredRaw = Array.isArray(req.headers['content-length'])
        ? req.headers['content-length'][0]
        : req.headers['content-length'];
      const declaredLen = declaredRaw !== undefined ? Number(declaredRaw) : Number.NaN;
      if (Number.isFinite(declaredLen) && declaredLen > MAX_HTTP_BODY_BYTES) {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Payload too large' }));
        req.destroy?.();
        return;
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.byteLength;
        if (total > MAX_HTTP_BODY_BYTES) {
          res.statusCode = 413;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Payload too large' }));
          req.destroy?.();
          return;
        }
        chunks.push(chunk);
      }
      bodyBytes = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        bodyBytes.set(c, offset);
        offset += c.byteLength;
      }
    }

    const webReq = new Request(reqUrl.toString(), {
      method,
      headers,
      body: bodyBytes as BodyInit | undefined,
    });

    const webRes = await app(webReq);
    res.statusCode = webRes.status;

    const getSetCookie = (webRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const cookies = typeof getSetCookie === 'function' ? getSetCookie.call(webRes.headers) : [];
    for (const [k, v] of webRes.headers.entries()) {
      if (k.toLowerCase() === 'set-cookie') continue;
      res.setHeader(k, v);
    }
    if (cookies.length > 0) {
      res.setHeader('set-cookie', cookies);
    }

    if (webRes.status === 204 || webRes.status === 304) {
      res.end();
      return;
    }

    const buf = new Uint8Array(await webRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Internal error' }));
  }
});

server.listen(port, host, () => {
  console.log(`[edge-pulse] Listening on http://${host}:${port} (db: ${dbPath})`);
});

const rawCronS = Number(rawEnv.LOCAL_CRON_INTERVAL_S ?? '60');
const cronIntervalS =
  Number.isFinite(rawCronS) && rawCronS > 0 ? Math.max(15, Math.round(rawCronS)) : 0;
let cronInFlight = false;
let cronTimer: ReturnType<typeof setInterval> | undefined;
if (!isDemo && cronIntervalS > 0) {
  cronTimer = setInterval(() => {
    if (cronInFlight) return;
    cronInFlight = true;
    void Promise.all([
      evaluateOfflineNodes(storage, env, { force: true }),
      runDueMonitors(storage, env, { force: false }),
    ])
      .catch((err) => {
        console.error('[edge-pulse] cron tick error:', err instanceof Error ? err.message : err);
      })
      .finally(() => {
        cronInFlight = false;
      });
  }, cronIntervalS * 1000);
}

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  if (cronTimer) clearInterval(cronTimer);
  server.close(() => {
    storage.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
