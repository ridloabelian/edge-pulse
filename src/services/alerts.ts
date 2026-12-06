import { randomHex } from '../security/crypto.ts';
import { validateMonitorUrl } from '../security/ssrf.ts';
import type { SqlStatement, StorageAdapter } from '../storage/types.ts';
import type {
  AlertEventRecord,
  AlertSeverity,
  AlertTargetKind,
  EdgePulseEnv,
  LatestMetricsSnapshot,
  NodeAlertStateRecord,
  NodeRecord,
  PublicAlertEventView,
  ResourceAlertMetric,
  SiteSettingsMap,
} from '../types.ts';
import { getSiteSettings } from './nodes.ts';

export const ALERT_EVENTS_RETENTION_MS = 90 * 86_400_000;

export interface AlertDispatchEvent {
  type:
    | 'offline'
    | 'recovery'
    | 'test'
    | 'resource_high'
    | 'resource_recovery'
    | 'monitor_down'
    | 'monitor_recovery';
  node?: {
    id: string;
    name: string;
    region: string;
  };
  monitor?: {
    id: string;
    name: string;
    url: string;
  };
  metric?: {
    name: ResourceAlertMetric;
    value: number;
    threshold: number;
  };
  is_public?: boolean;
  ts: number;
  text: string;
}

function resolveSeverity(type: AlertDispatchEvent['type']): AlertSeverity {
  if (type === 'offline' || type === 'monitor_down') return 'critical';
  if (type === 'resource_high') return 'warning';
  if (type === 'recovery' || type === 'resource_recovery' || type === 'monitor_recovery') {
    return 'ok';
  }
  return 'info';
}

