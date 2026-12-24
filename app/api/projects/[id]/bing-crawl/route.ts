import { idRoute } from '@/lib/auth/route';
import { bingCrawl } from '@/lib/integrations/service';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const GET = idRoute('bing-crawl', 20, async ({ id, user, sql }) => bingCrawl(sql, user.id, id));
