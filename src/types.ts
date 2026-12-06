import type { D1DatabaseLike } from './storage/d1.ts';

export interface RateLimitBindingLike {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>;
}

export interface EdgePulseEnv {
  DB?: D1DatabaseLike;
  TURSO_DATABASE_URL?: string;
  TURSO_AUTH_TOKEN?: string;
  ADMIN_PASSWORD?: string;
  JWT_SECRET?: string;
  CRON_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  ALERT_WEBHOOK_URL?: string;
  OFFLINE_THRESHOLD_SECONDS?: string;
  PUBLIC_DASHBOARD?: string;
  SITE_TITLE?: string;
  CPU_ALERT_THRESHOLD?: string;
  RAM_ALERT_THRESHOLD?: string;
  DISK_ALERT_THRESHOLD?: string;
  ALERT_SUSTAIN_SAMPLES?: string;
  AUTH_LIMIT?: RateLimitBindingLike;
  INGEST_LIMIT?: RateLimitBindingLike;
  READ_LIMIT?: RateLimitBindingLike;
}

export type ResourceAlertMetric = 'cpu' | 'ram' | 'disk';

export interface NodeAlertStateRecord {
  node_id: string;
  metric: ResourceAlertMetric;
  state: 'ok' | 'firing';
  consecutive_breaches: number;
  last_value: number;
  triggered_at: number;
  updated_at: number;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export interface SparklinePoint {
  t: number;
  c: number;
  r: number;
  n: number;
  p: number | null;
}

export interface ProbeResult {
  name: string;
  target: string;
  ms: number | null;
  loss?: number;
}

export interface LatestMetricsSnapshot {
  ts?: number;
  cpu: number;
  ram_used_mb: number;
  swap_used_mb: number;
  disk_used_gb: number;
  net_rx_bps: number;
  net_tx_bps: number;
  net_rx_bytes: number;
  net_tx_bytes: number;
  load1: number;
  load5?: number;
  load15?: number;
  tcp_conn: number;
  procs: number;
  uptime_s?: number;
  ping_ms: number | null;
  probes: ProbeResult[];
  sparkline: SparklinePoint[];
}

export interface NodeRecord {
  id: string;
  name: string;
  group_name: string;
  region: string;
  tags: string;
  token_hash: string;
  token_hint: string;
  is_public: number;
  report_interval_s: number;
  ping_targets: string;
  os: string;
  arch: string;
  kernel: string;
  cpu_model: string;
  cpu_cores: number;
  ram_total_mb: number;
  swap_total_mb: number;
  disk_total_gb: number;
  ip_v4: string;
  ip_v6: string;
  boot_time: number;
  agent_version: string;
  last_seen_at: number;
  latest_json: string;
  alert_state: string;
  sort_order: number;
  created_at: number;
}

export interface PublicNodeView {
  id: string;
  name: string;
  group_name: string;
  region: string;
  tags: string[];
  is_public: boolean;
  online: boolean;
  alert_state: string;
  report_interval_s: number;
  ping_targets: string;
  os: string;
  arch: string;
  kernel: string;
  cpu_model: string;
  cpu_cores: number;
  ram_total_mb: number;
  swap_total_mb: number;
  disk_total_gb: number;
  has_ipv4: boolean;
  has_ipv6: boolean;
  ip_v4?: string;
  ip_v6?: string;
  token_hint?: string;
  boot_time: number;
  agent_version: string;
  last_seen_at: number;
  sort_order: number;
  active_alerts: ResourceAlertMetric[];
  latest: LatestMetricsSnapshot;
}

export interface IngestPayload {
  ts?: number;
  cpu?: number;
  ram_used_mb?: number;
  ram_total_mb?: number;
  swap_used_mb?: number;
  swap_total_mb?: number;
  disk_used_gb?: number;
  disk_total_gb?: number;
  net_rx_bps?: number;
  net_tx_bps?: number;
  net_rx_bytes?: number;
  net_tx_bytes?: number;
  load1?: number;
  load5?: number;
  load15?: number;
  tcp_conn?: number;
  procs?: number;
  uptime_s?: number;
  boot_time?: number;
  ping_ms?: number | null;
  probes?: ProbeResult[];
  os?: string;
  arch?: string;
  kernel?: string;
  cpu_model?: string;
  cpu_cores?: number;
  ip_v4?: string;
  ip_v6?: string;
  region?: string;
  agent_version?: string;
}

export type HistoryRange = '1h' | '6h' | '24h' | '48h' | '7d' | '30d' | '90d' | '365d';

export interface HistoryPoint {
  ts: number;
  cpu: number;
  cpu_max?: number;
  ram_used_mb: number;
  ram_max_mb?: number;
  disk_used_gb: number;
  net_rx_bps: number;
  net_rx_max_bps?: number;
  net_tx_bps: number;
  net_tx_max_bps?: number;
  load1: number;
  ping_ms: number | null;
}

export interface SiteSettingsMap {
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
}

export type MonitorMethod = 'GET' | 'HEAD';
export type MonitorStatus = 'pending' | 'up' | 'down';

export interface MonitorSparkPoint {
  t: number;
  ok: 0 | 1;
  ms: number | null;
  code: number | null;
}

export interface MonitorLatestSnapshot {
  checks: MonitorSparkPoint[];
}

export interface MonitorRecord {
  id: string;
  name: string;
  url: string;
  method: MonitorMethod;
  expected_status: number;
  keyword: string;
  timeout_ms: number;
  interval_s: number;
  fail_threshold: number;
  is_public: number;
  enabled: number;
  status: MonitorStatus;
  alert_state: string;
  consecutive_failures: number;
  last_checked_at: number;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string;
  latest_json: string;
  sort_order: number;
  created_at: number;
}

export interface PublicMonitorView {
  id: string;
  name: string;
  url: string;
  method: MonitorMethod;
  expected_status: number;
  has_keyword: boolean;
  keyword?: string;
  timeout_ms: number;
  interval_s: number;
  fail_threshold: number;
  is_public: boolean;
  enabled: boolean;
  status: MonitorStatus;
  alert_state: string;
  consecutive_failures: number;
  last_checked_at: number;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_error: string;
  uptime_recent_pct: number | null;
  sort_order: number;
  checks: MonitorSparkPoint[];
}

export interface MonitorHistoryPoint {
  ts: number;
  uptime_pct: number;
  checks: number;
  ok_checks: number;
  latency_ms: number | null;
  latency_max_ms?: number | null;
  status_code?: number | null;
  error?: string;
}

export type AlertEventType =
  | 'offline'
  | 'recovery'
  | 'resource_high'
  | 'resource_recovery'
  | 'monitor_down'
  | 'monitor_recovery';

export type AlertTargetKind = 'node' | 'monitor' | 'system';
export type AlertSeverity = 'critical' | 'warning' | 'ok' | 'info';

export interface AlertEventRecord {
  id: string;
  ts: number;
  event_type: string;
  target_kind: AlertTargetKind;
  target_id: string;
  target_name: string;
  severity: AlertSeverity;
  message: string;
  is_public: number;
}

export interface PublicAlertEventView {
  id: string;
  ts: number;
  event_type: string;
  target_kind: AlertTargetKind;
  target_id: string;
  target_name: string;
  severity: AlertSeverity;
  message: string;
  is_public: boolean;
}
