'use client';
// Search visibility: whether Google and Bing show a URL, checked by a person
// with search links (or by an optional provider the server operator set up).
// Records stay in this browser. Absence from site: results is never treated
// as proof that a URL is not indexed.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { UrlRow } from '@/lib/crawl/analyze';
import { ENGINE_NAME, KIND_LABEL, OUTCOME_LABEL, OUTCOME_NOTE, latest, urlOutcome, visibilityQueries, type VisibilityEngine, type VisibilityOutcome, type VisibilityQuery, type VisibilityRecord } from '@/lib/visibility/search';
import { btn, H2 } from '../shell/Brand';
import { card, Paged } from './ui';
import { FullUrl } from './DuplicateContent';
import { toCsv } from '../utils';
import { IndexStatus } from '../IndexStatus';
import { WebmasterCrawl } from '../WebmasterIndex';

const KEY = 'seo-visibility-v1';
const MAX_RECORDS = 5000;

export function loadVisibility(host: string): VisibilityRecord[] {
  try { const all = JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, VisibilityRecord[]>; return Array.isArray(all[host]) ? all[host] : []; } catch { return []; }
}
function saveVisibility(host: string, records: VisibilityRecord[]) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, VisibilityRecord[]>;
    all[host] = records.slice(-MAX_RECORDS);
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* storage full or blocked: records stay for this visit */ }
}

/**
 * One shared store per site, so every component showing visibility records
 * (the crawl table, the index status table) sees and writes the same list.
 * localStorage is the backing copy; the memory copy also works when storage
 * is blocked.
 */
const store = new Map<string, VisibilityRecord[]>();
const listeners = new Map<string, Set<() => void>>();

function recordsFor(host: string): VisibilityRecord[] {
  if (!store.has(host)) store.set(host, loadVisibility(host));
  return store.get(host)!;
}
function setRecordsFor(host: string, records: VisibilityRecord[]) {
  store.set(host, records);
  saveVisibility(host, records);
  listeners.get(host)?.forEach((l) => l());
}

/** Records for one site, shared by every component that uses this hook. */
export function useVisibility(host: string) {
  const [records, setRecords] = useState<VisibilityRecord[]>([]);
  useEffect(() => {
    const update = () => setRecords(recordsFor(host));
    update();
    if (!listeners.has(host)) listeners.set(host, new Set());
    listeners.get(host)!.add(update);
    return () => { listeners.get(host)?.delete(update); };
  }, [host]);
  const add = useCallback((r: VisibilityRecord) => setRecordsFor(host, [...recordsFor(host), r]), [host]);
  const clear = useCallback(() => setRecordsFor(host, []), [host]);
  return { records, add, clear };
}

export function visibilityCsv(records: VisibilityRecord[]): string {
  return toCsv([['URL', 'Engine', 'Check', 'Query', 'Outcome', 'Returned URL', 'Checked at', 'Evidence', 'Source'],
    ...records.map((r) => [r.url, ENGINE_NAME[r.engine], KIND_LABEL[r.kind], r.query, OUTCOME_LABEL[r.outcome], r.returnedUrl ?? '', r.at, r.evidence ?? '', r.source === 'provider' ? 'Provider' : 'Manual'])]);
}

const TONE: Record<VisibilityOutcome, string> = { 'found-exact': 'text-good', 'found-other': 'text-[#6B4300]', 'not-observed': 'text-ink-muted', failed: 'text-bad', 'not-checked': 'text-ink-muted' };

interface ProviderStatus { configured: boolean; provider: string | null; dailyBudget: number }

