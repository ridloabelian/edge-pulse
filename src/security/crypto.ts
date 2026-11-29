const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  let diff = aBytes.length ^ bBytes.length;
  const maxLen = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export async function constantTimeHashEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  return constantTimeEqual(ha, hb);
}

export function randomHex(byteLength = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

export function isValidNodeId(id: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{1,63}$/.test(id);
}

export function slugifyNodeId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 40);
  if (base.length >= 2 && isValidNodeId(base)) {
    return base;
  }
  const prefix = base.length === 1 ? base : 'node';
  return `${prefix}-${randomHex(3)}`;
}

export interface GeneratedNodeToken {
  token: string;
  tokenHash: string;
  tokenHint: string;
}

export async function generateNodeToken(nodeId: string): Promise<GeneratedNodeToken> {
  if (!isValidNodeId(nodeId)) {
    throw new Error('Invalid node ID format');
  }
  const secret = randomHex(20);
  const token = `ep_${nodeId}_${secret}`;
  const tokenHash = await sha256Hex(token);
  const tokenHint = `${token.slice(0, Math.min(12, token.length))}...${token.slice(-4)}`;
  return { token, tokenHash, tokenHint };
}

export function parseNodeToken(raw: string): { nodeId: string; token: string } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('ep_')) return null;
  const lastUnderscore = trimmed.lastIndexOf('_');
  if (lastUnderscore <= 3) return null;
  const nodeId = trimmed.slice(3, lastUnderscore);
  const secret = trimmed.slice(lastUnderscore + 1);
  if (!isValidNodeId(nodeId) || !/^[a-f0-9]{32,64}$/.test(secret)) {
    return null;
  }
  return { nodeId, token: trimmed };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + '='.repeat(4 - pad);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages
  );
}

export interface JwtClaims {
  sub: string;
  iat: number;
  exp: number;
}

export async function signJwt(
  payload: Record<string, unknown>,
  secret: string,
  ttlSeconds = 604800,
  nowMs = Date.now()
): Promise<string> {
  const iat = Math.floor(nowMs / 1000);
  const claims: Record<string, unknown> = {
    ...payload,
    iat,
    exp: iat + ttlSeconds,
  };
  const headerPart = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payloadPart = bytesToBase64Url(encoder.encode(JSON.stringify(claims)));
  const signingInput = `${headerPart}.${payloadPart}`;
  const key = await importHmacKey(secret, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  const signaturePart = bytesToBase64Url(new Uint8Array(signature));
  return `${signingInput}.${signaturePart}`;
}

export async function verifyJwt(
  token: string,
  secret: string,
  nowMs = Date.now()
): Promise<JwtClaims | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerPart, payloadPart, signaturePart] = parts;
    if (!headerPart || !payloadPart || !signaturePart) return null;

    const header = JSON.parse(decoder.decode(base64UrlToBytes(headerPart))) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== 'HS256') return null;

    const key = await importHmacKey(secret, ['verify']);
    const sigBytes = base64UrlToBytes(signaturePart);
    const sigBuffer = new ArrayBuffer(sigBytes.byteLength);
    new Uint8Array(sigBuffer).set(sigBytes);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBuffer,
      encoder.encode(`${headerPart}.${payloadPart}`)
    );
    if (!valid) return null;

    const claims = JSON.parse(decoder.decode(base64UrlToBytes(payloadPart))) as Partial<JwtClaims>;
    if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number') {
      return null;
    }
    if (nowMs >= claims.exp * 1000) {
      return null;
    }
    return claims as JwtClaims;
  } catch {
    return null;
  }
}
