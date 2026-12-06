# edge-pulse

**100% free-tier multi-edge server monitor** built on pure Web Standard APIs with zero runtime npm dependencies. Deploy the exact same codebase to **Cloudflare Workers + D1**, **Vercel Edge Functions + Turso**, **Netlify Edge Functions + Turso**, **Deno Deploy + Turso**, or **Node.js >= 22.6 (`node:sqlite`)**.

## Why `edge-pulse`?

- **Zero Vendor Lock-In**: Pure Web Standard `Request`/`Response`/`crypto.subtle` core + pluggable `StorageAdapter` (`D1StorageAdapter`, `LibSqlHttpStorageAdapter` over Turso `/v2/pipeline`, and `NodeSqliteStorageAdapter`).
- **100% Free-Tier Friendly**:
  - **No Durable Objects / No WebSocket Duration Burn**: Dashboard polling uses `GET /api/v1/snapshot` with deterministic weak `ETag` (`304 Not Modified`) and `Cache-Control: public, s-maxage=3, stale-while-revalidate=7`, plus automatic pause when the browser tab is hidden.
  - **Normalized Schema + 365-Day Inline Rollups**: Static host metadata is stored once in `nodes`, raw 1-minute samples live 48h in `metrics_raw` (`WITHOUT ROWID`), and hourly `avg` + `max` peaks are aggregated inline via `ON CONFLICT DO UPDATE` into `metrics_hourly` (365d retention) with automatic piggyback pruning.
  - **Agentless HTTP Uptime Monitors + Resource Threshold Alerts (`v0.2.0`)**: Built-in SSRF-guarded `GET`/`HEAD` uptime probes (status + keyword checks, manual redirect validation, 48h raw + 365d hourly uptime/latency rollups) plus sustained CPU/RAM/Disk threshold alerts with 5% hysteresis anti-flap.
  - **Incident History, SVG Badges & Inline Admin Editing (`v0.3.0`)**: Persistent 90-day `alert_events` incident timeline (`GET /api/v1/incidents`), cacheable SVG status badges (`/api/v1/badges/{fleet,node/:id,monitor/:id}.svg`), SSRF-validated webhook alerts, and inline node/monitor editing & pause/resume from the zero-build UI.
  - **Vercel Hobby Compatible Alerting**: Offline checks and due HTTP monitors piggyback on incoming `POST /api/v1/ingest` reports (throttled to 1 check/min) and also run via `GET|POST /api/v1/cron/tick` or Cloudflare Cron (`src/worker.ts`).
- **Per-Node Scoped Security**:
  - Every node gets an isolated `ep_<nodeId>_<40-hex>` token stored only as a SHA-256 hash (`token_hash`) and verified in constant time. Compromising one VPS cannot spoof other nodes or mint admin JWTs.
  - Dedicated `JWT_SECRET` (from env or auto-generated 256-bit random secret stored in `settings`), strict `128 KB` streaming body limit before `JSON.parse`, and automatic public IP redaction (`has_ipv4`/`has_ipv6` only for public viewers).
- **Zero-Build Embedded UI (<35 KB)**: Single-file dark/light dashboard with SVG sparklines, multi-range history charts (`1h` to `365d`), and an Admin console—served directly from the edge runtime.
- **Portable Agents**: Built-in POSIX `sh` agent (`/agent/install.sh` for Linux `systemd`/`systemd --user`, Alpine OpenRC, OpenWrt `procd`, macOS `launchd`), Windows PowerShell (`/agent/install.ps1`), and cross-platform Node.js probe (`/agent/probe.mjs`).

## Quick Local Demo

Requirements: Node.js `>= 22.6.0`.

```bash
npm install
npm run demo
```

Open <http://127.0.0.1:8787> (demo admin password: `demo-admin-password`).

## Deployment Guides (All 100% Free Tier)

### 1. Cloudflare Workers + D1

```bash
npx wrangler d1 create edge-pulse-db
# Put the database_id into wrangler.jsonc
npx wrangler d1 migrations apply edge-pulse-db --remote
# (Existing v0.1/v0.2 databases: migrations/0002_monitors_and_alerts.sql and 0003_alert_events.sql add tables cleanly)
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put JWT_SECRET
npx wrangler deploy
```

