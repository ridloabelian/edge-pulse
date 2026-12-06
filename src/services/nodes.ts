import { generateNodeToken, isValidNodeId, sha256Hex, slugifyNodeId } from '../security/crypto.ts';
import { assertSafeMonitorUrl } from '../security/ssrf.ts';
import type { SqlStatement, StorageAdapter } from '../storage/types.ts';
import type {
  EdgePulseEnv,
  HistoryPoint,
  HistoryRange,
  NodeRecord,
  PublicAlertEventView,
  PublicMonitorView,
  PublicNodeView,
  ResourceAlertMetric,
  SiteSettingsMap,
} from '../types.ts';
import { queryAlertEvents } from './alerts.ts';
import { parseLatestJson } from './ingest.ts';
import { listMonitorsForSnapshot } from './monitors.ts';

export async function getSiteSettings(
  storage: StorageAdapter,
  env: EdgePulseEnv
): Promise<SiteSettingsMap> {
  const rows = await storage.query<{ key: string; value: string }>(
    `SELECT key, value FROM settings`
  );
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  const thresholdRaw = Number(
    map.get('offline_threshold_s') ?? env.OFFLINE_THRESHOLD_SECONDS ?? '180'
  );
  const offlineThresholdS =
    Number.isFinite(thresholdRaw) && thresholdRaw >= 15 ? Math.round(thresholdRaw) : 180;

  const publicRaw = map.get('public_dashboard') ?? env.PUBLIC_DASHBOARD ?? 'true';
  const clampPct = (raw: string | undefined): number => {
    const n = Number(raw ?? '0');
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(100, Math.round(n));
  };
  const sustainRaw = Number(map.get('alert_sustain_samples') ?? env.ALERT_SUSTAIN_SAMPLES ?? '2');
  const alertSustainSamples =
    Number.isFinite(sustainRaw) && sustainRaw >= 1
      ? Math.min(10, Math.round(sustainRaw))
      : 2;

  return {
    site_title: (map.get('site_title') ?? env.SITE_TITLE ?? 'Edge Pulse').trim() || 'Edge Pulse',
    public_dashboard: publicRaw !== 'false' && publicRaw !== '0',
    offline_threshold_s: offlineThresholdS,
    telegram_bot_token: (map.get('telegram_bot_token') ?? env.TELEGRAM_BOT_TOKEN ?? '').trim(),
    telegram_chat_id: (map.get('telegram_chat_id') ?? env.TELEGRAM_CHAT_ID ?? '').trim(),
    alert_webhook_url: (map.get('alert_webhook_url') ?? env.ALERT_WEBHOOK_URL ?? '').trim(),
    cpu_alert_threshold: clampPct(map.get('cpu_alert_threshold') ?? env.CPU_ALERT_THRESHOLD),
    ram_alert_threshold: clampPct(map.get('ram_alert_threshold') ?? env.RAM_ALERT_THRESHOLD),
    disk_alert_threshold: clampPct(map.get('disk_alert_threshold') ?? env.DISK_ALERT_THRESHOLD),
    alert_sustain_samples: alertSustainSamples,
  };
}

