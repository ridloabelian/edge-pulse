import { renderNodeProbeScript } from './agents/node-probe.ts';
import { renderPosixAgentScript, renderPosixInstallScript } from './agents/posix-sh.ts';
import { renderPowerShellInstallScript } from './agents/powershell.ts';
import {
  BadJsonError,
  buildSessionCookie,
  getOrCreateJwtSecret,
  MAX_INGEST_BYTES,
  PayloadTooLargeError,
  readBoundedJson,
  verifyAdminPassword,
  verifyAdminRequest,
  verifyCronAuth,
  verifyNodeAuth,
} from './security/auth.ts';
import { isValidNodeId, signJwt } from './security/crypto.ts';
import {
  dispatchAlertEvents,
  evaluateOfflineNodes,
  evaluateResourceThresholds,
  listAlertEvents,
  notifyNodeRecovered,
  sendTestAlert,
} from './services/alerts.ts';
import { parseLatestJson, processIngest } from './services/ingest.ts';
import {
  checkSingleMonitor,
  createMonitor,
  deleteMonitor,
  getMonitorHistory,
  runDueMonitors,
  toMonitorView,
  updateMonitor,
} from './services/monitors.ts';
import {
  createNode,
  deleteNode,
  getDashboardSnapshot,
  getNodeHistory,
  getSiteSettings,
  isValidHistoryRange,
  rotateNodeToken,
  saveSiteSettings,
  toNodeView,
  updateNode,
} from './services/nodes.ts';
import { D1StorageAdapter } from './storage/d1.ts';
import { LibSqlHttpStorageAdapter } from './storage/libsql-http.ts';
import type { StorageAdapter } from './storage/types.ts';
import type {
  AlertTargetKind,
  EdgePulseEnv,
  ExecutionContextLike,
  IngestPayload,
  MonitorRecord,
  NodeRecord,
  RateLimitBindingLike,
} from './types.ts';
import { renderStatusBadgeSvg } from './ui/badges.ts';
import { renderDashboardHtml } from './ui/dashboard.ts';

export function resolveStorageFromEnv(env: EdgePulseEnv): StorageAdapter {
  if (env.DB) {
    return new D1StorageAdapter(env.DB);
  }
  if (env.TURSO_DATABASE_URL) {
    return new LibSqlHttpStorageAdapter({
      url: env.TURSO_DATABASE_URL,
      authToken: env.TURSO_AUTH_TOKEN,
    });
  }
  throw new Error('No database configured: bind D1 (DB) or set TURSO_DATABASE_URL');
}

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function text(body: string, status = 200, contentType = 'text/plain; charset=utf-8'): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

function svgResponse(
  svg: string,
  status = 200,
  cacheControl = 'public, s-maxage=15, stale-while-revalidate=30'
): Response {
  return new Response(svg, {
    status,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cacheControl,
    },
  });
}

