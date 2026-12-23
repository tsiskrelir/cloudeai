'use client';
// Crawl report sections: file types found, the folder tree of crawled URLs,
// and title and meta description health.
import React, { useMemo, useRef, useState } from 'react';
import type { CrawlRecord } from '@/lib/crawl/engine';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { ResourceCheck, ResourceKind } from '@/lib/crawl/types';
import { fileTypeCounts, siteTree, treeDepth, metaOverview, META_LIMITS, META_PROBLEM_LABEL, type TreeNode, type MetaProblem, type MetaRow } from '@/lib/crawl/overview';
import { btn, H2 } from '../shell/Brand';
import { card, kb, Url, Paged } from './ui';
import { toCsv } from '../utils';

type Res = ResourceCheck & { kind: ResourceKind; from: string[] };

/* Chart roles: one series hue for magnitude, fixed status steps for page state. */
const SERIES = '#257de0';
const STATE = { ok: '#0aac23', noindex: '#8C93AD', redirects: '#fbb315', errors: '#dc3c3d' } as const;
const STATE_LABEL = { ok: 'Indexable (200)', noindex: 'noindex', redirects: 'Redirect', errors: 'Error or no answer' } as const;
const STATE_ICON = { ok: '✓', noindex: '⊘', redirects: '↪', errors: '✕' } as const;
type State = keyof typeof STATE;
const STATES: State[] = ['ok', 'noindex', 'redirects', 'errors'];

/* ---------------------------------------------------------------- tooltip */

interface Tip { x: number; y: number; value: string; label: string; detail?: string }
function useTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (e: React.PointerEvent | React.FocusEvent, t: Omit<Tip, 'x' | 'y'>) => {
    const host = box.current?.getBoundingClientRect();
    const el = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (!host) return;
    const x = 'clientX' in e ? e.clientX - host.left : el.left - host.left + el.width / 2;
    setTip({ ...t, x: Math.max(8, Math.min(x, host.width - 220)), y: el.top - host.top });
  };
  const layer = tip && (
    <div role="presentation" className="pointer-events-none absolute z-10 -translate-y-full mt-[-8px] w-max max-w-[260px] px-3 py-2 rounded-lg bg-white border border-line-strong shadow-[0_12px_24px_-10px_rgba(11,20,64,0.35)] text-[13px]" style={{ left: tip.x, top: tip.y }}>
      <div className="font-display font-bold text-[16px] text-ink tabular-nums">{tip.value}</div>
      <div className="text-ink">{tip.label}</div>
      {tip.detail && <div className="text-ink-muted">{tip.detail}</div>}
    </div>
  );
  return { box, show, hide: () => setTip(null), layer };
}

/* ---------------------------------------------------------------- file types */

