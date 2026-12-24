// Unified URL model and issue priorities of a project.
import { idRoute } from '@/lib/auth/route';
import { unifiedModel } from '@/lib/integrations/urlModel';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const GET = idRoute('urls', 30, async ({ id, user, sql, request }) => {
  const q = request.nextUrl.searchParams;
  const crawl = q.get('crawl');
  return unifiedModel(sql, user.id, id, { crawlId: crawl && isUuid(crawl) ? crawl : undefined, days: Number(q.get('days')) || 90 });
});
