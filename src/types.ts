import type { D1DatabaseLike } from './storage/d1.ts';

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
}