async function handleBadgeRequest(
  path: string,
  url: URL,
  request: Request,
  storage: StorageAdapter,
  env: EdgePulseEnv
): Promise<Response | null> {
  const isFleet = path === '/api/v1/badges/fleet.svg';
  const nodeMatch = /^\/api\/v1\/badges\/node\/([^/]+)\.svg$/.exec(path);
  const monMatch = /^\/api\/v1\/badges\/monitor\/([^/]+)\.svg$/.exec(path);
  if (!isFleet && !nodeMatch && !monMatch) {
    return null;
  }

  const rawLabel = url.searchParams.get('label')?.trim().slice(0, 32) ?? '';

  if (nodeMatch) {
    const nodeId = decodeURIComponent(nodeMatch[1] ?? '');
    if (!isValidNodeId(nodeId)) {
      return json({ error: 'Invalid node ID' }, 400);
    }
    const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'badge'));
    if (limited) return limited;

    const isAdmin = await verifyAdminRequest(request, storage, env);
    const settings = await getSiteSettings(storage, env);
    if (!isAdmin && !settings.public_dashboard) {
      return svgResponse(
        renderStatusBadgeSvg(rawLabel || 'node', 'private', '#64748b'),
        401,
        'private, no-store'
      );
    }

    const node = await storage.queryOne<NodeRecord>(`SELECT * FROM nodes WHERE id = ?`, [nodeId]);
    if (!node || (!isAdmin && node.is_public !== 1)) {
      return svgResponse(
        renderStatusBadgeSvg(rawLabel || nodeId, 'not found', '#64748b'),
        404,
        'no-store'
      );
    }

    const firing = await storage.query<{ metric: string }>(
      `SELECT metric FROM node_alert_states WHERE node_id = ? AND state = 'firing'`,
      [nodeId]
    );
    const now = Date.now();
    const online =
      node.last_seen_at > 0 && now - node.last_seen_at <= settings.offline_threshold_s * 1000;
    const label = rawLabel || node.name.slice(0, 32) || node.id;
    let value = 'pending';
    let color = '#f59e0b';
    if (online) {
      const latest = parseLatestJson(node.latest_json);
      const cpu = Math.round(latest.cpu * 10) / 10;
      value = `online · ${cpu}%`;
      color = firing.length > 0 ? '#f59e0b' : '#22c55e';
    } else if (node.last_seen_at > 0) {
      value = 'offline';
      color = '#ef4444';
    }
    const cache = isAdmin
      ? 'private, no-store'
      : 'public, s-maxage=15, stale-while-revalidate=30';
    return svgResponse(renderStatusBadgeSvg(label, value, color), 200, cache);
  }

  if (monMatch) {
    const monitorId = decodeURIComponent(monMatch[1] ?? '');
    if (!isValidNodeId(monitorId)) {
      return json({ error: 'Invalid monitor ID' }, 400);
    }
    const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'badge'));
    if (limited) return limited;

    const isAdmin = await verifyAdminRequest(request, storage, env);
    const settings = await getSiteSettings(storage, env);
    if (!isAdmin && !settings.public_dashboard) {
      return svgResponse(
        renderStatusBadgeSvg(rawLabel || 'monitor', 'private', '#64748b'),
        401,
        'private, no-store'
      );
    }

    const monitor = await storage.queryOne<MonitorRecord & Record<string, unknown>>(
      `SELECT * FROM monitors WHERE id = ?`,
      [monitorId]
    );
    if (!monitor || (!isAdmin && monitor.is_public !== 1)) {
      return svgResponse(
        renderStatusBadgeSvg(rawLabel || monitorId, 'not found', '#64748b'),
        404,
        'no-store'
      );
    }

    const view = toMonitorView(monitor, isAdmin);
    const label = rawLabel || view.name.slice(0, 32) || view.id;
    let value = 'pending';
    let color = '#f59e0b';
    if (view.status === 'up') {
      if (view.uptime_recent_pct !== null) {
        value = `up · ${view.uptime_recent_pct}%`;
      } else if (view.last_latency_ms !== null) {
        value = `up · ${view.last_latency_ms}ms`;
      } else {
        value = 'up';
      }
      color = '#22c55e';
    } else if (view.status === 'down') {
      value = 'down';
      color = '#ef4444';
    }
    const cache = isAdmin
      ? 'private, no-store'
      : 'public, s-maxage=15, stale-while-revalidate=30';
    return svgResponse(renderStatusBadgeSvg(label, value, color), 200, cache);
  }

  const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'badge'));
  if (limited) return limited;

  const isAdmin = await verifyAdminRequest(request, storage, env);
  const snap = await getDashboardSnapshot(storage, env, { isAdmin });
  const label = rawLabel || 'edge-pulse';
  if (snap.unauthorized) {
    return svgResponse(renderStatusBadgeSvg(label, 'private', '#64748b'), 401, 'private, no-store');
  }

  const { summary, monitor_summary: monSum } = snap.data;
  const totalTargets = summary.total + monSum.total;
  const upTargets = summary.online + monSum.up;
  let value = 'no targets';
  let color = '#64748b';
  if (totalTargets > 0) {
    if (summary.total > 0 && monSum.total > 0) {
      value = `${summary.online}/${summary.total} nodes · ${monSum.up}/${monSum.total} up`;
    } else if (summary.total > 0) {
      value = `${summary.online}/${summary.total} online`;
    } else {
      value = `${monSum.up}/${monSum.total} up`;
    }
    color = upTargets === totalTargets ? '#22c55e' : upTargets === 0 ? '#ef4444' : '#f59e0b';
  }
  const cache = isAdmin
    ? 'private, no-store'
    : 'public, s-maxage=15, stale-while-revalidate=30';
  return svgResponse(renderStatusBadgeSvg(label, value, color), 200, cache);
}