export function eventToAlertInsertStatement(event: AlertDispatchEvent): SqlStatement | null {
  if (event.type === 'test') return null;
  let targetKind: AlertTargetKind = 'system';
  let targetId = 'system';
  let targetName = 'System';
  if (event.node) {
    targetKind = 'node';
    targetId = event.node.id;
    targetName = event.node.name;
  } else if (event.monitor) {
    targetKind = 'monitor';
    targetId = event.monitor.id;
    targetName = event.monitor.name;
  }
  const id = `evt_${event.ts}_${randomHex(4)}`;
  const isPublic = event.is_public === false ? 0 : 1;
  return {
    sql: `INSERT INTO alert_events (
      id, ts, event_type, target_kind, target_id, target_name, severity, message, is_public
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      id,
      event.ts,
      event.type,
      targetKind,
      targetId,
      targetName,
      resolveSeverity(event.type),
      event.text.slice(0, 500),
      isPublic,
    ],
  };
}

export async function recordAlertEvents(
  storage: StorageAdapter,
  events: readonly AlertDispatchEvent[],
  nowMs = Date.now()
): Promise<void> {
  const statements = events
    .map(eventToAlertInsertStatement)
    .filter((stmt): stmt is SqlStatement => stmt !== null);
  if (statements.length === 0) return;
  statements.push({
    sql: `DELETE FROM alert_events WHERE ts < ?`,
    params: [nowMs - ALERT_EVENTS_RETENTION_MS],
  });
  await storage.batch(statements);
}

export async function sendAlertNotification(
  settings: SiteSettingsMap,
  event: AlertDispatchEvent,
  fetchFn: typeof fetch = fetch
): Promise<{ sent: string[]; errors: string[] }> {
  const sent: string[] = [];
  const errors: string[] = [];

  if (settings.telegram_bot_token && settings.telegram_chat_id) {
    try {
      const url = `https://api.telegram.org/bot${encodeURIComponent(settings.telegram_bot_token)}/sendMessage`;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: settings.telegram_chat_id,
          text: event.text,
          disable_web_page_preview: true,
        }),
      });
      if (!res.ok) {
        errors.push(`telegram:${res.status}`);
      } else {
        sent.push('telegram');
      }
    } catch (err) {
      errors.push(`telegram:${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (settings.alert_webhook_url) {
    const webhookCheck = validateMonitorUrl(settings.alert_webhook_url);
    if (!webhookCheck.ok) {
      errors.push(`webhook:blocked (${webhookCheck.error})`);
    } else {
      try {
        const payload: Record<string, unknown> = {
          event: event.type,
          timestamp: event.ts,
          text: event.text,
        };
        if (event.node) payload.node = event.node;
        if (event.monitor) payload.monitor = event.monitor;
        if (event.metric) payload.metric = event.metric;
        const res = await fetchFn(webhookCheck.url, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        await res.body?.cancel().catch(() => {});
        if (res.status >= 300 && res.status < 400) {
          errors.push(`webhook:redirect-${res.status}`);
        } else if (!res.ok) {
          errors.push(`webhook:${res.status}`);
        } else {
          sent.push('webhook');
        }
      } catch (err) {
        errors.push(`webhook:${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return { sent, errors };
}

const THROTTLE_WINDOW_MS = 60_000;

export async function evaluateOfflineNodes(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  options: { force?: boolean; now?: number; fetchFn?: typeof fetch } = {}
): Promise<{ checked: boolean; skipped?: boolean; offlineCount: number; notified: number }> {
  const now = options.now ?? Date.now();
  const fetchFn = options.fetchFn ?? fetch;

  if (!options.force) {
    const row = await storage.queryOne<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'last_alert_check_at'`
    );
    const lastCheck = Number(row?.value ?? 0);
    if (Number.isFinite(lastCheck) && lastCheck > 0 && now - lastCheck < THROTTLE_WINDOW_MS) {
      return { checked: false, skipped: true, offlineCount: 0, notified: 0 };
    }

    if (!row) {
      const inserted = await storage.execute(
        `INSERT OR IGNORE INTO settings (key, value) VALUES ('last_alert_check_at', ?)`,
        [String(now)]
      );
      if (inserted.changes === 0) {
        return { checked: false, skipped: true, offlineCount: 0, notified: 0 };
      }
    } else {
      const updated = await storage.execute(
        `UPDATE settings SET value = ?
         WHERE key = 'last_alert_check_at' AND CAST(value AS INTEGER) <= ?`,
        [String(now), now - THROTTLE_WINDOW_MS]
      );
      if (updated.changes === 0) {
        return { checked: false, skipped: true, offlineCount: 0, notified: 0 };
      }
    }
  } else {
    await storage.execute(
      `INSERT OR REPLACE INTO settings (key, value) VALUES ('last_alert_check_at', ?)`,
      [String(now)]
    );
  }

  const settings = await getSiteSettings(storage, env);
  const thresholdMs = settings.offline_threshold_s * 1000;
  const nodes = await storage.query<
    Pick<NodeRecord, 'id' | 'name' | 'region' | 'is_public' | 'last_seen_at' | 'alert_state'>
  >(`SELECT id, name, region, is_public, last_seen_at, alert_state FROM nodes WHERE last_seen_at > 0`);

  const newlyOffline = nodes.filter(
    (node) => now - node.last_seen_at > thresholdMs && node.alert_state !== 'offline'
  );

  if (newlyOffline.length === 0) {
    return { checked: true, offlineCount: 0, notified: 0 };
  }

  const offlineEvents: AlertDispatchEvent[] = newlyOffline.map((node) => {
    const downForSec = Math.round((now - node.last_seen_at) / 1000);
    const regionTag = node.region ? ` [${node.region}]` : '';
    return {
      type: 'offline',
      node: { id: node.id, name: node.name, region: node.region },
      is_public: node.is_public === 1,
      ts: now,
      text: `[${settings.site_title}] OFFLINE: ${node.name}${regionTag} (${node.id}) silent for ${downForSec}s`,
    };
  });

  const statements: SqlStatement[] = newlyOffline.map((node) => ({
    sql: `UPDATE nodes SET alert_state = 'offline' WHERE id = ?`,
    params: [node.id],
  }));
  for (const ev of offlineEvents) {
    const stmt = eventToAlertInsertStatement(ev);
    if (stmt) statements.push(stmt);
  }
  statements.push({
    sql: `DELETE FROM alert_events WHERE ts < ?`,
    params: [now - ALERT_EVENTS_RETENTION_MS],
  });
  await storage.batch(statements);

  let notified = 0;
  for (const ev of offlineEvents) {
    const res = await sendAlertNotification(settings, ev, fetchFn);
    if (res.sent.length > 0) notified += 1;
  }

  return { checked: true, offlineCount: newlyOffline.length, notified };
}

export async function notifyNodeRecovered(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  node: Pick<NodeRecord, 'id' | 'name' | 'region'> & { is_public?: number },
  now = Date.now(),
  fetchFn: typeof fetch = fetch
): Promise<{ sent: string[]; errors: string[] }> {
  const settings = await getSiteSettings(storage, env);
  const regionTag = node.region ? ` [${node.region}]` : '';
  const event: AlertDispatchEvent = {
    type: 'recovery',
    node: { id: node.id, name: node.name, region: node.region },
    is_public: node.is_public !== 0,
    ts: now,
    text: `[${settings.site_title}] RECOVERED: ${node.name}${regionTag} (${node.id}) is back online`,
  };
  await recordAlertEvents(storage, [event], now);
  return sendAlertNotification(settings, event, fetchFn);
}

export async function sendTestAlert(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  now = Date.now(),
  fetchFn: typeof fetch = fetch
): Promise<{ sent: string[]; errors: string[] }> {
  const settings = await getSiteSettings(storage, env);
  return sendAlertNotification(
    settings,
    {
      type: 'test',
      node: { id: 'test-node', name: 'Test Node', region: 'EDGE' },
      ts: now,
      text: `[${settings.site_title}] TEST ALERT: Notification channel configured properly`,
    },
    fetchFn
  );
}

export async function dispatchAlertEvents(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  events: readonly AlertDispatchEvent[],
  fetchFn: typeof fetch = fetch
): Promise<number> {
  if (events.length === 0) return 0;
  const settings = await getSiteSettings(storage, env);
  let notified = 0;
  for (const event of events) {
    const res = await sendAlertNotification(settings, event, fetchFn);
    if (res.sent.length > 0) notified += 1;
  }
  return notified;
}

export async function evaluateResourceThresholds(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  nodeInfo: {
    id: string;
    name: string;
    region: string;
    is_public?: number;
    ram_total_mb: number;
    disk_total_gb: number;
  },
  latest: LatestMetricsSnapshot,
  nowMs = Date.now()
): Promise<AlertDispatchEvent[]> {
  const settings = await getSiteSettings(storage, env);
  const thresholds: Record<ResourceAlertMetric, number> = {
    cpu: settings.cpu_alert_threshold,
    ram: settings.ram_alert_threshold,
    disk: settings.disk_alert_threshold,
  };

  if (thresholds.cpu <= 0 && thresholds.ram <= 0 && thresholds.disk <= 0) {
    return [];
  }

  const existingRows = await storage.query<NodeAlertStateRecord & Record<string, unknown>>(
    `SELECT * FROM node_alert_states WHERE node_id = ?`,
    [nodeInfo.id]
  );
  const stateMap = new Map<ResourceAlertMetric, NodeAlertStateRecord>();
  for (const row of existingRows) {
    stateMap.set(row.metric, row);
  }

  const values: Record<ResourceAlertMetric, number | null> = {
    cpu: Math.round(latest.cpu * 10) / 10,
    ram:
      nodeInfo.ram_total_mb > 0
        ? Math.round((latest.ram_used_mb / nodeInfo.ram_total_mb) * 1000) / 10
        : null,
    disk:
      nodeInfo.disk_total_gb > 0
        ? Math.round((latest.disk_used_gb / nodeInfo.disk_total_gb) * 1000) / 10
        : null,
  };

  const sustain = Math.max(1, settings.alert_sustain_samples);
  const regionTag = nodeInfo.region ? ` [${nodeInfo.region}]` : '';
  const events: AlertDispatchEvent[] = [];
  const statements: SqlStatement[] = [];

  for (const metric of ['cpu', 'ram', 'disk'] as const) {
    const threshold = thresholds[metric];
    const value = values[metric];
    if (threshold <= 0 || value === null || !Number.isFinite(value)) continue;

    const prev = stateMap.get(metric);
    const prevState: 'ok' | 'firing' = prev?.state === 'firing' ? 'firing' : 'ok';
    const prevBreaches = Number(prev?.consecutive_breaches ?? 0);
    const prevTriggeredAt = Number(prev?.triggered_at ?? 0);

    const recoveryCutoff = threshold > 5 ? threshold - 5 : threshold;
    let nextState: 'ok' | 'firing' = prevState;
    let nextBreaches = prevBreaches;
    let nextTriggeredAt = prevTriggeredAt;

    if (value >= threshold) {
      nextBreaches = prevBreaches + 1;
      if (prevState !== 'firing' && nextBreaches >= sustain) {
        nextState = 'firing';
        nextTriggeredAt = nowMs;
        events.push({
          type: 'resource_high',
          node: { id: nodeInfo.id, name: nodeInfo.name, region: nodeInfo.region },
          metric: { name: metric, value, threshold },
          is_public: nodeInfo.is_public !== 0,
          ts: nowMs,
          text: `[${settings.site_title}] HIGH ${metric.toUpperCase()}: ${nodeInfo.name}${regionTag} (${nodeInfo.id}) at ${value}% (threshold ${threshold}%)`,
        });
      }
    } else if (prevState === 'firing') {
      if (value < recoveryCutoff) {
        nextState = 'ok';
        nextBreaches = 0;
        nextTriggeredAt = 0;
        events.push({
          type: 'resource_recovery',
          node: { id: nodeInfo.id, name: nodeInfo.name, region: nodeInfo.region },
          metric: { name: metric, value, threshold },
          is_public: nodeInfo.is_public !== 0,
          ts: nowMs,
          text: `[${settings.site_title}] NORMAL ${metric.toUpperCase()}: ${nodeInfo.name}${regionTag} (${nodeInfo.id}) back to ${value}% (threshold ${threshold}%)`,
        });
      }
      // Inside hysteresis band [recoveryCutoff, threshold): keep firing without flapping
    } else {
      nextState = 'ok';
      nextBreaches = 0;
      nextTriggeredAt = 0;
    }

    const changed =
      prev !== undefined ||
      nextState !== 'ok' ||
      nextBreaches !== 0;

    if (
      changed &&
      (!prev ||
        prevState !== nextState ||
        prevBreaches !== nextBreaches ||
        prevTriggeredAt !== nextTriggeredAt ||
        (nextState === 'firing' && prev.last_value !== value))
    ) {
      statements.push({
        sql: `INSERT OR REPLACE INTO node_alert_states (
          node_id, metric, state, consecutive_breaches, last_value, triggered_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [nodeInfo.id, metric, nextState, nextBreaches, value, nextTriggeredAt, nowMs],
      });
    }
  }

  if (events.length > 0) {
    for (const ev of events) {
      const stmt = eventToAlertInsertStatement(ev);
      if (stmt) statements.push(stmt);
    }
    statements.push({
      sql: `DELETE FROM alert_events WHERE ts < ?`,
      params: [nowMs - ALERT_EVENTS_RETENTION_MS],
    });
  }

  if (statements.length > 0) {
    await storage.batch(statements);
  }

  return events;
}

