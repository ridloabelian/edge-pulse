import type { SqlStatement, StorageAdapter } from '../storage/types.ts';
import type {
  IngestPayload,
  LatestMetricsSnapshot,
  NodeRecord,
  ProbeResult,
  SparklinePoint,
} from '../types.ts';

export const RAW_RETENTION_MS = 48 * 3_600_000;
export const HOURLY_RETENTION_MS = 365 * 86_400_000;
export const HOUR_MS = 3_600_000;
const MAX_SPARKLINE_POINTS = 20;
const MAX_PROBES = 16;

function clampNum(value: unknown, min: number, max: number, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function sanitizeShortString(value: unknown, maxLen = 128): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeProbes(rawProbes: unknown): ProbeResult[] {
  if (!Array.isArray(rawProbes)) return [];
  const result: ProbeResult[] = [];
  for (const item of rawProbes.slice(0, MAX_PROBES)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = sanitizeShortString(obj.name, 40) || sanitizeShortString(obj.target, 40);
    const target = sanitizeShortString(obj.target, 80);
    if (!name && !target) continue;
    const rawMs = obj.ms === null || obj.ms === undefined ? null : Number(obj.ms);
    const ms = rawMs !== null && Number.isFinite(rawMs) && rawMs >= 0 ? round(rawMs, 2) : null;
    const rawLoss = obj.loss === undefined ? undefined : Number(obj.loss);
    const loss =
      rawLoss !== undefined && Number.isFinite(rawLoss)
        ? clampNum(rawLoss, 0, 100, 0)
        : undefined;
    result.push(loss === undefined ? { name, target, ms } : { name, target, ms, loss });
  }
  return result;
}

function detectEdgeCountry(request?: Request): string {
  if (!request) return '';
  const raw =
    request.headers.get('cf-ipcountry') ??
    request.headers.get('x-vercel-ip-country') ??
    request.headers.get('x-country-code') ??
    '';
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1') {
    return '';
  }
  return code;
}

function extractClientIp(request?: Request): string {
  if (!request) return '';
  const direct = (request.headers.get('cf-connecting-ip') ?? '').trim();
  if (direct) return direct;
  const xff = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() ?? '';
  return xff;
}

function isIpv4(ip: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip);
}

function isIpv6(ip: string): boolean {
  return ip.includes(':') && /^[0-9a-fA-F:]+$/.test(ip);
}

export function parseLatestJson(raw: string): LatestMetricsSnapshot {
  try {
    const parsed = JSON.parse(raw) as Partial<LatestMetricsSnapshot>;
    return {
      ts: typeof parsed.ts === 'number' ? parsed.ts : 0,
      cpu: Number(parsed.cpu ?? 0),
      ram_used_mb: Number(parsed.ram_used_mb ?? 0),
      swap_used_mb: Number(parsed.swap_used_mb ?? 0),
      disk_used_gb: Number(parsed.disk_used_gb ?? 0),
      net_rx_bps: Number(parsed.net_rx_bps ?? 0),
      net_tx_bps: Number(parsed.net_tx_bps ?? 0),
      net_rx_bytes: Number(parsed.net_rx_bytes ?? 0),
      net_tx_bytes: Number(parsed.net_tx_bytes ?? 0),
      load1: Number(parsed.load1 ?? 0),
      load5: typeof parsed.load5 === 'number' ? parsed.load5 : undefined,
      load15: typeof parsed.load15 === 'number' ? parsed.load15 : undefined,
      tcp_conn: Number(parsed.tcp_conn ?? 0),
      procs: Number(parsed.procs ?? 0),
      uptime_s: typeof parsed.uptime_s === 'number' ? parsed.uptime_s : undefined,
      ping_ms: typeof parsed.ping_ms === 'number' ? parsed.ping_ms : null,
      probes: Array.isArray(parsed.probes) ? parsed.probes : [],
      sparkline: Array.isArray(parsed.sparkline) ? parsed.sparkline : [],
    };
  } catch {
    return {
      ts: 0,
      cpu: 0,
      ram_used_mb: 0,
      swap_used_mb: 0,
      disk_used_gb: 0,
      net_rx_bps: 0,
      net_tx_bps: 0,
      net_rx_bytes: 0,
      net_tx_bytes: 0,
      load1: 0,
      tcp_conn: 0,
      procs: 0,
      ping_ms: null,
      probes: [],
      sparkline: [],
    };
  }
}

