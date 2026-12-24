'use client';
// Issues and tasks of a project: every issue of the latest saved crawl with
// its exact affected URLs, its state against the previous comparable crawl,
// and the team's decision (accepted exception with a note).
import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { card, Url, Paged } from '../crawl/ui';
import { download } from './Integrations';
import { issueTable, issuesCsv, comparableBefore, SEVERITY_ORDER, SEVERITY_LABEL, type IssueRow } from '@/lib/report/issues';
import type { HistoricCrawl } from '@/lib/crawl/history';
import type { Severity } from '@/lib/crawl/scoringTypes';

interface Crawl { id: string; state: string; configurationHash: string; hasReport: boolean }

const input = 'min-h-[44px] px-2 border border-line-button rounded-lg bg-white';

export function ProjectIssues({ domain, crawls, accepted, edit, onDecide }: { domain: string; crawls: Crawl[]; accepted: Record<string, string | null>; edit: boolean; onDecide: (id: string, on: boolean, note: string | null) => Promise<void> }) {
  const latest = crawls[0] ?? null;
  const prev = latest ? comparableBefore(crawls, latest.id) : null;
  const report = latest?.hasReport ? latest.id : null;
  const [data, setData] = useState<{ latest: HistoricCrawl; previous: HistoricCrawl | null } | null>(null);
  const [error, setError] = useState('');
  const [sev, setSev] = useState<Severity | 'all' | 'problems'>('problems');
  const [state, setState] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!latest) return;
    let live = true;
    void Promise.all([api<{ crawl: HistoricCrawl }>(`/api/crawls/${latest.id}`), prev ? api<{ crawl: HistoricCrawl }>(`/api/crawls/${prev.id}`) : Promise.resolve(null)])
      .then(([a, b]) => { if (live) setData({ latest: a.crawl, previous: b?.crawl ?? null }); })
      .catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [latest?.id, prev?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = useMemo(() => (data ? issueTable(data.latest, data.previous, new Map(Object.entries(accepted))) : null), [data, accepted]);
  if (!latest) return <p className="text-ink-muted">Issues appear when a crawl is saved to this project.</p>;
  if (error) return <p role="alert" className="text-bad">{error}</p>;
  if (!table) return <p>Loading issues…</p>;
  if (!data?.latest.issues) return <p className="text-ink-muted">The latest crawl was saved before version 2.0 and has no issue list. Save a new crawl.</p>;

  const all = [...table.rows, ...table.resolved];
  const counts = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, table.rows.filter((r) => r.severity === s).length])) as Record<Severity, number>;
  const states = [...new Set(all.map((r) => r.stateLabel).filter((x): x is string => !!x))];
  const shown = all.filter((r) => (sev === 'all' || (sev === 'problems' ? r.severity !== 'advice' && r.count + (r.siteWide ? 1 : 0) > 0 : r.severity === sev))
    && (state === 'all' || r.stateLabel === state) && (!q || `${r.title} ${r.id}`.toLowerCase().includes(q.toLowerCase())));
  const exportCsv = () => download(`${domain} – Issues – ${new Date().toISOString().slice(0, 10)}.csv`, issuesCsv(table));
  const decide = async (r: IssueRow, on: boolean) => {
    const note = on ? window.prompt(`Why is “${r.title}” accepted? (optional, kept with the decision)`, r.note ?? '') : null;
    if (on && note === null) return;
    await onDecide(r.id, on, note?.trim() || null);
  };
  return (
    <div className={`${card} p-4`}>
      <div className="flex flex-wrap gap-2 items-center text-[14px]">
        {SEVERITY_ORDER.map((s) => <button key={s} type="button" onClick={() => setSev(s)} aria-pressed={sev === s} className={`min-h-[36px] px-3 rounded-full border ${sev === s ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'} cursor-pointer`}>{SEVERITY_LABEL[s]} <b className="tabular-nums">{counts[s]}</b></button>)}
        <label className="sr-only" htmlFor="iss-sev">Severity</label>
        <select id="iss-sev" value={sev} onChange={(e) => setSev(e.target.value as typeof sev)} className={input}><option value="problems">Problems to fix</option><option value="all">All, with advice and resolved</option>{SEVERITY_ORDER.map((s) => <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>)}</select>
        {states.length > 0 && <><label className="sr-only" htmlFor="iss-state">State</label><select id="iss-state" value={state} onChange={(e) => setState(e.target.value)} className={input}><option value="all">Any state</option>{states.map((s) => <option key={s}>{s}</option>)}</select></>}
        <label className="sr-only" htmlFor="iss-q">Search issues</label>
        <input id="iss-q" type="search" placeholder="Search issues" value={q} onChange={(e) => setQ(e.target.value)} className={`${input} w-[200px]`} />
        <button type="button" className={btn.secondary} onClick={exportCsv}>Export issues with URLs (CSV)</button>
      </div>
      <p className="mt-2 mb-0 text-[13px] text-ink-muted">{table.comparable ? 'States compare the latest crawl with the previous crawl of the same settings.' : 'No earlier complete crawl with the same settings: states appear from the next one.'} A URL missing from an incomplete crawl is never counted as fixed.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="data-table w-full min-w-[760px]">
          <thead><tr><th scope="col">Issue</th><th scope="col">Severity</th><th scope="col" className="text-right">URLs</th><th scope="col">State</th>{edit && <th scope="col">Decision</th>}</tr></thead>
          <tbody>{shown.map((r) => (
            <React.Fragment key={r.id}>
              <tr>
                <td><button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="text-left bg-transparent border-0 p-0 text-ink underline cursor-pointer">{r.title}</button><span className="block text-[12px] text-ink-muted font-mono">{r.id}</span>{r.note && <span className="block text-[13px] text-ink-muted">Note: {r.note}</span>}</td>
                <td>{SEVERITY_LABEL[r.severity]}</td>
                <td className="text-right tabular-nums">{r.siteWide ? 'site-wide' : r.count}{r.before != null && r.before !== r.count ? <span className="block text-[12px] text-ink-muted">was {r.before}</span> : null}</td>
                <td>{r.stateLabel ?? '—'}</td>
                {edit && <td>{r.count > 0 || r.siteWide ? <label className="inline-flex items-center gap-1.5 text-[14px]"><input type="checkbox" checked={r.accepted} onChange={(e) => void decide(r, e.target.checked)} /> Accepted</label> : null}</td>}
              </tr>
              {open === r.id && <tr><td colSpan={edit ? 5 : 4} className="bg-[#F5F7FC]">
                {report && <a className="underline text-ink text-[14px]" href={`/?report=${report}&section=finding-${r.id}`}>Open the evidence in the crawl report</a>}
                {r.urls.length > 0 && <><p className="mt-2 mb-1 text-[14px] font-semibold">Affected URLs ({r.urls.length})</p><Paged items={r.urls} size={25} render={(slice) => <ul className="m-0 pl-5 text-[14px]">{slice.map((u) => <li key={u}><Url u={u} />{r.added.length > 0 && r.added.includes(u) && <span className="text-ink-muted"> · new</span>}</li>)}</ul>} /></>}
                {r.fixed.length > 0 && <><p className="mt-2 mb-1 text-[14px] font-semibold">Fixed since the previous crawl ({r.fixed.length})</p><Paged items={r.fixed} size={25} render={(slice) => <ul className="m-0 pl-5 text-[14px]">{slice.map((u) => <li key={u}><Url u={u} /></li>)}</ul>} /></>}
                {r.unverified.length > 0 && <><p className="mt-2 mb-1 text-[14px] font-semibold">Not re-checked ({r.unverified.length})</p><Paged items={r.unverified} size={25} render={(slice) => <ul className="m-0 pl-5 text-[14px]">{slice.map((u) => <li key={u.url}><Url u={u.url} /> <span className="text-ink-muted">· {u.reason}</span></li>)}</ul>} /></>}
                {r.siteWide && <p className="mt-2 mb-0 text-[14px]">This issue concerns the whole site, not single URLs.</p>}
              </td></tr>}
            </React.Fragment>
          ))}</tbody>
        </table>
        {shown.length === 0 && <p className="m-0 p-4 text-ink-muted">No issue matches.</p>}
      </div>
    </div>
  );
}