export async function saveSiteSettings(
  storage: StorageAdapter,
  patch: Partial<{
    site_title: string;
    public_dashboard: boolean;
    offline_threshold_s: number;
    telegram_bot_token: string;
    telegram_chat_id: string;
    alert_webhook_url: string;
    cpu_alert_threshold: number;
    ram_alert_threshold: number;
    disk_alert_threshold: number;
    alert_sustain_samples: number;
  }>
): Promise<void> {
  const entries: Array<[string, string]> = [];
  const disabledMetrics: ResourceAlertMetric[] = [];
  const clampPctVal = (v: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(100, Math.round(n));
  };

  if (patch.site_title !== undefined) {
    entries.push(['site_title', String(patch.site_title).trim().slice(0, 64) || 'Edge Pulse']);
  }
  if (patch.public_dashboard !== undefined) {
    entries.push(['public_dashboard', patch.public_dashboard ? 'true' : 'false']);
  }
  if (patch.offline_threshold_s !== undefined) {
    const val = Math.max(15, Math.min(86400, Math.round(Number(patch.offline_threshold_s) || 180)));
    entries.push(['offline_threshold_s', String(val)]);
  }
  if (patch.telegram_bot_token !== undefined) {
    entries.push(['telegram_bot_token', String(patch.telegram_bot_token).trim()]);
  }
  if (patch.telegram_chat_id !== undefined) {
    entries.push(['telegram_chat_id', String(patch.telegram_chat_id).trim()]);
  }
  if (patch.alert_webhook_url !== undefined) {
    const rawWebhook = String(patch.alert_webhook_url).trim();
    entries.push(['alert_webhook_url', rawWebhook ? assertSafeMonitorUrl(rawWebhook) : '']);
  }
  if (patch.cpu_alert_threshold !== undefined) {
    const val = clampPctVal(patch.cpu_alert_threshold);
    entries.push(['cpu_alert_threshold', String(val)]);
    if (val === 0) disabledMetrics.push('cpu');
  }
  if (patch.ram_alert_threshold !== undefined) {
    const val = clampPctVal(patch.ram_alert_threshold);
    entries.push(['ram_alert_threshold', String(val)]);
    if (val === 0) disabledMetrics.push('ram');
  }
  if (patch.disk_alert_threshold !== undefined) {
    const val = clampPctVal(patch.disk_alert_threshold);
    entries.push(['disk_alert_threshold', String(val)]);
    if (val === 0) disabledMetrics.push('disk');
  }
  if (patch.alert_sustain_samples !== undefined) {
    const n = Number(patch.alert_sustain_samples);
    const val = Number.isFinite(n) ? Math.max(1, Math.min(10, Math.round(n))) : 2;
    entries.push(['alert_sustain_samples', String(val)]);
  }

  if (entries.length === 0 && disabledMetrics.length === 0) return;
  await storage.batch([
    ...entries.map(([key, value]) => ({
      sql: `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`,
      params: [key, value],
    })),
    ...disabledMetrics.map((metric) => ({
      sql: `DELETE FROM node_alert_states WHERE metric = ?`,
      params: [metric],
    })),
  ]);
}

export interface CreateNodeInput {
  id?: string;
  name: string;
  group_name?: string;
  region?: string;
  tags?: string;
  is_public?: boolean;
  report_interval_s?: number;
  ping_targets?: string;
}

export async function createNode(
  storage: StorageAdapter,
  input: CreateNodeInput,
  nowMs = Date.now()
): Promise<{ node: NodeRecord; token: string }> {
  const name = input.name.trim().slice(0, 64);
  if (!name) {
    throw new Error('Node name is required');
  }

  let nodeId = input.id ? input.id.trim().toLowerCase() : slugifyNodeId(name);
  if (!isValidNodeId(nodeId)) {
    throw new Error('Node ID must match ^[a-z0-9][a-z0-9._-]{1,63}$');
  }

  const existing = await storage.queryOne<{ id: string }>(
    `SELECT id FROM nodes WHERE id = ?`,
    [nodeId]
  );
  if (existing) {
    if (input.id) {
      throw new Error(`Node ID "${nodeId}" already exists`);
    }
    nodeId = `${nodeId.slice(0, 50)}-${Math.floor(Math.random() * 9000 + 1000)}`;
  }

  const { token, tokenHash, tokenHint } = await generateNodeToken(nodeId);
  const groupName = (input.group_name ?? 'Default').trim().slice(0, 40) || 'Default';
  const region = (input.region ?? '').trim().toUpperCase().slice(0, 8);
  const tags = (input.tags ?? '').trim().slice(0, 128);
  const isPublic = input.is_public === false ? 0 : 1;
  const reportIntervalS = Math.max(
    10,
    Math.min(3600, Math.round(Number(input.report_interval_s ?? 60) || 60))
  );
  const pingTargets = (input.ping_targets ?? '').trim().slice(0, 256);

  const maxSortRow = await storage.queryOne<{ max_sort: number | null }>(
    `SELECT MAX(sort_order) AS max_sort FROM nodes`
  );
  const sortOrder = Number(maxSortRow?.max_sort ?? -1) + 1;

  await storage.execute(
    `INSERT INTO nodes (
      id, name, group_name, region, tags,
      token_hash, token_hint, is_public, report_interval_s, ping_targets,
      sort_order, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      nodeId,
      name,
      groupName,
      region,
      tags,
      tokenHash,
      tokenHint,
      isPublic,
      reportIntervalS,
      pingTargets,
      sortOrder,
      nowMs,
    ]
  );

  const created = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = ?`, [nodeId]);
  if (!created) {
    throw new Error('Failed to load created node');
  }
  return { node: created, token };
}

