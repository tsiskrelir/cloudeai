'use client';
// Real index status from the site owner's Google Search Console and Bing
// Webmaster Tools, through /api/webmaster. The operator sets the credentials
// on the server; Search Console data is private, so the browser sends an
// access key (kept in this tab, or on this device if the person asks).
// Results are kept in this browser so the single-page and crawl reports share
// them.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { IndexInspection, IndexVerdict, WebmasterSource, WebmasterStatus } from '@/lib/integrations/webmaster';
import { btn } from './shell/Brand';
import { toCsv } from './utils';

const SOURCES: WebmasterSource[] = ['google-search-console', 'bing-webmaster-tools'];
const SHORT: Record<WebmasterSource, string> = { 'google-search-console': 'Google', 'bing-webmaster-tools': 'Bing' };
const LONG: Record<WebmasterSource, string> = { 'google-search-console': 'Google Search Console', 'bing-webmaster-tools': 'Bing Webmaster Tools' };
const VERDICT: Record<IndexVerdict, { label: string; icon: string; cls: string }> = {
  indexed: { label: 'Indexed', icon: '✓', cls: 'bg-[#E9F7DF] text-good' },
  'not-indexed': { label: 'Not indexed', icon: '✕', cls: 'bg-[#FFF1EC] text-bad' },
  unknown: { label: 'Not confirmed', icon: '?', cls: 'bg-[#EEF0F6] text-ink-muted' },
};
const FRESH_MS = 12 * 3_600_000;

type Status = WebmasterStatus & { allowed: boolean };
export type SourceAnswer = { result: IndexInspection } | { error: string; code?: string; at: string };
type Entry = Partial<Record<WebmasterSource, SourceAnswer>>;

/* ------------------------------------------------------------------ access key */

const KEY_NAME = 'seo-webmaster-key';
let accessKey: string | null = null;
function readKey(): string {
  if (accessKey !== null) return accessKey;
  // Session storage only: a server password is not kept on the device (older versions stored it in localStorage; that copy is removed).
  try { localStorage.removeItem(KEY_NAME); accessKey = sessionStorage.getItem(KEY_NAME) || ''; } catch { accessKey = ''; }
  return accessKey;
}
function writeKey(k: string) {
  accessKey = k;
  try { sessionStorage.setItem(KEY_NAME, k); } catch { /* storage blocked: the key lasts for this page */ }
}
function forgetKey() {
  accessKey = '';
  try { sessionStorage.removeItem(KEY_NAME); localStorage.removeItem(KEY_NAME); } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ status, shared */

let statusCache: Promise<Status | null> | null = null;
const statusListeners = new Set<() => void>();
function loadStatus(force = false): Promise<Status | null> {
  if (!statusCache || force) {
    statusCache = fetch('/api/webmaster', { headers: readKey() ? { 'x-webmaster-key': readKey() } : {} })
      .then((r) => (r.ok ? r.json() as Promise<Status> : null), () => null);
    statusCache.then(() => statusListeners.forEach((l) => l()));
  }
  return statusCache;
}
export function useWebmasterStatus() {
  const [status, setStatus] = useState<Status | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const update = () => { void loadStatus().then((s) => { if (live) setStatus(s); }); };
    statusListeners.add(update);
    update();
    return () => { live = false; statusListeners.delete(update); };
  }, []);
  const unlock = useCallback(async (k: string) => { writeKey(k.trim()); const s = await loadStatus(true); if (!s?.allowed) forgetKey(); return !!s?.allowed; }, []);
  const lock = useCallback(() => { forgetKey(); void loadStatus(true); }, []);
  return { status, unlock, lock };
}

/* ------------------------------------------------------------------ results, shared */

const STORE_KEY = 'seo-webmaster-v1';
const MAX = 5000;
let entries: Map<string, Entry> | null = null;
const listeners = new Set<() => void>();
function all(): Map<string, Entry> {
  if (!entries) {
    entries = new Map();
    try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Record<string, Entry>)) entries.set(k, v); } catch { /* none */ }
  }
  return entries;
}
function save() {
  const m = all();
  while (m.size > MAX) m.delete(m.keys().next().value as string);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(m))); } catch { /* full: memory only */ }
  listeners.forEach((l) => l());
}
export function useWebmasterResults() {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return { get: (url: string) => all().get(url), clear: () => { all().clear(); save(); } };
}

