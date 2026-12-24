// Ranking Signals and Search Opportunities: each input with its source, kind
// of evidence, date, confidence and coverage. No combined score.
import { idRoute } from '@/lib/auth/route';
import { rankingSignals } from '@/lib/integrations/rankingSignals';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('signals', 20, async ({ id, user, sql }) => rankingSignals(sql, user.id, id));
