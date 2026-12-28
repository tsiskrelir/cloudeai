'use client';
// Site-wide diagnostics of a crawl: sampled measurements (Core Web Vitals,
// rendering, mobile, accessibility), sections, structured data, canonical
// clusters, redirects and the generated XML sitemap.
import React, { useMemo, useState } from 'react';
import type { CrawlRecord } from '@/lib/crawl/engine';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { Finding } from '@/lib/crawl/findings';
import type { HreflangReport } from '@/lib/crawl/hreflang';
import { segmentReport, structuredReport, canonicalClusters, redirectReport, sitemapCandidates } from '@/lib/crawl/diagnostics';
import { redirectPaths, canonicalFlows, flowUrlsFromRecords } from '@/lib/crawl/flows';
import { RedirectDiagram, CanonicalDiagram } from './FlowDiagrams';
import { MAX_SAMPLES, type Measurements } from '@/lib/crawl/samples';
import type { TargetVerdict } from '@/lib/crawl/hreflangTargets';
import { btn, H2 } from '../shell/Brand';
import { card, Url, Paged } from './ui';

const fmtS = (n?: number) => (n == null ? '—' : `${(n / 1000).toFixed(1)} s`);
const RATING: Record<string, [string, string]> = { good: ['#DDF5C8', 'Good'], 'needs-improvement': ['#FFEDBD', 'Needs improvement'], poor: ['#FFE0D6', 'Poor'] };

function Rating({ v }: { v: string | null | undefined }) {
  if (!v) return <span className="text-ink-muted">No field data</span>;
  const [bg, label] = RATING[v] ?? ['#E6EAF4', v];
  return <span className="inline-block px-2 py-0.5 rounded-md text-[13px] font-semibold text-ink" style={{ background: bg }}>{label}</span>;
}

/* ------------------------------------------------------------ sampled checks */

