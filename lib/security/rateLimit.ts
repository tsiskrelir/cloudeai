// lib/security/rateLimit.ts
//
// Small fixed-window rate limiter shared by all API routes.
// It is in-memory, so the limits apply per server process. That is fine for a
// single PM2/Node instance; for several instances, move the counters to Redis.

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
let lastSweep = 0;

/**
 * Client IP for rate limiting.
 *
 * X-Forwarded-For is a list that every proxy appends to; only the entries
 * added by *our* proxies can be trusted, i.e. the rightmost ones. With one
 * reverse proxy (Apache/nginx in front of Next.js, the setup in the README),
 * the rightmost entry is the address that proxy saw. TRUST_PROXY_HOPS sets how
 * many proxies sit in front of the app (default 1). Set it to 0 when the app
 * is exposed directly; then the header is ignored.
 */
export function getClientIp(request: NextRequest): string {
  const hops = Math.max(0, parseInt(process.env.TRUST_PROXY_HOPS ?? '1', 10) || 0);
  if (hops > 0) {
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
      const parts = xff.split(',').map((p) => p.trim()).filter(Boolean);
      const ip = parts[Math.max(0, parts.length - hops)];
      if (ip) return ip;
    }
    const realIp = request.headers.get('x-real-ip');
    if (realIp) return realIp.trim();
  }
  return 'unknown';
}

/** Returns true if the request is allowed. */
export function hitRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();

  // Drop expired buckets now and then so the map cannot grow without bound.
  if (now - lastSweep > windowMs || buckets.size > 10000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    lastSweep = now;
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count++;
  return true;
}

/**
 * Apply a named limit to a request. Returns a 429 response when the limit is
 * exceeded, otherwise null.
 */
export function rateLimit(
  request: NextRequest,
  name: string,
  limit: number,
  windowMs = 60_000
): NextResponse | null {
  const ip = getClientIp(request);
  if (hitRateLimit(`${name}:${ip}`, limit, windowMs)) return null;
  return NextResponse.json(
    { error: 'Too many requests. Please wait a minute and try again.' },
    { status: 429, headers: { 'Retry-After': String(Math.ceil(windowMs / 1000)) } }
  );
}