export async function updateNode(
  storage: StorageAdapter,
  nodeId: string,
  patch: Partial<{
    name: string;
    group_name: string;
    region: string;
    tags: string;
    is_public: boolean;
    report_interval_s: number;
    ping_targets: string;
    sort_order: number;
  }>
): Promise<NodeRecord | null> {
  const existing = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = ?`, [nodeId]);
  if (!existing) return null;

  const name = patch.name !== undefined ? patch.name.trim().slice(0, 64) || existing.name : existing.name;
  const groupName =
    patch.group_name !== undefined
      ? patch.group_name.trim().slice(0, 40) || 'Default'
      : existing.group_name;
  const region =
    patch.region !== undefined ? patch.region.trim().toUpperCase().slice(0, 8) : existing.region;
  const tags = patch.tags !== undefined ? patch.tags.trim().slice(0, 128) : existing.tags;
  const isPublic =
    patch.is_public !== undefined ? (patch.is_public ? 1 : 0) : existing.is_public;
  const reportIntervalS =
    patch.report_interval_s !== undefined
      ? Math.max(10, Math.min(3600, Math.round(Number(patch.report_interval_s) || 60)))
      : existing.report_interval_s;
  const pingTargets =
    patch.ping_targets !== undefined ? patch.ping_targets.trim().slice(0, 256) : existing.ping_targets;
  const sortOrder =
    patch.sort_order !== undefined && Number.isFinite(Number(patch.sort_order))
      ? Math.round(Number(patch.sort_order))
      : existing.sort_order;

  const statements: SqlStatement[] = [
    {
      sql: `UPDATE nodes SET
        name = ?, group_name = ?, region = ?, tags = ?,
        is_public = ?, report_interval_s = ?, ping_targets = ?, sort_order = ?
      WHERE id = ?`,
      params: [name, groupName, region, tags, isPublic, reportIntervalS, pingTargets, sortOrder, nodeId],
    },
  ];
  if (patch.is_public !== undefined) {
    statements.push({
      sql: `UPDATE alert_events SET is_public = ? WHERE target_kind = 'node' AND target_id = ?`,
      params: [isPublic, nodeId],
    });
  }
  await storage.batch(statements);

  return storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = ?`, [nodeId]);
}

export async function rotateNodeToken(
  storage: StorageAdapter,
  nodeId: string
): Promise<{ id: string; token: string; token_hint: string } | null> {
  const existing = await storage.queryOne<{ id: string }>(`SELECT id FROM nodes WHERE id = ?`, [nodeId]);
  if (!existing) return null;

  const { token, tokenHash, tokenHint } = await generateNodeToken(nodeId);
  await storage.execute(`UPDATE nodes SET token_hash = ?, token_hint = ? WHERE id = ?`, [
    tokenHash,
    tokenHint,
    nodeId,
  ]);
  return { id: nodeId, token, token_hint: tokenHint };
}

export async function deleteNode(storage: StorageAdapter, nodeId: string): Promise<boolean> {
  const existing = await storage.queryOne<{ id: string }>(`SELECT id FROM nodes WHERE id = ?`, [nodeId]);
  if (!existing) return false;
  await storage.batch([
    { sql: `DELETE FROM metrics_raw WHERE node_id = ?`, params: [nodeId] },
    { sql: `DELETE FROM metrics_hourly WHERE node_id = ?`, params: [nodeId] },
    { sql: `DELETE FROM node_alert_states WHERE node_id = ?`, params: [nodeId] },
    { sql: `DELETE FROM alert_events WHERE target_kind = 'node' AND target_id = ?`, params: [nodeId] },
    { sql: `DELETE FROM nodes WHERE id = ?`, params: [nodeId] },
  ]);
  return true;
}

