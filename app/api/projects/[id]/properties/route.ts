// Search Console, Analytics and Bing properties linked to a project.
import { idRoute } from '@/lib/auth/route';
import { projectProperties, linkProperty, unlinkProperty, type ConnectionProvider } from '@/lib/integrations/connections';
import { connectionProperties } from '@/lib/integrations/service';
import { InputError } from '@/lib/db/projects';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const GET = idRoute('properties', 60, async ({ id, user, sql }) => ({ properties: await projectProperties(sql, user.id, id) }));
export const POST = idRoute('properties-write', 20, async ({ id, user, sql, body }) => {
  const connectionId = String(body.connectionId ?? ''), property = String(body.property ?? '');
  if (!isUuid(connectionId) || !property) throw new InputError('Choose a connection and a property');
  // Only a property the connection can actually reach can be linked.
  const reach = await connectionProperties(sql, user.id, connectionId, id);
  const found = reach.data?.properties.find((p) => p.property === property);
  if (!found) throw new InputError(reach.state === 'success' ? 'This account cannot reach that property.' : reach.message ?? 'The provider could not be reached.');
  await linkProperty(sql, user.id, id, connectionId, { property, permissionLevel: found.permission ?? null });
  return { properties: await projectProperties(sql, user.id, id) };
}, { mutating: true });
export const DELETE = idRoute('properties-write', 20, async ({ id, user, sql, request }) => {
  const provider = request.nextUrl.searchParams.get('provider') as ConnectionProvider;
  if (!['google-search-console', 'google-analytics', 'bing-webmaster'].includes(provider)) throw new InputError('Unknown provider');
  await unlinkProperty(sql, user.id, id, provider);
  return { properties: await projectProperties(sql, user.id, id) };
}, { mutating: true });
