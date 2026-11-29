import { createApp, resolveStorageFromEnv } from './src/app.ts';
import type { EdgePulseEnv } from './src/types.ts';

interface DenoLike {
  env?: { toObject(): Record<string, string | undefined> };
  serve?(handler: (req: Request) => Promise<Response>): void;
}

const deno = (globalThis as { Deno?: DenoLike }).Deno;
const env = (deno?.env?.toObject?.() ?? {}) as EdgePulseEnv;
const storage = resolveStorageFromEnv(env);
const app = createApp({ storage, env, runtime: 'deno-deploy' });

if (deno?.serve) {
  deno.serve((request: Request) => app(request));
}
