// Properties a connection can reach (only its owner may list them).
import { idRoute } from '@/lib/auth/route';
import { connectionProperties } from '@/lib/integrations/service';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const GET = idRoute('connection-properties', 20, async ({ id, user, sql, request }) => {
  const project = request.nextUrl.searchParams.get('project');
  return connectionProperties(sql, user.id, id, project && isUuid(project) ? project : null);
});
