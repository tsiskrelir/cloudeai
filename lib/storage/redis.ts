// lib/storage/redis.ts
//
// Minimal client for the Upstash Redis REST API (what Vercel's "Upstash for
// Redis" Marketplace integration provides). Plain fetch, no dependency.
//
// Serverless functions on Vercel run as many short-lived instances that share
// nothing: not memory, not /tmp. Anything that must be seen by every instance
// (shared audits, rate-limit counters) has to live in an external store.
//
// Configured by either pair of variables (the integration sets the KV_* pair):
//   KV_REST_API_URL / KV_REST_API_TOKEN
//   UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN

type RedisConfig = { url: string; token: string };

export function redisConfig(): RedisConfig | null {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

export class RedisError extends Error {}

type Command = (string | number)[];

/** Run several commands in one round trip. Returns each command's result. */
export async function redisPipeline(commands: Command[], timeoutMs = 3000): Promise<unknown[]> {
  const config = redisConfig();
  if (!config) throw new RedisError('Redis is not configured');

  const response = await fetch(`${config.url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands.map((c) => c.map(String))),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new RedisError(`Redis request failed with HTTP ${response.status}`);
  }
  const results = (await response.json()) as { result?: unknown; error?: string }[];
  return results.map((r) => {
    if (r.error) throw new RedisError(`Redis error: ${r.error}`);
    return r.result;
  });
}

export async function redisCommand(command: Command, timeoutMs?: number): Promise<unknown> {
  const [result] = await redisPipeline([command], timeoutMs);
  return result;
}
