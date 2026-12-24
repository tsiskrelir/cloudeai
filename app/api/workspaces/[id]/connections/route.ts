import { idRoute } from '@/lib/auth/route';
import { listConnections } from '@/lib/integrations/connections';

export const runtime = 'nodejs';
export const GET = idRoute('connections', 60, async ({ id, user, sql }) => ({ connections: await listConnections(sql, user.id, id) }));
