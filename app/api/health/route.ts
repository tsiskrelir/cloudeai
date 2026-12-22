// app/api/health/route.ts
//
// Liveness check for monitors and the post-deploy smoke test. Reports which
// backends are in use, never any secret or its value.

import { APP_VERSION } from '@/lib/audit/version';
import { NextResponse } from 'next/server';
import { redisCommand, redisConfig } from '@/lib/storage/redis';
import { shareBackend } from '@/lib/storage/shareStore';
import { signingKeySource } from '@/lib/security/signature';

export const dynamic = 'force-dynamic';

export async function GET() {
  let redis: 'ok' | 'error' | 'not-configured' = 'not-configured';
  if (redisConfig()) {
    try {
      redis = (await redisCommand(['PING'], 2000)) === 'PONG' ? 'ok' : 'error';
    } catch {
      redis = 'error';
    }
  }

  const shares = shareBackend();
  const signing = signingKeySource();
  const warnings: string[] = [];
  if (shares === 'file-ephemeral') warnings.push('Share links are stored per instance and will break: connect Upstash Redis.');
  if (redis === 'error') warnings.push('Redis is configured but not answering: shares fail and rate limits are per instance.');
  if (signing === 'ephemeral' && process.env.NODE_ENV === 'production') warnings.push('No stable signing key: set SHARE_SECRET.');
  if (!redisConfig() && process.env.VERCEL) warnings.push('Rate limits are per instance: connect Upstash Redis.');

  return NextResponse.json(
    {
      version: APP_VERSION,
      ok: redis !== 'error',
      redis,
      shares,
      signing,
      rateLimit: redis === 'ok' ? 'shared' : 'per-instance',
      pagespeedKey: Boolean(process.env.PAGESPEED_API_KEY),
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
      warnings,
    },
    { status: redis === 'error' ? 503 : 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

