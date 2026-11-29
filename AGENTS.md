# edge-pulse Agent Guidelines

## Architecture Rules
- **Zero Node Built-Ins in Edge Core**: Never import `node:*` inside `src/app.ts`, `src/worker.ts`, `api/`, `netlify/`, `main.ts`, `src/security/`, `src/services/`, `src/agents/`, `src/ui/`, `src/storage/d1.ts`, or `src/storage/libsql-http.ts`. Only `src/storage/node-sqlite.ts`, `scripts/`, and `tests/` may use `node:*` APIs.
- **Zero Runtime Dependencies**: Keep `"dependencies": {}` empty in `package.json` so edge bundles stay small and deployable without heavy lockfile drift.
- **Secret Isolation**: Never derive `JWT_SECRET` from `ADMIN_PASSWORD` or any node token. Never expose `token_hash`, `ip_v4`, or `ip_v6` on public unauthenticated responses.
- **Verification**: Always run `npm run proof` (`npm run typecheck && npm test`) before declaring work complete.