export function toNodeView(
  node: NodeRecord,
  isAdmin: boolean,
  offlineThresholdMs: number,
  nowMs: number,
  activeAlerts: ResourceAlertMetric[] = []
): PublicNodeView {
  const online = node.last_seen_at > 0 && nowMs - node.last_seen_at <= offlineThresholdMs;
  const tags = node.tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const view: PublicNodeView = {
    id: node.id,
    name: node.name,
    group_name: node.group_name,
    region: node.region,
    tags,
    is_public: node.is_public === 1,
    online,
    alert_state: online ? 'online' : node.last_seen_at > 0 ? 'offline' : 'pending',
    report_interval_s: node.report_interval_s,
    ping_targets: node.ping_targets,
    os: node.os,
    arch: node.arch,
    kernel: node.kernel,
    cpu_model: node.cpu_model,
    cpu_cores: node.cpu_cores,
    ram_total_mb: node.ram_total_mb,
    swap_total_mb: node.swap_total_mb,
    disk_total_gb: node.disk_total_gb,
    has_ipv4: Boolean(node.ip_v4),
    has_ipv6: Boolean(node.ip_v6),
    boot_time: node.boot_time,
    agent_version: node.agent_version,
    last_seen_at: node.last_seen_at,
    sort_order: node.sort_order,
    active_alerts: activeAlerts,
    latest: parseLatestJson(node.latest_json),
  };

  if (isAdmin) {
    view.ip_v4 = node.ip_v4;
    view.ip_v6 = node.ip_v6;
    view.token_hint = node.token_hint;
  }

  return view;
}

export interface SnapshotResponse {
  unauthorized?: boolean;
  etag: string;
  data: {
    site_title: string;
    public_dashboard: boolean;
    is_admin: boolean;
    offline_threshold_s: number;
    server_ts: number;
    summary: {
      total: number;
      online: number;
      offline: number;
      avg_cpu: number;
      total_rx_bps: number;
      total_tx_bps: number;
      total_rx_bytes: number;
      total_tx_bytes: number;
    };
    nodes: PublicNodeView[];
    monitor_summary: {
      total: number;
      up: number;
      down: number;
      pending: number;
    };
    monitors: PublicMonitorView[];
    incidents: PublicAlertEventView[];
  };
}

