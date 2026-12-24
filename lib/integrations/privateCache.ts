// lib/integrations/privateCache.ts
// Cache for private provider data (Search Console, Bing, Analytics …).
// A key always names who may read the entry: the workspace, the connection
// (whose credentials fetched it), the provider, the property, the URL and
// every request parameter. Callers must check that the requester may use the
// connection and property BEFORE reading: the key isolates tenants, it does
// not authorise them.
import { createHash } from 'node:crypto';
import { redisCommand, redisConfig } from '../storage/redis';

export interface PrivateCacheScope {
  provider: string;
  /** Workspace id; 'operator' for the single-tenant private-installation mode. */
  workspace: string;
  /** Connection id, or a hash of the operator credential identity. Never a raw secret. */
  connection: string;
  /** Search Console property, Bing site, GA4 property … ('' when the call is not property-specific). */
  property: string;
  /** The URL or resource the data is about ('' when not URL-specific). */
  resource: string;
  /** Every request parameter that changes the answer (dates, dimensions, filters, language …). */
  params?: Record<string, string | number | boolean | null | undefined>;
}

const canonical = (p: PrivateCacheScope['params'] = {}) =>
  JSON.stringify(Object.keys(p).sort().filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));

/** Deterministic, opaque key: the parts are hashed, so no URL or property appears in the cache store. */
export function privateCacheKey(s: PrivateCacheScope): string {
  for (const [k, v] of Object.entries({ provider: s.provider, workspace: s.workspace, connection: s.connection })) {
    if (!v || typeof v !== 'string') throw new Error(`privateCacheKey: ${k} is required`);
  }
  const digest = createHash('sha256').update(JSON.stringify([s.provider, s.workspace, s.connection, s.property, s.resource, canonical(s.params)])).digest('hex');
  // The workspace and connection prefix allows deleting everything of a connection on disconnect.
  return `pc:${s.provider}:${hash(s.workspace)}:${hash(s.connection)}:${digest}`;
}

/** Short hash of an identity (credential email, key, connection id) for use in keys. */
export function hash(v: string): string {
  return createHash('sha256').update(v).digest('hex').slice(0, 20);
}

const memory = new Map<string, { at: number; ttl: number; value: unknown }>();

export async function privateCacheGet<T>(scope: PrivateCacheScope): Promise<T | null> {
  const key = privateCacheKey(scope);
  if (redisConfig()) {
    try { const v = await redisCommand(['GET', key], 1500); if (typeof v === 'string') return JSON.parse(v) as T; } catch { /* fall back to memory */ }
  }
  const hit = memory.get(key);
  return hit && Date.now() - hit.at < hit.ttl ? (hit.value as T) : null;
}

export async function privateCacheSet(scope: PrivateCacheScope, value: unknown, ttlSeconds: number): Promise<void> {
  const key = privateCacheKey(scope);
  if (redisConfig()) {
    try { await redisCommand(['SET', key, JSON.stringify(value), 'EX', Math.max(1, Math.round(ttlSeconds))], 1500); return; } catch { /* fall back to memory */ }
  }
  if (memory.size > 5000) memory.clear();
  memory.set(key, { at: Date.now(), ttl: ttlSeconds * 1000, value });
}

/**
 * Deletes every entry of one connection (disconnect, revoked access).
 * Redis: SCAN by prefix; memory: prefix match.
 */
export async function clearConnectionCache(provider: string, workspace: string, connection: string): Promise<number> {
  const prefix = `pc:${provider}:${hash(workspace)}:${hash(connection)}:`;
  let removed = 0;
  for (const k of [...memory.keys()]) if (k.startsWith(prefix)) { memory.delete(k); removed++; }
  if (redisConfig()) {
    try {
      let cursor = '0';
      do {
        const r = await redisCommand(['SCAN', cursor, 'MATCH', `${prefix}*`, 'COUNT', 500], 3000) as [string, string[]];
        cursor = String(r?.[0] ?? '0');
        const keys = r?.[1] ?? [];
        if (keys.length) { await redisCommand(['DEL', ...keys], 3000); removed += keys.length; }
      } while (cursor !== '0');
    } catch { /* best effort; entries expire with their TTL */ }
  }
  return removed;
}

/** Test hook. */
export function clearPrivateMemoryCache() { memory.clear(); }
