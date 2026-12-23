'use client';
// Site crawl report sections: indexability (soft 404s, conflicting signals),
// the link graph by site section, every link, and anchor texts.
import React, { useMemo, useState } from 'react';
import type { CrawlRecord } from '@/lib/crawl/engine';
import type { SiteAnalysis, UrlRow, ConflictKind } from '@/lib/crawl/analyze';
import { isGenericAnchor } from '@/lib/crawl/analyze';
import { PROBE_LABEL, type ProbeClass } from '@/lib/crawl/soft404';
import { ENGINE_LABEL, ENGINE_STATUS_LABEL, type EngineStatus } from '@/lib/crawl/engineStatus';
import type { LinkPosition } from '@/lib/crawl/types';
import { btn, H2 } from '../shell/Brand';
import { card, Url, Paged } from './ui';

const chip = (on: boolean) => `min-h-[44px] px-3 rounded-lg border text-[14px] font-medium cursor-pointer ${on ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'}`;

/* ---------------------------------------------------------------- indexability */

const PROBE_TEXT: Record<ProbeClass | 'untested', [string, 'good' | 'bad' | 'muted']> = {
  correct: ['URLs that cannot exist answer 404 or 410 in every folder tested, as they should.', 'good'],
  'soft-404': ['URLs that cannot exist answer 200 OK: every missing page looks like a real page to search engines (probable soft 404s).', 'bad'],
  'redirect-home': ['URLs that cannot exist redirect to the home page. Google treats that as a soft 404.', 'bad'],
  redirect: ['URLs that cannot exist redirect to an unrelated page that answers 200. Missing pages should answer 404 or 410.', 'bad'],
  inconclusive: ['The missing-page test was inconclusive: the server blocked, limited or failed the requests (see below). This is not a pass.', 'muted'],
  untested: ['Missing-page handling was not tested.', 'muted'],
};
const CLS_TONE: Record<ProbeClass, string> = { correct: 'text-good', 'soft-404': 'text-bad font-semibold', 'redirect-home': 'text-bad font-semibold', redirect: 'text-bad font-semibold', inconclusive: 'text-[#6B4300]' };
const KIND_LABEL: Record<ConflictKind, string> = { robots: 'Robots directives', canonical: 'Canonical', sitemap: 'Sitemap', refresh: 'Meta refresh' };

