// Server log analysis: list uploads and the report (GET), store an aggregated
// upload, change its retention or delete it (POST). The raw log is parsed in
// the browser; only aggregates without IP addresses or query values arrive here.
import { idRoute } from '@/lib/auth/route';
import { listLogUploads, logReport, storeLogUpload, deleteLogUpload, setLogRetention } from '@/lib/logs/store';
import { InputError } from '@/lib/db/projects';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const GET = idRoute('logs', 30, async ({ id, user, sql, request }) => {
  const q = request.nextUrl.searchParams;
  if (q.get('report') === '1') return logReport(sql, user.id, id, { from: q.get('from'), to: q.get('to'), upload: q.get('upload') });
  return { uploads: await listLogUploads(sql, user.id, id) };
});

export const POST = idRoute('logs-change', 10, async ({ id, user, sql, body }) => {
  if (body.action === 'upload') return storeLogUpload(sql, user.id, id, body);
  if (body.action === 'retention') { await setLogRetention(sql, user.id, id, String(body.upload), Number(body.days)); return { ok: true }; }
  if (body.action === 'delete') { await deleteLogUpload(sql, user.id, id, String(body.upload)); return { ok: true }; }
  throw new InputError('Unknown action');
}, { mutating: true, maxBody: 24 * 1024 * 1024 });
