'use client';
// Duplicate content: every exact and near-duplicate match, with metrics,
// a similarity threshold, search, sorting, filters, a side-by-side view,
// clusters, shared template text and the pages that were not compared.
import React, { useMemo, useState } from 'react';
import type { CrawlRecord } from '@/lib/crawl/engine';
import type { UrlRow } from '@/lib/crawl/analyze';
import { clustersAt, comparePassages, pairCountAt, pairsAt, type ContentDuplicates, type DupPair, type SharedKind } from '@/lib/crawl/duplicates';
import { pairStatus, PAIR_STATUS_LABEL, type PairStatus } from '@/lib/crawl/dupExport';
import { btn, H2 } from '../shell/Brand';
import { card, Paged } from './ui';
import { safeHref } from '../constants';

const chip = (on: boolean) => `min-h-[44px] px-3 rounded-lg border text-[14px] font-medium cursor-pointer ${on ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'}`;
const pct = (n: number) => `${(n * 100).toFixed(n === 1 ? 0 : 1)}%`;

/** A full URL that opens in a new tab, with a copy button. */
export function FullUrl({ u }: { u: string }) {
  const [copied, setCopied] = useState(false);
  const href = safeHref(u);
  return (
    <span className="inline-flex items-start gap-1.5 max-w-full">
      {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-mono text-[13px] [overflow-wrap:anywhere]">{u}</a> : <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{u}</span>}
      <button type="button" aria-label={`Copy ${u}`} title="Copy URL" onClick={() => { void navigator.clipboard?.writeText(u).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }); }}
        className="flex-none min-w-[28px] h-[24px] px-1 rounded border border-line-button bg-white text-[12px] text-ink cursor-pointer">{copied ? '✓' : 'Copy'}</button>
    </span>
  );
}

type Tab = 'pairs' | 'clusters' | 'exact' | 'shared' | 'coverage';
type SortKey = 'similarity' | 'a' | 'b';
const SHARED_LABEL: Record<SharedKind, string> = { template: 'Template text', spec: 'Specification table', legal: 'Legal, booking or payment text', content: 'Copied main content' };

