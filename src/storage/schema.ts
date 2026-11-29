import type { StorageAdapter } from './types.ts';

export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS nodes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    group_name TEXT NOT NULL DEFAULT 'Default',
    region TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL,
    token_hint TEXT NOT NULL,
    is_public INTEGER NOT NULL DEFAULT 1,
    report_interval_s INTEGER NOT NULL DEFAULT 60,
    ping_targets TEXT NOT NULL DEFAULT '',
    os TEXT NOT NULL DEFAULT '',
    arch TEXT NOT NULL DEFAULT '',
    kernel TEXT NOT NULL DEFAULT '',
    cpu_model TEXT NOT NULL DEFAULT '',
    cpu_cores INTEGER NOT NULL DEFAULT 0,
    ram_total_mb REAL NOT NULL DEFAULT 0,
    swap_total_mb REAL NOT NULL DEFAULT 0,
    disk_total_gb REAL NOT NULL DEFAULT 0,
    ip_v4 TEXT NOT NULL DEFAULT '',
    ip_v6 TEXT NOT NULL DEFAULT '',
    boot_time INTEGER NOT NULL DEFAULT 0,
    agent_version TEXT NOT NULL DEFAULT '',
    last_seen_at INTEGER NOT NULL DEFAULT 0,
    latest_json TEXT NOT NULL DEFAULT '{}',
    alert_state TEXT NOT NULL DEFAULT 'unknown',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS metrics_raw (
    node_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    cpu REAL NOT NULL,
    ram_used_mb REAL NOT NULL,
    swap_used_mb REAL NOT NULL,
    disk_used_gb REAL NOT NULL,
    net_rx_bps REAL NOT NULL,
    net_tx_bps REAL NOT NULL,
    net_rx_bytes INTEGER NOT NULL,
    net_tx_bytes INTEGER NOT NULL,
    load1 REAL NOT NULL,
    tcp_conn INTEGER NOT NULL,
    procs INTEGER NOT NULL,
    ping_ms REAL,
    probes_json TEXT,
    PRIMARY KEY (node_id, ts)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS metrics_hourly (
    node_id TEXT NOT NULL,
    bucket_ts INTEGER NOT NULL,
    samples INTEGER NOT NULL,
    cpu_avg REAL NOT NULL,
    cpu_max REAL NOT NULL,
    ram_avg_mb REAL NOT NULL,
    ram_max_mb REAL NOT NULL,
    disk_max_gb REAL NOT NULL,
    net_rx_avg_bps REAL NOT NULL,
    net_rx_max_bps REAL NOT NULL,
    net_tx_avg_bps REAL NOT NULL,
    net_tx_max_bps REAL NOT NULL,
    load1_max REAL NOT NULL,
    ping_avg_ms REAL,
    PRIMARY KEY (node_id, bucket_ts)
  ) WITHOUT ROWID`,
];

export async function initSchema(storage: StorageAdapter): Promise<void> {
  await storage.batch(SCHEMA_STATEMENTS.map((sql) => ({ sql })));
}
