-- edge-pulse v0.2 additive migration: resource alert states + agentless HTTP uptime monitors

CREATE TABLE IF NOT EXISTS node_alert_states (
  node_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'ok',
  consecutive_breaches INTEGER NOT NULL DEFAULT 0,
  last_value REAL NOT NULL DEFAULT 0,
  triggered_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (node_id, metric)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET',
  expected_status INTEGER NOT NULL DEFAULT 200,
  keyword TEXT NOT NULL DEFAULT '',
  timeout_ms INTEGER NOT NULL DEFAULT 8000,
  interval_s INTEGER NOT NULL DEFAULT 120,
  fail_threshold INTEGER NOT NULL DEFAULT 1,
  is_public INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  alert_state TEXT NOT NULL DEFAULT 'unknown',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL DEFAULT 0,
  last_status_code INTEGER,
  last_latency_ms REAL,
  last_error TEXT NOT NULL DEFAULT '',
  latest_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS monitor_checks (
  monitor_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  status_code INTEGER,
  latency_ms REAL,
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (monitor_id, ts)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS monitor_hourly (
  monitor_id TEXT NOT NULL,
  bucket_ts INTEGER NOT NULL,
  checks INTEGER NOT NULL,
  ok_checks INTEGER NOT NULL,
  latency_avg_ms REAL,
  latency_max_ms REAL,
  PRIMARY KEY (monitor_id, bucket_ts)
) WITHOUT ROWID;
