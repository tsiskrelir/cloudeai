// lib/report/html.ts
//
// The exported HTML report: one self-contained file with its own small
// stylesheet, no scripts and no external requests, readable on screen and in
// print. Everything from the audited page is escaped.
import type { ReportIssue, ReportMetric, ReportModel } from './model';
import { SEVERITY_ORDER } from './model';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const scoreClass = (s: number) => (s >= 90 ? 'good' : s >= 70 ? 'ok' : s >= 50 ? 'warn' : 'bad');
const ratingClass = (r?: ReportMetric['rating']) => (r === 'good' ? 'good' : r === 'needs-improvement' ? 'warn' : r === 'poor' ? 'bad' : '');

const metrics = (rows: ReportMetric[]) => rows.length
  ? `<table class="kv">${rows.map((m) => `<tr><th>${esc(m.label)}</th><td class="${ratingClass(m.rating)}">${esc(m.value)}</td></tr>`).join('')}</table>`
  : '';

const issue = (i: ReportIssue) => `<li class="issue sev-${i.severity}">
  <div class="issue-head"><span class="badge sev-${i.severity}">${esc(i.severity)}</span><strong>${esc(i.title)}</strong><span class="muted"> · ${esc(i.area)}</span></div>
  ${i.location ? `<div class="muted small">${esc(i.location)}</div>` : ''}
  ${i.current ? `<div class="small"><span class="muted">Found:</span> ${esc(i.current)}</div>` : ''}
  <div class="small"><span class="muted">Fix:</span> ${esc(i.fix)}</div>
</li>`;

const CSS = `
:root{--navy:#11225c;--good:#047857;--ok:#65a30d;--warn:#b45309;--bad:#b91c1c;--line:#e5e7eb;--muted:#6b7280}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Georgian",sans-serif;color:#111827;background:#f3f4f6}
main{max-width:960px;margin:0 auto;padding:24px}
header.top{background:var(--navy);color:#fff;padding:28px 24px}header.top div{max-width:960px;margin:0 auto}
header.top h1{margin:0 0 4px;font-size:24px}header.top p{margin:2px 0;color:#cbd5e1;word-break:break-all}
section{background:#fff;border:1px solid var(--line);border-radius:12px;padding:20px 22px;margin:16px 0;break-inside:avoid-page}
h2{font-size:18px;margin:0 0 12px;color:var(--navy)}h3{font-size:15px;margin:16px 0 8px}
.muted{color:var(--muted)}.small{font-size:13px}.good{color:var(--good)}.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}
.hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.tile{border:1px solid var(--line);border-radius:10px;padding:14px}.tile .big{font-size:34px;font-weight:700;line-height:1.1}
.bars{display:grid;gap:8px}.bar{display:grid;grid-template-columns:200px 1fr 44px;gap:10px;align-items:center;font-size:14px}
.track{height:8px;background:#e5e7eb;border-radius:4px;overflow:hidden}.fill{height:100%;border-radius:4px}
.fill.good{background:#10b981}.fill.ok{background:#84cc16}.fill.warn{background:#f59e0b}.fill.bad{background:#ef4444}
ul.issues{list-style:none;padding:0;margin:0;display:grid;gap:8px}
.issue{border:1px solid var(--line);border-left-width:4px;border-radius:8px;padding:10px 12px;break-inside:avoid}
.issue.sev-critical{border-left-color:#ef4444}.issue.sev-high{border-left-color:#f97316}.issue.sev-medium{border-left-color:#eab308}.issue.sev-low{border-left-color:#3b82f6}
.badge{display:inline-block;font-size:11px;text-transform:uppercase;font-weight:700;padding:1px 6px;border-radius:4px;margin-right:6px;color:#fff}
.badge.sev-critical{background:#dc2626}.badge.sev-high{background:#ea580c}.badge.sev-medium{background:#ca8a04}.badge.sev-low{background:#2563eb}
table.kv{border-collapse:collapse;width:100%;font-size:14px}table.kv th{text-align:left;font-weight:500;color:var(--muted);width:38%;padding:5px 8px 5px 0;vertical-align:top}
table.kv td{padding:5px 0;word-break:break-word}table.kv tr+tr{border-top:1px solid #f3f4f6}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:20px}
.diff{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:8px 0;font-size:14px}
.chip{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 10px;margin:2px;font-size:13px}
ul.plain{margin:6px 0;padding-left:20px}footer{color:var(--muted);font-size:12px;text-align:center;padding:16px}
img.shot{width:206px;border:1px solid var(--line);border-radius:12px}
@media print{body{background:#fff}main{padding:0}section{border:none;padding:8px 0;margin:8px 0}header.top{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
@media(max-width:640px){.bar{grid-template-columns:1fr 60px 36px}}
`;

