import { isValidNodeId, slugifyNodeId } from '../security/crypto.ts';
import { assertSafeMonitorUrl, validateMonitorUrl } from '../security/ssrf.ts';
import type { SqlStatement, StorageAdapter } from '../storage/types.ts';
import type {
  EdgePulseEnv,
  HistoryRange,
  MonitorHistoryPoint,
  MonitorLatestSnapshot,
  MonitorMethod,
  MonitorRecord,
  MonitorSparkPoint,
  MonitorStatus,
  PublicMonitorView,
} from '../types.ts';
import {
  ALERT_EVENTS_RETENTION_MS,
  dispatchAlertEvents,
  eventToAlertInsertStatement,
  type AlertDispatchEvent,
} from './alerts.ts';
import { getSiteSettings } from './nodes.ts';

export const MONITOR_RAW_RETENTION_MS = 48 * 3_600_000;
export const MONITOR_HOURLY_RETENTION_MS = 365 * 86_400_000;
const HOUR_MS = 3_600_000;
const THROTTLE_WINDOW_MS = 60_000;
const MAX_REDIRECTS = 5;
const MAX_KEYWORD_BYTES = 64 * 1024;
const MAX_SPARK_CHECKS = 30;
const BATCH_CONCURRENCY = 5;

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

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function parseExpectedStatus(raw: unknown, fallback = 200): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isInteger(num) || (num !== 0 && (num < 100 || num > 599))) {
    throw new Error('expected_status must be 0 (any 2xx) or an HTTP code between 100 and 599');
  }
  return num;
}

export function parseMonitorLatestJson(raw: string): MonitorLatestSnapshot {
  try {
    const parsed = JSON.parse(raw) as Partial<MonitorLatestSnapshot>;
    const checks: MonitorSparkPoint[] = Array.isArray(parsed.checks)
      ? parsed.checks
          .filter((c): c is MonitorSparkPoint => Boolean(c && typeof c === 'object'))
          .map((c) => ({
            t: Number(c.t ?? 0),
            ok: c.ok === 1 ? 1 : 0,
            ms: typeof c.ms === 'number' && Number.isFinite(c.ms) ? c.ms : null,
            code: typeof c.code === 'number' && Number.isFinite(c.code) ? c.code : null,
          }))
      : [];
    return { checks };
  } catch {
    return { checks: [] };
  }
}

export function toMonitorView(row: MonitorRecord, isAdmin: boolean): PublicMonitorView {
  const latest = parseMonitorLatestJson(row.latest_json);
  const okCount = latest.checks.reduce((acc, c) => acc + (c.ok === 1 ? 1 : 0), 0);
  const uptimeRecentPct =
    latest.checks.length > 0 ? Math.round((okCount / latest.checks.length) * 1000) / 10 : null;

  const view: PublicMonitorView = {
    id: row.id,
    name: row.name,
    url: row.url,
    method: row.method === 'HEAD' ? 'HEAD' : 'GET',
    expected_status: Number(row.expected_status),
    has_keyword: Boolean(row.keyword),
    timeout_ms: Number(row.timeout_ms),
    interval_s: Number(row.interval_s),
    fail_threshold: Number(row.fail_threshold),
    is_public: row.is_public === 1,
    enabled: row.enabled === 1,
    status: row.status === 'up' ? 'up' : row.status === 'down' ? 'down' : 'pending',
    alert_state: row.alert_state,
    consecutive_failures: Number(row.consecutive_failures ?? 0),
    last_checked_at: Number(row.last_checked_at ?? 0),
    last_status_code:
      row.last_status_code !== null && row.last_status_code !== undefined
        ? Number(row.last_status_code)
        : null,
    last_latency_ms:
      row.last_latency_ms !== null && row.last_latency_ms !== undefined
        ? Number(row.last_latency_ms)
        : null,
    last_error: row.last_error ?? '',
    uptime_recent_pct: uptimeRecentPct,
    sort_order: Number(row.sort_order ?? 0),
    checks: latest.checks,
  };

  if (isAdmin) {
    view.keyword = row.keyword ?? '';
  }

  return view;
}

