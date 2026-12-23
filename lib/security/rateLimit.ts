// lib/security/rateLimit.ts
//
// Small fixed-window rate limiter shared by all API routes.
// With Redis configured (see lib/storage/redis.ts) the counters are shared by
// all server instances, which is what makes the limits real on Vercel, where
// every request may land on a different instance. Without Redis, or if Redis
// does not answer, the counters live in this process's memory: right for one
// PM2/Node server, and only a loose per-instance limit on Vercel.

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { redisCommand, redisConfig } from '../storage/redis';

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

/** In-memory counter. Returns true if the request is allowed. */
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

// Fixed window, counted and given its expiry in one atomic step (a pipeline of
// separate commands is not atomic: a key that expired between them would be
// recreated without an expiry and block its client forever). Any counter that
// somehow has no expiry gets one on its next hit.
const RATE_LIMIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if redis.call('PTTL', KEYS[1]) < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return count`;

let redisFailureLogged = 0;

/**
 * Shared counter in Redis. Returns true if the request is allowed.
 * Falls back to the in-memory counter when Redis is missing or fails, so an
 * outage of the store never takes the API down with it.
 */
export async function hitSharedRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  if (!redisConfig()) return hitRateLimit(key, limit, windowMs);
  try {
    const count = await redisCommand(['EVAL', RATE_LIMIT_SCRIPT, 1, `rl:${key}`, windowMs], 1500);
    return Number(count) <= limit;
  } catch (error) {
    const now = Date.now();
    if (now - redisFailureLogged > 60_000) {
      redisFailureLogged = now;
      console.error('[rateLimit] Redis unavailable, using in-memory limits:', error);
    }
    return hitRateLimit(key, limit, windowMs);
  }
}

/**
 * Apply a named limit to a request. Returns a 429 response when the limit is
 * exceeded, otherwise null.
 */
export async function rateLimit(
  request: NextRequest,
  name: string,
  limit: number,
  windowMs = 60_000
): Promise<NextResponse | null> {
  const ip = getClientIp(request);
  if (await hitSharedRateLimit(`${name}:${ip}`, limit, windowMs)) {
    if (!['audit', 'crawl', 'crawlpages', 'sitemap', 'pagespeed', 'render'].includes(name)) return null;
    // Site crawls send many small batches; they have their own global ceiling so they do not starve single audits.
    if (name === 'crawlpages' ? await hitSharedRateLimit('crawl-global', 150, 60_000) : await hitSharedRateLimit('outbound-global', 60, 60_000)) return null;
  }
  return NextResponse.json(
    { error: 'Too many requests. Please wait a minute and try again.' },
    { status: 429, headers: { 'Retry-After': String(Math.ceil(windowMs / 1000)) } }
  );
}