export function Indexability({ a }: { a: SiteAnalysis }) {
  const ix = a.indexability;
  const [kind, setKind] = useState<ConflictKind | 'all'>('all');
  const max = Math.max(1, ...ix.breakdown.map((b) => b.count));
  const kinds = (Object.keys(KIND_LABEL) as ConflictKind[]).filter((k) => ix.conflicts.some((c) => c.kind === k));
  const shown = ix.conflicts.filter((c) => kind === 'all' || c.kind === kind);
  const mp = ix.missingPages;
  const probe = PROBE_TEXT[mp.verdict];
  return (
    <section id="indexability" className="scroll-mt-4">
      <H2>Indexability</H2>
      <p className="mt-1 mb-0 text-ink-muted">What search engines may index, pages that look like errors although they answer 200 (soft 404s), and indexing signals that contradict each other. Whether Google actually indexed a page needs Search Console data, which this crawl does not have.</p>
      <div className="mt-5 grid gap-6 grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))]">
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-3 text-[17px]">Indexability of all URLs</h3>
          <div role="img" aria-label={ix.breakdown.map((b) => `${b.label}: ${b.count}`).join(', ')} className="flex flex-col gap-2">
            {ix.breakdown.map((b) => (
              <div key={b.label} className="grid grid-cols-[minmax(0,1fr)_110px_40px] items-center gap-3 text-[14px]">
                <span>{b.label}</span>
                <span className="h-4 bg-line-row rounded-sm overflow-hidden"><span className="block h-full skew-tick origin-left" style={{ width: `${(b.count / max) * 100}%`, background: b.label === 'Indexable' ? '#22650A' : /error|soft 404/i.test(b.label) ? '#FF6B45' : '#6373BD' }} /></span>
                <span className="text-right font-semibold tabular-nums">{b.count}</span>
              </div>
            ))}
          </div>
        </div>
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-3 text-[17px]">Missing pages and soft 404s</h3>
          {probe && <p className={`mt-0 mb-2 ${probe[1] === 'good' ? 'text-good' : probe[1] === 'bad' ? 'text-bad font-semibold' : 'text-ink-muted'}`}>{probe[0]}</p>}
          {mp.probes.length > 0 && (
            <ul className="mt-0 mb-3 pl-0 list-none flex flex-col gap-2 text-[14px]">
              {mp.probes.map((p) => (
                <li key={p.url} className="border-l-2 border-line pl-2">
                  <span className="font-semibold">{p.base}</span> · <span className={CLS_TONE[p.cls]}>{PROBE_LABEL[p.cls]}</span>
                  <span className="block text-ink-muted [overflow-wrap:anywhere]">{p.detail}. Chain: {p.chain.join(' → ')}</span>
                </li>
              ))}
            </ul>
          )}
          {mp.skippedByRobots.length > 0 && <p className="mt-0 mb-2 text-[14px] text-ink-muted">Not tested because robots.txt disallows them: {mp.skippedByRobots.join(', ')}</p>}
          {mp.error && <p className="mt-0 mb-2 text-[14px] text-bad">The missing-page test failed: {mp.error}</p>}
          <ul className="m-0 pl-5 text-[15px] flex flex-col gap-1">
            <li><a href="#finding-soft-404">{ix.soft404.filter((x) => x.level === 'probable').length} probable and {ix.soft404.filter((x) => x.level === 'suspected').length} suspected soft 404 pages</a></li>
            <li><a href="#finding-redirect-to-home">{ix.toHome.length} URL{ix.toHome.length === 1 ? '' : 's'} redirecting to the home page</a></li>
          </ul>
          <p className="mt-2 mb-0 text-[13px] text-ink-muted">Detected by this crawl from page signals. Only Search Console (Google) or Bing Webmaster Tools can confirm that a search engine classified a page as a soft 404.</p>
        </div>
      </div>
      <h3 className="mt-7 mb-2 text-[18px]">Google and Bing</h3>
      <p className="mt-0 mb-3 text-ink-muted max-w-[85ch]">Technical indexability per search engine: robots.txt for Googlebot and bingbot, the robots meta tags and X-Robots-Tag values each engine reads (robots plus googlebot; robots plus bingbot and msnbot), status, redirects, canonical and soft 404 signals. Technically indexable means nothing stops the engine; it does not mean the URL is in its index. Check that with the search visibility tools below, Search Console or Bing Webmaster Tools.</p>
      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th scope="col">Status</th>{ix.engines.map((e) => <th key={e.engine} scope="col" className="text-right">{ENGINE_LABEL[e.engine]}</th>)}</tr></thead>
            <tbody>{(Object.keys(ENGINE_STATUS_LABEL) as EngineStatus[]).map((s) => (
              <tr key={s}><td>{ENGINE_STATUS_LABEL[s]}</td>{ix.engines.map((e) => <td key={e.engine} className="text-right tabular-nums">{e.counts[s]}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
      </div>
      {ix.engineDifferences.length > 0 && <p className="mt-2 mb-0"><a href="#finding-engine-differences">{ix.engineDifferences.length} URL{ix.engineDifferences.length === 1 ? '' : 's'} with a different status for Google and Bing</a></p>}
      <h3 className="mt-7 mb-2 text-[18px]">Conflicting signals ({ix.conflicts.length})</h3>
      {ix.conflicts.length === 0 ? <p className="m-0 text-good">No conflicting robots, canonical, sitemap or refresh signals found.</p> : (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')} className={chip(kind === 'all')}>All {ix.conflicts.length}</button>
            {kinds.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={chip(kind === k)}>{KIND_LABEL[k]} {ix.conflicts.filter((c) => c.kind === k).length}</button>)}
          </div>
          <div className={`mt-3 ${card} overflow-hidden`}>
            <div className="overflow-x-auto">
              <Paged items={shown} size={50} render={(slice) => (
                <table className="data-table">
                  <thead><tr><th scope="col">URL</th><th scope="col">Type</th><th scope="col">Conflict</th></tr></thead>
                  <tbody>{slice.map((c, i) => <tr key={i}><td className="max-w-[420px]"><Url u={c.url} /></td><td className="whitespace-nowrap">{KIND_LABEL[c.kind]}</td><td className="[overflow-wrap:anywhere]">{c.detail}</td></tr>)}</tbody>
                </table>
              )} />
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- link graph by section */

export function LinkGraph({ a, onDownload }: { a: SiteAnalysis; onDownload: () => void }) {
  const secs = a.graph.sections.slice(0, 12);
  const names = secs.map((s) => s.section);
  const cell = new Map(a.graph.matrix.map((m) => [`${m.from}\u0000${m.to}`, m.links]));
  const max = Math.max(1, ...a.graph.matrix.filter((m) => names.includes(m.from) && names.includes(m.to)).map((m) => m.links));
  return (
    <section id="linkgraph" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <H2>Link graph</H2>
          <p className="mt-1 mb-0 text-ink-muted">How the site’s sections link to each other (followed links). A section that gets few links from other sections depends on menus alone.{a.graph.sections.length > 12 ? ` The matrix shows the 12 largest of ${a.graph.sections.length} sections; the GraphML download has every page and link.` : ''}</p>
        </div>
        <button type="button" onClick={onDownload} className={btn.secondary}>Download the graph (GraphML for Gephi)</button>
      </div>
      <div className={`mt-4 ${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead><tr><th scope="col">Section</th><th scope="col" className="text-right">Pages</th><th scope="col" className="text-right">Indexable</th><th scope="col" className="text-right">Average depth</th><th scope="col" className="text-right">Links from other sections</th></tr></thead>
            <tbody>{a.graph.sections.map((s) => (
              <tr key={s.section}><td className="font-mono text-[13px]">{s.section}</td><td className="text-right tabular-nums">{s.pages}</td><td className="text-right tabular-nums">{s.indexable}</td><td className={`text-right tabular-nums ${s.avgDepth !== null && s.avgDepth > 3 ? 'text-bad font-semibold' : ''}`}>{s.avgDepth ?? '—'}</td><td className={`text-right tabular-nums ${s.inlinksFromOtherSections === 0 && s.section !== '/' ? 'text-bad font-semibold' : ''}`}>{s.inlinksFromOtherSections}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
      {names.length > 1 && (
        <div className={`mt-4 ${card} overflow-hidden`}>
          <div className="px-4 pt-4 text-[14px] text-ink-muted">Links from the section in the row to the section in the column. Darker means more links.</div>
          <div className="overflow-x-auto p-4">
            <table className="border-collapse text-[13px]">
              <thead><tr><th scope="col" className="p-1.5 text-left font-semibold">From ↓ / to →</th>{names.map((n) => <th key={n} scope="col" className="p-1.5 font-mono font-normal align-bottom [writing-mode:vertical-rl] rotate-180 max-h-[160px] text-left">{n}</th>)}</tr></thead>
              <tbody>{names.map((from) => (
                <tr key={from}><th scope="row" className="p-1.5 text-left font-mono font-normal whitespace-nowrap">{from}</th>
                  {names.map((to) => { const n = cell.get(`${from}\u0000${to}`) ?? 0; const t = n ? 0.12 + 0.88 * Math.sqrt(n / max) : 0; return (
                    <td key={to} title={`${from} → ${to}: ${n} links`} className="w-11 h-9 text-center tabular-nums border border-white" style={{ background: n ? `rgba(20,33,92,${t})` : '#F3F5FA', color: t > 0.5 ? '#fff' : '#14215C' }}>{n || ''}</td>
                  ); })}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- every link */

type Edge = { from: string; to: string; anchor: string; follow: boolean; rel: string; position: LinkPosition; internal: boolean; target: string };
type Scope = 'internal' | 'external';
type TargetFilter = 'all' | 'ok' | 'redirect' | 'broken' | 'noindex';

export function LinkExplorer({ records, rows, keyOf, isInternal }: { records: Map<string, CrawlRecord>; rows: UrlRow[]; keyOf: (u: string) => string | null; isInternal: (u: string) => boolean }) {
  const [scope, setScope] = useState<Scope>('internal');
  const [follow, setFollow] = useState<'all' | 'follow' | 'nofollow'>('all');
  const [pos, setPos] = useState<'all' | LinkPosition>('all');
  const [target, setTarget] = useState<TargetFilter>('all');
  const [q, setQ] = useState('');
  const edges = useMemo(() => {
    const rowOf = new Map(rows.map((r) => [r.url, r]));
    const out: (Edge & { cls: TargetFilter })[] = [];
    for (const rec of records.values()) {
      for (const l of rec.links) {
        const internal = isInternal(l.url);
        const k = internal ? keyOf(l.url) : null;
        const row = k ? rowOf.get(k) : undefined;
        const cls: TargetFilter = !row ? 'all' : row.status >= 300 && row.status < 400 ? 'redirect' : row.status >= 400 || (!row.status && row.reason === 'No response') ? 'broken' : !row.indexable ? 'noindex' : 'ok';
        out.push({ from: rec.key, to: l.url, anchor: l.anchor, follow: l.follow, rel: l.rel, position: l.position, internal, target: row ? row.statusLabel + (row.reason && !row.reason.startsWith('HTTP') && row.reason !== 'Redirect' ? ` · ${row.reason}` : '') : internal ? 'Not crawled' : 'External', cls });
      }
    }
    return out;
  }, [records, rows, keyOf, isInternal]);
  const needle = q.trim().toLowerCase();
  const shown = edges.filter((e) => (scope === 'internal' ? e.internal : !e.internal)
    && (follow === 'all' || (follow === 'follow' ? e.follow : !e.follow))
    && (pos === 'all' || e.position === pos)
    && (target === 'all' || e.cls === target)
    && (!needle || e.anchor.toLowerCase().includes(needle) || e.to.toLowerCase().includes(needle) || e.from.toLowerCase().includes(needle)));
  const count = (f: (e: Edge & { cls: TargetFilter }) => boolean) => edges.filter((e) => (scope === 'internal' ? e.internal : !e.internal) && f(e)).length;
  return (
    <section id="links" className="scroll-mt-4">
      <H2>All links</H2>
      <p className="mt-1 mb-0 text-ink-muted">Every link the crawl found ({edges.length.toLocaleString('en')}), with its anchor text, rel attribute, place on the page and what the target answers.</p>
      <div className="mt-4 flex flex-wrap gap-2 items-center">
        <input aria-label="Search links by URL or anchor text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search URL or anchor text" className="flex-[1_1_220px] min-w-0 h-11 px-3 border-[1.5px] border-line-field rounded-lg" />
        {(['internal', 'external'] as Scope[]).map((s) => <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)} className={chip(scope === s)}>{s === 'internal' ? 'Internal' : 'External'} {edges.filter((e) => e.internal === (s === 'internal')).length}</button>)}
      </div>
      <div className="mt-2 flex flex-wrap gap-2 items-center text-[14px]">
        <label className="flex items-center gap-2">Follow
          <select value={follow} onChange={(e) => setFollow(e.target.value as typeof follow)} className="h-11 px-2 border-[1.5px] border-line-field rounded-lg bg-white">
            <option value="all">All</option><option value="follow">Followed ({count((e) => e.follow)})</option><option value="nofollow">nofollow, ugc, sponsored ({count((e) => !e.follow)})</option>
          </select>
        </label>
        <label className="flex items-center gap-2">Place
          <select value={pos} onChange={(e) => setPos(e.target.value as typeof pos)} className="h-11 px-2 border-[1.5px] border-line-field rounded-lg bg-white">
            <option value="all">Anywhere</option>{(['content', 'nav', 'header', 'footer', 'aside'] as LinkPosition[]).map((p) => <option key={p} value={p}>{p === 'nav' ? 'Navigation' : p === 'aside' ? 'Sidebar' : p[0].toUpperCase() + p.slice(1)} ({count((e) => e.position === p)})</option>)}
          </select>
        </label>
        {scope === 'internal' && (
          <label className="flex items-center gap-2">Target
            <select value={target} onChange={(e) => setTarget(e.target.value as TargetFilter)} className="h-11 px-2 border-[1.5px] border-line-field rounded-lg bg-white">
              <option value="all">Any</option><option value="ok">Indexable ({count((e) => e.cls === 'ok')})</option><option value="redirect">Redirects ({count((e) => e.cls === 'redirect')})</option><option value="broken">Broken ({count((e) => e.cls === 'broken')})</option><option value="noindex">Not indexable ({count((e) => e.cls === 'noindex')})</option>
            </select>
          </label>
        )}
        <span className="ml-auto text-ink-muted">{shown.length.toLocaleString('en')} shown</span>
      </div>
      <div className={`mt-3 ${card} overflow-hidden`}>
        <div className="max-h-[640px] overflow-auto">
          <Paged items={shown} render={(slice) => (
            <table className="data-table min-w-[900px]">
              <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Anchor text</th><th scope="col">rel</th><th scope="col">Place</th><th scope="col">Target answers</th></tr></thead>
              <tbody>{slice.map((e, i) => (
                <tr key={i}>
                  <td className="max-w-[260px]"><Url u={e.from} /></td>
                  <td className="max-w-[300px]"><Url u={e.to} full={!e.internal} /></td>
                  <td className={isGenericAnchor(e.anchor) ? 'text-bad' : ''}>{e.anchor || '(no anchor text)'}</td>
                  <td className="font-mono text-[13px]">{e.rel || '—'}</td>
                  <td>{e.position}</td>
                  <td className={e.cls === 'broken' ? 'text-bad font-semibold' : e.cls === 'redirect' ? 'text-[#6B4300]' : ''}>{e.target}</td>
                </tr>
              ))}</tbody>
            </table>
          )} />
          {shown.length === 0 && <p className="m-0 p-4 text-ink-muted">No links match.</p>}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- anchors */

export function Anchors({ a }: { a: SiteAnalysis }) {
  const [view, setView] = useState<'top' | 'shared'>('top');
  const list = view === 'top' ? a.anchors.top : a.anchors.shared;
  return (
    <section id="anchors" className="scroll-mt-4">
      <H2>Anchor texts</H2>
      <p className="mt-1 mb-0 text-ink-muted">Descriptive internal anchor texts (generic and empty ones are left out; see the issues for those). The same text pointing to different pages blurs which page should rank for it.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" aria-pressed={view === 'top'} onClick={() => setView('top')} className={chip(view === 'top')}>Most used {a.anchors.top.length}</button>
        <button type="button" aria-pressed={view === 'shared'} onClick={() => setView('shared')} className={chip(view === 'shared')}>Same text, different pages {a.anchors.shared.length}</button>
        <span className="self-center text-[14px] text-ink-muted ml-2">{a.anchors.onlyGeneric.length} indexable page{a.anchors.onlyGeneric.length === 1 ? '' : 's'} get only generic or empty anchors</span>
      </div>
      <div className={`mt-3 ${card} overflow-hidden`}>
        <div className="max-h-[560px] overflow-auto">
          <Paged items={list} size={50} render={(slice) => (
            <table className="data-table">
              <thead><tr><th scope="col">Anchor text</th><th scope="col" className="text-right">Links</th><th scope="col">Target pages</th></tr></thead>
              <tbody>{slice.map((x) => (
                <tr key={x.text + x.links}>
                  <td>{x.text}</td>
                  <td className="text-right tabular-nums">{x.links}</td>
                  <td>{x.targets.length === 1 ? <Url u={x.targets[0]} /> : <details><summary className="cursor-pointer">{x.targets.length} pages</summary><ul className="m-0 mt-1 pl-4">{x.targets.slice(0, 20).map((t) => <li key={t}><Url u={t} /></li>)}</ul></details>}</td>
                </tr>
              ))}</tbody>
            </table>
          )} />
          {list.length === 0 && <p className="m-0 p-4 text-ink-muted">None found.</p>}
        </div>
      </div>
    </section>
  );
}
