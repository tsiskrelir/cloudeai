'use client';
import type { ContentReport } from '@/lib/crawl/content';
import type React from 'react';
import { useEffect, useState, useRef } from 'react';
import { makeHistoricCrawl, compareCrawls, compareHealth, type HistoricCrawl, type HistoricInsights } from '@/lib/crawl/history';
import { ISSUE_STATE_LABEL, UNVERIFIED_LABEL, type IssueChange } from '@/lib/crawl/issueStates';
import type { CrawlRecord, CrawlSettings, CrawlStartInfo } from '@/lib/crawl/engine';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { Finding } from '@/lib/crawl/findings';
import type { Coverage } from './CrawlCoverage';
import type { SiteScore } from '@/lib/crawl/scoringTypes';
import { loadCrawlHistory, saveCrawlHistory, clearCrawlHistory } from './persist';
import { H2 } from '../shell/Brand';
import { toCsv } from '../utils';

/** This crawl as history stores it; null while running, for authenticated crawls, or before any result. */
export function historicCrawlOf(runId: string, settings: CrawlSettings, info: CrawlStartInfo | null, rows: UrlRow[], records: Map<string, CrawlRecord>, findings: Finding[], coverage: Coverage | null, running: boolean, score: SiteScore | null, content?: ContentReport | null, insights?: HistoricInsights): HistoricCrawl | null {
  if (!runId || !info || !coverage || running || !rows.length || settings.fetch.auth || settings.fetch.authorised || coverage.restored?.hadCredentials) return null;
  return makeHistoricCrawl(runId, settings, info.start, (coverage.state === 'complete' && (info.sitemap?.truncated || info.sitemap?.alternatesTruncated || coverage.counts.blocked > 0)) ? 'partially-failed' : coverage.state, rows, records, findings, score, content, insights);
}