/** Inspects one URL; stores and returns the answer per source. */
export async function inspectUrl(url: string, sources?: WebmasterSource[]): Promise<Entry> {
  const at = new Date().toISOString();
  let entry: Entry = {};
  try {
    const res = await fetch('/api/webmaster', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webmaster-key': readKey() }, body: JSON.stringify({ url, ...(sources ? { sources } : {}) }) });
    const data = await res.json().catch(() => ({})) as { results?: { source: WebmasterSource; result?: IndexInspection; error?: string; code?: string }[]; error?: string };
    if (!res.ok || !data.results) {
      const error = data.error || `HTTP ${res.status}`;
      for (const s of sources ?? SOURCES) entry[s] = { error, code: res.status === 401 ? 'auth' : res.status === 429 ? 'budget' : 'upstream', at };
    } else {
      for (const r of data.results) entry[r.source] = r.result ? { result: r.result } : { error: r.error || 'Failed', code: r.code, at };
    }
  } catch {
    for (const s of sources ?? SOURCES) entry[s] = { error: 'The request failed', at };
  }
  entry = { ...all().get(url), ...entry };
  all().delete(url);
  all().set(url, entry);
  save();
  return entry;
}

const isResult = (a?: SourceAnswer): a is { result: IndexInspection } => !!a && 'result' in a;
const answeredAt = (a?: SourceAnswer) => (a ? (isResult(a) ? a.result.inspectedAt : a.at) : null);

/* ------------------------------------------------------------------ setup and key gate */

function Setup({ status }: { status: Status | null | undefined }) {
  if (status === undefined) return <p className="m-0 text-ink-muted text-[14px]">Checking whether Search Console is connected…</p>;
  const none = !status || (!status.google.configured && !status.bing.configured);
  if (none) {
    return (
      <div className="text-[14px] text-ink-muted max-w-[90ch]">
        <p className="m-0">Not connected on this server. For exact index status of your own sites, the operator sets in Vercel:</p>
        <ul className="mt-1 mb-0 pl-5">
          <li><b className="text-ink">Google:</b> <code>GSC_SERVICE_ACCOUNT_JSON</code> (a Google Cloud service account key with the Search Console API enabled), then adds the service account&apos;s e-mail as a user of each property in Search Console.</li>
          <li><b className="text-ink">Bing:</b> <code>BING_WEBMASTER_API_KEY</code> (Bing Webmaster Tools → Settings → API access).</li>
          <li><code>WEBMASTER_ACCESS_KEY</code>: a password of 16+ characters you enter here, because Search Console data is private.</li>
        </ul>
      </div>
    );
  }
  if (status.access === 'per-user') return <p className="m-0 text-[14px] text-ink-muted">Index status comes from your own Search Console and Bing accounts: sign in, open <a href="/projects" className="underline">Projects</a>, connect the account and link the property to the project. The URL Inspection runs there.</p>;
  if (status.access === 'locked') return <p className="m-0 text-[14px] text-ink-muted">Search Console or Bing is connected, but closed: the operator still has to set <code>WEBMASTER_ACCESS_KEY</code> (16+ characters) in Vercel.</p>;
  return null;
}

function KeyForm({ onUnlock }: { onUnlock: (k: string) => Promise<boolean> }) {
  const [k, setK] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-center gap-2 text-[14px]" onSubmit={(e) => { e.preventDefault(); setBusy(true); setErr(''); void onUnlock(k).then((ok) => { setBusy(false); if (!ok) setErr('That key was not accepted.'); else setK(''); }); }}>
      <label htmlFor="wm-key" className="font-semibold">Access key</label>
      <input id="wm-key" type="password" autoComplete="current-password" value={k} onChange={(e) => setK(e.target.value)} className="h-10 px-2 w-[240px] border-[1.5px] border-line-field rounded-lg" />
      <button type="submit" className={btn.secondary} disabled={!k.trim() || busy}>{busy ? 'Checking…' : 'Unlock'}</button>
      {err && <span className="text-bad">{err}</span>}
    </form>
  );
}