export async function getDashboardSnapshot(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  { isAdmin, now = Date.now() }: { isAdmin: boolean; now?: number }
): Promise<SnapshotResponse> {
  const settings = await getSiteSettings(storage, env);
  if (!isAdmin && !settings.public_dashboard) {
    return {
      unauthorized: true,
      etag: '',
      data: {
        site_title: settings.site_title,
        public_dashboard: false,
        is_admin: false,
        offline_threshold_s: settings.offline_threshold_s,
        server_ts: now,
        summary: {
          total: 0,
          online: 0,
          offline: 0,
          avg_cpu: 0,
          total_rx_bps: 0,
          total_tx_bps: 0,
          total_rx_bytes: 0,
          total_tx_bytes: 0,
        },
        nodes: [],
        monitor_summary: { total: 0, up: 0, down: 0, pending: 0 },
        monitors: [],
        incidents: [],
      },
    };
  }

  const [rows, alertRows, monitorData, incidents] = await Promise.all([
    storage.query<NodeRecord>(`SELECT * FROM nodes ORDER BY sort_order ASC, created_at ASC`),
    storage.query<{ node_id: string; metric: ResourceAlertMetric }>(
      `SELECT node_id, metric FROM node_alert_states WHERE state = 'firing'`
    ),
    listMonitorsForSnapshot(storage, isAdmin),
    queryAlertEvents(storage, { isAdmin, limit: 15 }),
  ]);

  const alertMap = new Map<string, ResourceAlertMetric[]>();
  for (const row of alertRows) {
    const list = alertMap.get(row.node_id) ?? [];
    list.push(row.metric);
    alertMap.set(row.node_id, list);
  }

  const visibleRows = isAdmin ? rows : rows.filter((n) => n.is_public === 1);
  const offlineThresholdMs = settings.offline_threshold_s * 1000;
  const nodes = visibleRows.map((row) =>
    toNodeView(row, isAdmin, offlineThresholdMs, now, alertMap.get(row.id) ?? [])
  );

  let onlineCount = 0;
  let cpuSum = 0;
  let totalRxBps = 0;
  let totalTxBps = 0;
  let totalRxBytes = 0;
  let totalTxBytes = 0;

  for (const node of nodes) {
    if (node.online) {
      onlineCount += 1;
      cpuSum += node.latest.cpu;
      totalRxBps += node.latest.net_rx_bps;
      totalTxBps += node.latest.net_tx_bps;
    }
    totalRxBytes += node.latest.net_rx_bytes;
    totalTxBytes += node.latest.net_tx_bytes;
  }

  const etagFingerprint = await sha256Hex(
    JSON.stringify({
      title: settings.site_title,
      pub: settings.public_dashboard,
      adm: isAdmin,
      thr: settings.offline_threshold_s,
      nodes: nodes.map((n) => [
        n.id,
        n.name,
        n.group_name,
        n.region,
        n.online,
        n.last_seen_at,
        n.sort_order,
        n.latest.ts,
        n.active_alerts,
      ]),
      monitors: monitorData.monitors.map((m) => [
        m.id,
        m.name,
        m.status,
        m.last_checked_at,
        m.last_latency_ms,
        m.sort_order,
      ]),
      incidents: incidents.map((e) => [e.id, e.ts, e.is_public]),
    })
  );

  return {
    etag: `W/"${etagFingerprint.slice(0, 16)}"`,
    data: {
      site_title: settings.site_title,
      public_dashboard: settings.public_dashboard,
      is_admin: isAdmin,
      offline_threshold_s: settings.offline_threshold_s,
      server_ts: now,
      summary: {
        total: nodes.length,
        online: onlineCount,
        offline: nodes.length - onlineCount,
        avg_cpu: onlineCount > 0 ? Math.round((cpuSum / onlineCount) * 10) / 10 : 0,
        total_rx_bps: totalRxBps,
        total_tx_bps: totalTxBps,
        total_rx_bytes: totalRxBytes,
        total_tx_bytes: totalTxBytes,
      },
      nodes,
      monitor_summary: monitorData.summary,
      monitors: monitorData.monitors,
      incidents,
    },
  };
}

const RANGE_MS: Record<HistoryRange, number> = {
  '1h': 3_600_000,
  '6h': 6 * 3_600_000,
  '24h': 24 * 3_600_000,
  '48h': 48 * 3_600_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
  '90d': 90 * 86_400_000,
  '365d': 365 * 86_400_000,
};

export function isValidHistoryRange(value: string): value is HistoryRange {
  return Object.prototype.hasOwnProperty.call(RANGE_MS, value);
}

interface RawMetricRow extends Record<string, unknown> {
  ts: number;
  cpu: number;
  ram_used_mb: number;
  disk_used_gb: number;
  net_rx_bps: number;
  net_tx_bps: number;
  load1: number;
  ping_ms: number | null;
}

interface HourlyMetricRow extends Record<string, unknown> {
  bucket_ts: number;
  samples: number;
  cpu_avg: number;
  cpu_max: number;
  ram_avg_mb: number;
  ram_max_mb: number;
  disk_max_gb: number;
  net_rx_avg_bps: number;
  net_rx_max_bps: number;
  net_tx_avg_bps: number;
  net_tx_max_bps: number;
  load1_max: number;
  ping_avg_ms: number | null;
}

