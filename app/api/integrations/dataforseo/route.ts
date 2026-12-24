// app/api/integrations/dataforseo/route.ts — connects DataForSEO with the user's
// own API login and password (checked against the account endpoint, then stored
// encrypted). Requests are charged to that DataForSEO account.
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { saveConnection } from '@/lib/integrations/connections';
import { dfsBalance } from '@/lib/integrations/dataforseo/client';
import { ProviderError } from '@/lib/integrations/providerTypes';
import { InputError } from '@/lib/db/projects';
import { requireWorkspace, isUuid } from '@/lib/db/authz';
import { encryptionConfigured } from '@/lib/security/crypto';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'connect-dataforseo', 10);
  if (limited) return limited;
  return withUser(request, async ({ user, sql }) => {
    if (!encryptionConfigured()) return NextResponse.json({ error: 'INTEGRATION_ENCRYPTION_KEY is not set: connections cannot be stored safely.' }, { status: 501 });
    let body: { workspaceId?: unknown; login?: unknown; password?: unknown };
    try { body = await readJsonBody(request, 4096); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    const workspaceId = String(body.workspaceId ?? '');
    const login = String(body.login ?? '').trim(), password = String(body.password ?? '').trim();
    if (!isUuid(workspaceId)) throw new InputError('workspaceId is required');
    if (!login || login.length > 200 || login.includes(':') || !password || password.length > 200) throw new InputError('Enter the DataForSEO API login and API password (from the API Access page of your DataForSEO account).');
    await requireWorkspace(sql, user.id, workspaceId, 'editor');
    let balance: number | null;
    try { balance = (await dfsBalance(fetch, { login, password })).balance; } catch (e) {
      if (e instanceof ProviderError && e.state === 'not_authorised') throw new InputError('DataForSEO did not accept this API login and password.');
      throw new InputError(e instanceof Error ? e.message : 'DataForSEO could not be reached.');
    }
    const id = await saveConnection(sql, user.id, workspaceId, { provider: 'dataforseo', authKind: 'api-key', accountLabel: login.slice(0, 120), scopes: [], secret: `${login}:${password}` });
    return NextResponse.json({ id, balance }, { status: 201, headers: NO_STORE });
  }, { mutating: true });
}
