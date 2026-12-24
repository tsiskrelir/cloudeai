// Competitors: list with positions in the tracked result pages, add, remove,
// and public backlink totals from DataForSEO on request.
import { idRoute } from '@/lib/auth/route';
import { listCompetitors, competitorView, addCompetitor, removeCompetitor, competitorBacklinks, linkGap } from '@/lib/integrations/offpage';
import { InputError } from '@/lib/db/projects';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('competitors', 30, async ({ id, user, sql }) => ({ competitors: await listCompetitors(sql, user.id, id), ...(await competitorView(sql, user.id, id)) }));

export const POST = idRoute('competitors-change', 20, async ({ id, user, sql, body }) => {
  if (body.action === 'add') { await addCompetitor(sql, user.id, id, body.domain, body.label); return { ok: true }; }
  if (body.action === 'remove') { const cid = String(body.id ?? ''); if (!isUuid(cid)) throw new InputError('Invalid id'); await removeCompetitor(sql, user.id, id, cid); return { ok: true }; }
  if (body.action === 'backlinks') return competitorBacklinks(sql, user.id, id);
  if (body.action === 'link-gap') return linkGap(sql, user.id, id, { cachedOnly: body.cachedOnly === true });
  throw new InputError('Unknown action');
}, { mutating: true });
