import { createApp, resolveStorageFromEnv } from './app.ts';
import type { StorageAdapter } from './storage/types.ts';
import type { EdgePulseEnv, ExecutionContextLike } from './types.ts';

let cachedKey = '';
let cachedStorage: StorageAdapter | null = null;

function getWorkerStorage(env: EdgePulseEnv): StorageAdapter {
  const key = env.DB ? 'd1' : `turso:${env.TURSO_DATABASE_URL ?? ''}`;
  if (cachedStorage && cachedKey === key) {
    return cachedStorage;
  }
  cachedStorage = resolveStorageFromEnv(env);
  cachedKey = key;
  return cachedStorage;
}

export default {
  async fetch(request: Request, env: EdgePulseEnv, ctx: ExecutionContextLike): Promise<Response> {
    const storage = getWorkerStorage(env);
    const handler = createApp({ storage, env, runtime: 'cloudflare-workers' });
    return handler(request, ctx);
  },

  async scheduled(_event: { cron: string; scheduledTime: number }, env: EdgePulseEnv, ctx: ExecutionContextLike): Promise<void> {
    const storage = getWorkerStorage(env);
    await storage.init();
    const [{ evaluateOfflineNodes }, { runDueMonitors }] = await Promise.all([
      import('./services/alerts.ts'),
      import('./services/monitors.ts'),
    ]);
    ctx.waitUntil(
      Promise.all([
        evaluateOfflineNodes(storage, env, { force: true }),
        runDueMonitors(storage, env, { force: false }),
      ])
    );
  },
};
