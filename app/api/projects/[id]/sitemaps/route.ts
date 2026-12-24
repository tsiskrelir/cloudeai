import { idRoute } from '@/lib/auth/route';
import { searchConsoleSitemaps } from '@/lib/integrations/service';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const GET = idRoute('gsc-sitemaps', 20, async ({ id, user, sql }) => searchConsoleSitemaps(sql, user.id, id));
