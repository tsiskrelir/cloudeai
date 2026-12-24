// AI search visibility: prompts, provider checks of Google AI Overviews, and
// observations of other answer engines entered by hand.
import { idRoute } from '@/lib/auth/route';
import { aiVisibility, addPrompts, removePrompts, checkAiOverviews, addManualObservation, deleteObservation } from '@/lib/integrations/aiVisibility';
import { InputError } from '@/lib/db/projects';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('ai-visibility', 30, async ({ id, user, sql }) => aiVisibility(sql, user.id, id));

export const POST = idRoute('ai-visibility-change', 20, async ({ id, user, sql, body }) => {
  const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(isUuid) : [];
  if (body.action === 'add') return addPrompts(sql, user.id, id, body.prompts);
  if (body.action === 'remove') { await removePrompts(sql, user.id, id, ids); return { ok: true }; }
  if (body.action === 'check') return checkAiOverviews(sql, user.id, id, { ids, provider: body.provider === 'dataforseo' ? 'dataforseo' : body.provider === 'serpapi' ? 'serpapi' : undefined, country: typeof body.country === 'string' ? body.country : undefined, device: body.device === 'mobile' ? 'mobile' : 'desktop' });
  if (body.action === 'observe') return addManualObservation(sql, user.id, id, body);
  if (body.action === 'delete-observation') { await deleteObservation(sql, user.id, id, String(body.observation)); return { ok: true }; }
  throw new InputError('Unknown action');
}, { mutating: true, maxBody: 64 * 1024 });
