'use client';
import { useEffect, useMemo, useState, useRef } from 'react';
import { makeHistoricCrawl, compareCrawls, type HistoricCrawl } from '@/lib/crawl/history';
import type { CrawlRecord, CrawlSettings, CrawlStartInfo } from '@/lib/crawl/engine';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { Finding } from '@/lib/crawl/findings';
import type { Coverage } from './CrawlCoverage';
import { loadCrawlHistory, saveCrawlHistory, clearCrawlHistory } from './persist';
import { H2 } from '../shell/Brand';
import { toCsv } from '../utils';

export function CrawlHistory({ runId, settings, info, rows, records, findings, coverage, running }: {
  runId: string; settings: CrawlSettings; info: CrawlStartInfo | null; rows: UrlRow[]; records: Map<string, CrawlRecord>; findings: Finding[]; coverage: Coverage | null; running: boolean;
}) {
  const [history, setHistory] = useState<HistoricCrawl[]>([]);
  const [selected, select] = useState('');
  const [message, setMessage] = useState('');
  const [limit, setLimit] = useState(100);
  const [cleared, setCleared] = useState(false);
  const savedFingerprint = useRef('');
  const current = useMemo(() => {
    if (!runId || !info || !coverage || running || !rows.length || settings.fetch.auth || settings.fetch.authorised || coverage.restored?.hadCredentials) return null;
    return makeHistoricCrawl(runId, settings, info.start, (coverage.state === 'complete' && (info.sitemap?.truncated || info.sitemap?.alternatesTruncated || coverage.counts.blocked > 0)) ? 'partially-failed' : coverage.state, rows, records, findings);
  }, [runId, settings, info, rows, records, findings, coverage, running]);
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
  const exportComparison = () => {
    if (!comparison || !current || !previous) return;
    const data = toCsv([['URL', 'Change', 'Before', 'After'], ...comparison.changes.map(c => [c.url, c.change, c.before, c.after]), ['', 'Issue counts (observed)', '', ''], ...comparison.issueChanges.map(c => ['', c.id, String(c.before), String(c.after)])]);
    const a = document.createElement('a'); const url = URL.createObjectURL(new Blob(['\ufeff' + data], { type: 'text/csv;charset=utf-8' }));
    a.href = url; a.download = current.host + '-crawl-comparison-' + current.date.slice(0, 10) + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section id="crawl-history" className="scroll-mt-4">
    <H2>Historical crawl comparison</H2>
    <p className="text-ink-muted">The last 20 terminal public crawls are kept on this device, without raw HTML, page bodies, or credentials. Compare the current crawl with an earlier snapshot of the same host. Authenticated crawls are excluded.</p>
    <p>{message}</p>
    {!current ? <p>Finish a public crawl to compare results.</p> : !comparison ? <p>No earlier crawl of this host is saved yet.</p> : <>
      <label className="block">Compare with <select className="border rounded p-2 max-w-full" value={previous.id} onChange={e => { select(e.target.value); setLimit(100); }}>{candidates.map(s => <option key={s.id} value={s.id}>{new Date(s.date).toLocaleString()} · {s.state} · {s.urls.length} URLs · v{s.appVersion}</option>)}</select></label>
      <p>{comparison.comparable ? 'Matching crawl scope, version and complete coverage.' : 'Different settings, version or incomplete coverage: absence is not evidence of removal and issue changes are observations only.'}</p>
      <p>{comparison.changes.length} URL-level changes · {comparison.issueChanges.length} changed issue counts (duplicate-analysis findings excluded).</p>
      <button className="underline" onClick={exportComparison}>Export comparison CSV</button>
      <div className="overflow-x-auto mt-3"><table className="w-full text-sm"><thead><tr><th>URL</th><th>Change</th><th>Before</th><th>After</th></tr></thead><tbody>{comparison.changes.slice(0, limit).map((c, i) => <tr key={i} className="border-t align-top"><td className="p-2 break-all">{c.url}</td><td className="p-2">{c.change}</td><td className="p-2 break-all">{c.before}</td><td className="p-2 break-all">{c.after}</td></tr>)}</tbody></table></div>
      {comparison.changes.length > limit && <button className="underline" onClick={() => setLimit(l => l + 100)}>Show 100 more</button>}
      {comparison.issueChanges.length > 0 && <ul>{comparison.issueChanges.map(c => <li key={c.id}>{c.id}: {c.before} → {c.after} ({c.delta > 0 ? '+' : ''}{c.delta})</li>)}</ul>}
    </>}
    {history.length > 0 && <button className="underline mt-3" onClick={async () => { if (window.confirm('Delete all locally saved crawl comparisons?')) { setCleared(true); const ok = await clearCrawlHistory(); if (ok) setHistory([]); setMessage(ok ? 'History deleted.' : 'Could not delete history.'); } }}>Delete local crawl history</button>}
  </section>;
}
