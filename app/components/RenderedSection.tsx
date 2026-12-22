'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Icons } from './Icons';
import { Section } from './Section';
import type { AuditResult } from './types';
import type { RenderedAudit, RenderSnapshot } from '@/lib/audit/types';

interface Props {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  onAttach?: (rendered: RenderedAudit) => void;
  autoRun?: boolean;
}

const IMPACT = {
  high: 'bg-red-50 border-red-200 text-red-800',
  medium: 'bg-amber-50 border-amber-200 text-amber-900',
  low: 'bg-gray-50 border-gray-200 text-gray-700',
} as const;

const INTERSTITIAL = { popup: 'Pop-up', app: 'App install prompt', cookie: 'Cookie/consent banner', legal: 'Legal notice' } as const;
const SERVING = {
  responsive: 'This site sends the same HTML to phones and desktops (responsive design).',
  dynamic: 'This site sends different HTML to phones and desktops (dynamic serving).',
  'separate-urls': 'Phones are sent to a separate mobile URL.',
} as const;

const ROWS: { key: keyof RenderSnapshot; label: string; show?: (v: RenderSnapshot[keyof RenderSnapshot]) => string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'metaDescription', label: 'Meta description' },
  { key: 'canonical', label: 'Canonical' },
  { key: 'robots', label: 'Robots meta' },
  { key: 'h1', label: 'H1', show: (v) => (v as string[]).join(' | ') },
  { key: 'wordCount', label: 'Words' },
  { key: 'internalLinks', label: 'Internal links' },
  { key: 'hreflangs', label: 'Hreflang tags' },
  { key: 'schemaTypes', label: 'Schema types', show: (v) => (v as string[]).join(', ') },
];

