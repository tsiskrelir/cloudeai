'use client';

import { ContentQuality, Topics, LinkDistribution, TrustSignals, AiReadiness } from './ContentAI';
import type { CrawlSummary } from '@/lib/crawl/summary';
import React, { useEffect, useMemo, useState } from 'react';
import type { CrawlProgress, CrawlRecord, CrawlSettings, CrawlStartInfo, CrawlSnapshot } from '@/lib/crawl/engine';
import { CRAWL_STATE_LABEL } from '@/lib/crawl/engine';
import type { SiteAnalysis, UrlRow } from '@/lib/crawl/analyze';
import type { HreflangReport } from '@/lib/crawl/hreflang';
import { CrawlHistory, historicCrawlOf } from './CrawlHistory';
import { insightsOf } from '@/lib/crawl/history';
import { SiteHealthScore } from './SiteHealthScore';
import { SaveToProject } from '../account/SaveToProject';
import { AccountMenu } from '../account/AccountMenu';
import { CategoryScores } from './CategoryScores';
import { PriorityIssues } from './PriorityIssues';
import type { SiteScore } from '@/lib/crawl/scoringTypes';
import type { Finding, FindingSeverity } from '@/lib/crawl/findings';
import type { ExtractionRule, ExtractionValues } from '@/lib/crawl/extraction';
import type { ResourceCheck, ResourceKind } from '@/lib/crawl/types';
import { safeHref } from '../constants';
import { BrandMark, BrandWord, btn, H2 } from '../shell/Brand';
import { ReportNav, VersionLine, ReportCta, type NavGroup } from '../shell/Report';
import { CHIP, card, kb, path, Url, Cell, Paged } from './ui';
import { Indexability, LinkGraph, LinkExplorer, Anchors } from './SiteStructure';
import { DuplicateContent } from './DuplicateContent';
import { SearchVisibility } from './SearchVisibility';
import { FileTypes, StructureTree, MetaHealth } from './SiteOverview';
import { metaOverview } from '@/lib/crawl/overview';
import { CrawlCoverage, type Coverage } from './CrawlCoverage';
import { ENGINES, ENGINE_LABEL, ENGINE_STATUS_LABEL } from '@/lib/crawl/engineStatus';
import type { ContentDuplicates } from '@/lib/crawl/duplicates';
import { pairCountAt } from '@/lib/crawl/duplicates';
import { SampledChecks, Segments, StructuredData, CanonicalClusters, Redirects, ExternalHreflang } from './Diagnostics';
import { emptyMeasurements, type Measurements } from '@/lib/crawl/samples';

export type CrawlExport = 'health' | 'sitemap' | 'urls' | 'links' | 'graphml' | 'duplicates' | 'duplicates-json' | 'visibility' | 'findings' | 'extraction' | 'resources' | 'hreflang' | 'json';
type Res = ResourceCheck & { kind: ResourceKind; from: string[]; usedOn?: number };

/* ---------------------------------------------------------------- findings */