function downsampleRawRows(rows: RawMetricRow[], maxPoints = 180): HistoryPoint[] {
  if (rows.length <= maxPoints) {
    return rows.map((r) => ({
      ts: r.ts,
      cpu: r.cpu,
      cpu_max: r.cpu,
      ram_used_mb: r.ram_used_mb,
      ram_max_mb: r.ram_used_mb,
      disk_used_gb: r.disk_used_gb,
      net_rx_bps: r.net_rx_bps,
      net_rx_max_bps: r.net_rx_bps,
      net_tx_bps: r.net_tx_bps,
      net_tx_max_bps: r.net_tx_bps,
      load1: r.load1,
      ping_ms: r.ping_ms,
    }));
  }

  const bucketSize = Math.ceil(rows.length / maxPoints);
  const points: HistoryPoint[] = [];
  for (let i = 0; i < rows.length; i += bucketSize) {
    const slice = rows.slice(i, i + bucketSize);
    const n = slice.length;
    let cpuSum = 0;
    let cpuMax = 0;
    let ramSum = 0;
    let ramMax = 0;
    let diskMax = 0;
    let rxSum = 0;
    let rxMax = 0;
    let txSum = 0;
    let txMax = 0;
    let loadMax = 0;
    let pingSum = 0;
    let pingCount = 0;

    for (const r of slice) {
      cpuSum += r.cpu;
      if (r.cpu > cpuMax) cpuMax = r.cpu;
      ramSum += r.ram_used_mb;
      if (r.ram_used_mb > ramMax) ramMax = r.ram_used_mb;
      if (r.disk_used_gb > diskMax) diskMax = r.disk_used_gb;
      rxSum += r.net_rx_bps;
      if (r.net_rx_bps > rxMax) rxMax = r.net_rx_bps;
      txSum += r.net_tx_bps;
      if (r.net_tx_bps > txMax) txMax = r.net_tx_bps;
      if (r.load1 > loadMax) loadMax = r.load1;
      if (r.ping_ms !== null && Number.isFinite(r.ping_ms)) {
        pingSum += r.ping_ms;
        pingCount += 1;
      }
    }

    const last = slice[n - 1]!;
    points.push({
      ts: last.ts,
      cpu: Math.round((cpuSum / n) * 100) / 100,
      cpu_max: Math.round(cpuMax * 100) / 100,
      ram_used_mb: Math.round((ramSum / n) * 100) / 100,
      ram_max_mb: Math.round(ramMax * 100) / 100,
      disk_used_gb: diskMax,
      net_rx_bps: Math.round(rxSum / n),
      net_rx_max_bps: rxMax,
      net_tx_bps: Math.round(txSum / n),
      net_tx_max_bps: txMax,
      load1: loadMax,
      ping_ms: pingCount > 0 ? Math.round((pingSum / pingCount) * 100) / 100 : null,
    });
  }
  return points;
}

