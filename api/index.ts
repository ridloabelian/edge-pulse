import { createApp, resolveStorageFromEnv } from '../src/app.ts';
import type { StorageAdapter } from '../src/storage/types.ts';
import type { EdgePulseEnv, ExecutionContextLike } from '../src/types.ts';

export const config = {
  runtime: 'edge',
};

let cachedUrl = '';
let cachedStorage: StorageAdapter | null = null;

function readEnv(): EdgePulseEnv {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return (g.process?.env ?? {}) as EdgePulseEnv;
}

export default async function handler(
  request: Request,
  context?: ExecutionContextLike
): Promise<Response> {
  const env = readEnv();
  const url = env.TURSO_DATABASE_URL ?? '';
  if (!cachedStorage || cachedUrl !== url) {
    cachedStorage = resolveStorageFromEnv(env);
    cachedUrl = url;
  }
  const app = createApp({ storage: cachedStorage, env, runtime: 'vercel-edge' });
  return app(request, context);
}