function Findings({ findings, focus }: { findings: Finding[]; focus: { id: string; n: number } | null }) {
  const [filter, setFilter] = useState<'fix' | FindingSeverity>('fix');
  const [open, setOpen] = useState<string | null>(null);
  // Opening a finding from the site health dashboard: show its group, open it, scroll to it.
  useEffect(() => {
    if (!focus) return;
    const f = findings.find((x) => x.id === focus.id);
    if (!f) return;
    setFilter(f.severity === 'advice' ? 'advice' : 'fix');
    setOpen(f.id);
    requestAnimationFrame(() => document.getElementById(`finding-${f.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);
  const fix = findings.filter((f) => f.severity !== 'advice');
  const rows = findings.filter((f) => (filter === 'fix' ? f.severity !== 'advice' : f.severity === filter));
  const filters: ['fix' | FindingSeverity, string, number][] = [['fix', 'To fix', fix.length], ...(['critical', 'high', 'medium', 'low', 'advice'] as FindingSeverity[]).filter((s) => s !== 'critical' || findings.some((f) => f.severity === 'critical')).map((s): [FindingSeverity, string, number] => [s, CHIP[s][2], findings.filter((f) => f.severity === s).length])];
  return (
    <section id="findings" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <H2>Fix these first</H2>
          <p className="mt-1 mb-0 text-ink-muted">{fix.length} problem{fix.length === 1 ? '' : 's'} across the site. {findings.length - fix.length} more {findings.length - fix.length === 1 ? 'is' : 'are'} advice.</p>
        </div>
        <div role="group" aria-label="Filter findings" className="flex flex-wrap gap-2">
          {filters.map(([k, label, n]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setOpen(null); }}
              className={`min-h-[44px] px-[14px] rounded-lg border text-[15px] font-medium cursor-pointer ${filter === k ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'}`}>{label} {n}</button>
          ))}
        </div>
      </div>
      <div className={`mt-5 ${card} overflow-hidden`}>
        {rows.length === 0 && <p className="m-0 p-6 text-ink-muted">Nothing in this group.</p>}
        {rows.map((f, n) => {
          const isOpen = open === f.id;
          const [bg, ink, label] = CHIP[f.severity];
          return (
            <div key={f.id} id={`finding-${f.id}`} className={`scroll-mt-4 ${n ? 'border-t border-line-row' : ''}`}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : f.id)} className="w-full px-[clamp(14px,2vw,24px)] py-4 border-0 bg-transparent text-left text-ink text-[16px] leading-[1.45] cursor-pointer flex items-start gap-3.5 hover:bg-[#F7F9FD]">
                <span className="flex-1 min-w-0 flex flex-wrap gap-x-4 gap-y-1.5">
                  <span className="flex-[0_0_82px]"><span className="inline-block px-2.5 py-0.5 rounded-[5px] text-[14px] font-semibold" style={{ background: bg, color: ink }}>{label}</span></span>
                  <span className="flex-[1_1_240px] min-w-0"><span className="block font-semibold">{f.title}</span><span className="block text-[15px] text-ink-muted">{f.fix}</span></span>
                </span>
                <svg width="14" height="24" viewBox="0 0 14 24" aria-hidden="true" className="flex-none" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}><path d="M2 9l5 6 5-6" fill="none" stroke="#4A5480" strokeWidth="2" /></svg>
              </button>
              {isOpen && (
                <div className="px-[clamp(14px,2vw,24px)] pb-5">
                  <p className="mt-0 mb-3 max-w-[75ch] text-ink-soft">{f.why}</p>
                  <div className="max-h-[420px] overflow-auto border border-line rounded-lg">
                    <Paged items={f.rows} size={50} render={(slice) => (
                      <table className="data-table">
                        <thead><tr>{f.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                        <tbody>{slice.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}><Cell value={v} /></td>)}</tr>)}</tbody>
                      </table>
                    )} />
                  </div>
                  {f.rows.length !== f.count && <p className="mt-2 mb-0 text-[14px] text-ink-muted">{f.count.toLocaleString('en')} counted in the title; the table lists {f.rows.length.toLocaleString('en')} rows (one row per {f.rowUnit ?? 'item'}).</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- URL table */

type UrlFilter = 'all' | 'indexable' | 'non-indexable' | 'redirects' | 'errors' | 'blocked' | 'orphans';
type SortKey = 'url' | 'status' | 'depth' | 'uniqueInlinks' | 'inlinks' | 'outlinks' | 'linkScore' | 'wordCount' | 'responseMs';

function UrlTable({ rows, records, extraction, rules, onAudit }: { rows: UrlRow[]; records: Map<string, CrawlRecord>; extraction: Map<string, ExtractionValues>; rules: ExtractionRule[]; onAudit: (url: string) => void }) {
  const [filter, setFilter] = useState<UrlFilter>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'linkScore', dir: -1 });
  const [openUrl, setOpenUrl] = useState<string | null>(null);
  // The detail panel stays in view while the wide table scrolls sideways.
  const scroller = React.useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(0);
  React.useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const test: Record<UrlFilter, (r: UrlRow) => boolean> = {
    all: () => true,
    indexable: (r) => r.indexable,
    'non-indexable': (r) => !r.indexable && !!r.reason && !['Redirect', 'Blocked by robots.txt', 'Not crawled'].includes(r.reason) && r.status < 400 && r.status > 0,
    redirects: (r) => r.status >= 300 && r.status < 400,
    errors: (r) => r.status >= 400 || (!r.status && r.reason === 'No response'),
    blocked: (r) => r.reason === 'Blocked by robots.txt',
    orphans: (r) => r.orphan,
  };
  const counts = Object.fromEntries((Object.keys(test) as UrlFilter[]).map((k) => [k, rows.filter(test[k]).length])) as Record<UrlFilter, number>;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(test[filter]).filter((r) => !needle || r.url.toLowerCase().includes(needle) || (r.title || '').toLowerCase().includes(needle))
      .sort((a, b) => {
        const va = a[sort.key] ?? -1, vb = b[sort.key] ?? -1;
        return (typeof va === 'string' ? String(va).localeCompare(String(vb)) : (va as number) - (vb as number)) * sort.dir;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filter, q, sort]);
  const th = (key: SortKey, label: string, right = false) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined} className={right ? 'text-right' : ''}>
      <button type="button" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'url' ? 1 : -1 }))} className="bg-transparent border-0 p-0 font-semibold text-ink-muted cursor-pointer">{label}{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button>
    </th>
  );
  const LABEL: Record<UrlFilter, string> = { all: 'All', indexable: 'Indexable', 'non-indexable': 'Not indexable', redirects: 'Redirects', errors: 'Errors', blocked: 'Blocked', orphans: 'Orphans' };
  return (
    <section id="urls" className="scroll-mt-4">
      <H2>All URLs</H2>
      <p className="mt-1 mb-0 text-ink-muted">Every URL the crawl found. Select a row for its links, anchors and extracted data.</p>
      <div className="mt-4 flex flex-wrap gap-2 items-center">
        <input aria-label="Search URLs and titles" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search URL or title" className="flex-[1_1_220px] min-w-0 h-11 px-3 border-[1.5px] border-line-field rounded-lg" />
        {(Object.keys(LABEL) as UrlFilter[]).filter((k) => k === 'all' || counts[k]).map((k) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`min-h-[44px] px-3 rounded-lg border text-[14px] font-medium cursor-pointer ${filter === k ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'}`}>{LABEL[k]} {counts[k]}</button>
        ))}
      </div>
      <div className={`mt-3 ${card} overflow-hidden`}>
        <div ref={scroller} className="max-h-[640px] overflow-auto">
          <Paged items={shown} render={(slice) => (
            <table className="data-table min-w-[980px]">
              <thead><tr>
                {th('url', 'URL')}{th('status', 'Status')}<th scope="col">Indexable</th>{th('depth', 'Depth', true)}{th('uniqueInlinks', 'Linking pages', true)}{th('inlinks', 'Inlinks', true)}{th('outlinks', 'Outlinks', true)}{th('linkScore', 'Link score', true)}{th('wordCount', 'Words', true)}{th('responseMs', 'ms', true)}
              </tr></thead>
              <tbody>
                {slice.map((r) => (
                  <React.Fragment key={r.url}>
                    <tr className="cursor-pointer" onClick={() => setOpenUrl(openUrl === r.url ? null : r.url)} aria-expanded={openUrl === r.url}>
                      <td className="max-w-[420px]"><button type="button" className="bg-transparent border-0 p-0 text-left cursor-pointer font-mono text-[13px] text-ink [overflow-wrap:anywhere]" onClick={(e) => { e.stopPropagation(); setOpenUrl(openUrl === r.url ? null : r.url); }}>{path(r.url)}</button>{r.title && <div className="text-[13px] text-ink-muted truncate max-w-[400px]">{r.title}</div>}</td>
                      <td className={r.status >= 400 || !r.status ? 'text-bad font-semibold' : r.status >= 300 ? 'text-[#6B4300]' : ''}>{r.statusLabel}</td>
                      <td>{r.indexable ? 'Yes' : <span className="text-ink-muted">{r.reason}</span>}{r.orphan && <span className="block text-[12px] font-semibold text-bad">Orphan</span>}</td>
                      <td className="text-right">{r.depth ?? '—'}</td>
                      <td className="text-right">{r.uniqueInlinks}</td>
                      <td className="text-right">{r.inlinks}{r.nofollowInlinks ? <span className="text-ink-muted"> ({r.nofollowInlinks} nf)</span> : null}</td>
                      <td className="text-right">{r.outlinks}</td>
                      <td className="text-right font-semibold">{r.linkScore || '—'}</td>
                      <td className="text-right">{r.wordCount || '—'}</td>
                      <td className="text-right">{r.responseMs || '—'}</td>
                    </tr>
                    {openUrl === r.url && <tr><td colSpan={10} className="bg-paper !p-0"><div className="sticky left-0 box-border px-4 py-3" style={viewW ? { width: viewW } : undefined}><UrlDetail row={r} rec={records.get(r.url)} values={extraction.get(r.url)} rules={rules} onAudit={onAudit} /></div></td></tr>}
                  </React.Fragment>
                ))}
                {slice.length === 0 && <tr><td colSpan={10} className="text-ink-muted">No URLs match.</td></tr>}
              </tbody>
            </table>
          )} />
        </div>
      </div>
    </section>
  );
}