export function reportToHtml(m: ReportModel): string {
  const sev = SEVERITY_ORDER.map((s) => `<span class="chip"><span class="badge sev-${s}">${s}</span>${m.severityCounts[s]}</span>`).join(' ');
  const cats = m.categories.filter((c) => c.applicable).map((c) => `<div class="bar" title="${esc(c.basis)}"><span>${esc(c.label)} <span class="muted small">${['', 'minor', 'normal', 'major'][c.weight] || ''}</span></span><div class="track"><div class="fill ${scoreClass(c.score)}" style="width:${c.score}%"></div></div><strong class="${scoreClass(c.score)}">${c.score}</strong></div>`).join('');

  const pt = m.pageType;
  const ps = m.pageSpeed;
  const rd = m.rendered;
  const ai = m.aiStyle;
  const cov = m.coverage;

  const parts: string[] = [];
  parts.push(`<section><h2>Summary</h2><div class="hero">
    <div class="tile"><div class="muted small">SEO score</div><div class="big ${scoreClass(m.score)}">${m.score}</div><div>${esc(m.scoreLabel)}</div></div>
    <div class="tile"><div class="muted small">Weighted for ${esc(pt?.label.toLowerCase() || 'this page')}</div><div class="big ${scoreClass(m.profileScore)}">${m.profileScore}</div><div class="muted small">Areas weighted by page type</div></div>
    <div class="tile"><div class="muted small">Scored issues</div><div style="margin-top:6px">${sev}</div></div>
    <div class="tile"><div class="muted small">Checks</div><div><strong>${cov.counts.passed}</strong> passed · <strong>${cov.counts.failed}</strong> failed · ${cov.counts.warning} warnings</div><div class="muted small">${cov.counts.inconclusive ? `${cov.counts.inconclusive} inconclusive · ` : ''}${cov.counts['not-tested']} not tested · ${cov.counts['not-applicable']} not applicable</div></div>
  </div><p class="muted small">${cov.assessment.percent == null ? 'Verification coverage unavailable.' : `Verification coverage: ${cov.assessment.percent}% (${cov.assessment.measured}/${cov.assessment.applicable}); ${cov.assessment.provisional ? 'provisional score' : 'all applicable checks assessed'}.`} ${esc(m.scoreRules)} The score measures detected problems, not ranking potential.</p></section>`);

  if (m.priorities.length) parts.push(`<section><h2>Fix first</h2><ul class="issues">${m.priorities.map(issue).join('')}</ul></section>`);

  parts.push(`<section><h2>Scores by area</h2><div class="bars">${cats}</div></section>`);

  if (pt) {
    parts.push(`<section><h2>Page type: ${esc(pt.label)}</h2><p class="muted small">Detection ${esc(pt.confidence)}${pt.evidence.length ? `: ${esc(pt.evidence.join(', '))}` : ''}</p><p>${esc(pt.focus)}</p>
    ${pt.expectations.length ? `<ul class="plain" style="list-style:none;padding-left:0">${pt.expectations.map((e) => `<li class="${e.met === true ? 'good' : e.met === false ? 'warn' : 'muted'}">${e.met === true ? '✓' : e.met === false ? '✗' : '–'} ${esc(e.label)}${e.detail ? ` <span class="muted">(${esc(e.detail)})</span>` : ''}</li>`).join('')}</ul>` : ''}</section>`);
  }

  if (m.siteProfiles.length) {
    parts.push(`<section><h2>Site profile</h2><p class="muted small">Considerations for this kind of site. They are suggestions and do not change any score.</p>${m.siteProfiles.map((p) => `<h3>${esc(p.label)} <span class="muted small">(${esc(p.reason)})</span></h3><ul>${p.considerations.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`).join('')}</section>`);
  }
  if (m.issuesByArea.length) {
    parts.push(`<section><h2>All issues by area</h2>${m.issuesByArea.map((g) => `<h3>${esc(g.area)}${g.score != null ? ` <span class="${scoreClass(g.score)}">${g.score}</span>` : ''}</h3><ul class="issues">${g.issues.map(issue).join('')}</ul>`).join('')}</section>`);
  }
  if (m.recommendations.length) {
    parts.push(`<section><h2>Warnings and recommendations</h2><ul class="issues">${m.recommendations.map((i) => issue({ ...i, severity: i.severity })).join('')}</ul></section>`);
  }

  if (ps) {
    parts.push('error' in ps
      ? `<section><h2>Core Web Vitals</h2><p class="warn">${esc(ps.error)}</p></section>`
      : `<section><h2>Core Web Vitals (${esc(ps.strategy)})</h2><p>${esc(ps.verdict)} <span class="muted small">Tested ${esc(ps.testedAt)}.</span></p><div class="cols"><div>${ps.field.length ? `<h3>Real users</h3>${metrics(ps.field)}` : ''}<h3>Lab (Lighthouse)</h3>${metrics(ps.lab)}${ps.categories.length ? metrics(ps.categories) : ''}</div>
        <div>${ps.opportunities.length ? `<h3>Biggest improvements</h3><ul class="plain">${ps.opportunities.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}${ps.lcpElement ? `<h3>LCP element</h3><code class="small">${esc(ps.lcpElement)}</code>` : ''}</div></div></section>`);
  }

  if (rd) {
    parts.push('error' in rd
      ? `<section><h2>Rendered page</h2><p class="warn">${esc(rd.error)}</p></section>`
      : `<section><h2>Rendered page (JavaScript and mobile)</h2><p>${esc(rd.summary)} <span class="muted small">Rendered ${esc(rd.testedAt)}.</span></p><div class="cols"><div>
        ${rd.differences.length ? rd.differences.map((d) => `<div class="diff"><strong class="${d.impact === 'high' ? 'bad' : d.impact === 'medium' ? 'warn' : ''}">${esc(d.label)}</strong> <span class="muted small">${esc(d.impact)} impact</span><div class="small"><span class="muted">Server HTML:</span> ${esc(d.raw)}</div><div class="small"><span class="muted">After JavaScript:</span> ${esc(d.rendered)}</div><div class="small">${esc(d.note)}</div></div>`).join('') : '<p class="good">The server HTML already holds the title, meta tags, headings, text and links.</p>'}
        <h3>Mobile layout</h3>${metrics(rd.mobile)}${rd.jsErrors ? `<p class="small muted">${rd.jsErrors} script errors while loading.</p>` : ''}</div>
        ${rd.screenshot && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(rd.screenshot) ? `<div><img class="shot" src="${rd.screenshot}" alt="First screen on a phone"></div>` : ''}</div></section>`);
  }

  parts.push(`<section><div class="cols"><div><h2>Key facts</h2>${metrics(m.keyFacts)}</div>${m.canonical.length ? `<div><h2>Canonical</h2>${metrics(m.canonical)}</div>` : ''}</div></section>`);

  if (ai) {
    parts.push('reason' in ai
      ? `<section><h2>AI-style signals</h2><p class="muted">${esc(ai.reason)}</p></section>`
      : `<section><h2>AI-style signals: ${ai.score}/100 (${esc(ai.level)})</h2><p class="muted small">An estimate of writing style from five signals, ${esc(ai.confidence)} confidence. Not proof of authorship and not scored.</p>${metrics(ai.signals.map((s) => ({ label: s.label, value: `${s.measured} (${s.strength}/100)` })))}${ai.phrases.length ? `<p class="small"><span class="muted">Stock phrases:</span> ${esc(ai.phrases.join(', '))}</p>` : ''}</section>`);
  }

  if (cov.notTested.length || cov.failed.length || cov.warnings.length) {
    const list = (title: string, xs: typeof cov.failed, cls: string) => (xs.length ? `<h3 class="${cls}">${title} (${xs.length})</h3><ul class="plain small">${xs.map((c) => `<li><strong>${esc(c.label)}</strong>: ${esc(c.evidence)}</li>`).join('')}</ul>` : '');
    parts.push(`<section><h2>Verification coverage</h2><p class="muted small">What the audit checked and what it could not. Checks not run do not count as passed.</p>${list('Failed', cov.failed, 'bad')}${list('Warnings', cov.warnings, 'warn')}${list('Not tested', cov.notTested, 'muted')}</section>`);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>SEO audit: ${esc(m.url)}</title>
<style>${CSS}</style>
</head>
<body>
<header class="top"><div><h1>SEO audit report</h1><p>${esc(m.url)}</p><p class="small">${esc(m.date)} · audit v${esc(m.version)} · ${esc(m.source)}</p></div></header>
<main>
${parts.join('\n')}
</main>
<footer>SEO Audit Tool · web-seo.pro</footer>
</body>
</html>`;
}
