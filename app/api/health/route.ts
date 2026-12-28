// app/api/health/route.ts
//
// Liveness check for monitors and the post-deploy smoke test. Reports which
// backends are in use, never any secret or its value.

import { accountsStatus } from '@/lib/auth/config';
import { databaseEnv } from '@/db/databaseEnv.mjs';
import { strictSecurity, productionSecurityReady } from '@/lib/security/production';
import { APP_VERSION } from '@/lib/audit/version';
import { NextResponse } from 'next/server';
import { redisCommand, redisConfig } from '@/lib/storage/redis';
import { encryptionConfigured } from '@/lib/security/crypto';
import { workerConfig } from '@/lib/jobs/runner';
import { shareBackend } from '@/lib/storage/shareStore';
import { signingKeySource } from '@/lib/security/signature';
import { pagespeedKey } from '@/lib/fetch/pagespeed';
import { providerStatus } from '@/lib/visibility/provider';
import { webmasterStatus } from '@/lib/integrations/webmaster';

export const dynamic = 'force-dynamic';

function googleRedirects() {
  const app = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  let origin: string | null = null;
  try { origin = app ? new URL(app).origin : null; } catch { origin = null; }
  return origin ? { origin, redirectUris: [`${origin}/api/auth/callback`, `${origin}/api/integrations/google/callback`] } : null;
}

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
  const ready = productionSecurityReady() && redis === 'ok';
  const enforced = strictSecurity();
  const warnings: string[] = [];
  if (!ready) warnings.push('Distributed security readiness requires HTTPS Redis and a dedicated SHARE_SECRET of at least 32 characters.');
  if (!enforced) warnings.push('Fail-closed policy is not enabled: set REQUIRE_SHARED_SECURITY=1 after checking readiness.');
  if (accountsStatus().enabled && !encryptionConfigured()) warnings.push('Sign-in works, but Search Console and Analytics cannot be connected: set INTEGRATION_ENCRYPTION_KEY (base64 of 32 random bytes).');
  if (shares === 'file-ephemeral') warnings.push('Share links are stored per instance and will break: connect Upstash Redis.');
  if (redis === 'error') warnings.push('Redis is configured but not answering: shares fail; rate limits ' + (enforced ? 'fail closed.' : 'are per instance.'));
  if (signing === 'ephemeral' && process.env.NODE_ENV === 'production') warnings.push('No stable signing key: set SHARE_SECRET.');
  if (!redisConfig() && process.env.VERCEL) warnings.push(enforced ? 'Rate limits are unavailable: connect Redis.' : 'Rate limits are per instance: connect Upstash Redis.');
  // Names only, never values.
  const psi = pagespeedKey();
  if (psi.name && psi.name !== 'PAGESPEED_API_KEY') warnings.push(`The PageSpeed key is read from ${psi.name}; rename the variable to PAGESPEED_API_KEY.`);
  if (!psi.key && psi.empty.length) warnings.push(`${psi.empty.join(', ')} is set but empty: paste the key as its value and redeploy.`);
  if (!psi.key && !psi.empty.length) warnings.push('No PageSpeed key in this deployment: set PAGESPEED_API_KEY for this environment (Production or Preview) and redeploy.');

  return NextResponse.json(
    {
      version: APP_VERSION,
      ok: redis !== 'error' && (!enforced || ready),
      security: { enforced, ready },
      redis,
      shares,
      signing,
      rateLimit: enforced && !ready ? 'unavailable' : redis === 'ok' ? 'shared' : 'per-instance',
      pagespeedKey: Boolean(psi.key),
      pagespeedKeyVariable: psi.name,
      searchProvider: (({ configured, provider, dailyBudget }) => ({ configured, provider, dailyBudget }))(providerStatus()),
      webmasterIntegrations: (({ google, bing, access }) => ({ google: google.configured, bing: bing.configured, access }))(webmasterStatus()),
      accounts: accountsStatus().enabled,
      // Names of the variables sign-in still needs (never their values).
      accountsMissing: accountsStatus().missing,
      // Which variable holds the database URL (a name, never the value).
      databaseVariable: databaseEnv().name,
      // The exact redirect URIs the app sends to Google: they must be listed on the OAuth client.
      googleOAuth: googleRedirects(),
      // Presence only, never values.
      integrationEncryption: encryptionConfigured(),
      backgroundWorker: Boolean(workerConfig().secret),
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
      warnings,
    },
    { status: redis === 'error' || (enforced && !ready) ? 503 : 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