export async function listMonitorsForSnapshot(
  storage: StorageAdapter,
  isAdmin: boolean
): Promise<{
  monitors: PublicMonitorView[];
  summary: { total: number; up: number; down: number; pending: number };
}> {
  const rows = await storage.query<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors ORDER BY sort_order ASC, created_at ASC`
  );
  const visible = isAdmin ? rows : rows.filter((m) => m.is_public === 1);
  const monitors = visible.map((row) => toMonitorView(row, isAdmin));
  let up = 0;
  let down = 0;
  let pending = 0;
  for (const m of monitors) {
    if (m.status === 'up') up += 1;
    else if (m.status === 'down') down += 1;
    else pending += 1;
  }
  return {
    monitors,
    summary: { total: monitors.length, up, down, pending },
  };
}

export interface CreateMonitorInput {
  id?: string;
  name: string;
  url: string;
  method?: string;
  expected_status?: number;
  keyword?: string;
  timeout_ms?: number;
  interval_s?: number;
  fail_threshold?: number;
  is_public?: boolean;
  enabled?: boolean;
}

export async function createMonitor(
  storage: StorageAdapter,
  input: CreateMonitorInput,
  nowMs = Date.now()
): Promise<MonitorRecord> {
  const name = String(input.name ?? '').trim().slice(0, 64);
  if (!name) {
    throw new Error('Monitor name is required');
  }

  const safeUrl = assertSafeMonitorUrl(String(input.url ?? ''));
  let monitorId = input.id ? input.id.trim().toLowerCase() : slugifyNodeId(name);
  if (!isValidNodeId(monitorId)) {
    throw new Error('Monitor ID must match ^[a-z0-9][a-z0-9._-]{1,63}$');
  }

  const existing = await storage.queryOne<{ id: string }>(
    `SELECT id FROM monitors WHERE id = ?`,
    [monitorId]
  );
  if (existing) {
    if (input.id) {
      throw new Error(`Monitor ID "${monitorId}" already exists`);
    }
    monitorId = `${monitorId.slice(0, 50)}-${Math.floor(Math.random() * 9000 + 1000)}`;
  }

  const keyword = String(input.keyword ?? '').trim().slice(0, 128);
  const method: MonitorMethod =
    String(input.method ?? '').toUpperCase() === 'HEAD' && !keyword ? 'HEAD' : 'GET';
  const expectedStatus = parseExpectedStatus(input.expected_status, 200);
  const timeoutMs = clampInt(input.timeout_ms, 1000, 15000, 8000);
  const intervalS = clampInt(input.interval_s, 60, 3600, 120);
  const failThreshold = clampInt(input.fail_threshold, 1, 5, 1);
  const isPublic = input.is_public === false ? 0 : 1;
  const enabled = input.enabled === false ? 0 : 1;

  const maxSortRow = await storage.queryOne<{ max_sort: number | null }>(
    `SELECT MAX(sort_order) AS max_sort FROM monitors`
  );
  const sortOrder = Number(maxSortRow?.max_sort ?? -1) + 1;

  await storage.execute(
    `INSERT INTO monitors (
      id, name, url, method, expected_status, keyword,
      timeout_ms, interval_s, fail_threshold, is_public, enabled,
      sort_order, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      monitorId,
      name,
      safeUrl,
      method,
      expectedStatus,
      keyword,
      timeoutMs,
      intervalS,
      failThreshold,
      isPublic,
      enabled,
      sortOrder,
      nowMs,
    ]
  );

  const created = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors WHERE id = ?`,
    [monitorId]
  );
  if (!created) {
    throw new Error('Failed to load created monitor');
  }
  return created;
}

export async function updateMonitor(
  storage: StorageAdapter,
  monitorId: string,
  patch: Partial<{
    name: string;
    url: string;
    method: string;
    expected_status: number;
    keyword: string;
    timeout_ms: number;
    interval_s: number;
    fail_threshold: number;
    is_public: boolean;
    enabled: boolean;
    sort_order: number;
  }>
): Promise<MonitorRecord | null> {
  const existing = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors WHERE id = ?`,
    [monitorId]
  );
  if (!existing) return null;

  const name =
    patch.name !== undefined ? patch.name.trim().slice(0, 64) || existing.name : existing.name;
  const url = patch.url !== undefined ? assertSafeMonitorUrl(patch.url) : existing.url;
  const keyword =
    patch.keyword !== undefined ? patch.keyword.trim().slice(0, 128) : existing.keyword;
  const requestedMethod =
    patch.method !== undefined ? patch.method.toUpperCase() : existing.method;
  const method: MonitorMethod = !keyword && requestedMethod === 'HEAD' ? 'HEAD' : 'GET';
  const expectedStatus =
    patch.expected_status !== undefined
      ? parseExpectedStatus(patch.expected_status, existing.expected_status)
      : existing.expected_status;
  const timeoutMs =
    patch.timeout_ms !== undefined
      ? clampInt(patch.timeout_ms, 1000, 15000, existing.timeout_ms)
      : existing.timeout_ms;
  const intervalS =
    patch.interval_s !== undefined
      ? clampInt(patch.interval_s, 60, 3600, existing.interval_s)
      : existing.interval_s;
  const failThreshold =
    patch.fail_threshold !== undefined
      ? clampInt(patch.fail_threshold, 1, 5, existing.fail_threshold)
      : existing.fail_threshold;
  const isPublic =
    patch.is_public !== undefined ? (patch.is_public ? 1 : 0) : existing.is_public;
  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const sortOrder =
    patch.sort_order !== undefined && Number.isFinite(Number(patch.sort_order))
      ? Math.round(Number(patch.sort_order))
      : existing.sort_order;

  const statements: SqlStatement[] = [
    {
      sql: `UPDATE monitors SET
        name = ?, url = ?, method = ?, expected_status = ?, keyword = ?,
        timeout_ms = ?, interval_s = ?, fail_threshold = ?, is_public = ?, enabled = ?, sort_order = ?
      WHERE id = ?`,
      params: [
        name,
        url,
        method,
        expectedStatus,
        keyword,
        timeoutMs,
        intervalS,
        failThreshold,
        isPublic,
        enabled,
        sortOrder,
        monitorId,
      ],
    },
  ];
  if (patch.is_public !== undefined) {
    statements.push({
      sql: `UPDATE alert_events SET is_public = ? WHERE target_kind = 'monitor' AND target_id = ?`,
      params: [isPublic, monitorId],
    });
  }
  await storage.batch(statements);

  return storage.queryOne<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors WHERE id = ?`,
    [monitorId]
  );
}

export async function deleteMonitor(storage: StorageAdapter, monitorId: string): Promise<boolean> {
  const existing = await storage.queryOne<{ id: string }>(
    `SELECT id FROM monitors WHERE id = ?`,
    [monitorId]
  );
  if (!existing) return false;
  await storage.batch([
    { sql: `DELETE FROM monitor_checks WHERE monitor_id = ?`, params: [monitorId] },
    { sql: `DELETE FROM monitor_hourly WHERE monitor_id = ?`, params: [monitorId] },
    { sql: `DELETE FROM alert_events WHERE target_kind = 'monitor' AND target_id = ?`, params: [monitorId] },
    { sql: `DELETE FROM monitors WHERE id = ?`, params: [monitorId] },
  ]);
  return true;
}

export interface HttpProbeOutcome {
  ok: boolean;
  status_code: number | null;
  latency_ms: number | null;
  error: string;
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const full = await res.text();
    return full.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (value.byteLength >= remaining) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export async function probeHttpMonitor(
  monitor: Pick<MonitorRecord, 'url' | 'method' | 'expected_status' | 'keyword' | 'timeout_ms'>,
  fetchFn: typeof fetch = fetch
): Promise<HttpProbeOutcome> {
  const initialCheck = validateMonitorUrl(monitor.url);
  if (!initialCheck.ok) {
    return { ok: false, status_code: null, latency_ms: null, error: initialCheck.error };
  }

  const effectiveMethod = monitor.keyword ? 'GET' : monitor.method === 'HEAD' ? 'HEAD' : 'GET';
  const timeoutMs = clampInt(monitor.timeout_ms, 1000, 15000, 8000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    let currentUrl = initialCheck.url;
    let res: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      res = await fetchFn(currentUrl, {
        method: effectiveMethod,
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'edge-pulse/0.2 (+https://github.com)' },
      });

      const location = res.headers.get('location');
      if (isRedirectStatus(res.status) && location) {
        await res.body?.cancel().catch(() => {});
        const latencySoFar = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
        if (hop >= MAX_REDIRECTS) {
          return {
            ok: false,
            status_code: res.status,
            latency_ms: latencySoFar,
            error: 'Too many redirects',
          };
        }
        let nextRaw: string;
        try {
          nextRaw = new URL(location, currentUrl).toString();
        } catch {
          return {
            ok: false,
            status_code: res.status,
            latency_ms: latencySoFar,
            error: 'Invalid redirect URL',
          };
        }
        const redirectCheck = validateMonitorUrl(nextRaw);
        if (!redirectCheck.ok) {
          return {
            ok: false,
            status_code: res.status,
            latency_ms: latencySoFar,
            error: `Blocked redirect target: ${redirectCheck.error}`,
          };
        }
        currentUrl = redirectCheck.url;
        continue;
      }
      break;
    }

    if (!res) {
      return { ok: false, status_code: null, latency_ms: null, error: 'No response' };
    }

    const latencyMs = Math.max(0.1, Math.round((performance.now() - startedAt) * 10) / 10);
    const expected = Number(monitor.expected_status);
    const statusOk =
      expected === 0 ? res.status >= 200 && res.status < 300 : res.status === expected;

    if (!statusOk) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        status_code: res.status,
        latency_ms: latencyMs,
        error: `HTTP ${res.status} (expected ${expected === 0 ? '2xx' : expected})`,
      };
    }

    if (monitor.keyword) {
      const bodyText = await readBoundedText(res, MAX_KEYWORD_BYTES);
      if (!bodyText.includes(monitor.keyword)) {
        return {
          ok: false,
          status_code: res.status,
          latency_ms: latencyMs,
          error: 'Keyword not found',
        };
      }
    } else {
      await res.body?.cancel().catch(() => {});
    }

    return { ok: true, status_code: res.status, latency_ms: latencyMs, error: '' };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const message = isAbort
      ? `Timeout (${timeoutMs}ms)`
      : (err instanceof Error ? err.message : String(err)).slice(0, 160);
    return { ok: false, status_code: null, latency_ms: null, error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function recordMonitorCheck(
  storage: StorageAdapter,
  siteTitle: string,
  monitor: MonitorRecord,
  outcome: HttpProbeOutcome,
  nowMs = Date.now()
): Promise<AlertDispatchEvent | null> {
  const nextStatus: MonitorStatus = outcome.ok ? 'up' : 'down';
  const nextFailures = outcome.ok ? 0 : Number(monitor.consecutive_failures ?? 0) + 1;
  const failThreshold = Math.max(1, Number(monitor.fail_threshold ?? 1));

  let nextAlertState = monitor.alert_state || 'unknown';
  let alertEvent: AlertDispatchEvent | null = null;

  if (!outcome.ok && nextFailures >= failThreshold && monitor.alert_state !== 'down') {
    nextAlertState = 'down';
    const detail = outcome.error || (outcome.status_code ? `HTTP ${outcome.status_code}` : 'Failed');
    alertEvent = {
      type: 'monitor_down',
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
      is_public: monitor.is_public === 1,
      ts: nowMs,
      text: `[${siteTitle}] MONITOR DOWN: ${monitor.name} (${monitor.url}) — ${detail}`,
    };
  } else if (outcome.ok && monitor.alert_state === 'down') {
    nextAlertState = 'up';
    const latText = outcome.latency_ms !== null ? ` (${outcome.latency_ms}ms)` : '';
    alertEvent = {
      type: 'monitor_recovery',
      monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
      is_public: monitor.is_public === 1,
      ts: nowMs,
      text: `[${siteTitle}] MONITOR UP: ${monitor.name} (${monitor.url}) recovered${latText}`,
    };
  } else if (outcome.ok) {
    nextAlertState = 'up';
  }

  const prevLatest = parseMonitorLatestJson(monitor.latest_json);
  const nextPoint: MonitorSparkPoint = {
    t: nowMs,
    ok: outcome.ok ? 1 : 0,
    ms: outcome.latency_ms,
    code: outcome.status_code,
  };
  const checks = [...prevLatest.checks, nextPoint].slice(-MAX_SPARK_CHECKS);

  const bucketTs = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  const prevBucketTs =
    monitor.last_checked_at > 0 ? Math.floor(monitor.last_checked_at / HOUR_MS) * HOUR_MS : 0;

  const statements: SqlStatement[] = [
    {
      sql: `UPDATE monitors SET
        status = ?, alert_state = ?, consecutive_failures = ?,
        last_checked_at = ?, last_status_code = ?, last_latency_ms = ?,
        last_error = ?, latest_json = ?
      WHERE id = ?`,
      params: [
        nextStatus,
        nextAlertState,
        nextFailures,
        nowMs,
        outcome.status_code,
        outcome.latency_ms,
        outcome.error,
        JSON.stringify({ checks }),
        monitor.id,
      ],
    },
    {
      sql: `INSERT OR REPLACE INTO monitor_checks (
        monitor_id, ts, ok, status_code, latency_ms, error
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      params: [
        monitor.id,
        nowMs,
        outcome.ok ? 1 : 0,
        outcome.status_code,
        outcome.latency_ms,
        outcome.error,
      ],
    },
    {
      sql: `INSERT INTO monitor_hourly (
        monitor_id, bucket_ts, checks, ok_checks, latency_avg_ms, latency_max_ms
      ) VALUES (?, ?, 1, ?, ?, ?)
      ON CONFLICT (monitor_id, bucket_ts) DO UPDATE SET
        ok_checks = monitor_hourly.ok_checks + excluded.ok_checks,
        latency_avg_ms = CASE
          WHEN excluded.latency_avg_ms IS NULL THEN monitor_hourly.latency_avg_ms
          WHEN monitor_hourly.latency_avg_ms IS NULL THEN excluded.latency_avg_ms
          ELSE (monitor_hourly.latency_avg_ms * monitor_hourly.checks + excluded.latency_avg_ms) / (monitor_hourly.checks + 1)
        END,
        latency_max_ms = CASE
          WHEN excluded.latency_max_ms IS NULL THEN monitor_hourly.latency_max_ms
          WHEN monitor_hourly.latency_max_ms IS NULL THEN excluded.latency_max_ms
          ELSE MAX(monitor_hourly.latency_max_ms, excluded.latency_max_ms)
        END,
        checks = monitor_hourly.checks + 1`,
      params: [
        monitor.id,
        bucketTs,
        outcome.ok ? 1 : 0,
        outcome.latency_ms,
        outcome.latency_ms,
      ],
    },
  ];

  if (prevBucketTs === 0 || prevBucketTs < bucketTs) {
    statements.push(
      {
        sql: `DELETE FROM monitor_checks WHERE monitor_id = ? AND ts < ?`,
        params: [monitor.id, nowMs - MONITOR_RAW_RETENTION_MS],
      },
      {
        sql: `DELETE FROM monitor_hourly WHERE monitor_id = ? AND bucket_ts < ?`,
        params: [monitor.id, nowMs - MONITOR_HOURLY_RETENTION_MS],
      }
    );
  }

  if (alertEvent) {
    const alertStmt = eventToAlertInsertStatement(alertEvent);
    if (alertStmt) {
      statements.push(alertStmt, {
        sql: `DELETE FROM alert_events WHERE ts < ?`,
        params: [nowMs - ALERT_EVENTS_RETENTION_MS],
      });
    }
  }

  await storage.batch(statements);
  return alertEvent;
}

