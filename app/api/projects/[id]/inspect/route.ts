// URL Inspection with the user's Search Console connection (up to 50 URLs a call).
import { idRoute } from '@/lib/auth/route';
import { inspectUrls } from '@/lib/integrations/service';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = idRoute('integration-inspect', 10, async ({ id, user, sql, body }) =>
  inspectUrls(sql, user.id, id, (Array.isArray(body.urls) ? body.urls : []).filter((u): u is string => typeof u === 'string').slice(0, 50)), { mutating: true, maxBody: 64 * 1024 });
