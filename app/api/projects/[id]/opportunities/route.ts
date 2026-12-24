// Content and linking opportunities from the latest saved crawl joined with
// imported Search Console, Analytics and backlink data.
import { idRoute } from '@/lib/auth/route';
import { contentOpportunities } from '@/lib/integrations/opportunities';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('opportunities', 20, async ({ id, user, sql }) => contentOpportunities(sql, user.id, id));