export function DuplicateContent({ dup, busy, error, threshold, onThreshold, records, rows, complete, onExport }: {
  dup: ContentDuplicates | null;
  busy: boolean;
  error: string | null;
  threshold: number;
  onThreshold: (t: number) => void;
  records: Map<string, CrawlRecord>;
  rows: UrlRow[];
  complete: boolean;
  onExport: (what: 'duplicates' | 'duplicates-json') => void;
}) {
  const [tab, setTab] = useState<Tab>('pairs');
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | 'near' | 'exact'>('all');
  const [status, setStatus] = useState<'all' | PairStatus>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'similarity', dir: -1 });
  const [open, setOpen] = useState<string | null>(null);
  const rowOf = useMemo(() => new Map(rows.map((r) => [r.url, r])), [rows]);

  const pairs = useMemo(() => (dup ? pairsAt(dup, threshold) : []), [dup, threshold]);
  const clusters = useMemo(() => (dup ? clustersAt(dup, threshold) : []), [dup, threshold]);
  const clusterOf = useMemo(() => { const m = new Map<string, number>(); for (const c of clusters) for (const u of c.urls) m.set(u, c.id); return m; }, [clusters]);
  const boiler = useMemo(() => new Set(dup?.boilerplate ?? []), [dup]);

  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => {
    const list = pairs.filter((p) => (kind === 'all' || p.kind === kind)
      && (status === 'all' || pairStatus(rowOf.get(p.a), rowOf.get(p.b)) === status)
      && (!needle || [p.a, p.b, rowOf.get(p.a)?.title ?? '', rowOf.get(p.b)?.title ?? ''].some((v) => v.toLowerCase().includes(needle))));
    const k = sort.key;
    return [...list].sort((x, y) => (k === 'similarity' ? (x.similarity - y.similarity) : x[k].localeCompare(y[k])) * sort.dir);
  }, [pairs, kind, status, needle, sort, rowOf]);

  const near = pairs.filter((p) => p.kind === 'near');
  const exactPages = dup ? dup.exactGroups.reduce((n, g) => n + g.urls.length, 0) : 0;
  const affected = new Set(pairs.flatMap((p) => [p.a, p.b]));
  const totalAtThreshold = dup ? pairCountAt(dup, threshold) : 0;
  const notCompared = dup ? Object.entries(dup.pages).filter(([, p]) => !p.compared) : [];

  const th = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'similarity' ? -1 : 1 }))} className="bg-transparent border-0 p-0 font-semibold text-ink cursor-pointer">{label}{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button>
    </th>
  );
  const side = (u: string) => { const r = rowOf.get(u); return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <FullUrl u={u} />
      <span className="text-[13px] text-ink-muted [overflow-wrap:anywhere]">{r?.title || '(no title)'} · {r?.wordCount ?? '?'} words · {r ? (r.indexable ? 'Indexable' : r.reason) : 'Not crawled'}{r?.canonicalised && r.canonical ? <> · canonical → {r.canonical}</> : null}{dup?.pages[u]?.exactOf ? ' · exact copy' : ''}</span>
    </div>
  ); };

  return (
    <section id="duplicate-content" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <H2>Duplicate content</H2>
          <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">Every page that answered 200 with HTML is compared on its main content. Text repeated verbatim on many pages of a section (theme text, booking or legal conditions, specification tables) is set aside first, so a shared template alone does not make pages duplicates. Similarity is the exact overlap of 5-word sequences (Jaccard). Near-duplicate content is not proof of keyword cannibalisation; that needs search-query data.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn.secondary} disabled={!dup} onClick={() => onExport('duplicates')}>All matches (CSV)</button>
          <button type="button" className={btn.secondary} disabled={!dup} onClick={() => onExport('duplicates-json')}>All matches (JSON)</button>
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-2" role="status" aria-live="polite">
        {busy && <p className="m-0 text-ink-muted">Comparing pages…</p>}
        {error && <p className="m-0 text-bad">The comparison failed: {error}</p>}
        {!complete && <p className="m-0 px-3 py-2 rounded-lg bg-[#FFF4D6] text-[#6B4300]">The crawl is not complete, so pages it has not reached are not compared yet. Counts can still grow.</p>}
        {dup?.notes.map((n) => <p key={n} className="m-0 px-3 py-2 rounded-lg bg-[#EEF2FB] text-ink-soft">{n}</p>)}
      </div>

      {dup && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label htmlFor="dup-threshold" className="font-semibold">Similarity threshold</label>
            <input id="dup-threshold" type="range" min={60} max={100} step={1} value={Math.round(threshold * 100)} onChange={(e) => onThreshold(Number(e.target.value) / 100)} className="w-[220px]" />
            <input aria-label="Similarity threshold in percent" type="number" min={60} max={100} value={Math.round(threshold * 100)} onChange={(e) => { const v = Math.min(100, Math.max(60, Number(e.target.value) || 85)); onThreshold(v / 100); }} className="w-[76px] h-11 px-2 border-[1.5px] border-line-field rounded-lg" />
            <span className="text-ink-muted">% · default 85%</span>
          </div>
          <dl className="mt-4 grid gap-3 grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
            {([
              ['Affected URLs', affected.size + dup.stats.urlsBeyondLimit.length],
              ['Near-duplicate pairs', near.length + (totalAtThreshold - pairs.length)],
              ['Duplicate clusters', clusters.length],
              ['Exact-duplicate pages', exactPages],
              ['Pages compared', `${dup.stats.compared} of ${dup.stats.pages}`],
            ] as [string, React.ReactNode][]).map(([k, v]) => (
              <div key={k} className={`${card} p-4`}><dt className="text-[14px] text-ink-muted">{k}</dt><dd className="m-0 mt-1 text-[24px] font-bold tabular-nums">{v}</dd></div>
            ))}
          </dl>

          <div role="tablist" aria-label="Duplicate content views" className="mt-5 flex flex-wrap gap-2">
            {([['pairs', `Matching pairs ${pairs.length}`], ['clusters', `Clusters ${clusters.length}`], ['exact', `Exact duplicates ${dup.exactGroups.length}`], ['shared', `Shared text ${dup.shared.length}`], ['coverage', `Not compared ${notCompared.length}`]] as [Tab, string][]).map(([k, l]) => (
              <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={chip(tab === k)}>{l}</button>
            ))}
          </div>

          {tab === 'pairs' && (
            <>
              <div className="mt-3 flex flex-wrap gap-2 items-center text-[14px]">
                <input aria-label="Search pairs by URL or title" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search URL or title" className="flex-[1_1_220px] min-w-0 h-11 px-3 border-[1.5px] border-line-field rounded-lg" />
                <label className="flex items-center gap-2">Match
                  <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="h-11 px-2 border-[1.5px] border-line-field rounded-lg bg-white"><option value="all">All</option><option value="near">Near duplicates</option><option value="exact">Exact duplicates</option></select>
                </label>
                <label className="flex items-center gap-2">Status
                  <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-11 px-2 border-[1.5px] border-line-field rounded-lg bg-white"><option value="all">All</option>{(Object.keys(PAIR_STATUS_LABEL) as PairStatus[]).map((s) => <option key={s} value={s}>{PAIR_STATUS_LABEL[s]}</option>)}</select>
                </label>
                <span className="ml-auto text-ink-muted">{shown.length.toLocaleString('en')} shown</span>
              </div>
              {totalAtThreshold > pairs.length && <p className="mt-2 mb-0 text-[14px] text-ink-muted">{(totalAtThreshold - pairs.length).toLocaleString('en')} more pairs are beyond the storage limit of {dup.limits.maxPairs.toLocaleString('en')}: they are counted, their pages are in the clusters, and they are listed under Not compared → beyond the limit.</p>}
              <div className={`mt-3 ${card} overflow-hidden`}>
                <div className="overflow-x-auto">
                  <Paged items={shown} size={50} render={(slice) => (
                    <table className="data-table min-w-[900px]">
                      <thead><tr>{th('similarity', 'Similarity')}{th('a', 'Page A')}{th('b', 'Page B')}<th scope="col">Cluster</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Compare</span></th></tr></thead>
                      <tbody>{slice.map((p) => { const id = `${p.a}\u0000${p.b}`; const isOpen = open === id; return (
                        <React.Fragment key={id}>
                          <tr>
                            <td className="whitespace-nowrap font-semibold tabular-nums">{pct(p.similarity)}<span className="block text-[12px] font-normal text-ink-muted">{p.kind === 'exact' ? 'exact copy' : p.method === 'estimate' ? 'estimated' : 'verified'}</span></td>
                            <td className="max-w-[360px]">{side(p.a)}</td>
                            <td className="max-w-[360px]">{side(p.b)}</td>
                            <td className="tabular-nums">{clusterOf.get(p.a) ?? ''}</td>
                            <td className="text-[13px]">{PAIR_STATUS_LABEL[pairStatus(rowOf.get(p.a), rowOf.get(p.b))]}</td>
                            <td><button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)} className={btn.secondary}>{isOpen ? 'Close' : 'Compare'}</button></td>
                          </tr>
                          {isOpen && <tr><td colSpan={6} className="bg-[#F7F9FD]"><SideBySide pair={p} records={records} boiler={boiler} /></td></tr>}
                        </React.Fragment>
                      ); })}</tbody>
                    </table>
                  )} />
                  {shown.length === 0 && <p className="m-0 p-4 text-ink-muted">{pairs.length ? 'No pairs match the filters.' : `No pages are ${Math.round(threshold * 100)}% similar or more.`}</p>}
                </div>
              </div>
            </>
          )}

          {tab === 'clusters' && (
            <div className={`mt-3 ${card} overflow-hidden`}>
              <Paged items={clusters} size={25} render={(slice) => (
                <ul className="m-0 p-0 list-none">{slice.map((c) => (
                  <li key={c.id} className="border-b border-line-row last:border-0">
                    <details>
                      <summary className="px-4 py-3 cursor-pointer"><span className="font-semibold">Cluster {c.id}</span> · {c.urls.length} pages · {c.pairs.toLocaleString('en')} pairs · {pct(c.minSimilarity)}–{pct(c.maxSimilarity)} similar{c.exact.length ? ` · ${c.exact.length} group${c.exact.length === 1 ? '' : 's'} of exact copies` : ''}</summary>
                      <ul className="m-0 px-4 pb-3 flex flex-col gap-2 list-none">{c.urls.map((u) => <li key={u}>{side(u)}{c.exact.some((g) => g.includes(u)) ? <span className="ml-1 text-[12px] px-1.5 py-0.5 rounded bg-[#FFE0D6] text-[#8F2508]">exact copy group {c.exact.findIndex((g) => g.includes(u)) + 1}</span> : null}</li>)}</ul>
                    </details>
                  </li>
                ))}</ul>
              )} />
              {clusters.length === 0 && <p className="m-0 p-4 text-ink-muted">No clusters at this threshold.</p>}
            </div>
          )}

          {tab === 'exact' && (
            <div className={`mt-3 ${card} overflow-hidden`}>
              <Paged items={dup.exactGroups} size={25} render={(slice) => (
                <ul className="m-0 p-0 list-none">{slice.map((g, i) => (
                  <li key={g.urls[0]} className="px-4 py-3 border-b border-line-row last:border-0">
                    <div className="font-semibold mb-1">Group {dup.exactGroups.indexOf(g) + 1 || i + 1}: {g.urls.length} pages with the same main content</div>
                    <ul className="m-0 pl-0 list-none flex flex-col gap-2">{g.urls.map((u) => <li key={u}>{side(u)}</li>)}</ul>
                  </li>
                ))}</ul>
              )} />
              {dup.exactGroups.length === 0 && <p className="m-0 p-4 text-ink-muted">No exact duplicates.</p>}
            </div>
          )}

          {tab === 'shared' && (
            <div className={`mt-3 ${card} overflow-hidden`}>
              <p className="m-0 px-4 pt-3 text-[14px] text-ink-muted">Paragraphs found word for word on several pages. Template, legal and specification text is set aside before pages are compared; copied main content is counted.</p>
              <Paged items={dup.shared} size={50} render={(slice) => (
                <table className="data-table">
                  <thead><tr><th scope="col">Text</th><th scope="col">Kind</th><th scope="col" className="text-right">Pages</th></tr></thead>
                  <tbody>{slice.map((x) => (
                    <tr key={x.key}>
                      <td className="max-w-[560px]">{x.text}<details className="mt-1"><summary className="cursor-pointer text-[13px]">Pages</summary><ul className="m-0 mt-1 pl-0 list-none flex flex-col gap-1">{x.urls.map((u) => <li key={u}><FullUrl u={u} /></li>)}</ul></details></td>
                      <td className={x.kind === 'content' ? 'text-bad font-semibold' : ''}>{SHARED_LABEL[x.kind]}</td>
                      <td className="text-right tabular-nums">{x.urls.length}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )} />
            </div>
          )}

          {tab === 'coverage' && (
            <div className={`mt-3 ${card} overflow-hidden`}>
              <p className="m-0 px-4 pt-3 text-[14px] text-ink-muted">Pages considered but not compared for near duplicates, and why. Exact duplicates are still found for them. Pages that answered with errors, redirects or non-HTML are not considered.</p>
              <Paged items={[...notCompared.map(([u, p]) => [u, p.reason ?? ''] as [string, string]), ...dup.stats.urlsBeyondLimit.map((u) => [u, `In pairs beyond the storage limit of ${dup.limits.maxPairs.toLocaleString('en')} pairs`] as [string, string])]} size={50} render={(slice) => (
                <table className="data-table"><thead><tr><th scope="col">URL</th><th scope="col">Reason</th></tr></thead>
                  <tbody>{slice.map(([u, why]) => <tr key={u}><td><FullUrl u={u} /></td><td>{why}</td></tr>)}</tbody></table>
              )} />
              {notCompared.length === 0 && dup.stats.urlsBeyondLimit.length === 0 && <p className="m-0 p-4 text-good">Every page considered was compared.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function SideBySide({ pair, records, boiler }: { pair: DupPair; records: Map<string, CrawlRecord>; boiler: Set<string> }) {
  const a = records.get(pair.a)?.passages ?? [];
  const b = records.get(pair.b)?.passages ?? [];
  const rows = useMemo(() => comparePassages(a, b, boiler), [a, b, boiler]);
  const [showTemplate, setShowTemplate] = useState(false);
  const visible = rows.filter((r) => showTemplate || r.status !== 'template');
  const tone: Record<string, string> = { same: 'bg-[#FFE7DF]', similar: 'bg-[#FFF4D6]', 'only-a': '', 'only-b': '', template: 'opacity-60' };
  const label: Record<string, string> = { same: 'Identical', similar: 'Similar', 'only-a': 'Only on A', 'only-b': 'Only on B', template: 'Template text' };
  if (!a.length && !b.length) return <p className="m-0 text-ink-muted">The page text is not available for this pair.</p>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 mb-2 text-[14px]">
        <span><span className="inline-block w-3 h-3 align-middle bg-[#FFE7DF] border border-line mr-1" />identical passage</span>
        <span><span className="inline-block w-3 h-3 align-middle bg-[#FFF4D6] border border-line mr-1" />similar passage</span>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={showTemplate} onChange={(e) => setShowTemplate(e.target.checked)} /> Show template text ({rows.filter((r) => r.status === 'template').length})</label>
      </div>
      <div className="max-h-[480px] overflow-auto border border-line rounded-lg bg-white">
        <table className="data-table">
          <thead><tr><th scope="col" className="w-[110px]">Match</th><th scope="col">Page A</th><th scope="col">Page B</th></tr></thead>
          <tbody>{visible.map((r, i) => (
            <tr key={i} className={tone[r.status]}>
              <td className="text-[13px] whitespace-nowrap">{label[r.status]}{r.status === 'similar' && r.similarity ? ` ${Math.round(r.similarity * 100)}%` : ''}</td>
              <td className="text-[14px] align-top">{r.a ?? ''}</td>
              <td className="text-[14px] align-top">{r.b ?? ''}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