/** The page as a phone browser renders it, compared with the HTML the server sent. */
export const RenderedSection = ({ results, expanded, setExpanded, onAttach, autoRun }: Props) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const started = useRef<string | null>(null);
  const testable = /^https?:\/\//.test(results.url) && results.fetchMethod === 'url';
  const r = results.rendered;

  const start = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: results.url }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.rendered) throw new Error(data?.error || `Rendering failed (HTTP ${res.status}).`);
      onAttach?.(data as RenderedAudit);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Rendering failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const key = `${results.url}\n${results.timestamp}`;
    if (!autoRun || !testable || results.rendered || started.current === key) return;
    started.current = key;
    void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, testable, results.url, results.timestamp]);

  const status = r?.check?.status;
  const badge = status ? <span className={`px-2 py-0.5 rounded-full text-sm ${status === 'passed' ? 'bg-green-100 text-green-700' : status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}>{status === 'passed' ? 'Matches HTML' : status === 'failed' ? 'Problems found' : 'Check details'}</span> : undefined;
  const m = r?.mobile;

  return (
    <Section title="Rendered page (JavaScript and mobile)" icon={Icons.Eye} id="rendered" expanded={expanded} setExpanded={setExpanded} badge={badge}>
      <div className="mt-4 space-y-4">
        {!testable ? (
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">Rendering loads a live URL in a browser. This report was made from pasted HTML.</div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button onClick={() => void start()} disabled={loading} className="px-4 py-2 rounded-lg text-sm bg-gray-900 text-white disabled:opacity-60 flex items-center gap-2">
              {loading && <Icons.Loader />}{loading ? 'Rendering…' : r ? 'Render again' : 'Render in browser'}
            </button>
            <span className="text-xs text-gray-500">Headless Chromium at 412px like Google&apos;s smartphone crawler, plus 360px and a desktop version for comparison.{r ? ` Rendered ${new Date(r.fetchedAt).toLocaleString()} in ${((r.durationMs || 0) / 1000).toFixed(1)} s.` : ''}</span>
          </div>
        )}
        {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-sm text-red-800">{error}</div>}

        {r?.rendered && (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_220px] gap-6">
            <div className="space-y-4">
              {r.check && <p className="text-sm text-gray-700">{r.check.evidence}</p>}
              {(r.differences?.length ?? 0) > 0 ? (
                <div className="space-y-2">
                  <h3 className="font-semibold text-gray-800">What changes when JavaScript runs</h3>
                  {r.differences!.map((d) => (
                    <div key={d.id} className={`p-3 rounded-lg border text-sm ${IMPACT[d.impact]}`}>
                      <div className="font-medium">{d.label} <span className="text-xs font-normal opacity-75">· {d.impact} impact</span></div>
                      <div className="mt-1 text-xs grid grid-cols-[90px_1fr] gap-x-2"><span className="opacity-70">Server HTML</span><span className="break-all">{d.raw}</span><span className="opacity-70">After JS</span><span className="break-all">{d.rendered}</span></div>
                      <p className="mt-1">{d.note}</p>
                    </div>
                  ))}
                </div>
              ) : r.raw ? (
                <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-sm text-green-800">The server HTML already holds the title, meta tags, headings, text and links. Search engines and AI crawlers that do not run JavaScript see the same page.</div>
              ) : null}

              {m && (
                <div>
                  <h3 className="font-semibold text-gray-800 mb-2">Mobile layout</h3>
                  <ul className="text-sm space-y-1">
                    <li className={m.horizontalOverflow ? 'text-red-700' : 'text-gray-700'}>{m.horizontalOverflow ? `Wider than the screen: ${m.documentWidth}px on ${m.viewportWidth}px${m.overflowElements?.length ? ` (${m.overflowElements.join(', ')})` : ''}` : `Fits the ${m.viewportWidth}px screen`}</li>
                    <li className={m.viewportMeta ? 'text-gray-700' : 'text-red-700'}>Viewport meta: {m.viewportMeta || 'missing'}</li>
                    <li className={m.smallTapTargets > 3 ? 'text-amber-800' : 'text-gray-700'}>Crowded tap targets under 24px: {m.smallTapTargets}{m.tapTargetExamples.length ? ` (${m.tapTargetExamples.join('; ')})` : ''}</li>
                    <li className={m.smallTextShare > 25 ? 'text-amber-800' : 'text-gray-700'}>Text under 12px: {m.smallTextShare}% of the visible text</li>
                    {m.narrow && <li className={m.narrow.horizontalOverflow && !m.horizontalOverflow ? 'text-amber-800' : 'text-gray-700'}>On a 360px phone: {m.narrow.horizontalOverflow ? `${m.narrow.documentWidth}px wide${m.narrow.overflowElements?.length ? ` (${m.narrow.overflowElements.join(', ')})` : ''}` : 'fits'}</li>}
                    <li className={!m.interstitial ? 'text-gray-700' : (m.interstitial.kind === 'popup' || m.interstitial.kind === 'app') && m.interstitial.coverage >= 50 ? 'text-red-700' : 'text-amber-800'}>
                      Pop-ups 2.5 s after load: {m.interstitial ? `${INTERSTITIAL[m.interstitial.kind]} covering ${m.interstitial.coverage}% of the screen${m.interstitial.scrollLocked ? ', page scroll locked' : ''}${m.interstitial.text ? ` ("${m.interstitial.text.slice(0, 60)}")` : ''}` : 'none'}
                    </li>
                  </ul>
                </div>
              )}

              {r.parity ? (
                <div>
                  <h3 className="font-semibold text-gray-800 mb-1">Mobile version vs desktop version</h3>
                  <p className="text-xs text-gray-500 mb-2">Google indexes the mobile version only. {SERVING[r.parity.serving]}</p>
                  {r.parity.differences.length ? (
                    <div className="space-y-2">
                      {r.parity.differences.map((d) => (
                        <div key={d.id} className={`p-3 rounded-lg border text-sm ${IMPACT[d.impact]}`}>
                          <div className="font-medium">{d.label} <span className="text-xs font-normal opacity-75">· {d.impact} impact</span></div>
                          <div className="mt-1 text-xs grid grid-cols-[90px_1fr] gap-x-2"><span className="opacity-70">Mobile</span><span className="break-all">{d.mobile}</span><span className="opacity-70">Desktop</span><span className="break-all">{d.desktop}</span></div>
                          <p className="mt-1">{d.note}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-sm text-green-800">Text, headings, links, structured data, hreflang and meta tags are the same on mobile and desktop ({r.rendered.wordCount} words, {r.rendered.internalLinks} internal links on mobile).</div>
                  )}
                </div>
              ) : r.desktop?.error ? (
                <p className="text-xs text-gray-500">Desktop version not compared: {r.desktop.error}</p>
              ) : null}

              {((r.jsErrors?.length ?? 0) > 0 || (r.failedRequests?.length ?? 0) > 0) && (
                <details>
                  <summary className="text-sm font-medium text-gray-800 cursor-pointer">{r.jsErrors?.length || 0} script errors, {r.failedRequests?.length || 0} failed requests</summary>
                  <ul className="mt-2 text-xs text-gray-700 space-y-1 break-all">
                    {r.jsErrors?.map((e, i) => <li key={`e${i}`}>Error: {e}</li>)}
                    {r.failedRequests?.map((e, i) => <li key={`f${i}`}>Failed: {e}</li>)}
                  </ul>
                  <p className="mt-1 text-xs text-gray-500">Scripts that wait for a click or scroll (delayed loading) can throw errors here; Googlebot does not click or scroll either.</p>
                </details>
              )}

              {r.raw && (
                <details>
                  <summary className="text-sm font-medium text-gray-800 cursor-pointer">Server HTML and rendered page side by side</summary>
                  <div className="overflow-x-auto mt-2">
                    <table className="w-full text-xs">
                      <thead><tr className="text-left text-gray-500"><th className="py-1 pr-2">Field</th><th className="py-1 pr-2">Server HTML</th><th className="py-1">After JavaScript</th></tr></thead>
                      <tbody className="divide-y">
                        {ROWS.map(({ key, label, show }) => {
                          const a = r.raw![key], b = r.rendered![key];
                          const fa = show ? show(a) : String(a ?? ''), fb = show ? show(b) : String(b ?? '');
                          return <tr key={key} className={fa !== fb ? 'bg-amber-50' : ''}><td className="py-1 pr-2 text-gray-500">{label}</td><td className="py-1 pr-2 break-all">{fa || '(none)'}</td><td className="py-1 break-all">{fb || '(none)'}</td></tr>;
                        })}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
            {r.screenshot && (
              <figure className="justify-self-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.screenshot} alt="The page's first screen on a phone, as rendered" className="w-[206px] rounded-xl border border-gray-300 shadow" />
                <figcaption className="text-xs text-gray-500 mt-1 text-center">First screen on a phone</figcaption>
              </figure>
            )}
          </div>
        )}
      </div>
    </Section>
  );
};
