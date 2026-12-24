// Imports Search Console, Analytics or Bing data into the project (on request only).
import { idRoute } from '@/lib/auth/route';
import { importSearchConsole, importAnalytics, importBing } from '@/lib/integrations/service';
import { InputError } from '@/lib/db/projects';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = idRoute('integration-import', 6, async ({ id, user, sql, body }) => {
  const days = Math.max(7, Math.min(480, Number(body.days) || 90));
  if (body.source === 'google-search-console') return importSearchConsole(sql, user.id, id, days);
  if (body.source === 'google-analytics') return importAnalytics(sql, user.id, id, days);
  if (body.source === 'bing-webmaster') return importBing(sql, user.id, id);
  throw new InputError('Unknown source');
}, { mutating: true });
