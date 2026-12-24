import { idRoute } from '@/lib/auth/route';
import { analyticsSummary } from '@/lib/integrations/service';

export const runtime = 'nodejs';
export const GET = idRoute('performance', 60, async ({ id, user, sql, request }) => analyticsSummary(sql, user.id, id, Math.max(7, Math.min(400, Number(request.nextUrl.searchParams.get('days')) || 90))));
