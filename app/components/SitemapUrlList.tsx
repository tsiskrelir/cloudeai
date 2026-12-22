'use client';

import React, { useMemo, useState } from 'react';
import { Icons } from './Icons';
import { COLORS } from './constants';

const BATCH = 50;

interface Props {
  urls: string[];
  scan: Record<string, { score?: number; error?: string; scanning?: boolean }>;
  loading: boolean;
  onScan: (start: number, count?: number) => void;
  onShow: (url: string) => void;
  shownUrl?: string;
}

/** Every URL from the sitemap, with its scan state; scanned in batches of 50. */
export const SitemapUrlList = ({ urls, scan, loading, onScan, onShow, shownUrl }: Props) => {
  const [filter, setFilter] = useState('');
  const [only, setOnly] = useState<'all' | 'scanned' | 'failed' | 'pending'>('all');

  // The next batch starts at the first URL not scanned yet.
  const next = urls.findIndex((u) => !scan[u]);
  const scanned = urls.filter((u) => scan[u]?.score !== undefined);
  const failed = urls.filter((u) => scan[u]?.error);
  const avg = scanned.length ? Math.round(scanned.reduce((t, u) => t + (scan[u].score || 0), 0) / scanned.length) : null;

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return urls
      .map((u, i) => ({ u, i }))
      .filter(({ u }) => !q || u.toLowerCase().includes(q))
      .filter(({ u }) => only === 'all' || (only === 'scanned' ? scan[u]?.score !== undefined : only === 'failed' ? !!scan[u]?.error : !scan[u]));
  }, [urls, filter, only, scan]);

  const batchLabel = (start: number) => `${start + 1}–${Math.min(start + BATCH, urls.length)}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {next >= 0 ? (
          <button
            onClick={() => onScan(next)}
            disabled={loading}
            className="px-5 py-2.5 font-semibold rounded-xl disabled:bg-gray-300 disabled:cursor-not-allowed flex items-center gap-2 hover:opacity-90"
            style={{ backgroundColor: COLORS.accent, color: COLORS.primary }}
          >
            {loading ? <Icons.Loader /> : <Icons.Play />}
            {loading ? 'Scanning…' : next === 0 ? `Scan first ${Math.min(BATCH, urls.length)} (URLs ${batchLabel(0)})` : `Scan next ${Math.min(BATCH, urls.length - next)} (URLs ${batchLabel(next)})`}
          </button>
        ) : (
          <span className="px-3 py-2 rounded-lg bg-green-50 text-green-800 text-sm font-medium">All {urls.length} URLs scanned</span>
        )}
        {failed.length > 0 && !loading && (
          <button onClick={() => onScanFailed(urls, scan, onScan)} className="px-3 py-2 rounded-lg text-sm border border-red-200 text-red-700 hover:bg-red-50">
            Retry {failed.length} failed
          </button>
        )}
        <span className="text-sm text-gray-600">
          {scanned.length} of {urls.length} scanned{failed.length ? `, ${failed.length} failed` : ''}{avg !== null ? ` · average score ${avg}` : ''}
        </span>
      </div>

      {urls.length > 0 && (
        <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div className="h-full rounded-full transition-all" style={{ width: `${((scanned.length + failed.length) / urls.length) * 100}%`, backgroundColor: COLORS.accent }} />
        </div>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter URLs…" className="flex-1 min-w-[12rem] px-3 py-1.5 border rounded-lg text-sm" />
        {(['all', 'pending', 'scanned', 'failed'] as const).map((k) => (
          <button key={k} onClick={() => setOnly(k)} className={`px-2.5 py-1 rounded-lg text-xs ${only === k ? 'text-white' : 'bg-gray-100 text-gray-700'}`} style={only === k ? { backgroundColor: COLORS.primary } : {}}>
            {k === 'all' ? `All (${urls.length})` : k === 'pending' ? `Not scanned (${urls.length - scanned.length - failed.length})` : k === 'scanned' ? `Scanned (${scanned.length})` : `Failed (${failed.length})`}
          </button>
        ))}
      </div>

      <div className="max-h-96 overflow-auto border border-gray-200 rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-600 sticky top-0">
            <tr><th className="p-2 text-right w-12">#</th><th className="p-2 text-left">URL</th><th className="p-2 text-left w-40">Result</th></tr>
          </thead>
          <tbody>
            {rows.map(({ u, i }) => {
              const st = scan[u];
              const batchStart = i % BATCH === 0 && only === 'all' && !filter;
              return (
                <tr key={u} className={`border-t ${batchStart && i > 0 ? 'border-t-2 border-gray-300' : 'border-gray-100'} ${shownUrl === u ? 'bg-blue-50' : ''}`}>
                  <td className="p-2 text-right text-gray-400 font-mono">{i + 1}</td>
                  <td className="p-2 font-mono break-all text-gray-700">{u}</td>
                  <td className="p-2">
                    {st?.scanning && <span className="text-gray-500">queued in this batch</span>}
                    {st?.score !== undefined && (
                      <button onClick={() => onShow(u)} className="inline-flex items-center gap-1.5 hover:underline" title="Show this page's report">
                        <span className={`w-2.5 h-2.5 rounded-full ${st.score >= 70 ? 'bg-green-500' : st.score >= 50 ? 'bg-yellow-500' : 'bg-red-500'}`} />
                        score {st.score} · show
                      </button>
                    )}
                    {st?.error && <span className="text-red-600" title={st.error}>failed: {st.error.slice(0, 40)}</span>}
                    {!st && <span className="text-gray-400">not scanned</span>}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={3} className="p-3 text-center text-gray-500">No URLs match.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-500">Each URL gets the full audit. A batch of 50 takes a few minutes; results add up, and you can open any scanned page from this list or from the results bar below.</p>
    </div>
  );
};

/** Rescan the failed URLs, one contiguous run at a time. */
function onScanFailed(urls: string[], scan: Props['scan'], onScan: Props['onScan']) {
  const first = urls.findIndex((u) => scan[u]?.error);
  if (first < 0) return;
  let end = first;
  while (end < urls.length && end - first < BATCH && scan[urls[end]]?.error) end++;
  onScan(first, end - first);
}