export function CrawlHistory({ runId, current, onOpenFinding, save }: { runId: string; current: HistoricCrawl | null; onOpenFinding: (id: string) => void; save?: React.ReactNode }) {
  const [history, setHistory] = useState<HistoricCrawl[]>([]);
  const [selected, select] = useState('');
  const [message, setMessage] = useState('');
  const [limit, setLimit] = useState(100);
  const [cleared, setCleared] = useState(false);
  const savedFingerprint = useRef('');
  useEffect(() => { void loadCrawlHistory().then(setHistory); }, []);
  // Auto-save terminal runs; re-running or resuming updates the same record.
  useEffect(() => {
    if (!current || cleared) return;
    const fingerprint = JSON.stringify({ ...current, date: '' });
    if (fingerprint === savedFingerprint.current) return;
    savedFingerprint.current = fingerprint;
    let cancelled = false;
    void saveCrawlHistory(current).then(async ok => {
      if (cancelled) return;
      setMessage(ok ? 'Saved locally in this browser.' : 'History could not be saved (browser storage unavailable or full).');
      if (ok) setHistory(await loadCrawlHistory());
    });
    return () => { cancelled = true; };
  }, [current, cleared]);
  const candidates = history.filter(s => s.host === current?.host && s.id !== runId);
  const previous = candidates.find(s => s.id === selected) ?? candidates[0];
  const comparison = current && previous ? compareCrawls(previous, current) : null;
  const health = current && previous ? compareHealth(previous, current, history) : null;
  const issueRows = (health?.issues ?? []).filter((c) => c.state !== 'unchanged' || c.after > 0);
  const [stateFilter, setStateFilter] = useState<'changed' | 'all'>('changed');
  const shown = issueRows.filter((c) => stateFilter === 'all' || c.state !== 'unchanged');
  const urls = (n: number) => `${n} URL${n === 1 ? '' : 's'}`;
  const why = (c: IssueChange) => [c.newUrls.length ? `${urls(c.newUrls.length)} newly affected` : '', c.fixedUrls.length ? `${urls(c.fixedUrls.length)} fixed` : '', c.firstCheckedUrls.length ? `${urls(c.firstCheckedUrls.length)} not crawled before` : '', c.unverifiedUrls.length ? `${urls(c.unverifiedUrls.length)} not re-checked (${[...new Set(c.unverifiedUrls.map((u) => UNVERIFIED_LABEL[u.reason].toLowerCase()))].join('; ')})` : ''].filter(Boolean).join(' · ');
  const exportComparison = () => {
    if (!comparison || !current || !previous) return;
    const data = toCsv([['URL', 'Change', 'Before', 'After'], ...comparison.changes.map(c => [c.url, c.change, c.before, c.after]), ...(health?.issues ?? []).flatMap(c => [['', `Issue ${c.id}: ${ISSUE_STATE_LABEL[c.state]}`, String(c.before), String(c.after)], ...c.fixedUrls.map(u => [u, `Fixed: ${c.id}`, 'affected', 'not affected']), ...c.newUrls.map(u => [u, `New: ${c.id}`, '', 'affected']), ...c.firstCheckedUrls.map(u => [u, `First checked: ${c.id}`, 'not crawled', 'affected']), ...c.unverifiedUrls.map(u => [u.url, `Not re-checked: ${c.id}`, 'affected', UNVERIFIED_LABEL[u.reason]])]), ['', 'Issue counts (observed)', '', ''], ...comparison.issueChanges.map(c => ['', c.id, String(c.before), String(c.after)])]);
    const a = document.createElement('a'); const url = URL.createObjectURL(new Blob(['\ufeff' + data], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = `${current.host} – Crawl Comparison – ${current.date.slice(0, 10)}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section id="crawl-history" className="scroll-mt-4">
    <H2>Historical crawl comparison</H2>
    <p className="text-ink-muted">The last 20 terminal public crawls are kept on this device, without raw HTML, page bodies, or credentials. Compare the current crawl with an earlier snapshot of the same host. Authenticated crawls are excluded.</p>
    <p>{message}</p>
    {save && <div className="my-3">{save}</div>}
    {!current ? <p>Finish a public crawl to compare results.</p> : !comparison ? <p>No earlier crawl of this host is saved yet.</p> : <>
      <label className="block">Compare with <select className="border rounded p-2 max-w-full" value={previous.id} onChange={e => { select(e.target.value); setLimit(100); }}>{candidates.map(s => <option key={s.id} value={s.id}>{new Date(s.date).toLocaleString()} · {s.state} · {s.urls.length} URLs · v{s.appVersion}</option>)}</select></label>
      <p>{comparison.comparable ? 'Matching crawl scope, version and complete coverage.' : 'Different settings, version or incomplete coverage: absence is not evidence of removal and issue changes are observations only.'}</p>
      {health?.score && <p>{health.score.comparable && comparison.comparable ? `Site health: ${previous.score?.overall ?? '—'} → ${current.score?.overall ?? '—'} (${health.score.delta! > 0 ? '+' : ''}${health.score.delta}).` : health.score.note ?? `Site health: ${previous.score?.overall ?? '—'} then, ${current.score?.overall ?? '—'} now. Not compared: the crawls differ in settings or completeness.`}</p>}
      {health?.issues ? <div className="mt-3">
        <div className="flex flex-wrap items-center gap-3"><h3 className="m-0 text-[17px] font-semibold">Issue states</h3>
          <label className="text-[14px]">Show <select className="border rounded p-1" value={stateFilter} onChange={(e) => setStateFilter(e.target.value as 'changed' | 'all')}><option value="changed">changed issues</option><option value="all">all issues</option></select></label></div>
        <p className="text-[14px] text-ink-muted">An issue is resolved only when every page that had it was crawled again and the check ran. Pages missing from the later crawl stay unverified, with the reason.</p>
        <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Issue</th><th scope="col">State</th><th scope="col" className="text-right">Before</th><th scope="col" className="text-right">After</th><th scope="col">Details</th></tr></thead>
          <tbody>{shown.map((c) => <tr key={c.id}><td>{c.after > 0 ? <button type="button" className="p-0 border-0 bg-transparent underline cursor-pointer text-ink text-left" onClick={() => onOpenFinding(c.id)}>{c.title}</button> : c.title}</td><td>{ISSUE_STATE_LABEL[c.state]}</td><td className="text-right tabular-nums">{c.before}</td><td className="text-right tabular-nums">{c.after}</td><td className="text-[14px]">{why(c)}</td></tr>)}</tbody></table></div>
        {shown.length === 0 && <p className="text-ink-muted">No issue changed.</p>}
      </div> : <p className="text-ink-muted">Issue states appear when both crawls were saved by version 2.0 or later.</p>}
      <p>{comparison.changes.length} URL-level changes · {comparison.issueChanges.length} changed issue counts (duplicate-analysis findings excluded).</p>
      <button className="underline" onClick={exportComparison}>Export comparison CSV</button>
      <div className="overflow-x-auto mt-3"><table className="w-full text-sm"><thead><tr><th>URL</th><th>Change</th><th>Before</th><th>After</th></tr></thead><tbody>{comparison.changes.slice(0, limit).map((c, i) => <tr key={i} className="border-t align-top"><td className="p-2 break-all">{c.url}</td><td className="p-2">{c.change}</td><td className="p-2 break-all">{c.before}</td><td className="p-2 break-all">{c.after}</td></tr>)}</tbody></table></div>
      {comparison.changes.length > limit && <button className="underline" onClick={() => setLimit(l => l + 100)}>Show 100 more</button>}
      {comparison.issueChanges.length > 0 && <ul>{comparison.issueChanges.map(c => <li key={c.id}>{c.id}: {c.before} → {c.after} ({c.delta > 0 ? '+' : ''}{c.delta})</li>)}</ul>}
    </>}
    {history.length > 0 && <button className="underline mt-3" onClick={async () => { if (window.confirm('Delete all locally saved crawl comparisons?')) { setCleared(true); const ok = await clearCrawlHistory(); if (ok) setHistory([]); setMessage(ok ? 'History deleted.' : 'Could not delete history.'); } }}>Delete local crawl history</button>}
  </section>;
}