function UrlDetail({ row, rec, values, rules, onAudit }: { row: UrlRow; rec?: CrawlRecord; values?: ExtractionValues; rules: ExtractionRule[]; onAudit: (url: string) => void }) {
  return (
    <div className="py-2 grid gap-6 grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] text-[14px]">
      <div>
        <h3 className="mt-0 mb-2 text-[15px]">Page</h3>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-ink-muted">Title</dt><dd className="m-0">{rec?.title || '—'}</dd>
          <dt className="text-ink-muted">Description</dt><dd className="m-0">{rec?.metaDescription || '—'}</dd>
          <dt className="text-ink-muted">H1</dt><dd className="m-0">{rec?.h1.join(' | ') || '—'}</dd>
          <dt className="text-ink-muted">Canonical</dt><dd className="m-0">{row.canonical ? <Url u={row.canonical} full /> : '—'}{row.canonicalised ? ' (another page)' : ''}</dd>
          {row.redirectTo && <><dt className="text-ink-muted">Redirects to</dt><dd className="m-0"><Url u={row.redirectTo} full /> ({rec?.redirects.map((h) => h.status).join(' → ')})</dd></>}
          {ENGINES.map((e) => row.engines[e] && <React.Fragment key={e}><dt className="text-ink-muted">{ENGINE_LABEL[e]}</dt><dd className="m-0"><span className={row.engines[e].status === 'indexable' ? 'text-good' : row.engines[e].status === 'not-tested' || row.engines[e].status === 'inconclusive' ? '' : 'text-bad'}>{ENGINE_STATUS_LABEL[row.engines[e].status]}</span> · <span className="text-ink-muted">{row.engines[e].reason}</span></dd></React.Fragment>)}
          {rec?.renderIncomplete && <><dt className="text-ink-muted">Render</dt><dd className="m-0 text-[#6B4300]">{rec.renderNotes?.join('; ')}</dd></>}
          <dt className="text-ink-muted">In sitemap</dt><dd className="m-0">{row.inSitemap ? 'Yes' : 'No'}</dd>
          <dt className="text-ink-muted">Language</dt><dd className="m-0">{rec?.lang || '—'}{rec?.hreflangCount ? ` · ${rec.hreflangCount} hreflang` : ''}</dd>
          <dt className="text-ink-muted">Content links</dt><dd className="m-0">{row.contentInlinks} of {row.inlinks} inlinks are in the page content (not menus or footers)</dd>
          <dt className="text-ink-muted">External links</dt><dd className="m-0">{row.externalOutlinks}</dd>
        </dl>
        {rec?.isHtml && row.status === 200 && <button type="button" onClick={() => onAudit(row.url)} className={`${btn.secondary} mt-3`}>Full audit of this page</button>}
      </div>
      <div>
        <h3 className="mt-0 mb-2 text-[15px]">Anchor texts pointing here</h3>
        {row.anchors.length ? <ul className="m-0 pl-4">{row.anchors.map((a) => <li key={a.text}>{a.text} <span className="text-ink-muted">×{a.count}</span></li>)}</ul> : <p className="m-0 text-ink-muted">No internal links found.</p>}
        <h3 className="mt-4 mb-2 text-[15px]">Linked from</h3>
        {row.sources.length ? <ul className="m-0 pl-4 max-h-40 overflow-auto">{row.sources.map((s) => <li key={s}><Url u={s} /></li>)}</ul> : <p className="m-0 text-ink-muted">No crawled page links here.</p>}
      </div>
      {rules.length > 0 && (
        <div>
          <h3 className="mt-0 mb-2 text-[15px]">Extracted</h3>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {rules.map((r) => <React.Fragment key={r.id}><dt className="text-ink-muted">{r.name}</dt><dd className="m-0 [overflow-wrap:anywhere]">{values?.[r.id]?.length ? values[r.id].join(' | ') : '—'}</dd></React.Fragment>)}
          </dl>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- linking */

function Linking({ a, rows }: { a: SiteAnalysis; rows: UrlRow[] }) {
  const max = Math.max(1, ...a.internal.depthHistogram.map((d) => d.count));
  const top = rows.filter((r) => r.indexable).sort((x, y) => y.linkScore - x.linkScore).slice(0, 15);
  const bottom = rows.filter((r) => r.indexable && r.depth !== 0).sort((x, y) => x.linkScore - y.linkScore || x.uniqueInlinks - y.uniqueInlinks).slice(0, 15);
  return (
    <section id="linking" className="scroll-mt-4">
      <H2>Internal linking</H2>
      <p className="mt-1 mb-0 text-ink-muted">Link score is PageRank over followed internal links, from 1 to 100. Hub pages (categories, services, key topics) should be near the top, and every indexable page within about 3 clicks. The URL table and the URLs export have the score of every page.</p>
      <div className="mt-5 grid gap-6 grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))]">
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-3 text-[17px]">Click depth of indexable pages</h3>
          <div role="img" aria-label={a.internal.depthHistogram.map((d) => `depth ${d.depth}: ${d.count}`).join(', ')} className="flex flex-col gap-2">
            {a.internal.depthHistogram.map((d) => (
              <div key={d.depth} className="grid grid-cols-[88px_1fr_48px] items-center gap-3 text-[14px]">
                <span>{d.depth === 'Not linked' ? 'Not linked' : `${d.depth} click${d.depth === '1' ? '' : 's'}`}</span>
                <span className="h-5 bg-line-row rounded-sm overflow-hidden"><span className="block h-full skew-tick origin-left" style={{ width: `${(d.count / max) * 100}%`, background: d.depth === 'Not linked' || Number(d.depth) > 3 || d.depth === '6+' ? '#FF6B45' : '#14215C' }} /></span>
                <span className="text-right font-semibold tabular-nums">{d.count}</span>
              </div>
            ))}
          </div>
        </div>
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-3 text-[17px]">The 15 strongest pages</h3>
          <ol className="m-0 pl-5 flex flex-col gap-1 text-[14px]">{top.map((r) => <li key={r.url}><Url u={r.url} /> <span className="text-ink-muted">· {r.linkScore} · {r.uniqueInlinks} linking pages</span></li>)}</ol>
        </div>
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-3 text-[17px]">The 15 weakest indexable pages</h3>
          <ol className="m-0 pl-5 flex flex-col gap-1 text-[14px]">{bottom.map((r) => <li key={r.url}><Url u={r.url} /> <span className="text-ink-muted">· {r.linkScore} · {r.uniqueInlinks} linking page{r.uniqueInlinks === 1 ? '' : 's'}</span></li>)}</ol>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- duplicates overview */

function Duplicates({ a, findings }: { a: SiteAnalysis; findings: Finding[] }) {
  const ids = ['exact-duplicates', 'near-duplicates', 'duplicate-titles', 'duplicate-descriptions', 'duplicate-h1', 'copied-passages', 'param-variants', 'case-slash-variants', 'cannibalisation'];
  const label: Record<string, string> = { 'exact-duplicates': 'Exact duplicate content (pages)', 'near-duplicates': 'Near-duplicate pairs to fix', 'duplicate-titles': 'Pages sharing a title', 'duplicate-descriptions': 'Pages sharing a description', 'duplicate-h1': 'Pages sharing an H1', 'copied-passages': 'Paragraphs copied between pages', 'param-variants': 'Paths with parameter variants', 'case-slash-variants': 'Case or slash variants', cannibalisation: 'Possible cannibalisation groups' };
  return (
    <section id="duplicates" className="scroll-mt-4">
      <H2>Duplicate and near-duplicate content</H2>
      <p className="mt-1 mb-0 text-ink-muted">Titles, descriptions and headings are compared across indexable pages; main content across every page that answered 200 (details, every match and the threshold in <a href="#duplicate-content">Duplicate content</a>).</p>
      <div className={`mt-5 ${card} overflow-hidden`}>
        <table className="data-table">
          <thead><tr><th scope="col">Check</th><th scope="col" className="text-right">Found</th><th scope="col">Details</th></tr></thead>
          <tbody>
            {ids.map((id) => {
              const f = findings.find((x) => x.id === id);
              return (
                <tr key={id}>
                  <th scope="row" className="!static !bg-transparent !font-semibold !text-ink !border-line-row">{label[id]}</th>
                  <td className={`text-right font-semibold ${f && f.severity !== 'advice' ? 'text-bad' : ''}`}>{f?.count ?? 0}</td>
                  <td>{f ? <a href={`#finding-${id}`}>{f.title}</a> : <span className="text-ink-muted">None found</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {a.duplicates.cannibalisation.length > 0 && <p className="mt-3 mb-0 text-[15px] text-ink-muted">Cannibalisation is a hypothesis from titles and headings only. Confirm it with Search Console data (several URLs ranking for the same query) before changing pages.</p>}
    </section>
  );
}

/* ---------------------------------------------------------------- extraction */

function Extraction({ rules, extraction, rows }: { rules: ExtractionRule[]; extraction: Map<string, ExtractionValues>; rows: UrlRow[] }) {
  const urls = rows.filter((r) => extraction.has(r.url));
  const filled = (id: string) => urls.filter((r) => (extraction.get(r.url)?.[id] || []).some((v) => !v.startsWith('Error:'))).length;
  const failed = (id: string) => urls.filter((r) => (extraction.get(r.url)?.[id] || []).some((v) => v.startsWith('Error:'))).length;
  return (
    <section id="extraction" className="scroll-mt-4">
      <H2>Custom extraction</H2>
      {!rules.length ? <p className="mt-1 text-ink-muted">No rules were set for this crawl. Add them under Custom extraction before you start a crawl.</p> : (
        <>
          <p className="mt-1 mb-0 text-ink-muted">{rules.map((r) => `${r.name}: found on ${filled(r.id)} of ${urls.length} pages${failed(r.id) ? `, failed on ${failed(r.id)}` : ''}`).join(' · ')}</p>
          <div className={`mt-4 ${card} overflow-hidden`}>
            <div className="max-h-[600px] overflow-auto">
              <Paged items={urls} render={(slice) => (
                <table className="data-table">
                  <thead><tr><th scope="col">URL</th>{rules.map((r) => <th key={r.id} scope="col">{r.name}</th>)}</tr></thead>
                  <tbody>{slice.map((row) => <tr key={row.url}><td><Url u={row.url} /></td>{rules.map((r) => { const v = extraction.get(row.url)?.[r.id] || []; return <td key={r.id} className={v.some((x) => x.startsWith('Error:')) ? 'text-bad' : ''}>{v.length ? v.join(' | ') : <span className="text-ink-faint">—</span>}</td>; })}</tr>)}</tbody>
                </table>
              )} />
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- resources */

function Resources({ resources }: { resources: Res[] }) {
  const [kind, setKind] = useState<'all' | ResourceKind | 'problems'>('all');
  const kinds = [...new Set(resources.map((r) => r.kind))];
  const problem = (r: Res) => r.status >= 400 || (!!r.error && !r.status) || (r.kind === 'image' && (r.bytes ?? 0) > 500 * 1024);
  const list = resources.filter((r) => kind === 'all' || (kind === 'problems' ? problem(r) : r.kind === kind)).sort((a, b) => Number(problem(b)) - Number(problem(a)) || (b.bytes ?? 0) - (a.bytes ?? 0));
  return (
    <section id="resources" className="scroll-mt-4">
      <H2>Images, PDFs and other files</H2>
      <p className="mt-1 mb-0 text-ink-muted">{resources.length} files checked with a HEAD request.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {(['all', 'problems', ...kinds] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`min-h-[44px] px-3 rounded-lg border text-[14px] font-medium cursor-pointer capitalize ${kind === k ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'}`}>{k === 'pdf' ? 'PDF' : k} {k === 'all' ? resources.length : k === 'problems' ? resources.filter(problem).length : resources.filter((r) => r.kind === k).length}</button>)}
      </div>
      <div className={`mt-3 ${card} overflow-hidden`}>
        <div className="max-h-[560px] overflow-auto">
          <Paged items={list} render={(slice) => (
            <table className="data-table">
              <thead><tr><th scope="col">File</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col" className="text-right">Size</th><th scope="col">Used on</th></tr></thead>
              <tbody>{slice.map((r) => (
                <tr key={r.url}>
                  <td className="max-w-[420px]"><Url u={r.url} />{r.redirects ? <div className="text-[12px] text-ink-muted">{r.redirects} redirect{r.redirects > 1 ? 's' : ''}</div> : null}</td>
                  <td>{r.contentType || r.kind}</td>
                  <td className={r.status >= 400 || !r.status ? 'text-bad font-semibold' : ''}>{r.status || r.error || (r.error === undefined && !r.status ? 'Not checked' : '')}</td>
                  <td className={`text-right ${(r.bytes ?? 0) > 500 * 1024 && r.kind === 'image' ? 'text-bad font-semibold' : ''}`}>{kb(r.bytes)}</td>
                  <td>{r.from.length <= 3 ? r.from.map((f) => <div key={f}><Url u={f} /></div>) : <details><summary className="cursor-pointer">{(r.usedOn ?? r.from.length).toLocaleString('en')} pages</summary>{r.from.map((f) => <div key={f}><Url u={f} /></div>)}{(r.usedOn ?? 0) > r.from.length && <span className="text-ink-muted text-[12px]">The first {r.from.length} are listed.</span>}</details>}</td>
                </tr>
              ))}</tbody>
            </table>
          )} />
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- settings */

function SettingsUsed({ s, info }: { s: CrawlSettings; info: CrawlStartInfo | null }) {
  const ua: Record<string, string> = { 'chrome-mobile': 'Chrome on a phone', 'chrome-desktop': 'Chrome on a desktop', 'googlebot-smartphone': 'Googlebot Smartphone', 'googlebot-desktop': 'Googlebot Desktop', 'bingbot-desktop': 'Bingbot Desktop', 'bingbot-smartphone': 'Bingbot Mobile', custom: `Custom: ${s.fetch.customUserAgent || ''}` };
  const items: [string, React.ReactNode][] = [
    ['Mode', s.mode === 'spider' ? `Follow links from ${s.startUrl}` : s.mode === 'sitemap' ? `Sitemap only${s.sitemapUrl ? ` (${s.sitemapUrl})` : ''}` : `URL list (${s.urlList.length})`],
    ['Crawler', `${ua[s.fetch.userAgent]} · ${s.fetch.render === 'js' ? 'JavaScript rendered' : 'HTML only'}`],
    ['Limits', `${s.maxUrls} URLs${s.mode === 'spider' ? `, depth ${s.maxDepth}` : ''}, ${s.speed} speed`],
    ['Scope', `${s.subdomains === 'subdomains' ? 'Subdomains included' : 'Same host only'}${s.include.length ? ` · only: ${s.include.join(', ')}` : ''}${s.exclude.length ? ` · skip: ${s.exclude.join(', ')}` : ''}`],
    ['Parameters', { keep: 'Kept', 'strip-tracking': 'Tracking parameters removed', 'strip-all': 'All removed', skip: 'URLs with parameters skipped' }[s.params] + (s.stripParams.length ? ` · also removed: ${s.stripParams.join(', ')}` : '')],
    ['robots.txt', `${s.respectRobots ? 'Respected' : 'Ignored'} · ${info?.robots.state === 'found' ? `found, rules for "${info.robots.token}"` : info?.robots.state || 'not read'}`],
    ['Sitemaps', info?.sitemap ? `${info.sitemap.urls.length} URLs in ${info.sitemap.files.length} file${info.sitemap.files.length === 1 ? '' : 's'}${info.sitemap.truncated ? ' (stopped at the limit)' : ''}` : 'Not read'],
    ['Resources', Object.entries(s.resources).filter(([, v]) => v).map(([k]) => k).join(', ') || 'None'],
    ['Login', s.fetch.authorised && s.fetch.auth ? `Credentials for ${s.fetch.auth.host} (not stored)` : 'None'],
  ];
  return (
    <section id="settings" className="scroll-mt-4">
      <H2>Crawl settings</H2>
      <dl className={`mt-4 ${card} p-5 m-0 grid grid-cols-[minmax(110px,auto)_1fr] gap-x-6 gap-y-2 text-[15px]`}>
        {items.map(([k, v]) => <React.Fragment key={k}><dt className="font-semibold">{k}</dt><dd className="m-0 [overflow-wrap:anywhere]">{v}</dd></React.Fragment>)}
      </dl>
    </section>
  );
}

/* ---------------------------------------------------------------- the view */

export function CrawlReport({ settings, info, records, rows, analysis, findings, resources, extraction, rules, progress, onStop, onResume, onHome, onExport, onAudit, keyOf, isInternal, dup, coverage, onRetryFailed, dupBusy, dupError, dupThreshold, onDupThreshold, complete, hreflang, runId, score , measurements, measuring, measureError, onMeasure, onStopMeasure, content, onCheckAi, aiChecking, aiError, snapshotOf }: {
  settings: CrawlSettings;
  info: CrawlStartInfo | null;
  records: Map<string, CrawlRecord>;
  rows: UrlRow[];
  analysis: SiteAnalysis | null;
  findings: Finding[];
  resources: Res[];
  extraction: Map<string, ExtractionValues>;
  rules: ExtractionRule[];
  progress: CrawlProgress;
  onStop: () => void;
  onResume: () => void;
  onHome: () => void;
  onExport: (what: CrawlExport) => void;
  measurements?: Measurements;
  measuring?: { kind: 'cwv' | 'render'; done: number; total: number } | null;
  measureError?: string | null;
  onMeasure?: (kind: 'cwv' | 'render') => void;
  onStopMeasure?: () => void;
  onAudit: (url: string) => void;
  keyOf: (u: string) => string | null;
  isInternal: (u: string) => boolean;
  dup: ContentDuplicates | null;
  coverage: Coverage | null;
  onRetryFailed: () => void;
  dupBusy: boolean;
  dupError: string | null;
  dupThreshold: number;
  onDupThreshold: (t: number) => void;
  complete: boolean;
  hreflang: HreflangReport | null;
  runId: string;
  score: SiteScore | null;
  content?: CrawlSummary['content'];
  onCheckAi?: () => void;
  snapshotOf?: () => CrawlSnapshot | null;
  aiChecking?: boolean;
  aiError?: string | null;
}) {
  const [active, setActive] = useState('overview');
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const openFinding = (id: string) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  const [menu, setMenu] = useState(false);
  const running = ['starting', 'crawling', 'resources'].includes(progress.phase);
  const host = (() => { try { return new URL(info?.start || settings.startUrl).host; } catch { return settings.startUrl; } })();
  const indexable = rows.filter((r) => r.indexable).length;
  const redirects = rows.filter((r) => r.status >= 300 && r.status < 400).length;
  const errors = rows.filter((r) => r.status >= 400 || (r.reason === 'No response')).length;
  const other = rows.length - indexable - redirects - errors;
  const ticks: [string, number, string][] = [['#FF6B45', errors, 'errors'], ['#FFD25E', redirects, 'redirects'], ['#6373BD', other, 'not indexable, blocked or not crawled'], ['#99FF00', indexable, 'indexable']];
  const tickTotal = Math.max(1, rows.length);
  const fixCount = findings.filter((f) => f.severity !== 'advice').length;
  const metaProblems = useMemo(() => {
    if (!analysis) return 0;
    const ok = new Set(rows.filter((r) => r.indexable).map((r) => r.url));
    return metaOverview(records.values(), (r) => ok.has(r.key)).rows.filter((r) => r.titleProblems.some((p) => p === 'missing' || p === 'duplicate') || r.descriptionProblems.some((p) => p === 'missing' || p === 'duplicate')).length;
  }, [analysis, rows, records]);

  const nav: NavGroup[] = [
    { items: [{ id: 'overview', label: 'Overview' }, ...(score ? [{ id: 'site-health', label: 'Site health', count: score.overallScore ?? undefined }, { id: 'category-scores', label: 'Category scores' }, ...(score.scoreDeductions.length ? [{ id: 'priority-issues', label: 'Score deductions' }] : [])] : []), { id: 'findings', label: 'Issues found', count: fixCount, alert: fixCount > 0 }] },
    { title: 'Crawl', items: [{ id: 'urls', label: 'All URLs', count: rows.length }, { id: 'file-types', label: 'File types' }, { id: 'resources', label: 'Files', count: resources.length || undefined }, { id: 'hreflang', label: 'Hreflang', count: hreflang?.problems.length || undefined }, { id: 'crawl-history', label: 'Crawl comparison' }, { id: 'settings', label: 'Settings' }] },
    { title: 'Crawl', items: [{ id: 'coverage', label: 'Coverage', count: coverage ? coverage.counts.failed + coverage.counts.skipped || undefined : undefined, alert: !!coverage && coverage.state !== 'complete' && coverage.state !== 'running' }] }, { title: 'Indexing', items: [{ id: 'search-visibility', label: 'Search visibility' }, { id: 'indexability', label: 'Indexability', count: analysis?.indexability.conflicts.length || undefined, alert: !!analysis && (analysis.indexability.soft404.length > 0 || ['soft-404', 'redirect-home', 'redirect'].includes(analysis.indexability.missingPages.verdict)) }] },
    { title: 'Site structure', items: [{ id: 'site-tree', label: 'Folder tree' }, { id: 'linking', label: 'Internal linking' }, ...(analysis?.internal.orphans.length ? [{ id: 'finding-orphans', label: 'Orphan pages', count: analysis.internal.orphans.length, alert: true }] : []), { id: 'linkgraph', label: 'Link graph' }, { id: 'links', label: 'All links' }, { id: 'anchors', label: 'Anchor texts' }] },
    { title: 'Diagnostics', items: [{ id: 'sampled', label: 'Speed, rendering, accessibility', count: (measurements?.cwv.length || 0) + (measurements?.render.length || 0) ? 'sampled' : undefined }, { id: 'segments', label: 'Sections and sitemap' }, { id: 'structured-data', label: 'Structured data' }, { id: 'canonical-clusters', label: 'Canonical clusters' }, { id: 'redirects', label: 'Redirects' }] },
    { title: 'Content and AI', items: content ? [{ id: 'content-quality', label: 'Content by page kind', count: content.content.thin.length || undefined }, { id: 'topics', label: 'Topics and link ideas', count: content.linking.opportunities.length || undefined }, { id: 'link-distribution', label: 'Link distribution' }, { id: 'trust-signals', label: 'Trust signals (E-E-A-T)' }, { id: 'ai-readiness', label: 'AI search readiness' }] : [{ id: 'content-quality', label: 'Available when the crawl ends' }] },
    { title: 'Content', items: [{ id: 'meta-health', label: 'Titles & descriptions', count: metaProblems || undefined, alert: metaProblems > 0 }, { id: 'duplicate-content', label: 'Duplicate content', count: dup ? pairCountAt(dup, dupThreshold) || undefined : undefined }, { id: 'duplicates', label: 'Duplicate overview', count: findings.filter((f) => f.group === 'duplicates').reduce((n, f) => n + (f.severity === 'advice' ? 0 : 1), 0) || undefined }, { id: 'extraction', label: 'Custom extraction', count: rules.length ? `${rules.length} rule${rules.length > 1 ? 's' : ''}` : undefined }] },
  ];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const historic = useMemo(() => historicCrawlOf(runId, settings, info, rows, records, findings, coverage, running, score, content?.content, insightsOf(content)), [runId, settings, info, rows, findings, coverage, running, score, content]);
  const pick = (id: string) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const pct = progress.phase === 'resources'
    ? (progress.resourcesChecked / Math.max(1, progress.resourcesChecked + progress.resourcesQueued)) * 100
    : (progress.crawled / Math.max(1, Math.min(settings.maxUrls, progress.crawled + progress.queued + progress.current.length))) * 100;

  return (
    <div className="min-h-screen bg-paper">
      <header className="bg-white border-b border-line px-[clamp(16px,2.6vw,40px)] py-3">
        <div className="max-w-[1360px] mx-auto flex flex-wrap items-center gap-x-6 gap-y-3">
          <button type="button" onClick={onHome} aria-label="Start a new audit" className="flex items-center gap-2 min-h-[44px] bg-transparent border-0 p-0 cursor-pointer text-ink"><BrandMark /><BrandWord /></button>
          <div className="flex-[1_1_280px] min-w-0">
            <div className="font-semibold">Site crawl: {host}</div>
            <div className="text-[14px] text-ink-muted" role="status" aria-live="polite">
              {progress.phase === 'starting' && (progress.message || 'Starting…')}
              {progress.phase === 'crawling' && `${progress.crawled} crawled, ${progress.queued} waiting${progress.message ? ` · ${progress.message}` : ''}`}
              {progress.phase === 'resources' && `Checking files: ${progress.resourcesChecked} of ${progress.resourcesChecked + progress.resourcesQueued}`}
              {progress.phase === 'done' && `Finished: ${rows.length} URLs${coverage ? ` · ${CRAWL_STATE_LABEL[coverage.state].split(':')[0]}` : ''}`}
              {progress.phase === 'stopped' && `Stopped after ${progress.crawled} URLs. ${progress.queued} still waiting.`}
              {progress.phase === 'error' && <span className="text-bad">{progress.message}</span>}
            </div>
          </div>
          <div className="ml-auto flex flex-wrap gap-2 relative">
            <AccountMenu />
            {running && <button type="button" onClick={onStop} className={btn.secondary}>Stop</button>}
            {progress.phase === 'stopped' && progress.queued > 0 && <button type="button" onClick={onResume} className={btn.primary}>Continue</button>}
            <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu" className={btn.secondary} disabled={!rows.length}>Export
              <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="#14215C" strokeWidth="2" /></svg>
            </button>
            {menu && (
              <div role="menu" className="absolute z-20 right-0 top-[52px] min-w-[220px] p-1.5 bg-white border border-line-strong rounded-[10px] shadow-[0_16px_32px_-12px_rgba(11,20,64,0.35)] flex flex-col">
                {([['health', 'Site health score (CSV)'], ['urls', 'URLs (CSV)'], ['links', 'All links (CSV)'], ['duplicates', 'Duplicate content (CSV)'], ['duplicates-json', 'Duplicate content (JSON)'], ['graphml', 'Link graph (GraphML)'], ['findings', 'Issues (CSV)'], ['hreflang', 'Hreflang (CSV)'], ['extraction', 'Extracted data (CSV)'], ['resources', 'Files (CSV)'], ['json', 'Everything (JSON)']] as [CrawlExport, string][])
                  .filter(([k]) => (k !== 'extraction' || rules.length) && (k !== 'health' || score) && (!k.startsWith('duplicates') || dup)).map(([k, l]) => (
                    <button key={k} role="menuitem" type="button" onClick={() => { setMenu(false); onExport(k); }} className="min-h-[44px] px-3 text-left bg-transparent border-0 rounded-md text-ink font-medium text-[15px] hover:bg-[#E3E8F5] cursor-pointer">{l}</button>
                  ))}
              </div>
            )}
          </div>
        </div>
        {running && <div className="max-w-[1360px] mx-auto mt-3 h-1.5 bg-line-row rounded-full overflow-hidden" aria-hidden><div className="h-full bg-ink transition-all" style={{ width: `${Math.min(100, pct)}%` }} /></div>}
      </header>

      <div className="max-w-[1360px] mx-auto px-[clamp(16px,2.6vw,40px)] pt-6 pb-14 flex flex-col gap-6 min-[901px]:flex-row min-[901px]:gap-10 min-[901px]:items-start">
        <ReportNav groups={nav} active={active} onPick={pick} onActive={setActive} />
        <main className="flex-1 min-w-0 flex flex-col gap-10">
          <section id="overview" className="scroll-mt-4 bg-ink text-white rounded-[14px] p-[clamp(20px,2.8vw,36px)]">
            <h1 className="m-0 font-display font-bold text-[clamp(22px,2.4vw,28px)] leading-tight [overflow-wrap:anywhere]" style={{ fontStretch: '112%' }}>{host}</h1>
            <p className="mt-1 mb-0 text-[15px] text-hero-soft">Site crawl · {settings.mode === 'spider' ? 'following links' : settings.mode === 'sitemap' ? 'sitemap only' : 'URL list'} · {settings.fetch.render === 'js' ? 'JavaScript rendered' : 'HTML'}</p>
            <div className="mt-7 flex flex-wrap gap-x-14 gap-y-8 items-end">
              <div className="flex-none">
                <div className="font-display font-bold leading-[0.8] tracking-[-0.03em] text-[clamp(72px,8vw,112px)] tabular-nums" style={{ fontStretch: '120%' }}>{rows.length}</div>
                <div className="mt-5 font-semibold text-[18px]">URLs found</div>
              </div>
              <div className="flex-[1_1_420px] min-w-0">
                <div className="font-semibold text-[18px]">{indexable} indexable, {errors} with errors, {fixCount} problems to fix</div>
                <div role="img" aria-label={ticks.map(([, n, l]) => `${n} ${l}`).join(', ')} className="mt-3.5 px-1.5 flex gap-[2px] h-[52px]">
                  {ticks.flatMap(([c, n]) => Array.from({ length: Math.round((n / tickTotal) * 60) }, () => c)).map((c, i) => <span key={i} className="flex-1 min-w-0 skew-tick" style={{ background: c }} />)}
                </div>
                <ul className="mt-3.5 p-0 list-none flex flex-wrap gap-x-5 gap-y-1.5 text-[15px]">
                  {ticks.map(([c, n, l]) => <li key={l} className="flex items-center gap-2"><span aria-hidden className="w-2 h-4 skew-tick" style={{ background: c }} />{n} {l}</li>)}
                </ul>
              </div>
            </div>
            <p className="mt-7 mb-0 pt-4 border-t border-hero-rule text-[15px] text-hero-soft">
              {analysis ? `${analysis.internal.orphans.length} orphan pages · ${dup ? pairCountAt(dup, dupThreshold) : '…'} near- or exact-duplicate pairs · ${analysis.duplicates.titles.length} duplicate titles · ${resources.length} files checked` : 'The analysis appears as soon as the first pages are in.'}
            </p>
          </section>

          {score && <SiteHealthScore score={score} rows={rows} findings={findings} current={historic} onOpenFinding={openFinding} onPick={pick} onExport={() => onExport('health')} />}
          {score && <CategoryScores score={score} onOpenFinding={openFinding} />}
          {score && <PriorityIssues score={score} onOpenFinding={openFinding} />}
          {analysis && <Findings findings={findings} focus={focus} />}
          {hreflang && <section id="hreflang" className="scroll-mt-4">
            <H2>Site-wide hreflang validation</H2>
            <p>{hreflang.pages} source URLs · {hreflang.declarations} declarations · {hreflang.verified} reciprocal targets observed · {hreflang.unverified} unverified declarations.</p>
            <p className="text-ink-muted">HTML, HTTP Link headers and loaded XML sitemaps. External, blocked and uncrawled targets are not requested beyond the selected crawl scope. See Issues found for exact source and target URLs, language codes and errors.</p>
            <button type="button" className="underline" onClick={() => onExport('hreflang')}>Export all declarations and findings (CSV)</button>
            {!running && <ExternalHreflang hreflang={hreflang} isInternal={isInternal} />}
          </section>}
          {analysis && <CrawlHistory runId={runId} current={historic} onOpenFinding={openFinding} save={<SaveToProject historic={historic} snapshotOf={snapshotOf} score={score} startUrl={info?.start || settings.startUrl} coverage={coverage ? { state: coverage.state, counts: coverage.counts, skippedTotal: coverage.skippedTotal } : null} />} />}
          <UrlTable rows={rows} records={records} extraction={extraction} rules={rules} onAudit={onAudit} />
          {rows.length > 0 && <FileTypes records={records} rows={rows} resources={resources} />}
          {coverage && <CrawlCoverage c={coverage} onRetry={onRetryFailed} busy={running} />}
          {analysis && <Indexability a={analysis} />}
          {analysis && <SearchVisibility host={(() => { try { return new URL(info?.start || settings.startUrl).host; } catch { return 'site'; } })()} rows={rows} onExport={() => onExport('visibility')} />}
          {rows.length > 0 && <StructureTree records={records} rows={rows} />}
          {analysis && <Linking a={analysis} rows={rows} />}
          {analysis && <LinkGraph a={analysis} onDownload={() => onExport('graphml')} />}
          {analysis && <LinkExplorer records={records} rows={rows} keyOf={keyOf} isInternal={isInternal} />}
          {analysis && <Anchors a={analysis} />}
          {analysis && <SampledChecks m={measurements ?? emptyMeasurements()} measuring={measuring ?? null} error={measureError ?? null} onMeasure={(k) => onMeasure?.(k)} onStop={() => onStopMeasure?.()} onOpenFinding={openFinding} findings={findings} disabled={running || !onMeasure} />}
          {analysis && <Segments records={records} rows={rows} findings={findings} onExportSitemap={() => onExport('sitemap')} />}
          {analysis && <StructuredData records={records} rows={rows} onOpenFinding={openFinding} />}
          {analysis && <CanonicalClusters records={records} rows={rows} keyOf={keyOf} />}
          {analysis && <Redirects records={records} rows={rows} onOpenFinding={openFinding} />}
          {analysis && <MetaHealth records={records} rows={rows} />}
          {analysis && <DuplicateContent dup={dup} busy={dupBusy} error={dupError} threshold={dupThreshold} onThreshold={onDupThreshold} records={records} rows={rows} complete={complete} onExport={onExport} />}
          {analysis && <Duplicates a={analysis} findings={findings} />}
          {content ? <>
            <ContentQuality c={content.content} />
            <Topics c={content.content} l={content.linking} />
            <LinkDistribution l={content.linking} />
            <TrustSignals trust={content.trust} records={records} rows={rows} startUrl={info?.start || settings.startUrl} />
            <AiReadiness r={content.readiness} access={measurements?.aiAccess?.at(-1) ?? null} onCheck={() => onCheckAi?.()} checking={!!aiChecking} error={aiError ?? null} disabled={running || !onCheckAi} />
          </> : analysis && <section id="content-quality" className="scroll-mt-4"><H2>Content and AI</H2><p className="text-ink-muted">Topics, link opportunities, trust signals and AI search readiness are analysed when the crawl ends or is stopped.</p></section>}
          <Extraction rules={rules} extraction={extraction} rows={rows} />
          {resources.length > 0 && <Resources resources={resources} />}
          <SettingsUsed s={settings} info={info} />
          <ReportCta />
          <VersionLine />
        </main>
      </div>
    </div>
  );
}