export function toAlertEventView(row: AlertEventRecord): PublicAlertEventView {
  return {
    id: row.id,
    ts: Number(row.ts),
    event_type: row.event_type,
    target_kind: row.target_kind,
    target_id: row.target_id,
    target_name: row.target_name,
    severity: row.severity,
    message: row.message,
    is_public: Number(row.is_public) === 1,
  };
}

export async function queryAlertEvents(
  storage: StorageAdapter,
  options: {
    isAdmin: boolean;
    limit?: number;
    targetKind?: AlertTargetKind;
    targetId?: string;
  }
): Promise<PublicAlertEventView[]> {
  const limit = Math.max(1, Math.min(100, Math.round(Number(options.limit ?? 25) || 25)));
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (!options.isAdmin) {
    where.push('is_public = 1');
  }
  if (options.targetKind) {
    where.push('target_kind = ?');
    params.push(options.targetKind);
  }
  if (options.targetId) {
    where.push('target_id = ?');
    params.push(options.targetId);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await storage.query<AlertEventRecord & Record<string, unknown>>(
    `SELECT * FROM alert_events ${whereSql} ORDER BY ts DESC LIMIT ?`,
    [...params, limit]
  );
  return rows.map(toAlertEventView);
}

export async function listAlertEvents(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  options: {
    isAdmin: boolean;
    limit?: number;
    targetKind?: AlertTargetKind;
    targetId?: string;
  }
): Promise<{ unauthorized?: boolean; incidents: PublicAlertEventView[] }> {
  const settings = await getSiteSettings(storage, env);
  if (!options.isAdmin && !settings.public_dashboard) {
    return { unauthorized: true, incidents: [] };
  }
  const incidents = await queryAlertEvents(storage, options);
  return { incidents };
}
