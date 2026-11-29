import type { StorageAdapter } from '../storage/types.ts';
import type { EdgePulseEnv, NodeRecord, SiteSettingsMap } from '../types.ts';
import { getSiteSettings } from './nodes.ts';

export interface AlertDispatchEvent {
  type: 'offline' | 'recovery' | 'test';
  node: {
    id: string;
    name: string;
    region: string;
  };
  ts: number;
  text: string;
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
    try {
      const res = await fetchFn(settings.alert_webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: event.type,
          node: event.node,
          timestamp: event.ts,
          text: event.text,
        }),
      });
      if (!res.ok) {
        errors.push(`webhook:${res.status}`);
      } else {
        sent.push('webhook');
      }
    } catch (err) {
      errors.push(`webhook:${err instanceof Error ? err.message : String(err)}`);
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
  const nodes = await storage.query<Pick<NodeRecord, 'id' | 'name' | 'region' | 'last_seen_at' | 'alert_state'>>(
    `SELECT id, name, region, last_seen_at, alert_state FROM nodes WHERE last_seen_at > 0`
  );

  const newlyOffline = nodes.filter(
    (node) => now - node.last_seen_at > thresholdMs && node.alert_state !== 'offline'
  );

  if (newlyOffline.length === 0) {
    return { checked: true, offlineCount: 0, notified: 0 };
  }

  await storage.batch(
    newlyOffline.map((node) => ({
      sql: `UPDATE nodes SET alert_state = 'offline' WHERE id = ?`,
      params: [node.id],
    }))
  );

  let notified = 0;
  for (const node of newlyOffline) {
    const downForSec = Math.round((now - node.last_seen_at) / 1000);
    const regionTag = node.region ? ` [${node.region}]` : '';
    const res = await sendAlertNotification(
      settings,
      {
        type: 'offline',
        node: { id: node.id, name: node.name, region: node.region },
        ts: now,
        text: `[${settings.site_title}] OFFLINE: ${node.name}${regionTag} (${node.id}) silent for ${downForSec}s`,
      },
      fetchFn
    );
    if (res.sent.length > 0) notified += 1;
  }

  return { checked: true, offlineCount: newlyOffline.length, notified };
}

export async function notifyNodeRecovered(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  node: Pick<NodeRecord, 'id' | 'name' | 'region'>,
  now = Date.now(),
  fetchFn: typeof fetch = fetch
): Promise<{ sent: string[]; errors: string[] }> {
  const settings = await getSiteSettings(storage, env);
  const regionTag = node.region ? ` [${node.region}]` : '';
  return sendAlertNotification(
    settings,
    {
      type: 'recovery',
      node: { id: node.id, name: node.name, region: node.region },
      ts: now,
      text: `[${settings.site_title}] RECOVERED: ${node.name}${regionTag} (${node.id}) is back online`,
    },
    fetchFn
  );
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
