// Public analytics implementation audit of a project's key pages.
import { idRoute } from '@/lib/auth/route';
import { tagAudit } from '@/lib/integrations/service';
import { withRequestBudget } from '@/lib/security/requestBudget';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const POST = idRoute('tag-audit', 6, async ({ id, user, sql }) => withRequestBudget(30, 50_000, () => tagAudit(sql, user.id, id)), { mutating: true });