### 2. Vercel Edge Functions + Turso (Hobby Free Tier)

1. Create a free database on [Turso](https://turso.tech) and generate an auth token (`turso db create edge-pulse` / `turso db tokens create edge-pulse`).
2. Deploy this repo to Vercel (zero build step needed; `vercel.json` routes `/(.*)` to `api/index.ts`).
3. Set environment variables in Vercel Project Settings:
   - `TURSO_DATABASE_URL` (`libsql://...` or `https://...`)
   - `TURSO_AUTH_TOKEN`
   - `ADMIN_PASSWORD`
   - `JWT_SECRET` (optional, >=32 chars)
   - `CRON_SECRET` (optional, for external `/api/v1/cron/tick` pings if all monitored servers go offline simultaneously)

### 3. Netlify Edge Functions + Turso

1. Connect the repo to Netlify (`netlify.toml` binds `netlify/edge-functions/edge-pulse.ts` to `/*`).
2. Configure `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_PASSWORD`, and `JWT_SECRET` in Netlify Environment Variables.

### 4. Deno Deploy + Turso

Deploy `main.ts` as the entrypoint with `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_PASSWORD`, and `JWT_SECRET` set in project environment variables.

## API Overview

| Method & Path | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /` | Public | Zero-build dashboard UI |
| `GET /llms.txt` | Public | Agent runbook and zero-secret shell handoff |
| `GET /api/v1/health` | Public | Runtime and storage adapter health check |
| `GET /api/v1/snapshot` | Public (or Admin if private) | Fleet snapshot + HTTP monitors + incidents + 20-pt sparklines with `ETag` / `304` |
| `GET /api/v1/incidents` | Public (or Admin if private) | Persistent 90-day incident & recovery event log (`?kind=&target_id=&limit=`) |
| `GET /api/v1/badges/fleet.svg` | Public (or Admin if private) | Dynamic SVG status badge for the fleet (plus `/node/:id.svg` & `/monitor/:id.svg`) |
| `GET /api/v1/nodes/:id/history?range=24h` | Public (or Admin if private) | `1h`, `6h`, `24h`, `48h` raw / `7d`, `30d`, `90d`, `365d` hourly rollups |
| `GET /api/v1/monitors/:id/history?range=24h` | Public (or Admin if private) | HTTP monitor latency & uptime % history (`1h`–`365d`) |
| `POST /api/v1/ingest` | Node Bearer Token | Agent telemetry ingest + threshold alerts + clock calibration |
| `GET\|POST /api/v1/cron/tick` | `CRON_SECRET` / `ADMIN_PASSWORD` | Manual/external offline check + due HTTP monitors trigger |
| `POST /api/v1/auth/login` | Admin Password | Issues `HttpOnly; SameSite=Strict` HS256 JWT cookie |
| `GET\|POST /api/v1/admin/nodes` | Admin Session | List/create nodes with one-time scoped token |
| `PATCH\|DELETE /api/v1/admin/nodes/:id` | Admin Session | Update node config/targets or delete node |
| `POST /api/v1/admin/nodes/:id/rotate-token` | Admin Session | Revoke old token & issue new scoped token |
| `GET\|POST /api/v1/admin/monitors` | Admin Session | List/create SSRF-guarded HTTP uptime monitors |
| `PATCH\|DELETE /api/v1/admin/monitors/:id` | Admin Session | Update or delete an HTTP monitor |
| `POST /api/v1/admin/monitors/:id/check` | Admin Session | Run an immediate on-demand HTTP monitor check |
| `GET\|PUT /api/v1/admin/settings` | Admin Session | Manage title, visibility, thresholds, Telegram/Webhook |
| `POST /api/v1/admin/alerts/test` | Admin Session | Dispatch test Telegram/Webhook alert |
| `GET /agent/install.sh` / `edge-pulse-agent.sh` | Public | POSIX shell installer & collector |
| `GET /agent/install.ps1` | Public | Windows PowerShell installer & collector |
| `GET /agent/probe.mjs` | Public | Zero-dependency Node.js/Bun probe |

## Verification

```bash
npm run proof
```

## License

MIT — [LICENSE](LICENSE)
