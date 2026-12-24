// Removes a connection: the grant is revoked at Google, secrets and cached data are deleted.
import { idRoute } from '@/lib/auth/route';
import { removeConnection } from '@/lib/integrations/connections';
import { revokeGoogleToken } from '@/lib/integrations/oauth/google';

export const runtime = 'nodejs';
export const DELETE = idRoute('connections-write', 20, async ({ id, user, sql }) => {
  const { secret, provider } = await removeConnection(sql, user.id, id);
  if (secret && provider.startsWith('google-')) await revokeGoogleToken(secret);
  return { ok: true };
}, { mutating: true });
