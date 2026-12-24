// app/api/integrations/serpapi/route.ts — connects SerpApi with the user's own
// API key (checked with the free Account API, then stored encrypted).
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { saveConnection } from '@/lib/integrations/connections';
import { serpapiAccount } from '@/lib/integrations/serp/serpapi';
import { ProviderError } from '@/lib/integrations/providerTypes';
import { InputError } from '@/lib/db/projects';
import { requireWorkspace, isUuid } from '@/lib/db/authz';
import { encryptionConfigured } from '@/lib/security/crypto';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'connect-serpapi', 10);
  if (limited) return limited;
  return withUser(request, async ({ user, sql }) => {
    if (!encryptionConfigured()) return NextResponse.json({ error: 'INTEGRATION_ENCRYPTION_KEY is not set: connections cannot be stored safely.' }, { status: 501 });
    let body: { workspaceId?: unknown; apiKey?: unknown };
    try { body = await readJsonBody(request, 4096); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    const workspaceId = String(body.workspaceId ?? '');
    const key = String(body.apiKey ?? '').trim();
    if (!isUuid(workspaceId)) throw new InputError('workspaceId is required');
    if (!/^[A-Za-z0-9]{32,128}$/.test(key)) throw new InputError('This does not look like a SerpApi key.');
    await requireWorkspace(sql, user.id, workspaceId, 'editor');
    let acct;
    try { acct = await serpapiAccount(fetch, key); } catch (e) {
      if (e instanceof ProviderError && e.state === 'not_authorised') throw new InputError('SerpApi did not accept this API key.');
      throw new InputError(e instanceof Error ? e.message : 'SerpApi could not be reached.');
    }
    const id = await saveConnection(sql, user.id, workspaceId, { provider: 'serpapi', authKind: 'api-key', accountLabel: `${acct.plan ?? 'SerpApi'} …${key.slice(-4)}`, scopes: [], secret: key });
    return NextResponse.json({ id, searchesLeft: acct.searchesLeft }, { status: 201, headers: NO_STORE });
  }, { mutating: true });
}
