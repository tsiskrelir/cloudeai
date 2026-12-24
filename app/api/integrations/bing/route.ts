// app/api/integrations/bing/route.ts — connects Bing Webmaster Tools with the
// user's own API key (checked with GetUserSites, then stored encrypted).
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { saveConnection } from '@/lib/integrations/connections';
import { userSites } from '@/lib/integrations/bing/client';
import { ProviderError } from '@/lib/integrations/providerTypes';
import { InputError } from '@/lib/db/projects';
import { requireWorkspace, isUuid } from '@/lib/db/authz';
import { encryptionConfigured } from '@/lib/security/crypto';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'connect-bing', 10);
  if (limited) return limited;
  return withUser(request, async ({ user, sql }) => {
    if (!encryptionConfigured()) return NextResponse.json({ error: 'INTEGRATION_ENCRYPTION_KEY is not set: connections cannot be stored safely.' }, { status: 501 });
    let body: { workspaceId?: unknown; apiKey?: unknown; label?: unknown };
    try { body = await readJsonBody(request, 4096); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    const workspaceId = String(body.workspaceId ?? '');
    const key = String(body.apiKey ?? '').trim();
    if (!isUuid(workspaceId)) throw new InputError('workspaceId is required');
    if (!/^[A-Za-z0-9]{16,64}$/.test(key)) throw new InputError('This does not look like a Bing Webmaster Tools API key.');
    await requireWorkspace(sql, user.id, workspaceId, 'editor');
    let sites;
    try { sites = await userSites(fetch, key); } catch (e) {
      if (e instanceof ProviderError && e.state === 'not_authorised') throw new InputError('Bing did not accept this API key.');
      throw new InputError(e instanceof Error ? e.message : 'Bing could not be reached.');
    }
    const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 120) : `API key …${key.slice(-4)}`;
    const id = await saveConnection(sql, user.id, workspaceId, { provider: 'bing-webmaster', authKind: 'api-key', accountLabel: label, scopes: [], secret: key });
    return NextResponse.json({ id, sites: sites.filter((s) => s.verified).length }, { status: 201, headers: NO_STORE });
  }, { mutating: true });
}