export function SampledChecks({ m, measuring, error, onMeasure, onStop, onOpenFinding, findings, disabled }: {
  m: Measurements; measuring: { kind: 'cwv' | 'render'; done: number; total: number } | null; error: string | null;
  onMeasure: (k: 'cwv' | 'render') => void; onStop: () => void; onOpenFinding: (id: string) => void; findings: Finding[]; disabled: boolean;
}) {
  const sampled = findings.filter((f) => ['cwv-poor', 'cwv-needs-improvement', 'cwv-lab-slow', 'render-dependent', 'mobile-desktop-parity', 'mobile-usability', 'a11y-serious', 'a11y-minor'].includes(f.id));
  return (
    <section id="sampled" className="scroll-mt-4">
      <H2>Sampled checks: speed, rendering, mobile and accessibility</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">
        These checks are too slow to run on every page, so they run on up to {MAX_SAMPLES} pages: the start page and the most-linked indexable page of each section.
        Until they run, the matching checks of the site health score stay <em>not tested</em> and cost no points.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className={btn.secondary} disabled={disabled || !!measuring} onClick={() => onMeasure('cwv')}>Measure Core Web Vitals (PageSpeed Insights)</button>
        <button type="button" className={btn.secondary} disabled={disabled || !!measuring} onClick={() => onMeasure('render')}>Render pages and test accessibility</button>
        {measuring && <><span role="status" className="text-[15px]">{measuring.kind === 'cwv' ? 'Measuring' : 'Rendering'} {measuring.done} of {measuring.total}…</span><button type="button" className={btn.link} onClick={onStop}>Stop after this page</button></>}
      </div>
      {error && <p role="alert" className="mt-2 text-bad">{error}</p>}
      {sampled.length > 0 && (
        <ul className="mt-3 p-0 list-none flex flex-wrap gap-2">
          {sampled.map((f) => <li key={f.id}><button type="button" className={btn.link} onClick={() => onOpenFinding(f.id)}>{f.title}</button></li>)}
        </ul>
      )}
      {m.cwv.length > 0 && (
        <div className={`mt-4 ${card} overflow-x-auto`}>
          <table className="data-table min-w-[820px] w-full">
            <caption className="text-left px-4 pt-3 font-semibold">Core Web Vitals (mobile)</caption>
            <thead><tr><th scope="col">URL</th><th scope="col">Real users (CrUX)</th><th scope="col">Data for</th><th scope="col" className="text-right">LCP p75</th><th scope="col" className="text-right">INP p75</th><th scope="col" className="text-right">CLS p75</th><th scope="col" className="text-right">Lab score</th></tr></thead>
            <tbody>
              {m.cwv.map((c) => (
                <tr key={c.url}>
                  <td><Url u={c.url} /></td>
                  {c.state !== 'ok' ? <td colSpan={6} className="text-ink-muted">{c.state === 'quota' ? 'Not measured: PageSpeed quota used up or no API key on the server.' : `Not measured: ${c.error}`}</td> : <>
                    <td><Rating v={c.field?.overall} /></td>
                    <td>{c.field ? (c.field.scope === 'page' ? 'This URL' : 'Whole origin') : '—'}</td>
                    <td className="text-right tabular-nums">{fmtS(c.field?.lcp)}</td>
                    <td className="text-right tabular-nums">{c.field?.inp == null ? '—' : `${c.field.inp} ms`}</td>
                    <td className="text-right tabular-nums">{c.field?.cls ?? '—'}</td>
                    <td className="text-right tabular-nums">{c.lab?.score ?? '—'}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {m.render.length > 0 && (
        <div className={`mt-4 ${card} overflow-x-auto`}>
          <table className="data-table min-w-[900px] w-full">
            <caption className="text-left px-4 pt-3 font-semibold">Rendering, mobile and accessibility</caption>
            <thead><tr><th scope="col">URL</th><th scope="col">Changes with JavaScript</th><th scope="col">Mobile vs desktop</th><th scope="col">Mobile usability</th><th scope="col">Accessibility (axe-core)</th></tr></thead>
            <tbody>
              {m.render.map((r) => (
                <tr key={r.url}>
                  <td><Url u={r.url} /></td>
                  {r.error ? <td colSpan={4} className="text-ink-muted">Not measured: {r.error}</td> : <>
                    <td>{r.rawVsRendered.length ? r.rawVsRendered.map((d) => d.label).join(', ') : 'No important change'}</td>
                    <td>{r.parity ? (r.parity.differences.length ? r.parity.differences.map((d) => d.label).join(', ') : `Same (${r.parity.serving})`) : 'Not compared'}</td>
                    <td>{r.mobile ? [!r.mobile.viewportMeta && 'No viewport meta', r.mobile.overflow && 'Wider than the screen', r.mobile.narrowOverflow && !r.mobile.overflow && 'Wider at 360 px', r.mobile.interstitial && `Overlay: ${r.mobile.interstitial}`].filter(Boolean).join(', ') || 'No problem found' : '—'}</td>
                    <td>{r.axe ? (r.axe.error ? `Failed: ${r.axe.error}` : r.axe.violations.length ? `${r.axe.violations.length} ${r.axe.violations.length === 1 ? 'rule' : 'rules'} violated (${r.axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').length} serious or critical)` : 'No violation found') : '—'}</td>
                  </>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 px-4 py-3 text-[14px] text-ink-muted">axe-core runs the automated WCAG 2.0 and 2.1 A and AA rules. Automated tools find part of the problems; they do not replace a manual accessibility audit.</p>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ segments */

export function Segments({ records, rows, findings, onExportSitemap }: { records: Map<string, CrawlRecord>; rows: UrlRow[]; findings: Finding[]; onExportSitemap: () => void }) {
  const list = useMemo(() => [...records.values()], [records, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const segs = useMemo(() => {
    const issueUrls = new Set<string>();
    for (const f of findings) if (f.severity !== 'advice') for (const r of f.rows) for (const c of r) for (const v of c.split('\n')) if (/^https?:\/\//.test(v)) issueUrls.add(v.trim());
    return segmentReport(list, rows, issueUrls);
  }, [list, rows, findings]);
  const candidates = useMemo(() => sitemapCandidates(rows, list).length, [rows, list]);
  return (
    <section id="segments" className="scroll-mt-4">
      <H2>Sections of the site</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">URLs grouped by their first folder. Compare sections to see where errors, thin pages, slow answers or missing markup concentrate.</p>
      <div className={`mt-4 ${card} overflow-x-auto`}>
        <table className="data-table min-w-[900px] w-full">
          <thead><tr><th scope="col">Section</th><th scope="col" className="text-right">URLs</th><th scope="col" className="text-right">Indexable</th><th scope="col" className="text-right">Errors</th><th scope="col" className="text-right">Redirects</th><th scope="col" className="text-right">noindex</th><th scope="col" className="text-right">With issues</th><th scope="col" className="text-right">Median words</th><th scope="col" className="text-right">Median response</th><th scope="col" className="text-right">With schema</th><th scope="col" className="text-right">Images without alt</th></tr></thead>
          <tbody>
            {segs.map((s) => (
              <tr key={s.segment}>
                <th scope="row" className="font-mono text-[13px] font-normal">{s.segment}</th>
                <td className="text-right tabular-nums">{s.urls}</td><td className="text-right tabular-nums">{s.indexable}</td><td className="text-right tabular-nums">{s.errors}</td><td className="text-right tabular-nums">{s.redirects}</td><td className="text-right tabular-nums">{s.noindex}</td>
                <td className="text-right tabular-nums">{s.withIssues}</td><td className="text-right tabular-nums">{s.medianWords ?? '—'}</td><td className="text-right tabular-nums">{s.medianMs == null ? '—' : `${s.medianMs} ms`}</td><td className="text-right tabular-nums">{s.withSchema} of {s.html}</td><td className="text-right tabular-nums">{s.missingAlt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div id="sitemap-generator" className={`mt-6 ${card} p-[clamp(14px,2vw,24px)] scroll-mt-4`}>
        <h3 className="m-0 text-[18px] font-semibold">XML sitemap from this crawl</h3>
        <p className="mt-1 mb-3 text-ink-muted max-w-[85ch]">
          {candidates} pages qualify: HTML, HTTP 200 without redirect, indexable, and canonical to themselves. The file has no &lt;lastmod&gt;: the crawl cannot know when content last changed, and a made-up date misleads search engines.
          Over 50,000 URLs it is split, with a sitemap index. Nothing is submitted anywhere: upload it to your site and reference it in robots.txt or Search Console yourself.
        </p>
        <button type="button" className={btn.secondary} disabled={!candidates} onClick={onExportSitemap}>Download sitemap.xml</button>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------- structured data */

export function StructuredData({ records, rows, onOpenFinding }: { records: Map<string, CrawlRecord>; rows: UrlRow[]; onOpenFinding: (id: string) => void }) {
  const r = useMemo(() => structuredReport([...records.values()], new Set(rows.filter((x) => x.indexable).map((x) => x.url))), [records, rows]);
  if (!r.analysed) return null;
  return (
    <section id="structured-data" className="scroll-mt-4">
      <H2>Structured data across the site</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">
        {r.analysed} HTML pages analysed: {r.withJsonLd} with JSON-LD, {r.withMicrodata} with Microdata, {r.withRdfa} with RDFa (Microdata and RDFa are listed, not validated).
        JSON-LD is checked with the same rules as the single-page audit.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {r.invalid.length > 0 && <button type="button" className={btn.link} onClick={() => onOpenFinding('schema-invalid')}>{r.invalid.length} pages with invalid markup</button>}
        {r.warnings.length > 0 && <button type="button" className={btn.link} onClick={() => onOpenFinding('schema-warnings')}>{r.warnings.length} pages with warnings</button>}
        {r.deprecated.length > 0 && <button type="button" className={btn.link} onClick={() => onOpenFinding('schema-deprecated')}>{r.deprecated.length} pages with deprecated types</button>}
        {r.inconsistent.length > 0 && <button type="button" className={btn.link} onClick={() => onOpenFinding('schema-inconsistent')}>{new Set(r.inconsistent.map((x) => x.url)).size} pages lacking markup their section has</button>}
      </div>
      {r.types.length > 0 ? (
        <div className={`mt-4 ${card} overflow-x-auto`}>
          <table className="data-table w-full">
            <thead><tr><th scope="col">Type</th><th scope="col" className="text-right">Pages</th><th scope="col" className="text-right">Share of analysed pages</th></tr></thead>
            <tbody>{r.types.slice(0, 40).map((t) => <tr key={t.type}><td>{t.type}</td><td className="text-right tabular-nums">{t.pages}</td><td className="text-right tabular-nums">{Math.round((t.pages / r.analysed) * 100)} %</td></tr>)}</tbody>
          </table>
          {r.types.length > 40 && <p className="m-0 px-4 py-3 text-[14px] text-ink-muted">{r.types.length - 40} more types in the JSON export.</p>}
        </div>
      ) : <p className="mt-3">No JSON-LD found on any crawled page.</p>}
    </section>
  );
}

/* -------------------------------------------------------- canonical clusters */

const TARGET_STATE: Record<string, string> = { indexable: 'Indexable', 'not-crawled': 'Not crawled', redirect: 'Redirects', error: 'Error', noindex: 'noindex', canonicalised: 'Canonicalised again', blocked: 'Blocked by robots.txt' };

export function CanonicalClusters({ records, rows, keyOf }: { records: Map<string, CrawlRecord>; rows: UrlRow[]; keyOf: (u: string) => string | null }) {
  // rows changes with every update of the crawl; records is the same Map throughout.
  const clusters = useMemo(() => canonicalClusters([...records.values()], (u) => keyOf(u) ?? u), [records, rows, keyOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const [bad, setBad] = useState(false);
  const [view, setView] = useState<'diagram' | 'table'>('diagram');
  const flows = useMemo(() => canonicalFlows(flowUrlsFromRecords(records.values()), (u) => keyOf(u) ?? u), [records, rows, keyOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = bad ? clusters.filter((c) => c.targetState !== 'indexable') : clusters;
  const shownFlows = bad ? flows.filter((c) => c.targetState !== 'indexable') : flows;
  return (
    <section id="canonical-clusters" className="scroll-mt-4">
      <H2>Canonical clusters</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">Groups of pages that name another URL as canonical, by target. A healthy target answers 200, is indexable and names itself. {clusters.length} clusters, {clusters.filter((c) => c.targetState !== 'indexable' && c.targetState !== 'not-crawled').length} with a target that cannot be indexed.</p>
      {clusters.length > 0 ? <>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <ViewToggle view={view} setView={setView} />
          <label className="inline-flex items-center gap-2 min-h-[44px]"><input type="checkbox" checked={bad} onChange={(e) => setBad(e.target.checked)} /> Only clusters with a problem target</label>
        </div>
        {view === 'diagram' ? <CanonicalDiagram flows={shownFlows} /> : <div className={`mt-2 ${card} overflow-x-auto`}>
          <Paged items={shown} size={50} render={(slice) => (
            <table className="data-table w-full min-w-[760px]">
              <thead><tr><th scope="col">Canonical target</th><th scope="col">Target state</th><th scope="col" className="text-right">Pages pointing to it</th><th scope="col">Examples</th></tr></thead>
              <tbody>{slice.map((c) => <tr key={c.target}><td><Url u={c.target} /></td><td>{TARGET_STATE[c.targetState]}</td><td className="text-right tabular-nums">{c.members.length}</td><td><ul className="m-0 p-0 list-none">{c.members.slice(0, 3).map((u) => <li key={u}><Url u={u} /></li>)}{c.members.length > 3 && <li className="text-ink-muted">and {c.members.length - 3} more</li>}</ul></td></tr>)}</tbody>
            </table>
          )} />
        </div>}
      </> : <p className="mt-3">No crawled page names another URL as canonical.</p>}
    </section>
  );
}

const destinationsText = (groups: ReturnType<typeof redirectPaths>) => {
  const loops = groups.filter((g) => g.loop).length, ends = groups.length - loops, bad = groups.filter((g) => !g.loop && g.problems.length).length;
  return `${ends} destination${ends === 1 ? '' : 's'}, ${bad} with a problem${loops ? `; ${loops} redirect loop${loops === 1 ? '' : 's'}` : ''}.`;
};

function ViewToggle({ view, setView }: { view: 'diagram' | 'table'; setView: (v: 'diagram' | 'table') => void }) {
  return (
    <div role="group" aria-label="View" className="inline-flex rounded-lg border border-line-button overflow-hidden">
      {(['diagram', 'table'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`min-h-[40px] px-4 border-0 cursor-pointer ${view === v ? 'bg-ink text-white' : 'bg-white text-ink'}`}>{v === 'diagram' ? 'Diagram' : 'Table'}</button>)}
    </div>
  );
}

/* ------------------------------------------------------------------ redirects */

export function Redirects({ records, rows, onOpenFinding }: { records: Map<string, CrawlRecord>; rows: UrlRow[]; onOpenFinding: (id: string) => void }) {
  const r = useMemo(() => redirectReport([...records.values()]), [records, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = [...records.values()].filter((x) => x.redirects.length).length;
  const chains = [...records.values()].filter((x) => x.redirects.length > 1).length;
  const groups = useMemo(() => redirectPaths(flowUrlsFromRecords(records.values())), [records, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const [onlyProblems, setOnlyProblems] = useState(true);
  const shownGroups = onlyProblems ? groups.filter((g) => g.problems.length) : groups;
  const tiles: [string, number, string | null][] = [['Redirecting URLs', total, null], ['Chains (2+ hops)', chains, 'redirect-chains'], ['Loops or too many hops', r.loops.length, 'redirect-loops'], ['Temporary (302/303/307)', r.temporary.length, 'temporary-redirects'], ['HTTPS → HTTP', r.downgrade.length, 'redirect-downgrade'], ['To another host', r.crossHost.length, null]];
  return (
    <section id="redirects" className="scroll-mt-4">
      <H2>Redirects</H2>
      <ul className={`mt-4 ${card} p-4 list-none grid gap-4 grid-cols-2 md:grid-cols-3`}>
        {tiles.map(([label, n, id]) => (
          <li key={label}>
            <div className="font-display font-bold text-[28px] tabular-nums">{n}</div>
            {id && n > 0 ? <button type="button" className={btn.link} onClick={() => onOpenFinding(id)}>{label}</button> : <div className="text-[15px]">{label}</div>}
          </li>
        ))}
      </ul>
      {groups.length > 0 && (
        <div className="mt-4">
          <h3 className="m-0 text-[17px]">Redirect paths</h3>
          <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">Each box is a URL, each arrow the status code it answered; paths are grouped by where they end. Links inside the site should point straight to the final URL. {destinationsText(groups)}</p>
          <label className="mt-2 inline-flex items-center gap-2 min-h-[44px]"><input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Only paths with a problem</label>
          {shownGroups.length ? <RedirectDiagram groups={shownGroups} /> : <p className="mt-2">Every redirect goes straight to a working page with one permanent redirect.</p>}
        </div>
      )}
      {r.crossHost.length > 0 && (
        <div className={`mt-4 ${card} overflow-x-auto`}>
          <table className="data-table w-full">
            <caption className="text-left px-4 pt-3 font-semibold">Redirects that leave the host</caption>
            <thead><tr><th scope="col">URL</th><th scope="col">Ends at</th></tr></thead>
            <tbody>{r.crossHost.slice(0, 100).map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td><Url u={x.finalUrl} full /></td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* --------------------------------------------------- cross-domain hreflang */

export function ExternalHreflang({ hreflang, isInternal }: { hreflang: HreflangReport; isInternal: (u: string) => boolean }) {
  const pairs = useMemo(() => hreflang.problems.filter((p) => p.code === 'target-unverified' && /^https?:\/\//.test(p.target) && !isInternal(p.target)).map((p) => ({ page: p.page, lang: p.lang, target: p.target })), [hreflang, isInternal]);
  const [results, setResults] = useState<TargetVerdict[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!pairs.length) return null;
  const run = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch('/api/crawl/hreflang-targets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pairs: pairs.slice(0, 40) }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setResults(d.results);
    } catch (e) { setError(e instanceof Error ? e.message : 'failed'); } finally { setBusy(false); }
  };
  return (
    <div className={`mt-4 ${card} p-[clamp(14px,2vw,24px)]`}>
      <h3 className="m-0 text-[18px] font-semibold">Targets on other domains</h3>
      <p className="mt-1 mb-3 text-ink-muted max-w-[85ch]">{pairs.length} declarations point outside the crawl scope (other domains or subdomains). Check them now: each target is fetched once{pairs.length > 40 ? ' (the first 40)' : ''} and must answer 200, be indexable, name itself as canonical and link back.</p>
      <button type="button" className={btn.secondary} disabled={busy} onClick={run}>{busy ? 'Checking…' : 'Check external targets'}</button>
      {error && <p role="alert" className="text-bad">{error}</p>}
      {results && (
        <div className="mt-3 overflow-x-auto">
          <table className="data-table w-full min-w-[760px]">
            <thead><tr><th scope="col">Source</th><th scope="col">Language</th><th scope="col">Target</th><th scope="col">Result</th></tr></thead>
            <tbody>{results.map((r) => <tr key={r.page + r.lang + r.target}><td><Url u={r.page} /></td><td>{r.lang}</td><td><Url u={r.target} full /></td><td className={r.verdict === 'ok' ? '' : 'text-bad'}>{r.detail}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
