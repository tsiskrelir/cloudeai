'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Icons } from './Icons';
import { Section } from './Section';
import { DonutChart } from './charts';
import type { AuditResult } from './types';
import type { FieldCategory, PageSpeedRun, PageSpeedStrategy } from '@/lib/fetch/pagespeed';

// Google's thresholds: good up to the first value, poor above the second.
export const CWV_THRESHOLDS = {
  lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800], tbt: [200, 600], si: [3400, 5800],
} as const;
type MetricKey = keyof typeof CWV_THRESHOLDS;

export const rate = (key: MetricKey, v: number): FieldCategory => (v <= CWV_THRESHOLDS[key][0] ? 'good' : v <= CWV_THRESHOLDS[key][1] ? 'needs-improvement' : 'poor');
export const formatMetric = (key: MetricKey, v: number) => (key === 'cls' ? v.toFixed(2) : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const TONE: Record<FieldCategory, { text: string; bg: string; label: string }> = {
  good: { text: 'text-green-700', bg: 'bg-green-50 border-green-200', label: 'Good' },
  'needs-improvement': { text: 'text-yellow-700', bg: 'bg-yellow-50 border-yellow-200', label: 'Needs improvement' },
  poor: { text: 'text-red-700', bg: 'bg-red-50 border-red-200', label: 'Poor' },
};
const scoreColor = (s: number) => (s >= 90 ? '#10b981' : s >= 50 ? '#f59e0b' : '#ef4444');

interface Props {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  /** Stores a finished run with the audit (and its history entry). */
  onAttach?: (run: PageSpeedRun) => void;
  /** Start the mobile test by itself when none is stored. */
  autoRun?: boolean;
}

export const PageSpeedSection = ({ results, expanded, setExpanded, onAttach, autoRun }: Props) => {
  const [loading, setLoading] = useState<PageSpeedStrategy | null>(null);
  const [error, setError] = useState<Partial<Record<PageSpeedStrategy, string>>>({});
  const [view, setView] = useState<PageSpeedStrategy>('mobile');
  const started = useRef<string | null>(null);
  const testable = /^https?:\/\//.test(results.url) && results.fetchMethod === 'url';
  const runs = results.pageSpeed || {};
  const run = runs[view];

  const start = async (strategy: PageSpeedStrategy) => {
    setView(strategy);
    setLoading(strategy);
    setError((e) => ({ ...e, [strategy]: undefined }));
    try {
      const res = await fetch('/api/pagespeed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: results.url, strategy }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.result) throw new Error(data?.error || `PageSpeed test failed (HTTP ${res.status}).`);
      onAttach?.(data as PageSpeedRun);
    } catch (e) {
      setError((prev) => ({ ...prev, [strategy]: e instanceof Error ? e.message : 'PageSpeed test failed.' }));
    } finally {
      setLoading(null);
    }
  };

  useEffect(() => {
    const key = `${results.url}\n${results.timestamp}`;
    if (!autoRun || !testable || results.pageSpeed?.mobile || started.current === key) return;
    started.current = key;
    void start('mobile');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, testable, results.url, results.timestamp]);

  const field = run?.result.fieldData;
  const badge = field?.overall
    ? <span className={`px-2 py-0.5 rounded-full text-sm ${TONE[field.overall].bg} ${TONE[field.overall].text}`}>{field.overall === 'good' ? 'CWV passed' : 'CWV not passed'}</span>
    : run ? <span className="px-2 py-0.5 rounded-full text-sm bg-gray-100 text-gray-700">Lab {run.result.score}</span> : undefined;

  return (
    <Section title="Core Web Vitals (PageSpeed Insights)" icon={Icons.Zap} id="pagespeed" expanded={expanded} setExpanded={setExpanded} badge={badge}>
      <div className="mt-4 space-y-4">
        {!testable ? (
          <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
            PageSpeed Insights tests a live URL. This report was made from pasted HTML, so there is nothing for Google to load.
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2" data-export-exclude="true">
            {(['mobile', 'desktop'] as const).map((s) => (
              <button key={s} onClick={() => (runs[s] && view !== s ? setView(s) : start(s))} disabled={!!loading}
                className={`px-3 py-1.5 rounded-lg text-sm border ${view === s ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'} disabled:opacity-60`}>
                {loading === s ? `Testing ${s}…` : runs[s] ? (view === s ? `Re-run ${s}` : `Show ${s}`) : `Run ${s} test`}
              </button>
            ))}
            {loading && <span className="text-xs text-gray-500">Google loads the page in a real browser; this takes 15-60 seconds.</span>}
          </div>
        )}

        {error[view] && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error[view]}</div>
        )}

        {testable && !run && !loading && !error[view] && (
          <div className="text-sm text-gray-600">No {view} test yet.</div>
        )}

        {run && (
          <>
            <div className="text-xs text-gray-500">
              {run.strategy === 'mobile' ? 'Mobile (simulated mid-range phone, slow 4G)' : 'Desktop'} · tested {new Date(run.fetchedAt).toLocaleString('en-GB')}
              {run.result.finalUrl && run.result.finalUrl !== run.url ? ` · ended on ${run.result.finalUrl}` : ''}
            </div>

            {/* Field data: what Google ranks on */}
            <div>
              <div className="text-sm font-medium text-gray-700 mb-2">
                Real users (Chrome UX Report, 28 days){field ? ` · ${field.scope === 'page' ? 'this URL' : 'whole site (this URL has too little traffic)'}` : ''}
              </div>
              {field ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {([['lcp', 'Largest Contentful Paint'], ['inp', 'Interaction to Next Paint'], ['cls', 'Cumulative Layout Shift']] as const).map(([k, label]) => {
                      const m = field[k];
                      return (
                        <div key={k} className={`p-3 rounded-lg border ${m ? TONE[m.category].bg : 'bg-gray-50 border-gray-200'}`}>
                          <div className="text-xs text-gray-600">{label} (p75)</div>
                          <div className={`text-xl font-bold ${m ? TONE[m.category].text : 'text-gray-400'}`}>{m ? formatMetric(k, m.p75) : 'no data'}</div>
                          {m && <div className={`text-xs ${TONE[m.category].text}`}>{TONE[m.category].label}</div>}
                        </div>
                      );
                    })}
                  </div>
                  <div className="text-xs text-gray-500 mt-2">
                    {field.overall ? `Core Web Vitals assessment: ${field.overall === 'good' ? 'passed' : 'not passed'}.` : ''} Google uses these real-user figures (75th percentile) in ranking, not the lab score below.
                    {field.fcp ? ` FCP ${formatMetric('fcp', field.fcp.p75)}.` : ''}{field.ttfb ? ` TTFB ${formatMetric('ttfb', field.ttfb.p75)}.` : ''}
                  </div>
                </>
              ) : (
                <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-600">
                  No real-user data: Chrome has too few visits to this URL and site to report Core Web Vitals. The lab test below is the only measurement.
                </div>
              )}
            </div>

            {/* Lab test */}
            <div className="flex flex-col md:flex-row gap-6 items-start">
              <div className="flex items-center gap-4">
                <div className="relative">
                  <DonutChart value={run.result.score} size={96} strokeWidth={9} color={scoreColor(run.result.score)} />
                  <div className="absolute inset-0 flex items-center justify-center"><span className="text-xl font-bold">{run.result.score}</span></div>
                </div>
                <div className="text-sm text-gray-600">Lighthouse<br />performance<br /><span className="text-xs text-gray-400">one lab visit</span></div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-2 flex-1">
                {([['fcp', 'First Contentful Paint'], ['lcp', 'Largest Contentful Paint'], ['tbt', 'Total Blocking Time'], ['cls', 'Cumulative Layout Shift'], ['si', 'Speed Index'], ['ttfb', 'Server response']] as const).map(([k, label]) => {
                  const v = run.result.metrics[k];
                  if (v == null || (k !== 'cls' && !v)) return null;
                  const tone = TONE[rate(k, v)];
                  return (
                    <div key={k} className="p-2 rounded border border-gray-200">
                      <div className="text-xs text-gray-500">{label}</div>
                      <div className={`font-semibold ${tone.text}`}>{formatMetric(k, v)}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {run.result.categories && (
              <div className="flex flex-wrap gap-2 text-sm">
                {([['accessibility', 'Accessibility'], ['bestPractices', 'Best practices'], ['seo', 'Lighthouse SEO']] as const).map(([k, label]) => {
                  const v = run.result.categories?.[k];
                  return v == null ? null : <span key={k} className="px-2 py-1 rounded bg-gray-100 text-gray-700">{label}: <strong style={{ color: scoreColor(v) }}>{v}</strong></span>;
                })}
              </div>
            )}

            {run.result.lcpElement && (
              <div>
                <div className="text-sm font-medium text-gray-700 mb-1">LCP element</div>
                <code className="block text-xs bg-gray-50 border border-gray-200 rounded p-2 break-all">{run.result.lcpElement}</code>
              </div>
            )}

            {run.result.opportunities.length > 0 && (
              <div>
                <div className="text-sm font-medium text-gray-700 mb-2">What to improve</div>
                <ul className="space-y-1">
                  {run.result.opportunities.map((o) => (
                    <li key={o.id} className="text-sm p-2 rounded bg-yellow-50 border border-yellow-100">
                      <span className="font-medium text-gray-800">{o.title}</span>{o.savings ? <span className="text-gray-500"> · {o.savings}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {run.result.diagnostics.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm font-medium text-gray-600">Diagnostics ({run.result.diagnostics.length})</summary>
                <ul className="mt-2 space-y-1">
                  {run.result.diagnostics.map((d) => <li key={d.id} className="text-sm text-gray-700">{d.title}</li>)}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </Section>
  );
};
