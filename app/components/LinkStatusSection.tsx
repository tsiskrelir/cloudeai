'use client';

// Every link on the page with its HTTP answer. The audit checks a sample; this
// section checks all unique targets in batches through /api/audit/links and
// attaches the signed batches to the audit (lib/audit/linkCheck.ts), which
// replaces the sampled link findings in issues, score and exports.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Section } from './Section';
import { Paged, Url } from './crawl/ui';
import { btn } from './shell/Brand';
import { toCsv, reportFilename } from './utils';
import type { AuditResult } from './types';
import { LINK_BATCH_SIZE, chainText, linkCheckView, manifestTargets, sortRows, type LinkBatch, type LinkCheckAttachment, type LinkKind, type LinkState } from '@/lib/audit/linkCheck';

interface Props {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onAttach?: (linkCheck: LinkCheckAttachment) => void;
  autoRun?: boolean;
}

const STATE: Record<LinkState, { label: string; cls: string; hint: string }> = {
  broken: { label: 'Broken', cls: 'bg-red-100 text-red-800', hint: '404 or 410, also after redirects, or a redirect loop' },
  unreachable: { label: 'Domain not found', cls: 'bg-red-100 text-red-800', hint: 'The domain does not resolve (DNS)' },
  'server-error': { label: 'Server error', cls: 'bg-orange-100 text-orange-800', hint: '5xx twice in a row (503 is treated as temporary)' },
  redirect: { label: 'Redirect', cls: 'bg-amber-100 text-amber-800', hint: 'Redirects, then loads' },
  unverified: { label: 'Not verified', cls: 'bg-gray-100 text-gray-700', hint: 'Blocked, rate limited, login required or timed out: no conclusion' },
  ok: { label: 'OK', cls: 'bg-green-100 text-green-800', hint: '2xx without redirects' },
};
const sameHost = (a: string, b: string) => { try { return new URL(a).host === new URL(b).host; } catch { return null; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const LinkStatusSection = ({ results, expanded, setExpanded, onAttach, autoRun }: Props) => {
  const manifest = results.linkManifest;
  const view = useMemo(() => linkCheckView(results), [results]);
  const total = manifest ? manifestTargets(manifest).length : 0;
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [state, setState] = useState<'all' | LinkState | 'problems'>('problems');
  const [kind, setKind] = useState<'all' | LinkKind>('all');
  const [query, setQuery] = useState('');
  const started = useRef<string | null>(null);

  const start = async () => {
    if (!manifest) return;
    setRunning(true);
    setError('');
    const batches: LinkBatch[] = [...(results.linkCheck?.batches ?? [])];
    const done = new Set(batches.map((b) => b.from));
    try {
      for (let from = 0; from < total; from += LINK_BATCH_SIZE) {
        if (done.has(from)) continue;
        let attempt = 0;
        for (;;) {
          const res = await fetch('/api/audit/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ manifest, from }) });
          const data = await res.json().catch(() => null);
          if (res.status === 429 && attempt < 3) { attempt++; await sleep(Math.min(30, Number(res.headers.get('Retry-After')) || 10) * 1000); continue; }
          if (!res.ok || !data?.links) throw new Error(data?.error || `Link check failed (HTTP ${res.status}).`);
          batches.push(data as LinkBatch);
          break;
        }
        // Attach after every batch: the table, issues and score fill in as the check runs.
        onAttach?.({ url: results.url, total, batches: [...batches] });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Link check failed.');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    const key = `${results.url}\n${results.timestamp}`;
    if (!autoRun || !manifest || !total || (view?.complete ?? false) || started.current === key) return;
    started.current = key;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, results.url, results.timestamp, !!manifest]);

  if (results.fetchMethod !== 'url') return null;
  const rows = view ? sortRows(view.rows) : [];
  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => (kind === 'all' || r.kind === kind)
    && (state === 'all' || (state === 'problems' ? !['ok', 'redirect'].includes(r.state) || (r.state === 'redirect' && r.kind === 'internal') : r.state === state))
    && (!q || r.href.toLowerCase().includes(q) || (r.finalUrl ?? '').toLowerCase().includes(q) || r.anchors.some((a) => a.toLowerCase().includes(q))));
  const problems = view ? view.counts.broken + view.counts.unreachable + view.counts['server-error'] : 0;
  const badge = running ? <span className="px-2 py-0.5 rounded-full text-sm bg-gray-100 text-gray-700">Checking {view?.checked ?? 0} of {total}…</span>
    : view ? <span className={`px-2 py-0.5 rounded-full text-sm ${problems ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>{problems ? `${problems} problem link(s)` : `${view.checked} links answer`}</span> : undefined;

  const download = () => {
    if (!view) return;
    const csv = toCsv([['URL', 'Type', 'State', 'Status chain', 'First status', 'Final status', 'Final URL', 'Anchor texts', 'Times linked', 'rel', 'Error'],
      ...sortRows(view.rows).map((r) => [r.href, r.kind, STATE[r.state].label, chainText(r), r.status || '', r.finalStatus || '', r.finalUrl ?? '', r.anchors.join(' | '), r.count, r.rel ?? '', r.error ?? ''])]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = reportFilename(results, 'csv').replace(/\.csv$/, ' - link status.csv');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <Section title="Link status (all links)" id="link-status" expanded={expanded} setExpanded={setExpanded} badge={badge}>
      <div className="mt-4 flex flex-col gap-3 text-[15px]">
        {manifest && !total ? (
          <p className="m-0 text-ink-muted">The page has no links to check.</p>
        ) : !manifest ? (
          <p className="m-0 text-ink-muted">This report was made before the full link check existed (or from pasted HTML). Run the audit again to check every link.</p>
        ) : (
          <p className="m-0 text-ink-muted">
            Every unique link target on the page ({total}{view && view.onPage > total ? ` of ${view.onPage}; the first ${total} are checked` : ''}), internal and external, through every redirect.
            Links answering 401, 403, 429 or 503, timeouts and bot walls are <em>not verified</em>: they are neither counted as broken nor as working.
          </p>
        )}
        {manifest && total > 0 && (
          <div className="flex flex-wrap items-center gap-2" data-export-exclude="true">
            {(!view || !view.complete) && <button type="button" className={btn.secondary} disabled={running} onClick={() => void start()}>{running ? `Checking ${view?.checked ?? 0} of ${total}…` : view ? 'Continue checking' : 'Check all links'}</button>}
            {view && <button type="button" className={btn.secondary} onClick={download}>Download CSV</button>}
          </div>
        )}
        {running && <div className="h-2 rounded bg-gray-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={view?.checked ?? 0}><div className="h-full bg-ink" style={{ width: `${total ? Math.round(100 * (view?.checked ?? 0) / total) : 0}%` }} /></div>}
        {error && <p className="m-0 text-red-700">{error}</p>}
        {view && (
          <>
            <div className="flex flex-wrap gap-2" data-export-exclude="true">
              {(['problems', 'all', 'broken', 'unreachable', 'server-error', 'redirect', 'unverified', 'ok'] as const).map((s) => {
                const n = s === 'all' ? view.checked : s === 'problems' ? rows.filter((r) => !['ok', 'redirect'].includes(r.state) || (r.state === 'redirect' && r.kind === 'internal')).length : view.counts[s];
                if (s !== 'all' && s !== 'problems' && !n) return null;
                return (
                  <button key={s} type="button" aria-pressed={state === s} title={s in STATE ? STATE[s as LinkState].hint : undefined} onClick={() => setState(s)}
                    className={`px-3 py-1 rounded-full border text-[14px] ${state === s ? 'border-ink bg-ink text-white' : 'border-line bg-white'}`}>
                    {s === 'all' ? 'All' : s === 'problems' ? 'Needs attention' : STATE[s].label} ({n})
                  </button>
                );
              })}
              <select aria-label="Link type" value={kind} onChange={(e) => setKind(e.target.value as 'all' | LinkKind)} className="px-2 py-1 rounded border border-line text-[14px]">
                <option value="all">Internal and external</option><option value="internal">Internal only</option><option value="external">External only</option>
              </select>
              <input aria-label="Search links" placeholder="Search URL or anchor" value={query} onChange={(e) => setQuery(e.target.value)} className="px-2 py-1 rounded border border-line text-[14px] min-w-[200px]" />
            </div>
            {!shown.length ? <p className="m-0 text-ink-muted">{state === 'problems' ? 'No problem links among those checked.' : 'No links match.'}</p> : (
              <div className="overflow-x-auto border border-line rounded-[10px]">
                <Paged items={shown} size={50} render={(slice) => (
                  <table className="w-full min-w-[760px] text-[14px] border-collapse">
                    <thead><tr className="text-left bg-gray-50">
                      <th className="px-3 py-2">Link</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">State</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Final URL / reason</th>
                    </tr></thead>
                    <tbody>
                      {slice.map((r) => (
                        <tr key={r.href} className="border-t border-line-row align-top">
                          <td className="px-3 py-2 max-w-[340px]"><Url u={r.href} full={r.kind === 'external'} />{r.anchors.length > 0 && <div className="text-ink-muted text-[13px]">“{r.anchors.join('”, “')}”{r.count > 1 ? ` · linked ${r.count}×` : ''}</div>}</td>
                          <td className="px-3 py-2">{r.kind === 'internal' ? 'Internal' : 'External'}{r.pagination ? ' · pagination' : ''}</td>
                          <td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full whitespace-nowrap ${STATE[r.state].cls}`} title={STATE[r.state].hint}>{STATE[r.state].label}</span></td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono">{chainText(r)}</td>
                          <td className="px-3 py-2 max-w-[300px]">{r.chain.length > 1 && r.finalUrl ? <Url u={r.finalUrl} full={sameHost(r.finalUrl, results.url) === false} /> : null}{r.error && <div className="text-ink-muted text-[13px]">{r.error}</div>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )} />
              </div>
            )}
          </>
        )}
      </div>
    </Section>
  );
};
