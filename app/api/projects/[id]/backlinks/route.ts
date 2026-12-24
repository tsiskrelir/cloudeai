// Backlinks of a project: report of the latest (or a chosen) snapshot, all rows
// of a snapshot for export, imports from DataForSEO or a CSV export, deletion.
import { idRoute } from '@/lib/auth/route';
import { backlinkReport, snapshotExport, importBacklinksApi, importBacklinksCsv, deleteSnapshot } from '@/lib/integrations/offpage';
import { InputError } from '@/lib/db/projects';
import { isUuid } from '@/lib/db/authz';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('backlinks', 30, async ({ id, user, sql, request }) => {
  const q = new URL(request.url).searchParams;
  const snapshot = q.get('snapshot');
  if (snapshot && !isUuid(snapshot)) throw new InputError('Invalid snapshot');
  if (q.get('rows') === '1' && snapshot) return { rows: await snapshotExport(sql, user.id, id, snapshot) };
  return backlinkReport(sql, user.id, id, snapshot);
});

export const POST = idRoute('backlinks-import', 6, async ({ id, user, sql, body }) => {
  if (body.source === 'dataforseo') return importBacklinksApi(sql, user.id, id, Number(body.max) || 1000);
  if (typeof body.csv !== 'string' || !body.csv) throw new InputError('No file');
  return importBacklinksCsv(sql, user.id, id, body.csv, typeof body.label === 'string' ? body.label : null);
}, { mutating: true, maxBody: 20 * 1024 * 1024 });

export const DELETE = idRoute('backlinks-delete', 20, async ({ id, user, sql, request }) => {
  const snapshot = new URL(request.url).searchParams.get('snapshot');
  if (!snapshot || !isUuid(snapshot)) throw new InputError('Invalid snapshot');
  await deleteSnapshot(sql, user.id, id, snapshot);
  return { ok: true };
}, { mutating: true });
