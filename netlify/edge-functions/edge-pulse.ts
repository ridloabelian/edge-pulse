import { createApp, resolveStorageFromEnv } from '../../src/app.ts';
import type { StorageAdapter } from '../../src/storage/types.ts';
import type { EdgePulseEnv, ExecutionContextLike } from '../../src/types.ts';

export const config = {
  path: '/*',
};

let cachedUrl = '';
let cachedStorage: StorageAdapter | null = null;

function readEnv(): EdgePulseEnv {
  const g = globalThis as {
    Netlify?: { env?: { toObject?: () => Record<string, string | undefined> } };
    process?: { env?: Record<string, string | undefined> };
  };
  return (g.Netlify?.env?.toObject?.() ?? g.process?.env ?? {}) as EdgePulseEnv;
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
  const app = createApp({ storage: cachedStorage, env, runtime: 'netlify-edge' });
  return app(request, context);
}
