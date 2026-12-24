// Tracked keywords: list with positions, add, remove, and rank checks on request.
import { idRoute } from '@/lib/auth/route';
import { listKeywords, addKeywords, removeKeywords, checkRankings } from '@/lib/integrations/offpage';
import { InputError } from '@/lib/db/projects';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('keywords', 30, async ({ id, user, sql }) => listKeywords(sql, user.id, id));

export const POST = idRoute('keywords-change', 20, async ({ id, user, sql, body }) => {
  const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(isUuid) : [];
  if (body.action === 'add') return addKeywords(sql, user.id, id, body.keywords);
  if (body.action === 'remove') { await removeKeywords(sql, user.id, id, ids); return { ok: true }; }
  if (body.action === 'check') return checkRankings(sql, user.id, id, { ids, provider: body.provider === 'dataforseo' ? 'dataforseo' : body.provider === 'serpapi' ? 'serpapi' : undefined, pages: Number(body.pages) || undefined });
  throw new InputError('Unknown action');
}, { mutating: true, maxBody: 256 * 1024 });