// The crawl updates its records Map in place: `rows` is the value that changes with it, so memos depend on it.
export function FileTypes({ records, rows, resources }: { records: Map<string, CrawlRecord>; rows: UrlRow[]; resources: Res[] }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const counts = useMemo(() => fileTypeCounts(records.values(), resources), [records, rows, resources]);
  const { box, show, hide, layer } = useTip();
  const [table, setTable] = useState(false);
  if (!counts.length) return null;
  const max = Math.max(...counts.map((c) => c.count));
  const total = counts.reduce((n, c) => n + c.count, 0);
  const size = (c: (typeof counts)[number]) => (c.sized ? `${kb(c.bytes)}${c.sized < c.count ? ` known for ${c.sized} of ${c.count}` : ' in all'}` : 'Size not checked');
  return (
    <section id="file-types" className="scroll-mt-4">
      <H2>File types found</H2>
      <p className="mt-1 mb-0 text-ink-muted">{total.toLocaleString('en')} unique URLs: the pages crawled and the files they use. Sizes come from the files the crawl checked (Settings → Resources); redirects, errors and blocked URLs are not counted here.</p>
      <div ref={box} className={`relative mt-4 ${card} p-[clamp(14px,2vw,24px)]`}>
        {!table ? (
          <ul className="m-0 p-0 list-none flex flex-col gap-1" aria-label="Unique URLs by file type">
            {counts.map((c) => {
              const label = `${c.count.toLocaleString('en')} ${c.label}`;
              return (
                <li key={c.type} tabIndex={0} aria-label={`${label}, ${Math.round((c.count / total) * 100)}%. ${size(c)}`}
                  onPointerMove={(e) => show(e, { value: c.count.toLocaleString('en'), label: `${c.label} · ${Math.round((c.count / total) * 100)}%`, detail: size(c) })}
                  onFocus={(e) => show(e, { value: c.count.toLocaleString('en'), label: `${c.label} · ${Math.round((c.count / total) * 100)}%`, detail: size(c) })}
                  onPointerLeave={hide} onBlur={hide}
                  className="group grid grid-cols-[minmax(110px,160px)_1fr] items-center gap-3 py-1.5 rounded-md outline-offset-2 hover:bg-[#F7F9FD]">
                  <span className="text-[14px] font-medium text-ink truncate">{c.label}</span>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="h-[18px] rounded-r-[4px] shrink-0 transition-[filter] group-hover:brightness-110" style={{ width: `max(3px, calc((100% - 64px) * ${c.count / max}))`, background: SERIES }} />
                    <span className="text-[14px] font-semibold tabular-nums text-ink">{c.count.toLocaleString('en')}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <table className="data-table w-full">
            <thead><tr><th scope="col">File type</th><th scope="col" className="text-right">URLs</th><th scope="col" className="text-right">Share</th><th scope="col" className="text-right">Known size</th></tr></thead>
            <tbody>{counts.map((c) => <tr key={c.type}><td>{c.label}</td><td className="text-right tabular-nums">{c.count}</td><td className="text-right tabular-nums">{Math.round((c.count / total) * 100)}%</td><td className="text-right tabular-nums">{c.sized ? `${kb(c.bytes)} (${c.sized})` : '—'}</td></tr>)}</tbody>
          </table>
        )}
        {layer}
        <button type="button" onClick={() => setTable((t) => !t)} className="mt-3 text-[14px] underline bg-transparent border-0 p-0 text-ink cursor-pointer">{table ? 'Show as chart' : 'Show as table'}</button>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- folder tree */

function StateBar({ n, width, onTip, onHide }: { n: TreeNode; width: number; onTip: (e: React.PointerEvent | React.FocusEvent, s: State) => void; onHide: () => void }) {
  return (
    <span className="flex h-[14px] gap-[2px]" style={{ width: `${Math.max(width, 0.6)}%` }}>
      {STATES.filter((s) => n[s] > 0).map((s, i, all) => (
        <span key={s} onPointerMove={(e) => onTip(e, s)} onPointerLeave={onHide}
          className={`h-full min-w-[3px] hover:brightness-110 ${i === all.length - 1 ? 'rounded-r-[4px]' : ''}`} style={{ flex: `${n[s]} 0 0`, background: STATE[s] }} />
      ))}
    </span>
  );
}

function TreeRows({ nodes, depth, rootTotal, open, toggle, tip }: { nodes: TreeNode[]; depth: number; rootTotal: number; open: Set<string>; toggle: (k: string) => void; tip: ReturnType<typeof useTip> }) {
  return (
    <>
      {nodes.map((n) => {
        const k = `${depth}:${n.path}`;
        const isOpen = open.has(k);
        const breakdown = STATES.filter((s) => n[s] > 0).map((s) => `${n[s]} ${STATE_LABEL[s].toLowerCase()}`).join(' · ');
        return (
          <React.Fragment key={k}>
            <li role="treeitem" aria-expanded={n.children.length ? isOpen : undefined} aria-level={depth + 1} aria-label={`${n.name}: ${n.total} URLs (${breakdown})`}
              className="grid grid-cols-[minmax(0,1fr)_56px_36px] sm:grid-cols-[minmax(0,1fr)_minmax(120px,38%)_52px] items-center gap-2 sm:gap-3 py-1.5 border-b border-line-row last:border-b-0">
              <span className="flex items-center gap-1.5 min-w-0" style={{ paddingLeft: `min(${depth * 18}px, ${depth * 3}vw)` }}>
                {n.children.length ? (
                  <button type="button" onClick={() => toggle(k)} aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${n.name}`} className="w-7 h-7 shrink-0 grid place-items-center rounded-md bg-transparent border-0 cursor-pointer hover:bg-[#E3E8F5]">
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}><path d="M3 1.5 7 5 3 8.5" fill="none" stroke="#14215C" strokeWidth="1.8" /></svg>
                  </button>
                ) : <span className="w-7 shrink-0" aria-hidden />}
                <span className={`truncate text-[14px] ${depth === 0 ? 'font-semibold' : ''}`} title={n.path}>
                  {n.url ? <a href={n.url} target="_blank" rel="noopener noreferrer" className="text-ink">{depth === 0 ? n.name : `${n.name}/`}</a> : (depth === 0 ? n.name : `${n.name}/`)}
                </span>
                {n.children.length > 0 && <span className="hidden sm:inline text-[12px] text-ink-muted shrink-0">{n.children.length} folder{n.children.length > 1 ? 's' : ''}</span>}
              </span>
              <StateBar n={n} width={(n.total / rootTotal) * 100}
                onTip={(e, s) => tip.show(e, { value: `${n[s]} of ${n.total}`, label: `${STATE_ICON[s]} ${STATE_LABEL[s]}`, detail: n.path })} onHide={tip.hide} />
              <span className="text-right text-[14px] font-semibold tabular-nums">{n.total.toLocaleString('en')}</span>
            </li>
            {isOpen && n.children.length > 0 && <TreeRows nodes={n.children} depth={depth + 1} rootTotal={rootTotal} open={open} toggle={toggle} tip={tip} />}
          </React.Fragment>
        );
      })}
    </>
  );
}

export function StructureTree({ records, rows }: { records: Map<string, CrawlRecord>; rows: UrlRow[] }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tree = useMemo(() => siteTree(records.values()), [records, rows]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(['0:' + (tree[0]?.path ?? '')]));
  const tip = useTip();
  if (!tree.length) return null;
  const rootTotal = Math.max(...tree.map((t) => t.total));
  const all = () => { const s = new Set<string>(); const walk = (n: TreeNode, d: number) => { s.add(`${d}:${n.path}`); n.children.forEach((c) => walk(c, d + 1)); }; tree.forEach((t) => walk(t, 0)); return s; };
  const toggle = (k: string) => setOpen((o) => { const s = new Set(o); if (s.has(k)) s.delete(k); else s.add(k); return s; });
  const folders = (() => { let n = 0; const walk = (x: TreeNode) => { n += x.children.length; x.children.forEach(walk); }; tree.forEach(walk); return n; })();
  return (
    <section id="site-tree" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <H2>Site structure</H2>
          <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">Crawled pages by folder: {folders} folder{folders === 1 ? '' : 's'}, up to {treeDepth(tree)} level{treeDepth(tree) === 1 ? '' : 's'} deep. Bar length is the number of URLs in a folder and below; colours show their state.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={btn.secondary} onClick={() => setOpen(all())}>Expand all</button>
          <button type="button" className={btn.secondary} onClick={() => setOpen(new Set())}>Collapse all</button>
        </div>
      </div>
      <ul className="mt-3 mb-0 p-0 list-none flex flex-wrap gap-x-5 gap-y-1 text-[14px]" aria-label="Legend">
        {STATES.map((s) => <li key={s} className="flex items-center gap-2"><span aria-hidden className="w-3 h-3 rounded-[3px]" style={{ background: STATE[s] }} /><span aria-hidden className="text-ink-muted">{STATE_ICON[s]}</span>{STATE_LABEL[s]}</li>)}
      </ul>
      <div ref={tip.box} className={`relative mt-3 ${card} px-[clamp(10px,1.6vw,20px)] py-2`}>
        <ul role="tree" aria-label="Site structure" className="m-0 p-0 list-none">
          <TreeRows nodes={tree} depth={0} rootTotal={rootTotal} open={open} toggle={toggle} tip={tip} />
        </ul>
        {tip.layer}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- titles and descriptions */

type MetaFilter = { field: 'title' | 'description'; problem: MetaProblem } | null;

export function MetaHealth({ records, rows }: { records: Map<string, CrawlRecord>; rows: UrlRow[] }) {
  const indexable = useMemo(() => new Set(rows.filter((r) => r.indexable).map((r) => r.url)), [rows]);
  const m = useMemo(() => metaOverview(records.values(), (r) => indexable.has(r.key)), [records, indexable]);
  const [filter, setFilter] = useState<MetaFilter>(null);
  const [q, setQ] = useState('');
  if (!m.pages) return null;
  const L = META_LIMITS;
  const tiles: { field: 'title' | 'description'; problem: MetaProblem; n: number; hint: string }[] = [
    { field: 'title', problem: 'missing', n: m.titles.missing, hint: 'No <title>' },
    { field: 'title', problem: 'duplicate', n: m.titles.duplicate, hint: `${m.titles.duplicateGroups} shared title${m.titles.duplicateGroups === 1 ? '' : 's'}` },
    { field: 'title', problem: 'too-long', n: m.titles['too-long'], hint: `Over ${L.titleMax} characters` },
    { field: 'title', problem: 'too-short', n: m.titles['too-short'], hint: `Under ${L.titleMin} characters` },
    { field: 'description', problem: 'missing', n: m.descriptions.missing, hint: 'No meta description' },
    { field: 'description', problem: 'duplicate', n: m.descriptions.duplicate, hint: `${m.descriptions.duplicateGroups} shared description${m.descriptions.duplicateGroups === 1 ? '' : 's'}` },
    { field: 'description', problem: 'too-long', n: m.descriptions['too-long'], hint: `Over ${L.descMax} characters` },
    { field: 'description', problem: 'too-short', n: m.descriptions['too-short'], hint: `Under ${L.descMin} characters` },
    { field: 'description', problem: 'same-as-title', n: m.descriptions['same-as-title'], hint: 'Repeats the title' },
  ];
  const needle = q.trim().toLowerCase();
  const shown = m.rows
    .filter((r) => !filter || (filter.field === 'title' ? r.titleProblems : r.descriptionProblems).includes(filter.problem))
    .filter((r) => !needle || r.url.toLowerCase().includes(needle) || (r.title ?? '').toLowerCase().includes(needle) || (r.description ?? '').toLowerCase().includes(needle))
    .sort((a, b) => (b.titleProblems.length + b.descriptionProblems.length) - (a.titleProblems.length + a.descriptionProblems.length) || a.url.localeCompare(b.url));
  const download = () => {
    const csv = toCsv([['URL', 'Title', 'Title length', 'Title problems', 'Pages with this title', 'Meta description', 'Description length', 'Description problems', 'Pages with this description'],
      ...shown.map((r) => [r.url, r.title ?? '', String(r.titleLength), r.titleProblems.map((p) => META_PROBLEM_LABEL[p]).join(', '), String(r.titleShared), r.description ?? '', String(r.descriptionLength), r.descriptionProblems.map((p) => META_PROBLEM_LABEL[p]).join(', '), String(r.descriptionShared)])]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'titles-and-descriptions.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const Group = ({ field, title, ok }: { field: 'title' | 'description'; title: string; ok: number }) => (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 text-[17px]">{title}</h3>
        <span className="text-[14px] text-ink-muted tabular-nums">{ok} of {m.pages} without problems</span>
      </div>
      <div className="mt-2 grid gap-2 grid-cols-[repeat(auto-fill,minmax(104px,1fr))]">
        {tiles.filter((t) => t.field === field).map((t) => {
          const on = filter?.field === t.field && filter.problem === t.problem;
          return (
            <button key={t.problem} type="button" aria-pressed={on} disabled={!t.n && !on} onClick={() => setFilter(on ? null : { field: t.field, problem: t.problem })}
              className={`text-left rounded-[10px] px-3 py-2.5 border cursor-pointer disabled:cursor-default ${on ? 'bg-ink text-white border-ink' : 'bg-[#F7F9FD] border-transparent hover:border-line-strong disabled:hover:border-transparent'}`}>
              <span className={`block font-display font-bold text-[22px] leading-tight tabular-nums ${!on && t.n && (t.problem === 'missing' || t.problem === 'duplicate') ? 'text-bad' : ''}`}>{t.n}</span>
              <span className="block text-[14px] font-semibold">{META_PROBLEM_LABEL[t.problem]}</span>
              <span className={`block text-[12px] ${on ? 'text-white/80' : 'text-ink-muted'}`}>{t.hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
  const problems = (list: MetaProblem[], shared: number) => list.length ? list.map((p) => <span key={p} className="inline-block mr-1 mb-1 px-1.5 rounded bg-[#FFEDBD] text-[#6B4300] text-[12px] font-semibold">{META_PROBLEM_LABEL[p]}{p === 'duplicate' ? ` ×${shared}` : ''}</span>) : <span className="text-good text-[12px] font-semibold">OK</span>;
  return (
    <section id="meta-health" className="scroll-mt-4">
      <H2>Titles and meta descriptions</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">{m.pages} indexable pages. Titles should be {L.titleMin}–{L.titleMax} characters and descriptions {L.descMin}–{L.descMax}: Google cuts longer ones by pixel width and may rewrite either. Duplicates compare the text ignoring case and spacing. Pick a number to list those pages.</p>
      <div className={`mt-4 ${card} p-[clamp(14px,2vw,24px)] grid gap-6 md:grid-cols-2`}>
        <Group field="title" title="Titles" ok={m.titles.ok} />
        <Group field="description" title="Meta descriptions" ok={m.descriptions.ok} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input aria-label="Search URL, title or description" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search URL, title or description" className="flex-[1_1_260px] max-w-[420px] h-11 px-3 border-[1.5px] border-line-field rounded-lg" />
        {filter && <button type="button" className={btn.secondary} onClick={() => setFilter(null)}>Show all pages</button>}
        <button type="button" className={btn.secondary} onClick={download} disabled={!shown.length}>Download CSV ({shown.length})</button>
        <span className="text-[14px] text-ink-muted">{filter ? `${filter.field === 'title' ? 'Titles' : 'Descriptions'}: ${META_PROBLEM_LABEL[filter.problem].toLowerCase()} · ` : ''}{shown.length} page{shown.length === 1 ? '' : 's'}</span>
      </div>
      <div className={`mt-3 ${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <Paged items={shown} size={50} render={(slice: MetaRow[]) => (
            <table className="data-table min-w-[900px]">
              <thead><tr><th scope="col">URL</th><th scope="col">Title</th><th scope="col" className="text-right">Chars</th><th scope="col">Meta description</th><th scope="col" className="text-right">Chars</th></tr></thead>
              <tbody>{slice.map((r) => (
                <tr key={r.url} className="align-top">
                  <td className="max-w-[240px]"><Url u={r.url} /></td>
                  <td className="max-w-[300px]"><div className="[overflow-wrap:anywhere]">{r.title ?? <span className="text-ink-muted">—</span>}</div><div className="mt-1">{problems(r.titleProblems, r.titleShared)}</div></td>
                  <td className="text-right tabular-nums">{r.titleLength || ''}</td>
                  <td className="max-w-[380px]"><div className="[overflow-wrap:anywhere] text-[14px]">{r.description ?? <span className="text-ink-muted">—</span>}</div><div className="mt-1">{problems(r.descriptionProblems, r.descriptionShared)}</div></td>
                  <td className="text-right tabular-nums">{r.descriptionLength || ''}</td>
                </tr>
              ))}</tbody>
            </table>
          )} />
          {!shown.length && <p className="m-0 p-4 text-ink-muted">No pages match.</p>}
        </div>
      </div>
    </section>
  );
}
