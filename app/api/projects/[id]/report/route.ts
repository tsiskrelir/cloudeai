// app/api/projects/[id]/report/route.ts — the project report, built from saved
// data only: ?mode=executive|technical&format=html|pdf|json|issues-csv. Private:
// needs a signed-in member of the project's workspace; never cached publicly.
import { idRoute } from '@/lib/auth/route';
import { buildProjectReport, reportFileName, contentDisposition, type ReportMode } from '@/lib/report/projectReport';
import { renderReportHtml } from '@/lib/report/render';
import { issuesCsv } from '@/lib/report/issues';
import { reportPdf } from '@/lib/report/pdf';
import { InputError } from '@/lib/db/projects';

export const runtime = 'nodejs';
export const maxDuration = 60;

const PRIVATE = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };

export const GET = idRoute('project-report', 20, async ({ id, user, sql, request }) => {
  const q = new URL(request.url).searchParams;
  const mode = (q.get('mode') ?? 'executive') as ReportMode;
  const format = q.get('format') ?? 'html';
  if (!['executive', 'technical'].includes(mode) || !['html', 'pdf', 'json', 'issues-csv'].includes(format)) throw new InputError('Unknown report mode or format');
  const report = await buildProjectReport(sql, user.id, id, mode);
  const inline = q.get('inline') === '1' && format === 'html';
  const disposition = (ext: string, kind: 'SEO Report' | 'SEO Report Issues' = 'SEO Report') => (inline ? 'inline' : contentDisposition(reportFileName(report.project.domain, kind, ext)));
  if (format === 'json') return new Response(JSON.stringify(report, null, 2), { headers: { ...PRIVATE, 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': disposition('json') } });
  if (format === 'issues-csv') return new Response('\ufeff' + issuesCsv(report.issues), { headers: { ...PRIVATE, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': disposition('csv', 'SEO Report Issues') } });
  if (format === 'pdf') {
    // Same HTML as the printable report, printed by headless Chromium on the server.
    const pdf = await reportPdf(renderReportHtml(report), `${report.project.domain} – ${mode === 'executive' ? 'SEO report' : 'Technical SEO audit'} – ${report.generatedAt.slice(0, 10)}`);
    return new Response(Buffer.from(pdf), { headers: { ...PRIVATE, 'Content-Type': 'application/pdf', 'Content-Disposition': contentDisposition(reportFileName(report.project.domain, 'SEO Report', 'pdf')) } });
  }
  // The report page runs no script and loads nothing from elsewhere.
  return new Response(renderReportHtml(report), { headers: { ...PRIVATE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': disposition('html'), 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
});