export async function checkSingleMonitor(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  monitorId: string,
  fetchFn: typeof fetch = fetch,
  nowMs = Date.now()
): Promise<{ monitor: PublicMonitorView; check: HttpProbeOutcome } | null> {
  const monitor = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors WHERE id = ?`,
    [monitorId]
  );
  if (!monitor) return null;

  const settings = await getSiteSettings(storage, env);
  const check = await probeHttpMonitor(monitor, fetchFn);
  const event = await recordMonitorCheck(storage, settings.site_title, monitor, check, nowMs);
  if (event) {
    await dispatchAlertEvents(storage, env, [event], fetchFn);
  }

  const updated = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors WHERE id = ?`,
    [monitorId]
  );
  return {
    monitor: toMonitorView(updated ?? monitor, true),
    check,
  };
}

export async function runDueMonitors(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  options: {
    force?: boolean;
    piggyback?: boolean;
    maxPerTick?: number;
    now?: number;
    fetchFn?: typeof fetch;
  } = {}
): Promise<{ checked: number; up: number; down: number; notified: number; skipped?: boolean }> {
  const now = options.now ?? Date.now();
  const fetchFn = options.fetchFn ?? fetch;

  if (options.piggyback) {
    const row = await storage.queryOne<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'last_monitor_check_at'`
    );
    const lastCheck = Number(row?.value ?? 0);
    if (Number.isFinite(lastCheck) && lastCheck > 0 && now - lastCheck < THROTTLE_WINDOW_MS) {
      return { checked: 0, up: 0, down: 0, notified: 0, skipped: true };
    }
    if (!row) {
      const inserted = await storage.execute(
        `INSERT OR IGNORE INTO settings (key, value) VALUES ('last_monitor_check_at', ?)`,
        [String(now)]
      );
      if (inserted.changes === 0) {
        return { checked: 0, up: 0, down: 0, notified: 0, skipped: true };
      }
    } else {
      const updated = await storage.execute(
        `UPDATE settings SET value = ?
         WHERE key = 'last_monitor_check_at' AND CAST(value AS INTEGER) <= ?`,
        [String(now), now - THROTTLE_WINDOW_MS]
      );
      if (updated.changes === 0) {
        return { checked: 0, up: 0, down: 0, notified: 0, skipped: true };
      }
    }
  }

  const rows = await storage.query<MonitorRecord & Record<string, unknown>>(
    `SELECT * FROM monitors WHERE enabled = 1 ORDER BY last_checked_at ASC`
  );
  if (rows.length === 0) {
    return { checked: 0, up: 0, down: 0, notified: 0 };
  }

  const maxPerTick = options.maxPerTick ?? (options.piggyback ? 6 : 20);
  const due = rows
    .filter(
      (m) =>
        Boolean(options.force) ||
        m.last_checked_at === 0 ||
        now - Number(m.last_checked_at) >= Number(m.interval_s) * 1000
    )
    .slice(0, maxPerTick);

  if (due.length === 0) {
    return { checked: 0, up: 0, down: 0, notified: 0 };
  }

  const settings = await getSiteSettings(storage, env);
  let up = 0;
  let down = 0;
  const events: AlertDispatchEvent[] = [];

  for (let i = 0; i < due.length; i += BATCH_CONCURRENCY) {
    const chunk = due.slice(i, i + BATCH_CONCURRENCY);
    const outcomes = await Promise.all(
      chunk.map(async (m) => ({ monitor: m, outcome: await probeHttpMonitor(m, fetchFn) }))
    );
    for (let j = 0; j < outcomes.length; j += 1) {
      const item = outcomes[j]!;
      if (item.outcome.ok) up += 1;
      else down += 1;
      const ev = await recordMonitorCheck(
        storage,
        settings.site_title,
        item.monitor,
        item.outcome,
        now + j
      );
      if (ev) events.push(ev);
    }
  }

  const notified = await dispatchAlertEvents(storage, env, events, fetchFn);
  return { checked: due.length, up, down, notified };
}

interface RawCheckRow extends Record<string, unknown> {
  ts: number;
  ok: number;
  status_code: number | null;
  latency_ms: number | null;
  error: string;
}

interface HourlyMonitorRow extends Record<string, unknown> {
  bucket_ts: number;
  checks: number;
  ok_checks: number;
  latency_avg_ms: number | null;
  latency_max_ms: number | null;
}

function downsampleRawMonitorRows(rows: RawCheckRow[], maxPoints = 180): MonitorHistoryPoint[] {
  if (rows.length <= maxPoints) {
    return rows.map((r) => ({
      ts: Number(r.ts),
      uptime_pct: r.ok === 1 ? 100 : 0,
      checks: 1,
      ok_checks: r.ok === 1 ? 1 : 0,
      latency_ms: r.latency_ms !== null ? Number(r.latency_ms) : null,
      latency_max_ms: r.latency_ms !== null ? Number(r.latency_ms) : null,
      status_code: r.status_code !== null ? Number(r.status_code) : null,
      error: r.error || undefined,
    }));
  }

  const bucketSize = Math.ceil(rows.length / maxPoints);
  const points: MonitorHistoryPoint[] = [];
  for (let i = 0; i < rows.length; i += bucketSize) {
    const slice = rows.slice(i, i + bucketSize);
    let okSum = 0;
    let latSum = 0;
    let latCount = 0;
    let latMax: number | null = null;
    for (const r of slice) {
      if (r.ok === 1) okSum += 1;
      if (r.latency_ms !== null && Number.isFinite(Number(r.latency_ms))) {
        const v = Number(r.latency_ms);
        latSum += v;
        latCount += 1;
        if (latMax === null || v > latMax) latMax = v;
      }
    }
    const last = slice[slice.length - 1]!;
    points.push({
      ts: Number(last.ts),
      uptime_pct: Math.round((okSum / slice.length) * 1000) / 10,
      checks: slice.length,
      ok_checks: okSum,
      latency_ms: latCount > 0 ? Math.round((latSum / latCount) * 10) / 10 : null,
      latency_max_ms: latMax,
      status_code: last.status_code !== null ? Number(last.status_code) : null,
      error: last.error || undefined,
    });
  }
  return points;
}

function downsampleHourlyMonitorRows(
  rows: HourlyMonitorRow[],
  maxPoints = 180
): MonitorHistoryPoint[] {
  if (rows.length <= maxPoints) {
    return rows.map((r) => {
      const checks = Math.max(1, Number(r.checks));
      const okChecks = Number(r.ok_checks);
      return {
        ts: Number(r.bucket_ts),
        uptime_pct: Math.round((okChecks / checks) * 1000) / 10,
        checks,
        ok_checks: okChecks,
        latency_ms:
          r.latency_avg_ms !== null ? Math.round(Number(r.latency_avg_ms) * 10) / 10 : null,
        latency_max_ms:
          r.latency_max_ms !== null ? Math.round(Number(r.latency_max_ms) * 10) / 10 : null,
      };
    });
  }

  const bucketSize = Math.ceil(rows.length / maxPoints);
  const points: MonitorHistoryPoint[] = [];
  for (let i = 0; i < rows.length; i += bucketSize) {
    const slice = rows.slice(i, i + bucketSize);
    let checks = 0;
    let okChecks = 0;
    let latWeighted = 0;
    let latWeight = 0;
    let latMax: number | null = null;
    for (const r of slice) {
      const c = Math.max(1, Number(r.checks));
      checks += c;
      okChecks += Number(r.ok_checks);
      if (r.latency_avg_ms !== null && Number.isFinite(Number(r.latency_avg_ms))) {
        latWeighted += Number(r.latency_avg_ms) * c;
        latWeight += c;
      }
      if (r.latency_max_ms !== null && Number.isFinite(Number(r.latency_max_ms))) {
        const m = Number(r.latency_max_ms);
        if (latMax === null || m > latMax) latMax = m;
      }
    }
    const last = slice[slice.length - 1]!;
    points.push({
      ts: Number(last.bucket_ts),
      uptime_pct: checks > 0 ? Math.round((okChecks / checks) * 1000) / 10 : 0,
      checks,
      ok_checks: okChecks,
      latency_ms: latWeight > 0 ? Math.round((latWeighted / latWeight) * 10) / 10 : null,
      latency_max_ms: latMax !== null ? Math.round(latMax * 10) / 10 : null,
    });
  }
  return points;
}

export async function getMonitorHistory(
  storage: StorageAdapter,
  env: EdgePulseEnv,
  monitorId: string,
  range: HistoryRange,
  { isAdmin, now = Date.now() }: { isAdmin: boolean; now?: number }
): Promise<{
  status: 200 | 401 | 404;
  resolution?: 'raw' | 'hourly';
  uptime_pct?: number | null;
  points?: MonitorHistoryPoint[];
}> {
  const settings = await getSiteSettings(storage, env);
  if (!isAdmin && !settings.public_dashboard) {
    return { status: 401 };
  }

  const monitor = await storage.queryOne<Pick<MonitorRecord, 'id' | 'is_public'>>(
    `SELECT id, is_public FROM monitors WHERE id = ?`,
    [monitorId]
  );
  if (!monitor || (!isAdmin && monitor.is_public !== 1)) {
    return { status: 404 };
  }

  const since = now - RANGE_MS[range];
  if (range === '1h' || range === '6h' || range === '24h' || range === '48h') {
    const rows = await storage.query<RawCheckRow>(
      `SELECT ts, ok, status_code, latency_ms, error
       FROM monitor_checks
       WHERE monitor_id = ? AND ts >= ?
       ORDER BY ts ASC`,
      [monitorId, since]
    );
    const okCount = rows.reduce((acc, r) => acc + (r.ok === 1 ? 1 : 0), 0);
    const uptimePct =
      rows.length > 0 ? Math.round((okCount / rows.length) * 10000) / 100 : null;
    return {
      status: 200,
      resolution: 'raw',
      uptime_pct: uptimePct,
      points: downsampleRawMonitorRows(rows),
    };
  }

  const rows = await storage.query<HourlyMonitorRow>(
    `SELECT bucket_ts, checks, ok_checks, latency_avg_ms, latency_max_ms
     FROM monitor_hourly
     WHERE monitor_id = ? AND bucket_ts >= ?
     ORDER BY bucket_ts ASC`,
    [monitorId, since]
  );
  let totalChecks = 0;
  let okChecks = 0;
  for (const r of rows) {
    totalChecks += Number(r.checks);
    okChecks += Number(r.ok_checks);
  }
  const uptimePct =
    totalChecks > 0 ? Math.round((okChecks / totalChecks) * 10000) / 100 : null;
  return {
    status: 200,
    resolution: 'hourly',
    uptime_pct: uptimePct,
    points: downsampleHourlyMonitorRows(rows),
  };
}
