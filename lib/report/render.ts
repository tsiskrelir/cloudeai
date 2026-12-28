// lib/report/render.ts
// The project report as one self-contained HTML document (print or "Save as
// PDF" from the browser gives the PDF). Every value is escaped; the page has
// no script and loads nothing from elsewhere.
import type { ProjectReport } from './projectReport';
import { SEVERITY_LABEL, SEVERITY_ORDER } from './issues';
import { FLOW_CSS, redirectGroupsHtml, canonicalFlowsHtml } from './flowsHtml';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-GB', { maximumFractionDigits: d }));
const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 1000) / 10} %`);
const date = (v: string | null | undefined) => (v ? new Date(v.length === 10 ? `${v}T00:00:00Z` : v).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }) : '—');
const delta = (a: number, b: number | null | undefined) => (b == null || b === 0 ? '' : ` (${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 1000) / 10} % vs previous 28 days)`);

/** Most affected URLs listed per issue in the HTML; the CSV and JSON exports always hold every URL. */
export const HTML_URL_LIMIT = 200;

function table(head: string[], rows: (string | number)[][], opts: { num?: number[]; caption?: string } = {}): string {
  if (!rows.length) return '';
  const n = new Set(opts.num ?? []);
  return `<table>${opts.caption ? `<caption>${esc(opts.caption)}</caption>` : ''}<thead><tr>${head.map((h, i) => `<th scope="col"${n.has(i) ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${n.has(i) ? ' class="n"' : ''}>${typeof c === 'number' ? num(c) : c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
const section = (id: string, title: string, body: string) => (body.trim() ? `<section id="${id}"><h2>${esc(title)}</h2>${body}</section>` : '');
const none = (t: string) => `<p class="muted">${esc(t)}</p>`;

export function renderReportHtml(r: ProjectReport): string {
  const tech = r.mode === 'technical';
  const s = r.score;
  const issues = r.issues;
  const problems = issues?.rows.filter((i) => i.severity !== 'advice') ?? [];
  const parts: string[] = [];

  // Executive summary
  const summary: string[] = [];
  if (!r.crawl) summary.push('No crawl is saved in this project yet, so no site health score or technical findings are available.');
  else {
    summary.push(`The latest saved crawl of ${esc(r.project.domain)} (${date(r.crawl.date)}, ${esc(r.crawl.state)}) covered ${num(r.crawl.urls)} URLs, ${num(r.crawl.observed)} of which answered.`);
    if (s) summary.push(`Site health: <b>${num(s.overall)}</b> of 100${s.provisional ? ' (provisional: the crawl was incomplete)' : ''}, with ${pct(s.coverage?.score)} of the score's checks verified.`);
    if (r.scoreChange) summary.push(r.scoreChange.comparable ? `Since the previous comparable crawl the score went from ${num(r.scoreChange.from)} to ${num(r.scoreChange.to)}.` : esc(r.scoreChange.note));
    if (r.severityCounts) summary.push(`Issues to fix: ${SEVERITY_ORDER.filter((x) => x !== 'advice').map((x) => `${r.severityCounts![x]} ${SEVERITY_LABEL[x].toLowerCase()}`).join(', ')}.`);
  }
  for (const p of r.search) summary.push(`${esc(p.label)}: ${num(p.clicks)} clicks and ${num(p.impressions)} impressions ${p.daily ? `in the 28 days to ${date(p.to)}${delta(p.clicks, p.previous?.clicks)}` : `from ${date(p.from)} to ${date(p.to)} (imported export)`}.`);
  if (r.backlinks) summary.push(`Backlinks (${esc(r.backlinks.source)}, ${date(r.backlinks.fetchedAt)}): ${num(r.backlinks.live)} live links from ${num(r.backlinks.referringDomains)} referring domains.`);
  if (r.keywords) summary.push(`Keywords: ${r.keywords.checked} of ${r.keywords.tracked} tracked keywords checked, ${r.keywords.top10} in the top 10.`);
  parts.push(section('summary', 'Executive summary', `<ul>${summary.map((x) => `<li>${x}</li>`).join('')}</ul>`));

  // Site health, coverage, categories
  if (s) {
    parts.push(section('health', 'Site health and verification coverage', `
      <p class="score"><span>${num(s.overall)}</span> / 100${s.provisional ? ' <em>provisional</em>' : ''}</p>
      <p>Checks verified: ${pct(s.coverage?.score)} of the score weight · Discovered URLs fetched: ${pct(s.coverage?.urls)} · Categories tested: ${s.coverage?.testedCategories ?? '—'} of ${s.coverage?.applicableCategories ?? '—'} · Scoring ${esc(s.scoringVersion)} / weights ${esc(s.weightsVersion)}.</p>
      ${s.provisionalReasons.length ? `<p>Provisional because: ${esc(s.provisionalReasons.join('; '))}.</p>` : ''}
      ${s.caps.length ? `<p>Score limits: ${s.caps.map((c) => `${esc(c.reason)} (at most ${c.cap})`).join('; ')}.</p>` : ''}
      ${table(['Category', 'Score', 'Checks run', 'Affected pages', tech ? 'Explanation' : ''].filter(Boolean), s.categories.map((c) => [esc(c.label), c.status === 'scored' ? num(c.score) : c.status === 'untested' ? 'not tested' : 'not applicable', pct(c.coverage), c.affectedPages, ...(tech ? [esc(c.explanation)] : [])]), { num: [1, 2, 3] })}`));
  }

  // History
  const hist = r.history.slice(0, tech ? 60 : 12);
  parts.push(section('history', 'Historical comparison', hist.length ? `${r.scoreChange ? `<p>${r.scoreChange.comparable ? `Previous comparable crawl ${date(r.crawl?.previous?.date)}: ${num(r.scoreChange.from)} → ${num(r.scoreChange.to)}.` : esc(r.scoreChange.note)}</p>` : '<p class="muted">No earlier complete crawl with the same settings to compare with.</p>'}
    ${table(['Crawl', 'Score', 'State', 'Scoring method'], hist.map((h) => [`${date(h.date)}${h.label ? ` · ${esc(h.label)}` : ''}`, `${num(h.score)}${h.provisional ? '*' : ''}`, esc(h.state), esc(h.scoringVersion ?? '—')]), { num: [1] })}
    <p class="muted">* provisional score. Scores of different scoring methods are not comparable.</p>` : ''));

  // Recommendations
  parts.push(section('recommendations', 'Priority recommendations', r.recommendations.length
    ? `<p>The fixes that would recover the most site health points, from the latest crawl's score deductions.</p>${table(['Fix', 'Category', 'Severity', 'Affected', 'Points'], r.recommendations.map((x) => [`${esc(x.title)}<br><span class="id">${esc(x.issueId)}</span>`, esc(x.category), SEVERITY_LABEL[x.severity], x.affected, num(x.points, 1)]), { num: [3, 4] })}`
    : none('No score deductions.')));

  // Issues
  if (issues) {
    const shown = tech ? problems : problems.slice(0, 15);
    parts.push(section('issues', tech ? 'Technical issues and affected URLs' : 'Main technical issues', `
      <p>${problems.length} issues to fix in the latest crawl${issues.comparable ? '; states against the previous comparable crawl' : ''}. Issue ids, severities and counts are the same as in the app and in the CSV export.${tech ? ` Up to ${HTML_URL_LIMIT} URLs are listed per issue here; the issues CSV holds all of them.` : ''}</p>
      ${table(['Issue', 'Severity', 'URLs', 'State'], shown.map((i) => [`${esc(i.title)}<br><span class="id">${esc(i.id)}</span>${i.accepted ? `<br><em>Accepted exception${i.note ? `: ${esc(i.note)}` : ''}</em>` : ''}`, SEVERITY_LABEL[i.severity], i.siteWide ? 'site-wide' : num(i.count), esc(i.stateLabel ?? '—')]), { num: [2] })}
      ${!tech && problems.length > shown.length ? `<p class="muted">${problems.length - shown.length} more issues are listed in the technical report.</p>` : ''}
      ${tech ? shown.filter((i) => i.urls.length).map((i) => `<details open><summary>${esc(i.title)} <span class="id">${esc(i.id)}</span> · ${i.urls.length} URLs</summary><ol>${((added) => i.urls.slice(0, HTML_URL_LIMIT).map((u) => `<li>${esc(u)}${added.has(u) ? ' <em>new</em>' : ''}</li>`).join(''))(new Set(i.added))}</ol>${i.urls.length > HTML_URL_LIMIT ? `<p class="muted">${i.urls.length - HTML_URL_LIMIT} more in the issues CSV.</p>` : ''}${i.unverified.length ? `<p>Not re-checked: ${i.unverified.slice(0, 50).map((u) => `${esc(u.url)} (${esc(u.reason)})`).join('; ')}${i.unverified.length > 50 ? ` and ${i.unverified.length - 50} more` : ''}.</p>` : ''}</details>`).join('') : ''}
      ${issues.resolved.length ? `<h3>Resolved since the previous crawl</h3>${table(['Issue', 'Severity', 'URLs before'], issues.resolved.map((i) => [esc(i.title), SEVERITY_LABEL[i.severity], num(i.before)]), { num: [2] })}` : ''}`));
  }

  // Search performance
  parts.push(section('search', 'Search performance', [
    ...r.search.map((p) => `<h3>${esc(p.label)}${p.property ? ` · ${esc(p.property)}` : ''}</h3>
      <p>${date(p.from)} – ${date(p.to)}${p.daily ? '' : ' (imported export, totals of its ' + (p.topPages.length ? 'pages' : 'queries') + ')'}: ${num(p.clicks)} clicks${delta(p.clicks, p.previous?.clicks)}, ${num(p.impressions)} impressions${delta(p.impressions, p.previous?.impressions)}, CTR ${pct(p.ctr)}, average position ${num(p.position, 1)}. Imported ${date(p.importedAt)}.</p>
      ${table(['Query', 'Clicks', 'Impressions', 'Position'], p.topQueries.slice(0, tech ? 25 : 10).map((q) => [esc(q.query), q.clicks, q.impressions, num(q.position, 1)]), { num: [1, 2, 3], caption: 'Top queries (whole imported range)' })}
      ${tech ? table(['Page', 'Clicks', 'Impressions', 'Position'], p.topPages.map((q) => [esc(q.page), q.clicks, q.impressions, num(q.position, 1)]), { num: [1, 2, 3], caption: 'Top pages' }) : ''}`),
    r.analytics ? `<h3>Google Analytics 4${r.analytics.property ? ` · ${esc(r.analytics.property)}` : ''}</h3><p>${date(r.analytics.from)} – ${date(r.analytics.to)}: ${num(r.analytics.sessions)} sessions, ${pct(r.analytics.sessions ? r.analytics.engaged / r.analytics.sessions : null)} engaged, ${num(r.analytics.keyEvents)} key events${r.analytics.revenue ? `, revenue ${num(r.analytics.revenue, 2)}` : ''}.</p>${table(['Channel', 'Sessions', 'Key events'], r.analytics.channels.map((c) => [esc(c.channel), c.sessions, num(c.keyEvents)]), { num: [1, 2] })}` : '',
    !r.search.length && !r.analytics ? none('No Search Console, Bing or Analytics data is connected or imported. This does not affect the site health score.') : '',
  ].join('')));

  // Off-page
  const b = r.backlinks;
  parts.push(section('backlinks', 'Backlink profile', b ? `<p>Source: ${esc(b.source)}, ${date(b.fetchedAt)}. ${num(b.links)} links (${num(b.live)} live, ${num(b.lost)} lost) from ${num(b.referringDomains)} referring domains; ${pct(b.followShare)} followed.${b.newDomains != null ? ` Since the previous snapshot: ${b.newDomains} new and ${b.lostDomains} lost referring domains.` : ''} ${b.brokenTargets ? `${b.brokenTargets} linked pages are broken in the latest crawl (reclaim them with a redirect or by restoring the page).` : ''}</p>
    ${table(['Referring domain', 'Links'], b.topDomains.map((d) => [esc(d.domain), d.links]), { num: [1] })}${b.observations.length ? `<h3>Patterns to review</h3><ul>${b.observations.map((o) => `<li>${esc(o)}</li>`).join('')}</ul><p class="muted">Observations, not verdicts: no link is classified as toxic and no disavow file is created.</p>` : ''}` : none('No backlink data. Backlinks are optional and never lower the site health score.')));
  parts.push(section('keywords', 'Keyword rankings', r.keywords ? `<p>${r.keywords.checked} of ${r.keywords.tracked} keywords checked; ${r.keywords.top3} in the top 3, ${r.keywords.top10} in the top 10.</p>${table(['Keyword', 'Position', 'Previous', 'Search Console avg.', 'Ranking URL', 'Checked'], r.keywords.rows.map((k) => [esc(k.keyword), k.position == null ? (k.checkedAt ? 'not found' : '—') : String(k.position), num(k.previous), num(k.gsc, 1), esc(k.url ?? '—'), `${date(k.checkedAt)}${k.provider ? ` · ${esc(k.provider)}` : ''}`]), { num: [1, 2, 3] })}` : none('No tracked keywords.')));
  parts.push(section('competitors', 'Competitor analysis', r.competitors ? `${table(['Domain', 'Ranked', 'Top 10', 'Avg. position', 'Visibility'], r.competitors.rows.map((c) => [`${esc(c.domain)}${c.own ? ' (this site)' : ''}`, `${c.ranked} / ${c.keywords}`, c.top10, num(c.avgPosition, 1), `${num(c.visibility, 1)} %`]), { num: [1, 2, 3, 4] })}<p class="muted">From public result pages of ${r.competitors.checked} checked keywords. Visibility is an estimate (expected click share), not measured traffic. No private competitor data is used.</p>` : none('No competitors or keyword checks.')));

  // Redirect paths and canonical clusters as diagrams
  const f = r.flows;
  if (f) {
    const problemGroups = f.redirects.filter((g) => g.problems.length);
    const shownGroups = tech ? f.redirects : problemGroups;
    parts.push(section('redirect-paths', 'Redirect paths', !f.hopsSaved
      ? none('This crawl was saved before redirect paths were stored (version 2.2). Run and save a new crawl to see them here.')
      : f.redirects.length ? `<p>${num(f.redirectingUrls)} crawled URLs redirect, to ${num(f.redirects.filter((g) => !g.loop).length)} destinations; ${num(problemGroups.filter((g) => !g.loop).length)} of them have a problem (error at the end, HTTPS to HTTP, chain of several redirects, temporary redirect, or another host)${f.redirects.some((g) => g.loop) ? `, and ${num(f.redirects.filter((g) => g.loop).length)} redirect loops never end` : ''}. Each box is a URL, each arrow the status code it answered. Links inside the site should point straight to the final URL.</p>
        ${shownGroups.length ? redirectGroupsHtml(shownGroups, tech ? 40 : 6, tech ? 10 : 3) : none('Every redirect goes straight to a working page with one permanent redirect.')}`
      : none('No crawled URL redirects.')));
    const badClusters = f.canonical.filter((c) => c.targetState !== 'indexable');
    const shownClusters = tech ? f.canonical : badClusters;
    parts.push(section('canonical-clusters', 'Canonical clusters', f.canonical.length
      ? `<p>${num(f.canonical.length)} URLs are named as canonical by other pages; ${num(badClusters.length)} of these targets cannot be indexed as they are (they redirect, fail, are noindex, blocked, or name yet another canonical), so search engines may ignore the hint.</p>
        ${shownClusters.length ? canonicalFlowsHtml(shownClusters, tech ? 40 : 6, tech ? 8 : 4) : none('Every canonical target answers 200, is indexable and names itself.')}`
      : none('No crawled page names another URL as canonical.')));
  }

  // Structured data and international
  const issueList = (rows: typeof problems, empty: string) => (rows.length ? table(['Issue', 'Severity', 'URLs'], rows.map((i) => [`${esc(i.title)}<br><span class="id">${esc(i.id)}</span>`, SEVERITY_LABEL[i.severity], i.siteWide ? 'site-wide' : num(i.count)]), { num: [2] }) : none(empty));
  if (r.crawl) {
    parts.push(section('structured-data', 'Structured data analysis', issueList(r.structuredData, 'No structured data issues in the latest crawl.')));
    parts.push(section('international', 'International SEO analysis', issueList(r.international, 'No hreflang or language issues in the latest crawl.')));
  }

  // Content
  const c = r.content;
  parts.push(section('content', 'Content diagnostics', c ? `<p>${num(c.content.pages)} content pages: ${num(c.content.thin)} thin, ${num(c.content.boilerplate)} mostly template text, ${num(c.content.stale)} not updated for long, ${num(c.content.clusters)} topic clusters, ${num(c.content.opportunities)} internal link suggestions, ${num(c.content.buried)} important pages linked from few others. Site profile: ${esc(c.profile)}.</p>
    ${tech ? table(['Trust signal', 'Status', 'Pages'], c.trust.map((t) => [esc(t.label), esc(t.status), t.eligible ? `${num(t.observed)} / ${num(t.eligible)}` : num(t.observed)]), { caption: 'Trust signals (observable, not an official E-E-A-T score)' }) : ''}
    ${tech ? table(['AI search readiness', 'Status', 'Pages'], [...c.readiness.established, ...c.readiness.content, ...c.readiness.experimental].map((t) => [esc(t.label), esc(t.status), t.eligible ? `${num(t.observed)} / ${num(t.eligible)}` : num(t.observed)])) : ''}` : none('Content diagnostics appear for crawls saved from version 2.0 on.')));
  if (r.aiVisibility) parts.push(section('ai-visibility', 'AI search visibility', `${table(['Surface', 'Method', 'Prompts', 'With an answer', 'Mentioned', 'Cited', 'Last observed'], r.aiVisibility.surfaces.map((x) => [esc(x.label), x.method === 'api' ? 'API' : 'Manual', x.prompts, x.withAnswer, x.mentioned, x.cited, date(x.lastObserved)]), { num: [2, 3, 4, 5] })}<p class="muted">${esc(r.aiVisibility.limitations.api)} ${esc(r.aiVisibility.limitations.manual)}</p>`));
  if (r.logs && tech) parts.push(section('logs', 'Server logs', `<p>${r.logs.uploads} log uploads; the latest (${esc(r.logs.latest?.fileName)}) covers ${date(r.logs.latest?.firstAt)} – ${date(r.logs.latest?.lastAt)}, ${num(r.logs.latest?.lines)} lines. Crawler figures are in the project's server log analysis.</p>`));

  // Signals with sources (technical), data notes, unavailable checks
  if (tech) parts.push(section('signals', 'Signals and their sources', table(['Signal', 'Value', 'Source', 'Evidence', 'Observed'], r.signals.map((x) => [esc(x.label), esc(x.value ?? 'unavailable'), esc(x.source), esc(x.kind.replaceAll('_', ' ')), date(x.observedAt)]))));
  parts.push(section('notes', 'Data source notes', `<ul>${r.dataNotes.filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`));
  parts.push(section('unavailable', 'Unverified and unavailable checks', r.unavailable.length ? table(['Area', 'Check', 'Why'], r.unavailable.map((u) => [esc(u.area), esc(u.what), esc(u.why)])) : none('Every check ran.')));

  const title = `${r.project.domain} – SEO Report – ${r.generatedAt.slice(0, 10)}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><style>
:root{--ink:#14215C;--muted:#5B6383;--line:#D9DEEC;--row:#EEF1F8}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:#fff}
main{max-width:1000px;margin:0 auto;padding:32px 24px 64px}header{border-bottom:3px solid var(--ink);padding-bottom:16px;margin-bottom:8px}
h1{font-size:28px;margin:0}h2{font-size:21px;margin:32px 0 8px;padding-top:8px;border-top:1px solid var(--line)}h3{font-size:17px;margin:20px 0 6px}
.muted,caption{color:var(--muted);font-size:13px}caption{text-align:left;padding:4px 0}.id{color:var(--muted);font:12px ui-monospace,monospace}
table{width:100%;border-collapse:collapse;margin:8px 0 12px;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--row);vertical-align:top;overflow-wrap:anywhere}
th{border-bottom:2px solid var(--line);font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}
.score{font-size:18px}.score span{font-size:48px;font-weight:700}details{margin:6px 0;border:1px solid var(--line);border-radius:8px;padding:6px 10px}summary{font-weight:600;cursor:pointer}
ol{margin:6px 0;padding-left:24px;font-size:13px;overflow-wrap:anywhere}nav ol{columns:2;font-size:14px}
${FLOW_CSS}
@media print{main{padding:0}h2{break-after:avoid}table,details{break-inside:auto}tr{break-inside:avoid}a{color:inherit;text-decoration:none}@page{margin:16mm}}
</style></head><body><main>
<header><h1>${esc(r.project.name)} – ${r.mode === 'executive' ? 'SEO report' : 'Technical SEO audit'}</h1>
<p class="muted">${esc(r.project.startUrl)} · Generated ${date(r.generatedAt)} with version ${esc(r.appVersion)} · ${r.mode === 'executive' ? 'Executive report' : 'Detailed technical report'} · Private: contains data from connected accounts</p></header>
${parts.join('\n')}
</main></body></html>`;
}
