import { idRoute } from '@/lib/auth/route';
import { performanceSummary } from '@/lib/integrations/service';

export const runtime = 'nodejs';
export const GET = idRoute('performance', 60, async ({ id, user, sql, request }) => {
  const q = request.nextUrl.searchParams;
  return performanceSummary(sql, user.id, id, q.get('source') === 'bing-webmaster-tools' ? 'bing-webmaster-tools' : 'google-search-console', Math.max(7, Math.min(480, Number(q.get('days')) || 90)));
});
