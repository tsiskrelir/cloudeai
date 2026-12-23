import { redisConfig } from '../storage/redis';

/** Opt-in fail-closed policy for distributed production deployments. */
export function strictSecurity(): boolean {
  return process.env.REQUIRE_SHARED_SECURITY === '1';
}
export class SecurityUnavailable extends Error {
  constructor() { super('Shared security infrastructure unavailable'); this.name = 'SecurityUnavailable'; }
}
export function productionSecurityReady(): boolean {
  const redis = redisConfig();
  if (!redis || !process.env.SHARE_SECRET || process.env.SHARE_SECRET.length < 32) return false;
  try {
    const url = new URL(redis.url);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}
export function requireProductionSecurity(): void {
  if (strictSecurity() && !productionSecurityReady()) throw new SecurityUnavailable();
}
