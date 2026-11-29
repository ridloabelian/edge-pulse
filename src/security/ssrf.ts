const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
]);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  for (const octet of [a, b, c, d]) {
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return true;
  }
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / IMDS
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

function parseIpv6Side(side: string, allowIpv4Tail: boolean): number[] | null {
  if (side === '') return [];
  const rawParts = side.split(':');
  const out: number[] = [];
  for (let i = 0; i < rawParts.length; i += 1) {
    const part = rawParts[i]!;
    if (part.includes('.')) {
      if (!allowIpv4Tail || i !== rawParts.length - 1) return null;
      const v4 = parseIpv4Octets(part);
      if (!v4) return null;
      out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    } else {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(Number.parseInt(part, 16));
    }
  }
  return out;
}

export function parseIpv6Hextets(host: string): number[] | null {
  const doubleColonParts = host.split('::');
  if (doubleColonParts.length > 2) return null;

  if (doubleColonParts.length === 1) {
    const groups = parseIpv6Side(doubleColonParts[0]!, true);
    if (!groups || groups.length !== 8) return null;
    return groups;
  }

  const left = parseIpv6Side(doubleColonParts[0]!, false);
  const right = parseIpv6Side(doubleColonParts[1]!, true);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6Hextets(h: number[]): boolean {
  const allZeroPrefix6 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  // Unspecified :: and loopback ::1
  if (allZeroPrefix6 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
  // Unique local fc00::/7
  if ((h[0]! & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((h[0]! & 0xffc0) === 0xfe80) return true;
  // Deprecated site-local fec0::/10
  if ((h[0]! & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((h[0]! & 0xff00) === 0xff00) return true;

  // IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96, or NAT64 64:ff9b::/96
  const isV4Mapped =
    h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
  const isNat64 =
    h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  if (isV4Mapped || allZeroPrefix6 || isNat64) {
    const a = (h[6]! >> 8) & 0xff;
    const b = h[6]! & 0xff;
    const c = (h[7]! >> 8) & 0xff;
    const d = h[7]! & 0xff;
    if (isBlockedIpv4Octets(a, b, c, d)) return true;
  }

  return false;
}

export function validateMonitorUrl(
  rawUrl: string
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { ok: false, error: 'URL must be between 1 and 512 characters' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http and https URLs are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded URL credentials are not allowed' };
  }

  let host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (!host || host.length > 253 || host.includes('%')) {
    return { ok: false, error: 'Invalid URL hostname' };
  }

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((sfx) => host.endsWith(sfx))) {
    return { ok: false, error: `Blocked internal hostname: ${host}` };
  }

  const v4 = parseIpv4Octets(host);
  if (v4) {
    if (isBlockedIpv4Octets(v4[0], v4[1], v4[2], v4[3])) {
      return { ok: false, error: `Blocked private or reserved IPv4 address: ${host}` };
    }
    return { ok: true, url: parsed.toString() };
  }

  if (host.includes(':')) {
    const v6 = parseIpv6Hextets(host);
    if (!v6) {
      return { ok: false, error: `Invalid IPv6 host: ${host}` };
    }
    if (isBlockedIpv6Hextets(v6)) {
      return { ok: false, error: `Blocked private or reserved IPv6 address: ${host}` };
    }
  }

  return { ok: true, url: parsed.toString() };
}

export function assertSafeMonitorUrl(rawUrl: string): string {
  const res = validateMonitorUrl(rawUrl);
  if (!res.ok) {
    throw new Error(res.error);
  }
  return res.url;
}