/** Renders the children only when inspections can run; otherwise explains what is missing. */
function Gate({ children }: { children: (s: Status, lock: () => void) => React.ReactNode }) {
  const { status, unlock, lock } = useWebmasterStatus();
  if (!status || status.access === 'locked' || status.access === 'per-user' || (!status.google.configured && !status.bing.configured)) return <Setup status={status} />;
  if (!status.allowed) return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-[14px] text-ink-muted">Connected to {[status.google.configured && 'Google Search Console', status.bing.configured && 'Bing Webmaster Tools'].filter(Boolean).join(' and ')}. Enter the access key to see your sites&apos; index status.</p>
      <KeyForm onUnlock={unlock} />
    </div>
  );
  return <>{children(status, lock)}</>;
}

function Pill({ v }: { v: IndexVerdict }) {
  const x = VERDICT[v];
  return <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[13px] font-semibold ${x.cls}`}><span aria-hidden>{x.icon}</span>{x.label}</span>;
}
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

/* ------------------------------------------------------------------ single page */

function Facts({ r }: { r: IndexInspection }) {
  const canonDiffers = r.googleCanonical && r.userCanonical && r.googleCanonical !== r.userCanonical;
  const rows: [string, React.ReactNode][] = [
    ['Status', r.coverageState],
    ['Last crawl', day(r.lastCrawl)],
    ...(r.discovered ? [['Discovered', day(r.discovered)] as [string, React.ReactNode]] : []),
    ...(r.httpStatus ? [['HTTP status seen', String(r.httpStatus)] as [string, React.ReactNode]] : []),
    ...(r.impressions !== undefined && r.impressions !== null ? [['Impressions / clicks', `${r.impressions.toLocaleString('en')} / ${(r.clicks ?? 0).toLocaleString('en')}`] as [string, React.ReactNode]] : []),
    ...(r.crawledAs ? [['Crawled as', r.crawledAs === 'MOBILE' ? 'Smartphone' : r.crawledAs === 'DESKTOP' ? 'Desktop' : r.crawledAs] as [string, React.ReactNode]] : []),
    ...(r.pageFetchState ? [['Page fetch', r.pageFetchState.replace(/_/g, ' ').toLowerCase()] as [string, React.ReactNode]] : []),
    ...(r.robotsTxtState ? [['robots.txt', r.robotsTxtState === 'ALLOWED' ? 'Allowed' : r.robotsTxtState === 'DISALLOWED' ? 'Blocked' : r.robotsTxtState.toLowerCase()] as [string, React.ReactNode]] : []),
    ...(r.indexingState ? [['Indexing allowed', r.indexingState === 'INDEXING_ALLOWED' ? 'Yes' : r.indexingState.replace(/_/g, ' ').toLowerCase()] as [string, React.ReactNode]] : []),
    ...(r.googleCanonical ? [['Google-selected canonical', <span key="g" className={`[overflow-wrap:anywhere] ${canonDiffers ? 'text-bad font-semibold' : ''}`}>{r.googleCanonical}</span>] as [string, React.ReactNode]] : []),
    ...(r.userCanonical ? [['Your canonical', <span key="u" className="[overflow-wrap:anywhere]">{r.userCanonical}</span>] as [string, React.ReactNode]] : []),
    ...(r.sitemaps?.length ? [['In sitemaps', r.sitemaps.join(', ')] as [string, React.ReactNode]] : []),
    ['Property', r.property],
  ];
  return (
    <dl className="m-0 grid grid-cols-[minmax(110px,max-content)_1fr] gap-x-4 gap-y-1 text-[14px]">
      {rows.map(([k, v]) => <React.Fragment key={k}><dt className="text-ink-muted">{k}</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{v}</dd></React.Fragment>)}
    </dl>
  );
}

/** Single-page audit: Search Console URL Inspection and Bing for this URL. */
export function WebmasterPage({ url }: { url: string }) {
  return (
    <div className="mt-4 border-t border-line-row pt-4" data-webmaster>
      <h3 className="m-0 mb-2 text-[17px]">From your Search Console and Bing Webmaster Tools</h3>
      <Gate>{(status, lock) => <PageInspect url={url} status={status} lock={lock} />}</Gate>
    </div>
  );
}

function PageInspect({ url, status, lock }: { url: string; status: Status; lock: () => void }) {
  const { get } = useWebmasterResults();
  const [busy, setBusy] = useState(false);
  const entry = get(url);
  const sources = SOURCES.filter((s) => (s === 'google-search-console' ? status.google.configured : status.bing.configured));
  const ran = useRef(false);
  const run = useCallback(async () => { setBusy(true); await inspectUrl(url, sources); setBusy(false); }, [url, sources.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ran.current) return;
    const stale = sources.some((s) => { const at = answeredAt(entry?.[s]); return !at || !isResult(entry?.[s]) || Date.now() - Date.parse(at) > FRESH_MS; });
    ran.current = true;
    if (stale) void run();
  }, [run, entry, sources]);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2">
        {sources.map((s) => {
          const a = entry?.[s];
          return (
            <div key={s} className="min-w-0 rounded-[12px] border border-line bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="m-0 text-[16px]">{LONG[s]}</h4>
                {busy && !a ? <span className="text-ink-muted text-[14px]">Inspecting…</span> : isResult(a) ? <Pill v={a.result.verdict} /> : a ? <span className="text-bad text-[14px] font-semibold">Failed</span> : null}
              </div>
              <div className="mt-2">
                {isResult(a) ? <Facts r={a.result} /> : a ? <p className="m-0 text-[14px] text-bad [overflow-wrap:anywhere]">{a.error}</p> : !busy && <p className="m-0 text-ink-muted text-[14px]">Not inspected yet.</p>}
              </div>
              {isResult(a) && (
                <div className="mt-2 flex flex-wrap gap-x-4 text-[13px] text-ink-muted">
                  <span>Inspected {new Date(a.result.inspectedAt).toLocaleString('en')}{a.result.cached ? ' (server cache)' : ''}</span>
                  {a.result.link && <a href={a.result.link} target="_blank" rel="noopener noreferrer">Open in Search Console</a>}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-muted">
        <button type="button" className={btn.secondary} onClick={() => void run()} disabled={busy}>{busy ? 'Inspecting…' : 'Inspect again'}</button>
        {status.access === 'key' && <button type="button" className="underline bg-transparent border-0 p-0 text-ink-muted cursor-pointer" onClick={lock}>Forget access key</button>}
        <span className="max-w-[80ch]">Google&apos;s verdict comes from the URL Inspection API. Bing&apos;s API has no &quot;indexed&quot; flag: a URL counts as indexed only when Bing reports search impressions for it; otherwise its crawl data is shown.</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ site crawl */

const BATCH = 50;

/** Site crawl: inspect indexable URLs in batches and compare with what the crawl found. */
export function WebmasterCrawl({ rows }: { rows: UrlRow[] }) {
  return (
    <div className="flex flex-col gap-3" data-webmaster-crawl>
      <Gate>{(status, lock) => <CrawlInspect rows={rows} status={status} lock={lock} />}</Gate>
    </div>
  );
}

type Filter = 'all' | 'g-not' | 'g-yes' | 'canon' | 'b-yes' | 'b-unknown' | 'errors';

function CrawlInspect({ rows, status, lock }: { rows: UrlRow[]; status: Status; lock: () => void }) {
  const { get, clear } = useWebmasterResults();
  const sources = SOURCES.filter((s) => (s === 'google-search-console' ? status.google.configured : status.bing.configured));
  const candidates = useMemo(() => rows.filter((r) => r.status >= 200 && r.status < 300 && r.engines.google?.status !== 'not-tested'), [rows]);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [goal, setGoal] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const stop = useRef(false);
  const fresh = (u: string) => sources.every((s) => { const a = get(u)?.[s]; return isResult(a) && Date.now() - Date.parse(a.result.inspectedAt) < FRESH_MS; });
  // Indexable pages first: those are the ones that should be in the index.
  const todo = candidates.filter((r) => !fresh(r.url)).sort((a, b) => Number(b.indexable) - Number(a.indexable));

  const run = async (n: number) => {
    const list = todo.slice(0, n);
    stop.current = false; setRunning(true); setDone(0); setGoal(list.length);
    let i = 0;
    const worker = async () => {
      while (!stop.current && i < list.length) {
        const r = list[i++];
        const e = await inspectUrl(r.url, sources);
        setDone((d) => d + 1);
        // Out of budget or locked out: stop instead of failing every remaining URL.
        if (Object.values(e).some((a) => a && !isResult(a) && (a.code === 'budget' || a.code === 'auth'))) stop.current = true;
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setRunning(false);
  };

  const inspected = candidates.filter((r) => sources.some((s) => get(r.url)?.[s]));
  const g = (u: string) => { const a = get(u)?.['google-search-console']; return isResult(a) ? a.result : null; };
  const b = (u: string) => { const a = get(u)?.['bing-webmaster-tools']; return isResult(a) ? a.result : null; };
  const err = (u: string) => sources.some((s) => { const a = get(u)?.[s]; return a && !isResult(a); });
  const canon = (u: string) => { const x = g(u); return !!(x?.googleCanonical && x.userCanonical && x.googleCanonical !== x.userCanonical); };
  const counts = {
    gYes: inspected.filter((r) => g(r.url)?.verdict === 'indexed').length,
    gNot: inspected.filter((r) => g(r.url)?.verdict === 'not-indexed').length,
    gNotButIndexable: inspected.filter((r) => r.indexable && g(r.url)?.verdict === 'not-indexed').length,
    canon: inspected.filter((r) => canon(r.url)).length,
    bYes: inspected.filter((r) => b(r.url)?.verdict === 'indexed').length,
    bUnknown: inspected.filter((r) => b(r.url) && b(r.url)!.verdict !== 'indexed').length,
    errors: inspected.filter((r) => err(r.url)).length,
  };
  const states = new Map<string, number>();
  for (const r of inspected) { const x = g(r.url); if (x) states.set(x.coverageState, (states.get(x.coverageState) ?? 0) + 1); }
  const shown = inspected.filter((r) => filter === 'all' || (filter === 'g-not' && g(r.url)?.verdict === 'not-indexed') || (filter === 'g-yes' && g(r.url)?.verdict === 'indexed')
    || (filter === 'canon' && canon(r.url)) || (filter === 'b-yes' && b(r.url)?.verdict === 'indexed') || (filter === 'b-unknown' && !!b(r.url) && b(r.url)!.verdict !== 'indexed') || (filter === 'errors' && err(r.url)))
    .sort((x, y) => Number(y.indexable && g(y.url)?.verdict === 'not-indexed') - Number(x.indexable && g(x.url)?.verdict === 'not-indexed') || x.url.localeCompare(y.url));

  const download = () => {
    const csv = toCsv([['URL', 'Crawl: indexable', 'Google verdict', 'Google status', 'Google last crawl', 'Google canonical', 'Your canonical', 'Bing verdict', 'Bing status', 'Bing last crawl', 'Bing impressions', 'Errors'],
      ...inspected.map((r) => { const x = g(r.url), y = b(r.url); return [r.url, r.indexable ? 'yes' : 'no', x ? VERDICT[x.verdict].label : '', x?.coverageState ?? '', x?.lastCrawl ?? '', x?.googleCanonical ?? '', x?.userCanonical ?? '', y ? VERDICT[y.verdict].label : '', y?.coverageState ?? '', y?.lastCrawl ?? '', y?.impressions == null ? '' : String(y.impressions), sources.map((s) => { const a = get(r.url)?.[s]; return a && !isResult(a) ? `${SHORT[s]}: ${a.error}` : ''; }).filter(Boolean).join('; ')]; })]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'index-status.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const tile = (f: Filter, n: number, label: string, hint: string, bad = false) => (
    <button key={f} type="button" aria-pressed={filter === f} disabled={!n && filter !== f} onClick={() => setFilter(filter === f ? 'all' : f)}
      className={`text-left rounded-[10px] px-3 py-2.5 border cursor-pointer disabled:cursor-default ${filter === f ? 'bg-ink text-white border-ink' : 'bg-[#F7F9FD] border-transparent hover:border-line-strong disabled:hover:border-transparent'}`}>
      <span className={`block font-display font-bold text-[22px] leading-tight tabular-nums ${bad && n && filter !== f ? 'text-bad' : ''}`}>{n}</span>
      <span className="block text-[14px] font-semibold">{label}</span>
      <span className={`block text-[12px] ${filter === f ? 'text-white/80' : 'text-ink-muted'}`}>{hint}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[14px]">
        {todo.length > 0 && <button type="button" className={btn.primary} disabled={running} onClick={() => void run(BATCH)}>Inspect {todo.length > BATCH ? `next ${BATCH}` : `${todo.length}`} URL{todo.length === 1 ? '' : 's'}</button>}
        {todo.length > BATCH && <button type="button" className={btn.secondary} disabled={running} onClick={() => void run(todo.length)}>Inspect all {todo.length}</button>}
        {running && <button type="button" className={btn.secondary} onClick={() => { stop.current = true; }}>Stop</button>}
        <button type="button" className={btn.secondary} disabled={!inspected.length} onClick={download}>Index status (CSV)</button>
        <span className="text-ink-muted">{running ? `Inspecting ${done} of ${goal}…` : `${inspected.length} of ${candidates.length} pages inspected · ${todo.length} to go`}</span>
      </div>
      <p className="m-0 text-[13px] text-ink-muted max-w-[90ch]">
        Uses {sources.map((s) => LONG[s]).join(' and ')}. {status.google.configured && `Google allows 2,000 inspections a day per property; this server stops at ${status.google.dailyBudget.toLocaleString('en')}. `}
        Answers are cached for {status.cacheHours} hours and kept in this browser. Indexable pages are inspected first.
        {status.access === 'key' && <> <button type="button" className="underline bg-transparent border-0 p-0 text-ink-muted cursor-pointer" onClick={lock}>Forget access key</button></>}
        {inspected.length > 0 && <> <button type="button" className="underline bg-transparent border-0 p-0 text-ink-muted cursor-pointer" onClick={() => { if (confirm('Delete the stored index status results in this browser?')) clear(); }}>Clear results</button></>}
      </p>
      {inspected.length > 0 && (
        <>
          <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
            {status.google.configured && tile('g-yes', counts.gYes, 'Google: indexed', 'URL Inspection: PASS')}
            {status.google.configured && tile('g-not', counts.gNot, 'Google: not indexed', `${counts.gNotButIndexable} indexable by the crawl`, true)}
            {status.google.configured && tile('canon', counts.canon, 'Other canonical', 'Google chose another URL', true)}
            {status.bing.configured && tile('b-yes', counts.bYes, 'Bing: indexed', 'Has search impressions')}
            {status.bing.configured && tile('b-unknown', counts.bUnknown, 'Bing: not confirmed', 'Crawl data only')}
            {tile('errors', counts.errors, 'Failed', 'Not answered', true)}
          </div>
          {states.size > 0 && (
            <ul className="m-0 p-0 list-none flex flex-wrap gap-x-5 gap-y-1 text-[14px]" aria-label="Google coverage states">
              {[...states].sort((x, y) => y[1] - x[1]).map(([s, n]) => <li key={s}><b className="tabular-nums">{n}</b> {s}</li>)}
            </ul>
          )}
          <div className="border border-line rounded-[14px] bg-white overflow-x-auto">
            <table className="data-table min-w-[860px]">
              <thead><tr><th scope="col">URL</th><th scope="col">Crawl</th>{status.google.configured && <th scope="col">Google</th>}{status.bing.configured && <th scope="col">Bing</th>}</tr></thead>
              <tbody>{shown.slice(0, 200).map((r) => (
                <tr key={r.url} className="align-top">
                  <td className="max-w-[360px]"><a href={r.url} target="_blank" rel="noopener noreferrer" className="font-mono text-[13px] [overflow-wrap:anywhere]">{r.url}</a></td>
                  <td className="text-[13px]">{r.indexable ? 'Indexable' : 'Not indexable'}</td>
                  {sources.map((s) => {
                    const a = get(r.url)?.[s];
                    return (
                      <td key={s} className="text-[13px] max-w-[280px]">
                        {isResult(a) ? <><Pill v={a.result.verdict} /><div className="mt-1 [overflow-wrap:anywhere]">{a.result.coverageState}</div>
                          {s === 'google-search-console' && canon(r.url) && <div className="text-bad [overflow-wrap:anywhere]">Google canonical: {a.result.googleCanonical}</div>}
                          {a.result.lastCrawl && <div className="text-ink-muted">Crawled {day(a.result.lastCrawl)}</div>}</>
                          : a ? <span className="text-bad [overflow-wrap:anywhere]">{a.error}</span> : <span className="text-ink-muted">—</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}</tbody>
            </table>
            {shown.length > 200 && <p className="m-0 p-3 text-[13px] text-ink-muted">Showing 200 of {shown.length}; the CSV has all of them.</p>}
          </div>
        </>
      )}
    </div>
  );
}
