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
import { requireProductionSecurity } from './production';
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

/**
 * Results that arrive after the audit and are attached to it in the browser
 * (PageSpeed runs, the rendered-page check). Each carries its own signature,
 * so they are left out of the audit's; see verifyAttachments.
 */
export const ATTACHMENT_KEYS = ['pageSpeed', 'rendered', 'linkCheck'] as const;

function digest(payload: Record<string, unknown>): string {
  const rest: Record<string, unknown> = { ...payload };
  delete rest.signature;
  // Only the audit envelope has optional separately signed attachments.
  // The rendered snapshot itself is part of a render result and MUST be signed.
  if (typeof rest.score === 'number' && Array.isArray(rest.issues)) {
    for (const key of ATTACHMENT_KEYS) delete rest[key];
    delete rest.reportMetrics; // derived export view, never trusted by the server
  }
  return crypto.createHmac('sha256', getSecret()).update(JSON.stringify(rest)).digest('hex');
}

export function signResult<T extends object>(result: T): T & { signature: string } {
  requireProductionSecurity();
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

const sameTarget = (a: unknown, b: unknown) => {
  try {
    const x = new URL(String(a));
    const y = new URL(String(b));
    return x.origin === y.origin && x.pathname === y.pathname && x.search === y.search;
  } catch {
    return false;
  }
};

/**
 * Keeps only attachments that this server signed for the audited URL; drops
 * the rest in place. An attachment is { mobile?, desktop? } for PageSpeed and
 * a single signed object for the rendered-page check.
 */
export function verifyAttachments(audit: Record<string, unknown>): void {
  const ok = (entry: unknown) => !!entry && typeof entry === 'object' && verifyResult(entry) && sameTarget((entry as { url?: unknown }).url, audit.url);
  const ps = audit.pageSpeed;
  if (ps && typeof ps === 'object' && !Array.isArray(ps)) {
    const kept: Record<string, unknown> = {};
    for (const strategy of ['mobile', 'desktop']) {
      const entry = (ps as Record<string, unknown>)[strategy] as Record<string, unknown> | undefined;
      if (entry && ok(entry) && entry.strategy === strategy && typeof entry.fetchedAt === 'string' && entry.result && typeof (entry.result as Record<string, unknown>).score === 'number') kept[strategy] = entry;
    }
    if (Object.keys(kept).length) audit.pageSpeed = kept; else delete audit.pageSpeed;
  } else delete audit.pageSpeed;
  const render = audit.rendered as Record<string, unknown> | undefined;
  if (!render || !ok(render) || typeof render.fetchedAt !== 'string' || !render.rendered || typeof render.rendered !== 'object' || 'strategy' in render) delete audit.rendered;
  // The full link check: { url, total, batches[] }, each batch signed by /api/audit/links.
  const links = audit.linkCheck as Record<string, unknown> | undefined;
  const batches = links && typeof links === 'object' && Array.isArray(links.batches)
    ? (links.batches as Record<string, unknown>[]).filter((b) => ok(b) && b.kind === 'link-batch' && Array.isArray(b.links) && typeof b.fetchedAt === 'string')
    : [];
  if (batches.length && typeof links!.total === 'number') audit.linkCheck = { url: audit.url, total: links!.total, batches };
  else delete audit.linkCheck;
}
