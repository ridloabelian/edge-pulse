import type { StorageAdapter } from '../storage/types.ts';
import type { EdgePulseEnv, NodeRecord } from '../types.ts';
import {
  constantTimeEqual,
  constantTimeHashEqual,
  parseNodeToken,
  randomHex,
  sha256Hex,
  verifyJwt,
} from './crypto.ts';

export const SESSION_COOKIE_NAME = 'ep_session';
export const MAX_INGEST_BYTES = 128 * 1024;

export class PayloadTooLargeError extends Error {
  readonly status = 413;
  constructor(message = 'Payload too large') {
    super(message);
  }
}

export class BadJsonError extends Error {
  readonly status = 400;
  constructor(message = 'Invalid JSON payload') {
    super(message);
  }
}

export async function getOrCreateJwtSecret(
  storage: StorageAdapter,
  env: EdgePulseEnv
): Promise<string> {
  const fromEnv = (env.JWT_SECRET ?? '').trim();
  if (fromEnv.length >= 32) {
    return fromEnv;
  }

  const existing = await storage.queryOne<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'jwt_secret'`
  );
  if (existing && existing.value.length >= 32) {
    return existing.value;
  }

  const generated = randomHex(32);
  await storage.execute(
    `INSERT OR IGNORE INTO settings (key, value) VALUES ('jwt_secret', ?)`,
    [generated]
  );

  const stored = await storage.queryOne<{ value: string }>(
    `SELECT value FROM settings WHERE key = 'jwt_secret'`
  );
  if (stored && stored.value.length >= 32) {
    return stored.value;
  }
  return generated;
}

export async function verifyAdminPassword(
  provided: string,
  env: EdgePulseEnv
): Promise<boolean> {
  const expected = env.ADMIN_PASSWORD ?? '';
  if (!expected || !provided) return false;
  return constantTimeHashEqual(provided, expected);
}

function getCookie(request: Request, name: string): string {
  const header = request.headers.get('Cookie') ?? '';
  if (!header) return '';
  const prefix = `${name}=`;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const rawVal = trimmed.slice(prefix.length);
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return '';
}

function getBearerToken(request: Request): string {
  const auth = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1]?.trim() ?? '';
}

export async function verifyAdminRequest(
  request: Request,
  storage: StorageAdapter,
  env: EdgePulseEnv,
  nowMs = Date.now()
): Promise<boolean> {
  const token = getBearerToken(request) || getCookie(request, SESSION_COOKIE_NAME);
  if (!token) return false;
  const secret = await getOrCreateJwtSecret(storage, env);
  const claims = await verifyJwt(token, secret, nowMs);
  return claims !== null && claims.sub === 'admin';
}

export async function verifyNodeAuth(
  request: Request,
  storage: StorageAdapter
): Promise<NodeRecord | null> {
  const raw = getBearerToken(request) || (request.headers.get('X-Node-Token') ?? '').trim();
  if (!raw) return null;
  const parsed = parseNodeToken(raw);
  if (!parsed) return null;

  const node = await storage.queryOne<NodeRecord>(
    `SELECT * FROM nodes WHERE id = ?`,
    [parsed.nodeId]
  );
  if (!node || !node.token_hash) return null;

  const providedHash = await sha256Hex(parsed.token);
  if (!constantTimeEqual(providedHash, node.token_hash)) {
    return null;
  }
  return node;
}

export async function verifyCronAuth(
  request: Request,
  env: EdgePulseEnv
): Promise<boolean> {
  const expected = (env.CRON_SECRET ?? '').trim() || (env.ADMIN_PASSWORD ?? '').trim();
  if (!expected) return false;
  const provided = getBearerToken(request) || (request.headers.get('X-Cron-Secret') ?? '').trim();
  if (!provided) return false;
  return constantTimeHashEqual(provided, expected);
}

export function buildSessionCookie(
  request: Request,
  token: string,
  maxAgeSeconds = 604800
): string {
  let isHttps = false;
  try {
    isHttps = new URL(request.url).protocol === 'https:';
  } catch {
    isHttps = false;
  }
  const secureAttr = isHttps ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${maxAgeSeconds}; Path=/; HttpOnly; SameSite=Strict${secureAttr}`;
}

export async function readBoundedJson<T = unknown>(
  request: Request,
  maxBytes = MAX_INGEST_BYTES
): Promise<T> {
  const declared = request.headers.get('Content-Length');
  if (declared !== null) {
    const num = Number(declared);
    if (Number.isFinite(num) && num > maxBytes) {
      throw new PayloadTooLargeError(`Body exceeds ${maxBytes} bytes`);
    }
  }

  let bytes: Uint8Array;
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new PayloadTooLargeError(`Body exceeds ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new PayloadTooLargeError(`Body exceeds ${maxBytes} bytes`);
    }
    bytes = new Uint8Array(buf);
  }

  const text = new TextDecoder().decode(bytes);
  if (!text.trim()) {
    throw new BadJsonError('Empty JSON payload');
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new BadJsonError('Malformed JSON payload');
  }
}
