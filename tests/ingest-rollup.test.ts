import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.ts';
import {
  HOURLY_RETENTION_MS,
  HOUR_MS,
  parseLatestJson,
  processIngest,
  RAW_RETENTION_MS,
} from '../src/services/ingest.ts';
import { createNode, getNodeHistory } from '../src/services/nodes.ts';
import { NodeSqliteStorageAdapter } from '../src/storage/node-sqlite.ts';
import type { EdgePulseEnv, NodeRecord } from '../src/types.ts';

test('ingest keeps 20-point sparkline, computes exact hourly avg/max rollup, and prunes expired rows', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  await storage.init();
  const env: EdgePulseEnv = { ADMIN_PASSWORD: 'test-password' };

  const baseHour = 1_796_000_400_000 - (1_796_000_400_000 % HOUR_MS);
  const { node } = await createNode(
    storage,
    { id: 'rollup-1', name: 'Rollup Node' },
    baseHour - 400 * 86_400_000
  );

  // Seed 2 expired records (one >48h raw, one >365d hourly) directly
  const expiredRawTs = baseHour - RAW_RETENTION_MS - 10_000;
  const expiredHourlyTs = baseHour - HOURLY_RETENTION_MS - HOUR_MS;
  await storage.batch([
    {
      sql: `INSERT INTO metrics_raw (node_id, ts, cpu, ram_used_mb, swap_used_mb, disk_used_gb, net_rx_bps, net_tx_bps, net_rx_bytes, net_tx_bytes, load1, tcp_conn, procs, ping_ms)
            VALUES (?, ?, 1, 1, 0, 1, 1, 1, 1, 1, 0.1, 1, 1, 10)`,
      params: [node.id, expiredRawTs],
    },
    {
      sql: `INSERT INTO metrics_hourly (node_id, bucket_ts, samples, cpu_avg, cpu_max, ram_avg_mb, ram_max_mb, disk_max_gb, net_rx_avg_bps, net_rx_max_bps, net_tx_avg_bps, net_tx_max_bps, load1_max, ping_avg_ms)
            VALUES (?, ?, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0.1, 10)`,
      params: [node.id, expiredHourlyTs],
    },
  ]);

  // Send 25 samples into the same baseHour: first sample has null ping, then 24 numeric pings
  let curNode = node;
  for (let i = 0; i < 25; i += 1) {
    const ts = baseHour + i * 60_000;
    const cpu = i === 0 ? 10 : i === 24 ? 70 : 30;
    const pingMs = i === 0 ? null : 20;
    const req = new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'x-vercel-ip-country': 'SG' },
    });
    await processIngest(
      storage,
      curNode,
      {
        ts,
        cpu,
        ram_total_mb: 2048,
        ram_used_mb: 1024,
        disk_total_gb: 50,
        disk_used_gb: 20,
        net_rx_bps: 1000 + i * 100,
        net_tx_bps: 2000,
        load1: 0.5,
        ping_ms: pingMs,
      },
      req,
      ts
    );
    const reloaded = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = ?`, [
      node.id,
    ]);
    assert.ok(reloaded);
    curNode = reloaded;
  }

  // Country detected from Vercel header
  assert.equal(curNode.region, 'SG');

  // Sparkline capped at 20 points
  const latest = parseLatestJson(curNode.latest_json);
  assert.equal(latest.sparkline.length, 20);
  assert.equal(latest.sparkline[19]?.c, 70);

  // Verify exact hourly rollup stats: cpu values = [10, 30*23, 70] => avg = (10 + 690 + 70) / 25 = 30.8, max = 70
  const hourly = await storage.queryOne<{
    samples: number;
    cpu_avg: number;
    cpu_max: number;
    ping_avg_ms: number | null;
  }>(`SELECT * FROM metrics_hourly WHERE node_id = ? AND bucket_ts = ?`, [node.id, baseHour]);
  assert.ok(hourly);
  assert.equal(hourly.samples, 25);
  assert.ok(Math.abs(hourly.cpu_avg - 30.8) < 0.001);
  assert.equal(hourly.cpu_max, 70);
  assert.ok(hourly.ping_avg_ms !== null && hourly.ping_avg_ms > 0);

  // Verify old expired rows were pruned when transitioning into baseHour
  const oldRaw = await storage.queryOne(`SELECT ts FROM metrics_raw WHERE node_id = ? AND ts = ?`, [
    node.id,
    expiredRawTs,
  ]);
  const oldHourly = await storage.queryOne(
    `SELECT bucket_ts FROM metrics_hourly WHERE node_id = ? AND bucket_ts = ?`,
    [node.id, expiredHourlyTs]
  );
  assert.equal(oldRaw, null);
  assert.equal(oldHourly, null);

  // History query for 24h reads raw, 30d reads hourly rollup
  const h24 = await getNodeHistory(storage, env, node.id, '24h', {
    isAdmin: false,
    now: baseHour + 30 * 60_000,
  });
  assert.equal(h24.resolution, 'raw');
  assert.equal(h24.points?.length, 25);

  const h30d = await getNodeHistory(storage, env, node.id, '30d', {
    isAdmin: false,
    now: baseHour + 30 * 60_000,
  });
  assert.equal(h30d.resolution, 'hourly');
  assert.equal(h30d.points?.length, 1);
  assert.equal(h30d.points?.[0]?.cpu_max, 70);

  storage.close();
});

test('snapshot returns ETag and 304 Not Modified when unchanged', async () => {
  const storage = new NodeSqliteStorageAdapter(':memory:');
  const env: EdgePulseEnv = { ADMIN_PASSWORD: 'admin-pw', PUBLIC_DASHBOARD: 'true' };
  const app = createApp({ storage, env });
  await storage.init();

  const { token } = await createNode(storage, { id: 'etag-1', name: 'ETag Node' });

  const firstRes = await app(new Request('https://edge.example.com/api/v1/snapshot'));
  assert.equal(firstRes.status, 200);
  const etag = firstRes.headers.get('ETag');
  assert.ok(etag);
  assert.ok(firstRes.headers.get('Cache-Control')?.includes('s-maxage=3'));

  const notModRes = await app(
    new Request('https://edge.example.com/api/v1/snapshot', {
      headers: { 'If-None-Match': etag },
    })
  );
  assert.equal(notModRes.status, 304);

  // Ingest changes ETag -> next request returns 200 with updated metrics
  await app(
    new Request('https://edge.example.com/api/v1/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ cpu: 55 }),
    })
  );

  const updatedRes = await app(
    new Request('https://edge.example.com/api/v1/snapshot', {
      headers: { 'If-None-Match': etag },
    })
  );
  assert.equal(updatedRes.status, 200);
  const newEtag = updatedRes.headers.get('ETag');
  assert.notEqual(newEtag, etag);

  storage.close();
});