export function SearchVisibility({ host, rows, onExport }: { host: string; rows: UrlRow[]; onExport: () => void }) {
  const { records, add, clear } = useVisibility(host);
  const [provider, setProvider] = useState<ProviderStatus | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { fetch('/api/visibility').then((r) => r.json()).then(setProvider, () => setProvider(null)); }, []);
  const candidates = useMemo(() => rows.filter((r) => r.status >= 200 && r.status < 300 && r.engines.google?.status !== 'not-tested'), [rows]);
  const needle = q.trim().toLowerCase();
  const shown = candidates.filter((r) => !needle || r.url.toLowerCase().includes(needle) || (r.title ?? '').toLowerCase().includes(needle));
  const checked = new Set(records.map((r) => r.url)).size;

  return (
    <section id="search-visibility" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <H2>Search visibility</H2>
          <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">Whether Google and Bing show a URL, checked with public searches. Open a search, look at the results, and record what you saw: the engine, query, returned URL and time are kept in this browser only. A URL missing from <code>site:</code> results is <strong>not</strong> proof that it is not indexed; only Search Console (URL Inspection) or Bing Webmaster Tools can confirm index status. Technical indexability (above) is a separate question.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn.secondary} disabled={!records.length} onClick={onExport}>Checks (CSV)</button>
          <button type="button" className={btn.secondary} disabled={!records.length} onClick={() => { if (confirm('Delete all recorded checks for this site?')) clear(); }}>Clear checks</button>
        </div>
      </div>
      <h3 className="mt-4 mb-2 text-[17px]">Index status from Search Console and Bing Webmaster Tools</h3>
      <WebmasterCrawl rows={rows} />
      <h3 className="mt-6 mb-2 text-[17px]">Pages indexed (site:{host})</h3>
      <IndexStatus host={host} crawledIndexable={rows.filter((r) => r.indexable).length} />
      <h3 className="mt-5 mb-0 text-[17px]">Single URLs</h3>
      <div className="mt-2 flex flex-wrap gap-3 items-center text-[14px]">
        <span className="text-ink-muted">· {checked} URL{checked === 1 ? '' : 's'} checked, {records.length} record{records.length === 1 ? '' : 's'}</span>
        <span className="text-ink-muted">· Provider: {provider?.configured ? `${provider.provider} (up to ${provider.dailyBudget} searches a day)` : 'none configured (manual checks only)'}</span>
      </div>
      <input aria-label="Search URLs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search URL or title" className="mt-3 w-full max-w-[420px] h-11 px-3 border-[1.5px] border-line-field rounded-lg" />
      <div className={`mt-3 ${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <Paged items={shown} size={50} render={(slice) => (
            <table className="data-table min-w-[760px]">
              <thead><tr><th scope="col">URL</th><th scope="col">Google</th><th scope="col">Bing</th><th scope="col"><span className="sr-only">Check</span></th></tr></thead>
              <tbody>{slice.map((r) => {
                const isOpen = open === r.url;
                const cell = (e: VisibilityEngine) => { const x = urlOutcome(records, r.url, e); return <td className={`text-[14px] ${TONE[x?.outcome ?? 'not-checked']}`}>{OUTCOME_LABEL[x?.outcome ?? 'not-checked']}{x ? <span className="block text-[12px] text-ink-muted">{new Date(x.at).toLocaleString('en')}</span> : null}</td>; };
                return (
                  <React.Fragment key={r.url}>
                    <tr><td className="max-w-[460px]"><FullUrl u={r.url} /></td>{cell('google')}{cell('bing')}<td><button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.url)} className={btn.secondary}>{isOpen ? 'Close' : 'Check'}</button></td></tr>
                    {isOpen && <tr><td colSpan={4} className="bg-[#F7F9FD]"><CheckPanel url={r.url} title={r.title} records={records} onRecord={add} provider={!!provider?.configured} /></td></tr>}
                  </React.Fragment>
                );
              })}</tbody>
            </table>
          )} />
          {shown.length === 0 && <p className="m-0 p-4 text-ink-muted">No crawled pages to check yet.</p>}
        </div>
      </div>
    </section>
  );
}

function CheckPanel({ url, title, records, onRecord, provider }: { url: string; title: string | null; records: VisibilityRecord[]; onRecord: (r: VisibilityRecord) => void; provider: boolean }) {
  const queries = visibilityQueries(url, title).filter((x) => x.kind !== 'domain-site');
  const last = latest(records);
  return (
    <div className="flex flex-col gap-3">
      {(['google', 'bing'] as VisibilityEngine[]).map((engine) => (
        <div key={engine}>
          <h4 className="m-0 mb-1 text-[15px]">{ENGINE_NAME[engine]}</h4>
          <ul className="m-0 pl-0 list-none flex flex-col gap-2">
            {queries.filter((x) => x.engine === engine).map((x) => <QueryRow key={x.href} url={url} q={x} prev={last.get(`${url}\u0000${engine}\u0000${x.kind}`) ?? null} onRecord={onRecord} provider={provider} />)}
          </ul>
        </div>
      ))}
    </div>
  );
}

function QueryRow({ url, q, prev, onRecord, provider }: { url: string; q: VisibilityQuery; prev: VisibilityRecord | null; onRecord: (r: VisibilityRecord) => void; provider: boolean }) {
  const [outcome, setOutcome] = useState<VisibilityOutcome>(prev?.outcome ?? 'not-checked');
  const [returned, setReturned] = useState(prev?.returnedUrl ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = () => onRecord({ url, engine: q.engine, kind: q.kind, query: q.query, outcome, ...(returned.trim() ? { returnedUrl: returned.trim() } : {}), at: new Date().toISOString(), ...(note.trim() ? { evidence: note.trim().slice(0, 500) } : {}), source: 'manual' });
  const viaProvider = async () => {
    setBusy(true); setErr(null);
    try {
      const res = await fetch('/api/visibility', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, engine: q.engine, query: q.query }) });
      const data = await res.json() as { outcome?: VisibilityOutcome; returnedUrl?: string; evidence?: string; at?: string; error?: string };
      if (!res.ok || !data.outcome) {
        setErr(data.error || `HTTP ${res.status}`);
        onRecord({ url, engine: q.engine, kind: q.kind, query: q.query, outcome: 'failed', at: new Date().toISOString(), evidence: data.error || `HTTP ${res.status}`, source: 'provider' });
      } else {
        setOutcome(data.outcome); setReturned(data.returnedUrl ?? '');
        onRecord({ url, engine: q.engine, kind: q.kind, query: q.query, outcome: data.outcome, ...(data.returnedUrl ? { returnedUrl: data.returnedUrl } : {}), at: data.at || new Date().toISOString(), evidence: data.evidence, source: 'provider' });
      }
    } catch { setErr('The request failed'); } finally { setBusy(false); }
  };
  const id = `${q.engine}-${q.kind}-${url}`;
  return (
    <li className="border border-line rounded-lg bg-white p-2 text-[14px]">
      <div className="flex flex-wrap items-center gap-2">
        <a href={q.href} target="_blank" rel="noopener noreferrer" className="font-semibold">{KIND_LABEL[q.kind]}</a>
        <code className="text-[12px] [overflow-wrap:anywhere]">{q.query}</code>
        {prev && <span className={`ml-auto ${TONE[prev.outcome]}`}>Last: {OUTCOME_LABEL[prev.outcome]} · {new Date(prev.at).toLocaleString('en')}{prev.source === 'provider' ? ' · provider' : ''}</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label htmlFor={`o-${id}`} className="sr-only">Outcome</label>
        <select id={`o-${id}`} value={outcome} onChange={(e) => setOutcome(e.target.value as VisibilityOutcome)} className="h-10 px-2 border-[1.5px] border-line-field rounded-lg bg-white">
          {(Object.keys(OUTCOME_LABEL) as VisibilityOutcome[]).map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
        </select>
        {outcome === 'found-other' && <input aria-label="URL the engine showed" value={returned} onChange={(e) => setReturned(e.target.value)} placeholder="URL the engine showed" className="flex-[1_1_220px] h-10 px-2 border-[1.5px] border-line-field rounded-lg" />}
        <input aria-label="Evidence or note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Evidence (optional): what you saw" className="flex-[1_1_220px] h-10 px-2 border-[1.5px] border-line-field rounded-lg" />
        <button type="button" onClick={save} className={btn.secondary}>Record</button>
        {provider && <button type="button" onClick={() => void viaProvider()} disabled={busy} className={btn.secondary}>{busy ? 'Searching…' : 'Check with provider'}</button>}
      </div>
      <p className="m-0 mt-1 text-[12px] text-ink-muted">{OUTCOME_NOTE[outcome]}</p>
      {err && <p className="m-0 mt-1 text-[13px] text-bad">{err}</p>}
    </li>
  );
}
