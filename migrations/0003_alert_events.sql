-- edge-pulse v0.3 additive migration: persistent alert / incident event history

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_alert_events_ts ON alert_events (ts DESC);
CREATE INDEX IF NOT EXISTS idx_alert_events_target ON alert_events (target_kind, target_id, ts DESC);