function scheduleBackground(
  ctx: ExecutionContextLike | undefined,
  promise: Promise<unknown>
): void {
  const safe = promise.catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(safe);
  }
}

function getClientIpKey(request: Request, prefix: string): string {
  const ip =
    request.headers.get('cf-connecting-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  return `${prefix}:${ip}`;
}

async function checkRateLimit(
  limiter: RateLimitBindingLike | undefined,
  key: string
): Promise<Response | null> {
  if (!limiter) return null;
  const { success } = await limiter.limit({ key });
  if (success) return null;
  return json(
    { error: 'Rate limit exceeded' },
    429,
    {
      'Retry-After': '60',
      'Cache-Control': 'no-store',
    }
  );
}

function renderLlmsTxt(): string {
  return [
    '# Edge Pulse - Agent Runbook',
    '',
    'Lightweight VPS & HTTP endpoint telemetry monitor running on Cloudflare Workers + D1 or Turso/Node 22.',
    '',
    '## Public Endpoints & Agent Installers',
    '- GET /api/v1/health',
    '- GET /api/v1/snapshot',
    '- GET /api/v1/incidents',
    '- GET /api/v1/badges/{fleet,node/:id,monitor/:id}.svg',
    '- GET /agent/install.sh (POSIX agent bootstrapper)',
    '- GET /agent/install.ps1 (Windows PowerShell installer)',
    '- GET /agent/edge-pulse-agent.sh',
    '',
    '## Zero-Secret Operator & Node Token Handoff',
    'Never paste ADMIN_PASSWORD, NODE_TOKEN, or CRON_SECRET into an AI chat or prompt.',
    'Have the human operator store the secret silently in a local mode-0600 file:',
    '',
    '```bash',
    '(umask 077 && read -rs T && printf \'%s\' "$T" > "$HOME/.edge-pulse-token" && unset T)',
    '```',
    '',
    'Use the stored secret directly from the shell without printing it:',
    '',
    '```bash',
    'curl -sS -H "Authorization: Bearer $(cat "$HOME/.edge-pulse-token")" https://edge-pulse.ridloabelian.workers.dev/api/v1/cron/tick',
    '```',
    '',
    'Delete the token file immediately after use:',
    '',
    '```bash',
    'rm -f "$HOME/.edge-pulse-token"',
    '```',
  ].join('\n');
}

export interface CreateAppOptions {
  storage: StorageAdapter;
  env: EdgePulseEnv;
  runtime?: string;
  fetchFn?: typeof fetch;
}

export function createApp(options: CreateAppOptions) {
  const { storage, env, runtime = 'edge', fetchFn = fetch } = options;
  let initPromise: Promise<void> | null = null;

  async function ensureInit(): Promise<void> {
    if (!initPromise) {
      initPromise = storage.init().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    await initPromise;
  }

  return async function handleRequest(
    request: Request,
    ctx?: ExecutionContextLike
  ): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path === '/api/v1/health' && method === 'GET') {
      return json({
        ok: true,
        version: '0.3.0',
        runtime,
        storage: storage.kind,
      });
    }

    if (path === '/llms.txt' && (method === 'GET' || method === 'HEAD')) {
      const headers = {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      };
      if (method === 'HEAD') {
        return new Response(null, { status: 200, headers });
      }
      return new Response(renderLlmsTxt(), { status: 200, headers });
    }

    await ensureInit();

    if (path === '/' && method === 'GET') {
      const settings = await getSiteSettings(storage, env);
      return new Response(renderDashboardHtml(settings.site_title), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
        },
      });
    }

    if (path === '/agent/edge-pulse-agent.sh' && method === 'GET') {
      return text(renderPosixAgentScript(), 200, 'text/x-shellscript; charset=utf-8');
    }
    if (
      (path === '/agent/install.sh' || path === '/agent/install.ps1' || path === '/agent/probe.mjs') &&
      method === 'GET'
    ) {
      if (!/^https?:\/\/(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/.test(url.origin)) {
        return json({ error: 'Invalid request origin' }, 400);
      }
      if (path === '/agent/install.sh') {
        return text(renderPosixInstallScript(url.origin), 200, 'text/x-shellscript; charset=utf-8');
      }
      if (path === '/agent/install.ps1') {
        return text(renderPowerShellInstallScript(url.origin), 200, 'text/plain; charset=utf-8');
      }
      return text(renderNodeProbeScript(url.origin), 200, 'text/javascript; charset=utf-8');
    }

    if (path === '/api/v1/snapshot' && method === 'GET') {
      const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'snapshot'));
      if (limited) return limited;
      const isAdmin = await verifyAdminRequest(request, storage, env);
      const snapshot = await getDashboardSnapshot(storage, env, { isAdmin });
      if (snapshot.unauthorized) {
        return json({ error: 'Unauthorized' }, 401, { 'Cache-Control': 'private, no-store' });
      }
      const clientEtag = request.headers.get('If-None-Match');
      const cacheControl = isAdmin
        ? 'private, no-store'
        : 'public, s-maxage=3, stale-while-revalidate=7';
      if (clientEtag && clientEtag === snapshot.etag) {
        return new Response(null, {
          status: 304,
          headers: {
            ETag: snapshot.etag,
            'Cache-Control': cacheControl,
          },
        });
      }
      return json(snapshot.data, 200, {
        ETag: snapshot.etag,
        'Cache-Control': cacheControl,
      });
    }

    if (path === '/api/v1/incidents' && method === 'GET') {
      const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'incidents'));
      if (limited) return limited;

      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit !== null ? Number(rawLimit) : 25;
      const rawKind = url.searchParams.get('kind');
      let targetKind: AlertTargetKind | undefined;
      if (rawKind !== null && rawKind !== '') {
        if (rawKind !== 'node' && rawKind !== 'monitor') {
          return json({ error: 'Invalid incident kind' }, 400);
        }
        targetKind = rawKind;
      }
      const rawTargetId = url.searchParams.get('target_id');
      let targetId: string | undefined;
      if (rawTargetId !== null && rawTargetId !== '') {
        if (!isValidNodeId(rawTargetId)) {
          return json({ error: 'Invalid target ID' }, 400);
        }
        targetId = rawTargetId;
      }

      const isAdmin = await verifyAdminRequest(request, storage, env);
      const res = await listAlertEvents(storage, env, {
        isAdmin,
        limit: Number.isFinite(limit) ? limit : 25,
        targetKind,
        targetId,
      });
      if (res.unauthorized) {
        return json({ error: 'Unauthorized' }, 401, { 'Cache-Control': 'private, no-store' });
      }
      const cacheControl = isAdmin
        ? 'private, no-store'
        : 'public, s-maxage=5, stale-while-revalidate=15';
      return json({ incidents: res.incidents }, 200, { 'Cache-Control': cacheControl });
    }

    if (path.startsWith('/api/v1/badges/') && method === 'GET') {
      const badgeRes = await handleBadgeRequest(path, url, request, storage, env);
      if (badgeRes) return badgeRes;
    }

    const historyMatch = /^\/api\/v1\/nodes\/([^/]+)\/history$/.exec(path);
    if (historyMatch && method === 'GET') {
      const nodeId = decodeURIComponent(historyMatch[1] ?? '');
      if (!isValidNodeId(nodeId)) {
        return json({ error: 'Invalid node ID' }, 400);
      }
      const rangeParam = url.searchParams.get('range') ?? '24h';
      if (!isValidHistoryRange(rangeParam)) {
        return json({ error: 'Invalid range' }, 400);
      }
      const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'history'));
      if (limited) return limited;
      const isAdmin = await verifyAdminRequest(request, storage, env);
      const result = await getNodeHistory(storage, env, nodeId, rangeParam, { isAdmin });
      if (result.status === 401) {
        return json({ error: 'Unauthorized' }, 401, { 'Cache-Control': 'private, no-store' });
      }
      if (result.status === 404) {
        return json({ error: 'Node not found' }, 404);
      }
      const cacheControl = isAdmin
        ? 'private, no-store'
        : 'public, s-maxage=15, stale-while-revalidate=30';
      return json(
        { node_id: nodeId, range: rangeParam, resolution: result.resolution, points: result.points },
        200,
        { 'Cache-Control': cacheControl }
      );
    }

    const monHistoryMatch = /^\/api\/v1\/monitors\/([^/]+)\/history$/.exec(path);
    if (monHistoryMatch && method === 'GET') {
      const monitorId = decodeURIComponent(monHistoryMatch[1] ?? '');
      if (!isValidNodeId(monitorId)) {
        return json({ error: 'Invalid monitor ID' }, 400);
      }
      const rangeParam = url.searchParams.get('range') ?? '24h';
      if (!isValidHistoryRange(rangeParam)) {
        return json({ error: 'Invalid range' }, 400);
      }
      const limited = await checkRateLimit(env.READ_LIMIT, getClientIpKey(request, 'history'));
      if (limited) return limited;
      const isAdmin = await verifyAdminRequest(request, storage, env);
      const result = await getMonitorHistory(storage, env, monitorId, rangeParam, { isAdmin });
      if (result.status === 401) {
        return json({ error: 'Unauthorized' }, 401, { 'Cache-Control': 'private, no-store' });
      }
      if (result.status === 404) {
        return json({ error: 'Monitor not found' }, 404);
      }
      const cacheControl = isAdmin
        ? 'private, no-store'
        : 'public, s-maxage=15, stale-while-revalidate=30';
      return json(
        {
          monitor_id: monitorId,
          range: rangeParam,
          resolution: result.resolution,
          uptime_pct: result.uptime_pct,
          points: result.points,
        },
        200,
        { 'Cache-Control': cacheControl }
      );
    }

    if (path === '/api/v1/ingest' && method === 'POST') {
      const preAuthLimited = await checkRateLimit(
        env.INGEST_LIMIT,
        getClientIpKey(request, 'ingest')
      );
      if (preAuthLimited) return preAuthLimited;
      const node = await verifyNodeAuth(request, storage);
      if (!node) {
        return json({ error: 'Unauthorized node token' }, 401, { 'Cache-Control': 'no-store' });
      }
      const nodeLimited = await checkRateLimit(env.INGEST_LIMIT, `ingest-node:${node.id}`);
      if (nodeLimited) return nodeLimited;

      let payload: IngestPayload;
      try {
        payload = await readBoundedJson<IngestPayload>(request, MAX_INGEST_BYTES);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          return json({ error: err.message }, 413);
        }
        if (err instanceof BadJsonError) {
          return json({ error: err.message }, 400);
        }
        throw err;
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return json({ error: 'Ingest payload must be a JSON object' }, 400);
      }

      const result = await processIngest(storage, node, payload, request);
      const resourceEvents = await evaluateResourceThresholds(
        storage,
        env,
        {
          id: node.id,
          name: node.name,
          region: result.region,
          is_public: node.is_public,
          ram_total_mb: result.ram_total_mb,
          disk_total_gb: result.disk_total_gb,
        },
        result.latest,
        result.server_ts
      );
      if (result.recovered_from_offline) {
        scheduleBackground(
          ctx,
          notifyNodeRecovered(storage, env, node, result.server_ts, fetchFn)
        );
      }
      if (resourceEvents.length > 0) {
        scheduleBackground(ctx, dispatchAlertEvents(storage, env, resourceEvents, fetchFn));
      }
      scheduleBackground(
        ctx,
        evaluateOfflineNodes(storage, env, { force: false, now: result.server_ts, fetchFn })
      );
      scheduleBackground(
        ctx,
        runDueMonitors(storage, env, { piggyback: true, now: result.server_ts, fetchFn })
      );

      return json({
        ok: true,
        server_ts: result.server_ts,
        report_interval_s: result.report_interval_s,
        ping_targets: result.ping_targets,
      });
    }

    if (path === '/api/v1/cron/tick' && (method === 'GET' || method === 'POST')) {
      const authorized = await verifyCronAuth(request, env);
      if (!authorized) {
        return json({ error: 'Unauthorized' }, 401);
      }
      const forceMonitors = url.searchParams.get('force_monitors') === '1';
      const [summary, monitors] = await Promise.all([
        evaluateOfflineNodes(storage, env, { force: true, fetchFn }),
        runDueMonitors(storage, env, { force: forceMonitors, fetchFn }),
      ]);
      return json({ ok: true, ...summary, monitors });
    }

    if (path === '/api/v1/auth/login' && method === 'POST') {
      const limited = await checkRateLimit(env.AUTH_LIMIT, getClientIpKey(request, 'auth'));
      if (limited) return limited;
      let body: { password?: string };
      try {
        body = await readBoundedJson<{ password?: string }>(request, 16 * 1024);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return json({ error: err.message }, 413);
        return json({ error: 'Invalid JSON' }, 400);
      }

      const valid = await verifyAdminPassword(String(body?.password ?? ''), env);
      if (!valid) {
        return json({ error: 'Invalid credentials' }, 401);
      }

      const secret = await getOrCreateJwtSecret(storage, env);
      const token = await signJwt({ sub: 'admin' }, secret, 604800);
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': buildSessionCookie(request, token, 604800),
          'Cache-Control': 'private, no-store',
        }
      );
    }

    if (path === '/api/v1/auth/logout' && method === 'POST') {
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': buildSessionCookie(request, '', 0),
          'Cache-Control': 'private, no-store',
        }
      );
    }

    if (path === '/api/v1/auth/me' && method === 'GET') {
      const authenticated = await verifyAdminRequest(request, storage, env);
      return json({ authenticated }, 200, { 'Cache-Control': 'private, no-store' });
    }

    if (path.startsWith('/api/v1/admin/')) {
      const isAdmin = await verifyAdminRequest(request, storage, env);
      if (!isAdmin) {
        return json({ error: 'Unauthorized' }, 401, { 'Cache-Control': 'private, no-store' });
      }

      if (path === '/api/v1/admin/nodes' && method === 'GET') {
        const settings = await getSiteSettings(storage, env);
        const rows = await storage.query<NodeRecord>(
          `SELECT * FROM nodes ORDER BY sort_order ASC, created_at ASC`
        );
        const now = Date.now();
        const thresholdMs = settings.offline_threshold_s * 1000;
        return json(
          { nodes: rows.map((row) => toNodeView(row, true, thresholdMs, now)) },
          200,
          { 'Cache-Control': 'private, no-store' }
        );
      }

      if (path === '/api/v1/admin/nodes' && method === 'POST') {
        let body: Record<string, unknown>;
        try {
          body = await readBoundedJson<Record<string, unknown>>(request, 32 * 1024);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) return json({ error: err.message }, 413);
          return json({ error: 'Invalid JSON' }, 400);
        }

        try {
          const { node, token } = await createNode(storage, {
            id: typeof body.id === 'string' ? body.id : undefined,
            name: String(body.name ?? ''),
            group_name: typeof body.group_name === 'string' ? body.group_name : undefined,
            region: typeof body.region === 'string' ? body.region : undefined,
            tags: typeof body.tags === 'string' ? body.tags : undefined,
            is_public: typeof body.is_public === 'boolean' ? body.is_public : undefined,
            report_interval_s:
              body.report_interval_s !== undefined ? Number(body.report_interval_s) : undefined,
            ping_targets: typeof body.ping_targets === 'string' ? body.ping_targets : undefined,
          });
          const settings = await getSiteSettings(storage, env);
          return json(
            {
              node: toNodeView(node, true, settings.offline_threshold_s * 1000, Date.now()),
              token,
            },
            201,
            { 'Cache-Control': 'private, no-store' }
          );
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Failed to create node' }, 400);
        }
      }

      const rotateMatch = /^\/api\/v1\/admin\/nodes\/([^/]+)\/rotate-token$/.exec(path);
      if (rotateMatch && method === 'POST') {
        const nodeId = decodeURIComponent(rotateMatch[1] ?? '');
        if (!isValidNodeId(nodeId)) return json({ error: 'Invalid node ID' }, 400);
        const rotated = await rotateNodeToken(storage, nodeId);
        if (!rotated) return json({ error: 'Node not found' }, 404);
        return json(rotated, 200, { 'Cache-Control': 'private, no-store' });
      }

      const nodeMatch = /^\/api\/v1\/admin\/nodes\/([^/]+)$/.exec(path);
      if (nodeMatch && method === 'PATCH') {
        const nodeId = decodeURIComponent(nodeMatch[1] ?? '');
        if (!isValidNodeId(nodeId)) return json({ error: 'Invalid node ID' }, 400);
        let body: Record<string, unknown>;
        try {
          body = await readBoundedJson<Record<string, unknown>>(request, 32 * 1024);
        } catch {
          return json({ error: 'Invalid JSON' }, 400);
        }
        const updated = await updateNode(storage, nodeId, {
          name: typeof body.name === 'string' ? body.name : undefined,
          group_name: typeof body.group_name === 'string' ? body.group_name : undefined,
          region: typeof body.region === 'string' ? body.region : undefined,
          tags: typeof body.tags === 'string' ? body.tags : undefined,
          is_public: typeof body.is_public === 'boolean' ? body.is_public : undefined,
          report_interval_s:
            body.report_interval_s !== undefined ? Number(body.report_interval_s) : undefined,
          ping_targets: typeof body.ping_targets === 'string' ? body.ping_targets : undefined,
          sort_order: body.sort_order !== undefined ? Number(body.sort_order) : undefined,
        });
        if (!updated) return json({ error: 'Node not found' }, 404);
        const settings = await getSiteSettings(storage, env);
        return json(
          { node: toNodeView(updated, true, settings.offline_threshold_s * 1000, Date.now()) },
          200,
          { 'Cache-Control': 'private, no-store' }
        );
      }

      if (nodeMatch && method === 'DELETE') {
        const nodeId = decodeURIComponent(nodeMatch[1] ?? '');
        if (!isValidNodeId(nodeId)) return json({ error: 'Invalid node ID' }, 400);
        const deleted = await deleteNode(storage, nodeId);
        if (!deleted) return json({ error: 'Node not found' }, 404);
        return json({ ok: true, id: nodeId }, 200, { 'Cache-Control': 'private, no-store' });
      }

      if (path === '/api/v1/admin/monitors' && method === 'GET') {
        const rows = await storage.query<MonitorRecord & Record<string, unknown>>(
          `SELECT * FROM monitors ORDER BY sort_order ASC, created_at ASC`
        );
        return json(
          { monitors: rows.map((row) => toMonitorView(row, true)) },
          200,
          { 'Cache-Control': 'private, no-store' }
        );
      }

      if (path === '/api/v1/admin/monitors' && method === 'POST') {
        let body: Record<string, unknown>;
        try {
          body = await readBoundedJson<Record<string, unknown>>(request, 32 * 1024);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) return json({ error: err.message }, 413);
          return json({ error: 'Invalid JSON' }, 400);
        }
        try {
          const monitor = await createMonitor(storage, {
            id: typeof body.id === 'string' ? body.id : undefined,
            name: String(body.name ?? ''),
            url: String(body.url ?? ''),
            method: typeof body.method === 'string' ? body.method : undefined,
            expected_status:
              body.expected_status !== undefined ? Number(body.expected_status) : undefined,
            keyword: typeof body.keyword === 'string' ? body.keyword : undefined,
            timeout_ms: body.timeout_ms !== undefined ? Number(body.timeout_ms) : undefined,
            interval_s: body.interval_s !== undefined ? Number(body.interval_s) : undefined,
            fail_threshold:
              body.fail_threshold !== undefined ? Number(body.fail_threshold) : undefined,
            is_public: typeof body.is_public === 'boolean' ? body.is_public : undefined,
            enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          });
          return json(
            { monitor: toMonitorView(monitor, true) },
            201,
            { 'Cache-Control': 'private, no-store' }
          );
        } catch (err) {
          return json(
            { error: err instanceof Error ? err.message : 'Failed to create monitor' },
            400
          );
        }
      }

      const monCheckMatch = /^\/api\/v1\/admin\/monitors\/([^/]+)\/check$/.exec(path);
      if (monCheckMatch && method === 'POST') {
        const monitorId = decodeURIComponent(monCheckMatch[1] ?? '');
        if (!isValidNodeId(monitorId)) return json({ error: 'Invalid monitor ID' }, 400);
        const res = await checkSingleMonitor(storage, env, monitorId, fetchFn);
        if (!res) return json({ error: 'Monitor not found' }, 404);
        return json(res, 200, { 'Cache-Control': 'private, no-store' });
      }

      const monMatch = /^\/api\/v1\/admin\/monitors\/([^/]+)$/.exec(path);
      if (monMatch && method === 'PATCH') {
        const monitorId = decodeURIComponent(monMatch[1] ?? '');
        if (!isValidNodeId(monitorId)) return json({ error: 'Invalid monitor ID' }, 400);
        let body: Record<string, unknown>;
        try {
          body = await readBoundedJson<Record<string, unknown>>(request, 32 * 1024);
        } catch {
          return json({ error: 'Invalid JSON' }, 400);
        }
        try {
          const updated = await updateMonitor(storage, monitorId, {
            name: typeof body.name === 'string' ? body.name : undefined,
            url: typeof body.url === 'string' ? body.url : undefined,
            method: typeof body.method === 'string' ? body.method : undefined,
            expected_status:
              body.expected_status !== undefined ? Number(body.expected_status) : undefined,
            keyword: typeof body.keyword === 'string' ? body.keyword : undefined,
            timeout_ms: body.timeout_ms !== undefined ? Number(body.timeout_ms) : undefined,
            interval_s: body.interval_s !== undefined ? Number(body.interval_s) : undefined,
            fail_threshold:
              body.fail_threshold !== undefined ? Number(body.fail_threshold) : undefined,
            is_public: typeof body.is_public === 'boolean' ? body.is_public : undefined,
            enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
            sort_order: body.sort_order !== undefined ? Number(body.sort_order) : undefined,
          });
          if (!updated) return json({ error: 'Monitor not found' }, 404);
          return json(
            { monitor: toMonitorView(updated, true) },
            200,
            { 'Cache-Control': 'private, no-store' }
          );
        } catch (err) {
          return json(
            { error: err instanceof Error ? err.message : 'Failed to update monitor' },
            400
          );
        }
      }

      if (monMatch && method === 'DELETE') {
        const monitorId = decodeURIComponent(monMatch[1] ?? '');
        if (!isValidNodeId(monitorId)) return json({ error: 'Invalid monitor ID' }, 400);
        const deleted = await deleteMonitor(storage, monitorId);
        if (!deleted) return json({ error: 'Monitor not found' }, 404);
        return json({ ok: true, id: monitorId }, 200, { 'Cache-Control': 'private, no-store' });
      }

      if (path === '/api/v1/admin/settings' && method === 'GET') {
        const settings = await getSiteSettings(storage, env);
        return json(settings, 200, { 'Cache-Control': 'private, no-store' });
      }

      if (path === '/api/v1/admin/settings' && method === 'PUT') {
        let body: Record<string, unknown>;
        try {
          body = await readBoundedJson<Record<string, unknown>>(request, 32 * 1024);
        } catch {
          return json({ error: 'Invalid JSON' }, 400);
        }
        try {
          await saveSiteSettings(storage, {
            site_title: typeof body.site_title === 'string' ? body.site_title : undefined,
            public_dashboard:
              typeof body.public_dashboard === 'boolean' ? body.public_dashboard : undefined,
            offline_threshold_s:
              body.offline_threshold_s !== undefined ? Number(body.offline_threshold_s) : undefined,
            telegram_bot_token:
              typeof body.telegram_bot_token === 'string' ? body.telegram_bot_token : undefined,
            telegram_chat_id:
              typeof body.telegram_chat_id === 'string' ? body.telegram_chat_id : undefined,
            alert_webhook_url:
              typeof body.alert_webhook_url === 'string' ? body.alert_webhook_url : undefined,
            cpu_alert_threshold:
              body.cpu_alert_threshold !== undefined ? Number(body.cpu_alert_threshold) : undefined,
            ram_alert_threshold:
              body.ram_alert_threshold !== undefined ? Number(body.ram_alert_threshold) : undefined,
            disk_alert_threshold:
              body.disk_alert_threshold !== undefined ? Number(body.disk_alert_threshold) : undefined,
            alert_sustain_samples:
              body.alert_sustain_samples !== undefined
                ? Number(body.alert_sustain_samples)
                : undefined,
          });
        } catch (err) {
          return json(
            { error: err instanceof Error ? err.message : 'Failed to save settings' },
            400,
            { 'Cache-Control': 'private, no-store' }
          );
        }
        const settings = await getSiteSettings(storage, env);
        return json(settings, 200, { 'Cache-Control': 'private, no-store' });
      }

      if (path === '/api/v1/admin/alerts/test' && method === 'POST') {
        const result = await sendTestAlert(storage, env, Date.now(), fetchFn);
        return json(result, 200, { 'Cache-Control': 'private, no-store' });
      }
    }

    return json({ error: 'Not found' }, 404);
  };
}
