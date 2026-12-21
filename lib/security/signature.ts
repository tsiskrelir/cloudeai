// lib/security/signature.ts
//
// Audit results are signed by the server (HMAC-SHA256). The share endpoint only
// stores results with a valid signature, so nobody can publish a made-up
// "audit report" under this site's name by POSTing arbitrary JSON.
//
// Set SHARE_SECRET (any long random string) in production. Without it a random
// secret is generated per process, which works but means results audited
// before a restart can no longer be shared.

import crypto from 'crypto';

let fallbackSecret: string | null = null;

function getSecret(): string {
  const configured = process.env.SHARE_SECRET;
  if (configured && configured.length >= 16) return configured;
  if (!fallbackSecret) {
    fallbackSecret = crypto.randomBytes(32).toString('hex');
    if (process.env.NODE_ENV === 'production') {
      console.warn('[security] SHARE_SECRET is not set (or shorter than 16 chars); using a per-process secret. Share links only work for audits made since the last restart.');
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
