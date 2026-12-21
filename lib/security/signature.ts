// lib/security/signature.ts
//
// Audit results are signed by the server (HMAC-SHA256). The share endpoint only
// stores results with a valid signature, so nobody can publish a made-up
// "audit report" under this site's name by POSTing arbitrary JSON.
//
// Every server instance must use the same key, or a result audited on one
// instance cannot be shared through another. Where the key comes from:
// 1. SHARE_SECRET (any long random string): set this in production.
// 2. Otherwise a key derived from the Redis token, which every instance of a
//    Vercel deployment with Redis connected already shares.
// 3. Otherwise a random key per process: sharing then only works for results
//    from the same process (on Vercel: the same instance, so mostly not).

import crypto from 'crypto';
import { redisConfig } from '../storage/redis';

let fallbackSecret: string | null = null;

export type SigningKeySource = 'configured' | 'derived' | 'ephemeral';

export function signingKeySource(): SigningKeySource {
  const configured = process.env.SHARE_SECRET;
  if (configured && configured.length >= 16) return 'configured';
  return redisConfig() ? 'derived' : 'ephemeral';
}

function getSecret(): string {
  const source = signingKeySource();
  if (source === 'configured') return process.env.SHARE_SECRET as string;
  if (source === 'derived') {
    // One-way: the derived key does not reveal the token.
    return crypto.createHmac('sha256', redisConfig()!.token).update('cloudeai/share-signature/v1').digest('hex');
  }
  if (!fallbackSecret) {
    fallbackSecret = crypto.randomBytes(32).toString('hex');
    if (process.env.NODE_ENV === 'production') {
      console.warn('[security] SHARE_SECRET is not set (or shorter than 16 chars) and no Redis is configured; using a per-process secret. Results can only be shared through the process that audited them.');
    }
  }
  return fallbackSecret;
}

function digest(payload: Record<string, unknown>): string {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { signature: _ignored, ...rest } = payload;
  return crypto.createHmac('sha256', getSecret()).update(JSON.stringify(rest)).digest('hex');
}

export function signResult<T extends object>(result: T): T & { signature: string } {
  const signature = digest(result as Record<string, unknown>);
  return Object.assign(result, { signature });
}

export function verifyResult(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  if (typeof record.signature !== 'string' || record.signature.length !== 64) return false;
  const expected = Buffer.from(digest(record), 'hex');
  const given = Buffer.from(record.signature, 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
