// lib/logs/verify.ts
//
// Whether a request that claims to be Googlebot or bingbot came from Google or
// Microsoft. First the IP ranges the operators publish; for an address
// outside them, a reverse DNS lookup whose host name must end in the
// operator's domain, confirmed by a forward lookup that returns the same
// address (the method Google and Bing document). IP addresses are checked in
// memory and never stored.
import { isPublicIp } from '../security/netguard';
import { promises as dns } from 'node:dns';

export type Operator = 'google' | 'bing';
export type IpVerdict = { status: 'verified' | 'failed' | 'unverified'; method: 'ip-range' | 'dns' | null };

export const RANGE_URLS: Record<Operator, string[]> = {
  google: [
    'https://developers.google.com/static/crawling/ipranges/common-crawlers.json',
    'https://developers.google.com/static/crawling/ipranges/special-crawlers.json',
    'https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers.json',
    'https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers-google.json',
  ],
  bing: ['https://www.bing.com/toolbox/bingbot.json'],
};
export const DNS_SUFFIXES: Record<Operator, string[]> = {
  google: ['.googlebot.com', '.google.com', '.googleusercontent.com'],
  bing: ['.search.msn.com'],
};

/* ------------------------------------------------------------ CIDR */

/** An IPv4 or IPv6 address as a number with its bit width; IPv4-mapped IPv6 counts as IPv4. */
export function ipToBig(ip: string): { v: bigint; bits: 32 | 128 } | null {
  const s = ip.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  if (mapped) return ipToBig(mapped[1]);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) {
    const p = s.split('.').map(Number);
    if (p.some((x) => x > 255)) return null;
    return { v: BigInt(((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]), bits: 32 };
  }
  if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s) || s.split('::').length > 2) return null;
  let head = s, tail = '';
  if (s.includes('::')) [head, tail] = s.split('::');
  let hs = head ? head.split(':') : [], ts = tail ? tail.split(':') : [];
  const v4 = (arr: string[]) => { const last = arr[arr.length - 1]; if (last && last.includes('.')) { const b = ipToBig(last); if (!b || b.bits !== 32) return null; const n = Number(b.v); arr.splice(-1, 1, ((n >>> 16) & 0xffff).toString(16), (n & 0xffff).toString(16)); } return arr; };
  if (ts.length) { const t = v4(ts); if (!t) return null; ts = t; } else { const h = v4(hs); if (!h) return null; hs = h; }
  const missing = 8 - hs.length - ts.length;
  if (missing < 0 || (!s.includes('::') && missing !== 0)) return null;
  const groups = [...hs, ...Array(missing).fill('0'), ...ts];
  let v = 0n;
  for (const g of groups) { if (!/^[0-9a-f]{1,4}$/i.test(g)) return null; v = (v << 16n) + BigInt(parseInt(g, 16)); }
  return { v, bits: 128 };
}

export interface Cidr { v: bigint; bits: 32 | 128; prefix: number }
export function parseCidr(c: string): Cidr | null {
  const [ip, p] = c.split('/');
  const a = ipToBig(ip);
  if (!a) return null;
  const prefix = p === undefined ? a.bits : Number(p);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > a.bits) return null;
  return { ...a, prefix };
}
export function inCidr(ip: { v: bigint; bits: number }, c: Cidr): boolean {
  if (ip.bits !== c.bits) return false;
  const shift = BigInt(c.bits - c.prefix);
  return ip.v >> shift === c.v >> shift;
}

/* ------------------------------------------------------------ ranges */

const cache = new Map<Operator, { at: number; ranges: Cidr[]; created: string | null }>();
const DAY = 86_400_000;

export async function loadRanges(op: Operator, fetcher: typeof fetch = fetch, now = Date.now()): Promise<{ ranges: Cidr[]; created: string | null } | null> {
  const c = cache.get(op);
  if (c && now - c.at < DAY) return c;
  const ranges: Cidr[] = [];
  let created: string | null = null;
  for (const url of RANGE_URLS[op]) {
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
      if (!res.ok) continue;
      const j = (await res.json()) as { creationTime?: string; prefixes?: { ipv4Prefix?: string; ipv6Prefix?: string }[] };
      created = created ?? j.creationTime ?? null;
      for (const p of j.prefixes ?? []) { const r = parseCidr(p.ipv4Prefix ?? p.ipv6Prefix ?? ''); if (r) ranges.push(r); }
    } catch { /* try the next list; DNS remains */ }
  }
  if (!ranges.length) return c ?? null;
  const entry = { at: now, ranges, created };
  cache.set(op, entry);
  return entry;
}
export const clearRangeCache = () => cache.clear();

/* ------------------------------------------------------------ verification */

export interface Resolver { reverse(ip: string): Promise<string[]>; lookup(host: string): Promise<string[]> }
const systemResolver: Resolver = {
  reverse: (ip) => dns.reverse(ip),
  lookup: async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address),
};
const withTimeout = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);

export const MAX_DNS_LOOKUPS = 300;

export async function verifyIps(op: Operator, ips: string[], deps: { fetcher?: typeof fetch; resolver?: Resolver } = {}): Promise<{ results: Record<string, IpVerdict>; rangesFrom: string | null; dnsChecked: number; dnsSkipped: number }> {
  const loaded = await loadRanges(op, deps.fetcher);
  const resolver = deps.resolver ?? systemResolver;
  const results: Record<string, IpVerdict> = {};
  const needDns: string[] = [];
  for (const ip of [...new Set(ips)]) {
    const n = ipToBig(ip);
    if (!n) { results[ip] = { status: 'failed', method: null }; continue; }
    if (loaded?.ranges.some((r) => inCidr(n, r))) results[ip] = { status: 'verified', method: 'ip-range' };
    // Private, loopback and reserved addresses cannot be a public crawler; no DNS query is made for them.
    else if (!isPublicIp(ip.replace(/^::ffff:(?=\d)/i, ''))) results[ip] = { status: 'failed', method: null };
    else needDns.push(ip);
  }
  const todo = needDns.slice(0, MAX_DNS_LOOKUPS);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(10, todo.length) }, async () => {
    while (i < todo.length) {
      const ip = todo[i++];
      try {
        const names = await withTimeout(resolver.reverse(ip), 4000);
        const host = names.map((h) => h.toLowerCase().replace(/\.$/, '')).find((h) => DNS_SUFFIXES[op].some((s) => h.endsWith(s)));
        if (!host) { results[ip] = { status: 'failed', method: 'dns' }; continue; }
        const back = await withTimeout(resolver.lookup(host), 4000);
        const want = ipToBig(ip)!;
        results[ip] = { status: back.some((a) => { const b = ipToBig(a); return !!b && b.bits === want.bits && b.v === want.v; }) ? 'verified' : 'failed', method: 'dns' };
      } catch (e) {
        const code = (e as { code?: string }).code;
        // No PTR record: the address does not belong to the operator. Timeouts and server errors leave it unverified.
        results[ip] = { status: code === 'ENOTFOUND' || code === 'ENODATA' ? 'failed' : 'unverified', method: 'dns' };
      }
    }
  }));
  for (const ip of needDns.slice(MAX_DNS_LOOKUPS)) results[ip] = { status: 'unverified', method: null };
  return { results, rangesFrom: loaded?.created ?? null, dnsChecked: todo.length, dnsSkipped: Math.max(0, needDns.length - MAX_DNS_LOOKUPS) };
}