function downsampleHourlyRows(rows: HourlyMetricRow[], maxPoints = 180): HistoryPoint[] {
  if (rows.length <= maxPoints) {
    return rows.map((r) => ({
      ts: r.bucket_ts,
      cpu: Math.round(r.cpu_avg * 100) / 100,
      cpu_max: Math.round(r.cpu_max * 100) / 100,
      ram_used_mb: Math.round(r.ram_avg_mb * 100) / 100,
      ram_max_mb: Math.round(r.ram_max_mb * 100) / 100,
      disk_used_gb: r.disk_max_gb,
      net_rx_bps: Math.round(r.net_rx_avg_bps),
      net_rx_max_bps: Math.round(r.net_rx_max_bps),
      net_tx_bps: Math.round(r.net_tx_avg_bps),
      net_tx_max_bps: Math.round(r.net_tx_max_bps),
      load1: r.load1_max,
      ping_ms: r.ping_avg_ms !== null ? Math.round(r.ping_avg_ms * 100) / 100 : null,
    }));
  }

  const bucketSize = Math.ceil(rows.length / maxPoints);
  const points: HistoryPoint[] = [];
  for (let i = 0; i < rows.length; i += bucketSize) {
    const slice = rows.slice(i, i + bucketSize);
    let weightSum = 0;
    let cpuWeighted = 0;
    let cpuMax = 0;
    let ramWeighted = 0;
    let ramMax = 0;
    let diskMax = 0;
    let rxWeighted = 0;
    let rxMax = 0;
    let txWeighted = 0;
    let txMax = 0;
    let loadMax = 0;
    let pingWeighted = 0;
    let pingWeight = 0;

    for (const r of slice) {
      const w = Math.max(1, r.samples);
      weightSum += w;
      cpuWeighted += r.cpu_avg * w;
      if (r.cpu_max > cpuMax) cpuMax = r.cpu_max;
      ramWeighted += r.ram_avg_mb * w;
      if (r.ram_max_mb > ramMax) ramMax = r.ram_max_mb;
      if (r.disk_max_gb > diskMax) diskMax = r.disk_max_gb;
      rxWeighted += r.net_rx_avg_bps * w;
      if (r.net_rx_max_bps > rxMax) rxMax = r.net_rx_max_bps;
      txWeighted += r.net_tx_avg_bps * w;
      if (r.net_tx_max_bps > txMax) txMax = r.net_tx_max_bps;
      if (r.load1_max > loadMax) loadMax = r.load1_max;
      if (r.ping_avg_ms !== null && Number.isFinite(r.ping_avg_ms)) {
        pingWeighted += r.ping_avg_ms * w;
        pingWeight += w;
      }
    }

    const last = slice[slice.length - 1]!;
    points.push({
      ts: last.bucket_ts,
      cpu: Math.round((cpuWeighted / weightSum) * 100) / 100,
      cpu_max: Math.round(cpuMax * 100) / 100,
      ram_used_mb: Math.round((ramWeighted / weightSum) * 100) / 100,
      ram_max_mb: Math.round(ramMax * 100) / 100,
      disk_used_gb: diskMax,
      net_rx_bps: Math.round(rxWeighted / weightSum),
      net_rx_max_bps: Math.round(rxMax),
      net_tx_bps: Math.round(txWeighted / weightSum),
      net_tx_max_bps: Math.round(txMax),
      load1: loadMax,
      ping_ms: pingWeight > 0 ? Math.round((pingWeighted / pingWeight) * 100) / 100 : null,
    });
  }
  return points;
}

export async function getNodeHistory(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  nodeId: string,
  range: HistoryRange,
  { isAdmin, now = Date.now() }: { isAdmin: boolean; now?: number }
): Promise<{ status: 200 | 401 | 404; resolution?: 'raw' | 'hourly'; points?: HistoryPoint[] }> {
  const settings = await getSiteSettings(storage, env);
  if (!isAdmin && !settings.public_dashboard) {
    return { status: 401 };
  }

  const node = await storage.queryOne<NodeRecord>(`SELECT id, is_public FROM nodes WHERE id = ?`, [
    nodeId,
  ]);
  if (!node || (!isAdmin && node.is_public !== 1)) {
    return { status: 404 };
  }

  const since = now - RANGE_MS[range];
  if (range === '1h' || range === '6h' || range === '24h' || range === '48h') {
    const rows = await storage.query<RawMetricRow>(
      `SELECT ts, cpu, ram_used_mb, disk_used_gb, net_rx_bps, net_tx_bps, load1, ping_ms
       FROM metrics_raw
       WHERE node_id = ? AND ts >= ?
       ORDER BY ts ASC`,
      [nodeId, since]
    );
    return { status: 200, resolution: 'raw', points: downsampleRawRows(rows) };
  }

  const rows = await storage.query<HourlyMetricRow>(
    `SELECT bucket_ts, samples, cpu_avg, cpu_max, ram_avg_mb, ram_max_mb, disk_max_gb,
            net_rx_avg_bps, net_rx_max_bps, net_tx_avg_bps, net_tx_max_bps, load1_max, ping_avg_ms
     FROM metrics_hourly
     WHERE node_id = ? AND bucket_ts >= ?
     ORDER BY bucket_ts ASC`,
    [nodeId, since]
  );
  return { status: 200, resolution: 'hourly', points: downsampleHourlyRows(rows) };
}
