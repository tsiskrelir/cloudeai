// lib/security/netguard.ts
//
// Server-side request forgery (SSRF) protection.
//
// Every outbound request the audit tool makes is to a URL that a user (or a
// page the user pointed us at) chose. Checking the hostname string is not
// enough: a public DNS name can resolve to 127.0.0.1, a redirect can point at
// a private address, and IP literals have many spellings. So the check runs at
// connection time, on the address the socket will actually connect to.

import dns from 'dns';
import net from 'net';

export class BlockedRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedRequestError';
  }
}

/** Escape hatch for local development only (e.g. auditing http://localhost:3001). */
export function privateHostsAllowed(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.SEO_AUDIT_ALLOW_PRIVATE_HOSTS === '1';
}

// IPv4 ranges that must never be reached (RFC 6890 special-purpose registry).
const BLOCKED_V4: [string, number][] = [
  ['0.0.0.0', 8],        // "this network"
  ['10.0.0.0', 8],       // private
  ['100.64.0.0', 10],    // carrier-grade NAT (also some cloud metadata, e.g. 100.100.100.200)
  ['127.0.0.0', 8],      // loopback
  ['169.254.0.0', 16],   // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12],    // private
  ['192.0.0.0', 24],     // IETF protocol assignments
  ['192.0.2.0', 24],     // documentation
  ['192.88.99.0', 24],   // 6to4 relay anycast
  ['192.168.0.0', 16],   // private
  ['198.18.0.0', 15],    // benchmarking
  ['198.51.100.0', 24],  // documentation
  ['203.0.113.0', 24],   // documentation
  ['224.0.0.0', 4],      // multicast
  ['240.0.0.0', 4],      // reserved + broadcast
];

// IPv6 ranges that must never be reached. IPv4-embedding ranges
// (::ffff:0:0/96, 64:ff9b::/96, 2002::/16) are handled separately so the
// embedded IPv4 address is checked instead.
const BLOCKED_V6: [string, number][] = [
  ['::', 128],           // unspecified
  ['::1', 128],          // loopback
  ['::', 96],            // deprecated IPv4-compatible
  ['100::', 64],         // discard-only
  ['2001::', 23],        // IETF protocol assignments (incl. Teredo 2001::/32)
  ['2001:db8::', 32],    // documentation
  ['fc00::', 7],         // unique local (private)
  ['fe80::', 10],        // link-local
  ['fec0::', 10],        // deprecated site-local
  ['ff00::', 8],         // multicast
];

const blockList = new net.BlockList();
for (const [addr, prefix] of BLOCKED_V4) blockList.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of BLOCKED_V6) blockList.addSubnet(addr, prefix, 'ipv6');

/** Expand an IPv6 address into 8 numeric hextets. Returns null if invalid. */
function expandIPv6(address: string): number[] | null {
  let addr = address.split('%')[0]; // drop zone id
  // Trailing dotted IPv4 (e.g. ::ffff:127.0.0.1) -> two hextets
  const v4Tail = addr.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4Tail) {
    if (!net.isIPv4(v4Tail[2])) return null;
    const o = v4Tail[2].split('.').map(Number);
    addr = `${v4Tail[1]}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const parts = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => parseInt(p, 16));
  return nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : nums;
}

function v4FromHextets(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/** True if the IP address is a normal, publicly routable unicast address. */
export function isPublicIp(address: string): boolean {
  if (net.isIPv4(address)) {
    return !blockList.check(address, 'ipv4');
  }
  if (net.isIPv6(address)) {
    const h = expandIPv6(address);
    if (!h) return false;
    // IPv4-mapped ::ffff:a.b.c.d
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
      return isPublicIp(v4FromHextets(h[6], h[7]));
    }
    // NAT64 64:ff9b::a.b.c.d
    if (h[0] === 0x64 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return isPublicIp(v4FromHextets(h[6], h[7]));
    }
    // 6to4 2002:AABB:CCDD::/48 embeds an IPv4 address
    if (h[0] === 0x2002) {
      return isPublicIp(v4FromHextets(h[1], h[2]));
    }
    const normalized = h.map((n) => n.toString(16)).join(':');
    return !blockList.check(normalized, 'ipv6');
  }
  return false;
}

const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan'];

/** Cheap, synchronous check on the hostname string (before any DNS lookup). */
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost') return true;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((s) => host.endsWith(s))) return true;
  if (net.isIP(host)) return !isPublicIp(host);
  // Single-label names ("intranet", "metadata") resolve via search domains.
  if (!host.includes('.')) return true;
  return false;
}

/** Ports a website can reasonably be served on. Blocks SSH, SMTP, databases etc. */
export function isAllowedPort(port: number): boolean {
  return port === 80 || port === 443 || (port >= 1024 && port <= 65535);
}

type LookupAddress = { address: string; family: number };
type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void;

/**
 * Drop-in replacement for dns.lookup, for http.request / tls.connect `lookup`.
 * Resolves all addresses and refuses the connection if any of them is not
 * public. Rejecting mixed answers closes the DNS-rebinding trick where a name
 * returns one public and one private address.
 */
export function safeLookup(
  hostname: string,
  options: dns.LookupOptions | number | LookupCallback,
  callback?: LookupCallback
): void {
  const cb = (typeof options === 'function' ? options : callback) as LookupCallback;
  const opts: dns.LookupOptions = typeof options === 'object' && options !== null ? options : {};

  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err, opts.all ? [] : '', undefined);
    const list = addresses as LookupAddress[];
    if (!privateHostsAllowed()) {
      const bad = list.find((a) => !isPublicIp(a.address));
      if (bad || list.length === 0) {
        return cb(
          new BlockedRequestError(`Blocked: ${hostname} resolves to a private or reserved address`) as NodeJS.ErrnoException,
          opts.all ? [] : '',
          undefined
        );
      }
    }
    if (opts.all) return cb(null, list);
    return cb(null, list[0].address, list[0].family);
  });
}

/**
 * Validate a URL before requesting it: protocol, port, hostname string.
 * Throws BlockedRequestError. DNS is checked later, at connect time.
 */
export function assertSafeUrl(input: string | URL): URL {
  let url: URL;
  try {
    url = typeof input === 'string' ? new URL(input) : input;
  } catch {
    throw new BlockedRequestError('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedRequestError(`Blocked: protocol ${url.protocol} is not allowed`);
  }
  if (url.username || url.password) {
    throw new BlockedRequestError('Blocked: URLs with credentials are not allowed');
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (!isAllowedPort(port)) {
    throw new BlockedRequestError(`Blocked: port ${port} is not allowed`);
  }
  if (!privateHostsAllowed() && isBlockedHostname(url.hostname)) {
    throw new BlockedRequestError('Blocked: local, private or reserved addresses cannot be audited');
  }
  return url;
}

/**
 * Resolve the hostname now and confirm every address is public. Used at the
 * API entry point so users get a clear 400 instead of a generic fetch error.
 */
export async function assertPublicDestination(input: string): Promise<URL> {
  const url = assertSafeUrl(input);
  if (privateHostsAllowed()) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return url; // already checked by assertSafeUrl
  let addresses: LookupAddress[];
  try {
    addresses = await dns.promises.lookup(host, { all: true });
  } catch {
    throw new BlockedRequestError(`Could not resolve host ${url.hostname}`);
  }
  if (addresses.length === 0 || addresses.some((a) => !isPublicIp(a.address))) {
    throw new BlockedRequestError('Blocked: this host resolves to a private or reserved address');
  }
  return url;
}