export interface IngestResult {
  server_ts: number;
  report_interval_s: number;
  ping_targets: string;
  recovered_from_offline: boolean;
  latest: LatestMetricsSnapshot;
  ram_total_mb: number;
  disk_total_gb: number;
  region: string;
}

export async function processIngest(
  storage: StorageAdapter,
  node: NodeRecord,
  payload: IngestPayload,
  request?: Request,
  nowMs = Date.now(),
  options: { trustPayloadTs?: boolean } = {}
): Promise<IngestResult> {
  let sampleTs = nowMs;
  if (typeof payload.ts === 'number' && Number.isFinite(payload.ts) && payload.ts > 0) {
    const normalizedTs = payload.ts < 1e12 ? payload.ts * 1000 : payload.ts;
    if (options.trustPayloadTs) {
      sampleTs = Math.floor(normalizedTs);
    } else if (normalizedTs >= nowMs - 120_000 && normalizedTs <= nowMs + 30_000) {
      sampleTs = Math.floor(normalizedTs);
    }
  }

  const cpu = round(clampNum(payload.cpu, 0, 100, 0), 2);
  const ramTotalMb = round(clampNum(payload.ram_total_mb, 0, 10_000_000, node.ram_total_mb), 2);
  const ramUsedMb = round(clampNum(payload.ram_used_mb, 0, 10_000_000, 0), 2);
  const swapTotalMb = round(clampNum(payload.swap_total_mb, 0, 10_000_000, node.swap_total_mb), 2);
  const swapUsedMb = round(clampNum(payload.swap_used_mb, 0, 10_000_000, 0), 2);
  const diskTotalGb = round(clampNum(payload.disk_total_gb, 0, 1_000_000, node.disk_total_gb), 2);
  const diskUsedGb = round(clampNum(payload.disk_used_gb, 0, 1_000_000, 0), 2);
  const netRxBps = Math.round(clampNum(payload.net_rx_bps, 0, 1e13, 0));
  const netTxBps = Math.round(clampNum(payload.net_tx_bps, 0, 1e13, 0));
  const netRxBytes = Math.round(clampNum(payload.net_rx_bytes, 0, Number.MAX_SAFE_INTEGER, 0));
  const netTxBytes = Math.round(clampNum(payload.net_tx_bytes, 0, Number.MAX_SAFE_INTEGER, 0));
  const load1 = round(clampNum(payload.load1, 0, 10_000, 0), 2);
  const load5 = payload.load5 !== undefined ? round(clampNum(payload.load5, 0, 10_000, 0), 2) : undefined;
  const load15 = payload.load15 !== undefined ? round(clampNum(payload.load15, 0, 10_000, 0), 2) : undefined;
  const tcpConn = Math.round(clampNum(payload.tcp_conn, 0, 10_000_000, 0));
  const procs = Math.round(clampNum(payload.procs, 0, 1_000_000, 0));
  const uptimeS = payload.uptime_s !== undefined ? Math.round(clampNum(payload.uptime_s, 0, 1e10, 0)) : undefined;
  const bootTime =
    payload.boot_time !== undefined && Number.isFinite(Number(payload.boot_time)) && Number(payload.boot_time) > 0
      ? Math.round(Number(payload.boot_time))
      : uptimeS !== undefined && uptimeS > 0
        ? Math.floor(sampleTs / 1000) - uptimeS
        : node.boot_time;

  const probes = sanitizeProbes(payload.probes);
  let pingMs: number | null = null;
  if (payload.ping_ms !== undefined && payload.ping_ms !== null && Number.isFinite(Number(payload.ping_ms))) {
    const p = Number(payload.ping_ms);
    if (p >= 0) pingMs = round(p, 2);
  } else {
    const validMs = probes.map((p) => p.ms).filter((v): v is number => v !== null);
    if (validMs.length > 0) {
      pingMs = round(validMs.reduce((acc, v) => acc + v, 0) / validMs.length, 2);
    }
  }

  const os = sanitizeShortString(payload.os, 64) || node.os;
  const arch = sanitizeShortString(payload.arch, 32) || node.arch;
  const kernel = sanitizeShortString(payload.kernel, 64) || node.kernel;
  const cpuModel = sanitizeShortString(payload.cpu_model, 96) || node.cpu_model;
  const cpuCores = Math.round(clampNum(payload.cpu_cores, 0, 4096, node.cpu_cores));
  const agentVersion = sanitizeShortString(payload.agent_version, 32) || node.agent_version;

  const payloadRegion = sanitizeShortString(payload.region, 8).toUpperCase();
  const region = node.region || payloadRegion || detectEdgeCountry(request);

  const clientIp = extractClientIp(request);
  const ipV4 =
    sanitizeShortString(payload.ip_v4, 45) ||
    node.ip_v4 ||
    (isIpv4(clientIp) ? clientIp : '');
  const ipV6 =
    sanitizeShortString(payload.ip_v6, 64) ||
    node.ip_v6 ||
    (isIpv6(clientIp) ? clientIp : '');

  const prevLatest = parseLatestJson(node.latest_json);
  const ramPct = ramTotalMb > 0 ? round((ramUsedMb / ramTotalMb) * 100, 1) : 0;
  const nextPoint: SparklinePoint = {
    t: sampleTs,
    c: round(cpu, 1),
    r: ramPct,
    n: netRxBps + netTxBps,
    p: pingMs !== null ? round(pingMs, 1) : null,
  };
  const sparkline = [...prevLatest.sparkline, nextPoint].slice(-MAX_SPARKLINE_POINTS);

  const latestSnapshot: LatestMetricsSnapshot = {
    ts: sampleTs,
    cpu,
    ram_used_mb: ramUsedMb,
    swap_used_mb: swapUsedMb,
    disk_used_gb: diskUsedGb,
    net_rx_bps: netRxBps,
    net_tx_bps: netTxBps,
    net_rx_bytes: netRxBytes,
    net_tx_bytes: netTxBytes,
    load1,
    ...(load5 !== undefined ? { load5 } : {}),
    ...(load15 !== undefined ? { load15 } : {}),
    tcp_conn: tcpConn,
    procs,
    ...(uptimeS !== undefined ? { uptime_s: uptimeS } : {}),
    ping_ms: pingMs,
    probes,
    sparkline,
  };

  const bucketTs = Math.floor(sampleTs / HOUR_MS) * HOUR_MS;
  const prevBucketTs = node.last_seen_at > 0 ? Math.floor(node.last_seen_at / HOUR_MS) * HOUR_MS : 0;
  const probesJson = probes.length > 0 ? JSON.stringify(probes) : null;

  const statements: SqlStatement[] = [
    {
      sql: `UPDATE nodes SET
        region = ?, os = ?, arch = ?, kernel = ?, cpu_model = ?, cpu_cores = ?,
        ram_total_mb = ?, swap_total_mb = ?, disk_total_gb = ?,
        ip_v4 = ?, ip_v6 = ?, boot_time = ?, agent_version = ?,
        last_seen_at = ?, latest_json = ?, alert_state = 'online'
      WHERE id = ?`,
      params: [
        region,
        os,
        arch,
        kernel,
        cpuModel,
        cpuCores,
        ramTotalMb,
        swapTotalMb,
        diskTotalGb,
        ipV4,
        ipV6,
        bootTime,
        agentVersion,
        sampleTs,
        JSON.stringify(latestSnapshot),
        node.id,
      ],
    },
    {
      sql: `INSERT OR REPLACE INTO metrics_raw (
        node_id, ts, cpu, ram_used_mb, swap_used_mb, disk_used_gb,
        net_rx_bps, net_tx_bps, net_rx_bytes, net_tx_bytes,
        load1, tcp_conn, procs, ping_ms, probes_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        node.id,
        sampleTs,
        cpu,
        ramUsedMb,
        swapUsedMb,
        diskUsedGb,
        netRxBps,
        netTxBps,
        netRxBytes,
        netTxBytes,
        load1,
        tcpConn,
        procs,
        pingMs,
        probesJson,
      ],
    },
    {
      sql: `INSERT INTO metrics_hourly (
        node_id, bucket_ts, samples,
        cpu_avg, cpu_max,
        ram_avg_mb, ram_max_mb,
        disk_max_gb,
        net_rx_avg_bps, net_rx_max_bps,
        net_tx_avg_bps, net_tx_max_bps,
        load1_max, ping_avg_ms
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (node_id, bucket_ts) DO UPDATE SET
        cpu_avg = (metrics_hourly.cpu_avg * metrics_hourly.samples + excluded.cpu_avg) / (metrics_hourly.samples + 1),
        cpu_max = MAX(metrics_hourly.cpu_max, excluded.cpu_max),
        ram_avg_mb = (metrics_hourly.ram_avg_mb * metrics_hourly.samples + excluded.ram_avg_mb) / (metrics_hourly.samples + 1),
        ram_max_mb = MAX(metrics_hourly.ram_max_mb, excluded.ram_max_mb),
        disk_max_gb = MAX(metrics_hourly.disk_max_gb, excluded.disk_max_gb),
        net_rx_avg_bps = (metrics_hourly.net_rx_avg_bps * metrics_hourly.samples + excluded.net_rx_avg_bps) / (metrics_hourly.samples + 1),
        net_rx_max_bps = MAX(metrics_hourly.net_rx_max_bps, excluded.net_rx_max_bps),
        net_tx_avg_bps = (metrics_hourly.net_tx_avg_bps * metrics_hourly.samples + excluded.net_tx_avg_bps) / (metrics_hourly.samples + 1),
        net_tx_max_bps = MAX(metrics_hourly.net_tx_max_bps, excluded.net_tx_max_bps),
        load1_max = MAX(metrics_hourly.load1_max, excluded.load1_max),
        ping_avg_ms = CASE
          WHEN excluded.ping_avg_ms IS NULL THEN metrics_hourly.ping_avg_ms
          WHEN metrics_hourly.ping_avg_ms IS NULL THEN excluded.ping_avg_ms
          ELSE (metrics_hourly.ping_avg_ms * metrics_hourly.samples + excluded.ping_avg_ms) / (metrics_hourly.samples + 1)
        END,
        samples = metrics_hourly.samples + 1`,
      params: [
        node.id,
        bucketTs,
        cpu,
        cpu,
        ramUsedMb,
        ramUsedMb,
        diskUsedGb,
        netRxBps,
        netRxBps,
        netTxBps,
        netTxBps,
        load1,
        pingMs,
      ],
    },
  ];

  if (prevBucketTs === 0 || prevBucketTs < bucketTs) {
    statements.push(
      {
        sql: `DELETE FROM metrics_raw WHERE node_id = ? AND ts < ?`,
        params: [node.id, sampleTs - RAW_RETENTION_MS],
      },
      {
        sql: `DELETE FROM metrics_hourly WHERE node_id = ? AND bucket_ts < ?`,
        params: [node.id, sampleTs - HOURLY_RETENTION_MS],
      }
    );
  }

  await storage.batch(statements);

  return {
    server_ts: sampleTs,
    report_interval_s: node.report_interval_s,
    ping_targets: node.ping_targets,
    recovered_from_offline: node.alert_state === 'offline',
    latest: latestSnapshot,
    ram_total_mb: ramTotalMb,
    disk_total_gb: diskTotalGb,
    region,
  };
}
