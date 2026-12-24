'use client';
// Site health dashboard: the full-site score, verification coverage, issue
// changes since the previous comparable crawl, top recommendations, and the
// sections and pages most affected. Every number links to its evidence.
import React, { useEffect, useMemo, useState } from 'react';
import type { SiteScore, Severity } from '@/lib/crawl/scoringTypes';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { Finding } from '@/lib/crawl/findings';
import { issueSnapshots } from '@/lib/crawl/scoring';
import { compareHealth, previousComparable, type HistoricCrawl } from '@/lib/crawl/history';
import { countStates, ISSUE_STATE_LABEL, type IssueState } from '@/lib/crawl/issueStates';
import { loadCrawlHistory } from './persist';
import { H2 } from '../shell/Brand';
import { CHIP, card, Url } from './ui';

export const SERIES = '#257de0';
const BAND: [number, string, string, string][] = [
  [90, 'Good', '✓', '#0aac23'],
  [70, 'Needs work', '!', '#fbb315'],
  [50, 'Poor', '▲', '#e8710a'],
  [0, 'Critical', '✕', '#dc3c3d'],
];
export const band = (n: number) => BAND.find(([min]) => n >= min)!;
const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'advice'];
const STATE_ORDER: IssueState[] = ['new', 'worsened', 'reappeared', 'improved', 'resolved', 'unchanged', 'unverified', 'first_checked'];

function Evidence({ id, onOpen, children }: { id: string; onOpen: (id: string) => void; children: React.ReactNode }) {
  return <button type="button" onClick={() => onOpen(id)} className="p-0 border-0 bg-transparent text-left text-ink underline decoration-[#9AA6CC] underline-offset-2 cursor-pointer hover:decoration-ink">{children}</button>;
}

export function SiteHealthScore({ score, rows, findings, current, onOpenFinding, onPick, onExport }: {
  score: SiteScore;
  rows: UrlRow[];
  findings: Finding[];
  /** This crawl as it is saved in history (null while running or for authenticated crawls). */
  current: HistoricCrawl | null;
  onOpenFinding: (id: string) => void;
  onPick: (sectionId: string) => void;
  onExport: () => void;
}) {
  const [history, setHistory] = useState<HistoricCrawl[]>([]);
  useEffect(() => { void loadCrawlHistory().then(setHistory); }, [current?.id]);
  const previous = current ? previousComparable(history, current) : null;
  const health = previous && current ? compareHealth(previous, current, history) : null;
  const states = health?.issues ? countStates(health.issues) : null;

  const fixOf = useMemo(() => new Map(findings.map((f) => [f.id, f])), [findings]);
  const top = score.scoreDeductions.slice(0, 5);

  // Affected URLs of scored issues, for sections and pages.
  const affected = useMemo(() => {
    const scored = new Set(score.scoreDeductions.map((d) => d.issueId));
    const snaps = issueSnapshots(findings.filter((f) => scored.has(f.id)));
    const byUrl = new Map<string, string[]>();
    const crawled = new Set(rows.map((r) => r.url));
    // Highest-cost issues first on each page.
    const cost = new Map(score.scoreDeductions.map((d) => [d.issueId, d.points]));
    for (const [id, s] of Object.entries(snaps)) for (const u of s.urls) if (crawled.has(u)) byUrl.set(u, [...(byUrl.get(u) ?? []), id]);
    for (const ids of byUrl.values()) ids.sort((a, b) => (cost.get(b) ?? 0) - (cost.get(a) ?? 0) || a.localeCompare(b));
    return byUrl;
  }, [score, findings, rows]);
  const rowOf = useMemo(() => new Map(rows.map((r) => [r.url, r])), [rows]);
  const sections = useMemo(() => {
    const m = new Map<string, { pages: number; issues: number }>();
    for (const [u, ids] of affected) {
      let s = '/';
      try { const seg = new URL(u).pathname.split('/').filter(Boolean)[0]; s = seg ? `/${seg}/` : '/'; } catch { /* keep root */ }
      const v = m.get(s) ?? { pages: 0, issues: 0 };
      v.pages++; v.issues += ids.length;
      m.set(s, v);
    }
    return [...m.entries()].sort((a, b) => b[1].pages - a[1].pages || a[0].localeCompare(b[0])).slice(0, 6);
  }, [affected]);
  const pages = useMemo(() => [...affected.entries()]
    .map(([u, ids]) => ({ u, ids, score: rowOf.get(u)?.linkScore ?? 0 }))
    .sort((a, b) => b.score - a.score || b.ids.length - a.ids.length || a.u.localeCompare(b.u)).slice(0, 8), [affected, rowOf]);

  const overall = score.overallScore;
  const b = overall === null ? null : band(overall);
  const cov = score.verificationCoverage;
  const indexable = score.eligiblePageCounts.indexable;
  const notIndexable = rows.filter((r) => !r.indexable && r.status > 0).length;
  const maxSection = Math.max(1, ...sections.map(([, v]) => v.pages));

  return (
    <section id="site-health" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <H2>Site health</H2>
          <p className="mt-1 mb-0 text-ink-muted max-w-[75ch]">One score for the whole crawl, separate from the single-page score and from the internal link score. Missing Search Console, Analytics, Bing or backlink access never lowers it.</p>
        </div>
        <button type="button" onClick={onExport} className="min-h-[44px] px-[14px] rounded-lg border border-line-button bg-white text-ink text-[15px] font-medium cursor-pointer">Export score (CSV)</button>
      </div>

      <div className="mt-5 grid gap-4 grid-cols-1 min-[1100px]:grid-cols-[minmax(260px,1fr)_minmax(0,1.4fr)]">
        <div className={`${card} p-[clamp(16px,2vw,24px)]`}>
          <div className="flex items-end gap-3">
            <div className="font-display font-bold leading-[0.85] tracking-[-0.03em] text-[clamp(64px,7vw,96px)] tabular-nums text-ink" style={{ fontStretch: '120%' }}>{overall ?? '—'}</div>
            <div className="pb-2 text-ink-muted text-[18px]">/ 100</div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {b && <span className="inline-flex items-center gap-1.5 font-semibold text-ink"><span aria-hidden className="inline-grid place-items-center w-5 h-5 rounded-full text-white text-[12px]" style={{ background: b[3] }}>{b[2]}</span>{b[1]}</span>}
            {score.provisional && <span className="inline-block px-2 py-0.5 rounded-[5px] text-[13px] font-semibold bg-[#FFEDBD] text-[#6B4300]" title={score.provisionalReasons.join(' ')}>Provisional</span>}
          </div>
          {score.provisional && <p className="mt-2 mb-0 text-[14px] text-ink-muted">{score.provisionalReasons.join(' ')}</p>}
          <p className="mt-3 mb-0 text-[15px]">
            {!current ? 'The change since the last comparable crawl appears when this crawl has finished.'
              : !previous ? 'No earlier comparable crawl of this site is saved on this device (same settings, complete).'
              : health?.score?.comparable ? <>Change since {new Date(previous.date).toLocaleDateString('en-GB')}: <strong className="tabular-nums">{health.score.delta! > 0 ? '+' : ''}{health.score.delta}</strong></>
              : health?.score?.note ?? 'The earlier crawl was saved before site scoring: no score to compare.'}
          </p>
          {score.criticalCaps.length > 0 && (
            <ul className="mt-3 mb-0 p-0 list-none flex flex-col gap-1.5 text-[14px]">
              {score.criticalCaps.map((c) => <li key={c.id} className="flex gap-2"><span aria-hidden className="text-bad font-bold">✕</span><span>Capped at {c.cap}{c.scope !== 'overall' ? ` (${c.scope})` : ''}: {c.issueId ? <Evidence id={c.issueId} onOpen={onOpenFinding}>{c.reason}</Evidence> : c.reason}</span></li>)}
            </ul>
          )}
          <p className="mt-3 mb-0 text-[13px] text-ink-muted">Method {score.scoringVersion} · weights {score.weightsVersion}</p>
        </div>

        <div className={`${card} p-[clamp(16px,2vw,24px)] grid gap-5 grid-cols-1 sm:grid-cols-2`}>
          <div>
            <h3 className="m-0 text-[15px] font-semibold">Verification coverage</h3>
            <p className="mt-1 mb-0 text-[28px] font-display font-bold tabular-nums">{Math.round(cov.score * 100)}%</p>
            <p className="mt-0 mb-0 text-[14px] text-ink-muted">of the score weight was tested · {cov.testedCategories} of {cov.applicableCategories} applicable categories · {Math.round(cov.urls * 100)}% of discovered URLs crawled</p>
            {cov.untested.length > 0 && (
              <details className="mt-2 text-[14px]">
                <summary className="cursor-pointer">{cov.untested.length} checks not tested</summary>
                <ul className="mt-1 mb-0 pl-5">{cov.untested.map((u) => <li key={u.check}><strong>{u.label}</strong>: {u.why}</li>)}</ul>
              </details>
            )}
          </div>
          <div>
            <h3 className="m-0 text-[15px] font-semibold">Issues by severity</h3>
            <ul className="mt-2 mb-0 p-0 list-none flex flex-wrap gap-2">
              {SEVERITIES.filter((s) => s !== 'critical' || score.issueCounts.critical).map((s) => (
                <li key={s}><button type="button" onClick={() => onPick('findings')} className="min-h-[36px] px-2.5 rounded-[6px] border-0 text-[14px] font-semibold cursor-pointer" style={{ background: CHIP[s][0], color: CHIP[s][1] }}>{CHIP[s][2]} {score.issueCounts[s]}</button></li>
              ))}
            </ul>
            <h3 className="mt-4 mb-0 text-[15px] font-semibold">Pages</h3>
            <p className="mt-1 mb-0 text-[14px]"><button type="button" className="p-0 border-0 bg-transparent underline cursor-pointer text-ink" onClick={() => onPick('indexability')}>{indexable.toLocaleString('en')} indexable · {notIndexable.toLocaleString('en')} not indexable</button></p>
          </div>
          <div className="sm:col-span-2">
            <h3 className="m-0 text-[15px] font-semibold">Since the previous comparable crawl</h3>
            {states ? (
              <ul className="mt-2 mb-0 p-0 list-none flex flex-wrap gap-x-5 gap-y-1 text-[14px]">
                {STATE_ORDER.filter((s) => states[s] > 0 || ['new', 'resolved', 'unchanged'].includes(s)).map((s) => <li key={s}><button type="button" className="p-0 border-0 bg-transparent cursor-pointer text-ink underline" onClick={() => onPick('crawl-history')}><strong className="tabular-nums">{states[s]}</strong> {ISSUE_STATE_LABEL[s].toLowerCase()}</button></li>)}
              </ul>
            ) : <p className="mt-1 mb-0 text-[14px] text-ink-muted">{!current ? 'Available when the crawl has finished.' : previous ? 'The earlier crawl has no issue details (saved before 2.0).' : 'No comparable crawl saved yet.'}</p>}
          </div>
        </div>
      </div>

      {top.length > 0 && (
        <div className={`mt-4 ${card} p-[clamp(16px,2vw,24px)]`}>
          <h3 className="m-0 text-[17px] font-semibold">Top recommendations</h3>
          <ol className="mt-3 mb-0 p-0 list-none flex flex-col">
            {top.map((d, i) => (
              <li key={d.issueId} className={`py-3 flex gap-4 ${i ? 'border-t border-line-row' : ''}`}>
                <span className="flex-none w-[64px] text-right font-display font-bold tabular-nums text-[18px]">−{d.points}</span>
                <span className="min-w-0 flex-1">
                  <Evidence id={d.issueId} onOpen={onOpenFinding}><span className="font-semibold">{fixOf.get(d.issueId)?.fix ?? d.title}</span></Evidence>
                  <span className="block text-[14px] text-ink-muted">{d.title} · {d.siteWide ? 'site-wide' : `${d.affected.toLocaleString('en')} of ${d.eligible.toLocaleString('en')} eligible URLs`} · {CHIP[d.severity][2].toLowerCase()} · confidence {Math.round(d.confidence * 100)}%</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-2 mb-0 text-[13px] text-ink-muted">Points are what the issue costs its category (see Category scores); the overall score weighs categories as shown there.</p>
        </div>
      )}

      {(sections.length > 0 || pages.length > 0) && (
        <div className="mt-4 grid gap-4 grid-cols-1 min-[1100px]:grid-cols-2">
          <div className={`${card} p-[clamp(16px,2vw,24px)]`}>
            <h3 className="m-0 text-[17px] font-semibold">Most affected sections</h3>
            <p className="mt-1 mb-3 text-[14px] text-ink-muted">Pages with at least one scored issue, by first folder.</p>
            <ul className="m-0 p-0 list-none flex flex-col gap-1" aria-label="Affected pages by section">
              {sections.map(([s, v]) => (
                <li key={s} className="grid grid-cols-[minmax(80px,160px)_1fr] items-center gap-3 py-1" title={`${v.pages} pages, ${v.issues} issue occurrences`}>
                  <button type="button" onClick={() => onPick('site-tree')} className="p-0 border-0 bg-transparent text-left font-mono text-[13px] text-ink truncate cursor-pointer underline">{s}</button>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="h-[16px] rounded-r-[4px] shrink-0" style={{ width: `max(3px, calc((100% - 72px) * ${v.pages / maxSection}))`, background: SERIES }} />
                    <span className="text-[14px] font-semibold tabular-nums">{v.pages} <span className="font-normal text-ink-muted">pages</span></span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className={`${card} p-[clamp(16px,2vw,24px)]`}>
            <h3 className="m-0 text-[17px] font-semibold">Most important affected pages</h3>
            <p className="mt-1 mb-3 text-[14px] text-ink-muted">By internal link score; the costliest issues on each page.</p>
            <table className="data-table w-full">
              <thead><tr><th scope="col">Page</th><th scope="col" className="text-right">Link score</th><th scope="col">Issues</th></tr></thead>
              <tbody>{pages.map((p) => (
                <tr key={p.u}>
                  <td><Url u={p.u} /></td>
                  <td className="text-right tabular-nums">{p.score}</td>
                  <td><ul className="m-0 p-0 list-none">{p.ids.slice(0, 2).map((id) => <li key={id}><Evidence id={id} onOpen={onOpenFinding}>{fixOf.get(id)?.title ?? id}</Evidence></li>)}{p.ids.length > 2 && <li className="text-ink-muted text-[13px]">and {p.ids.length - 2} more</li>}</ul></td>
                </tr>
              ))}</tbody>
            </table>
            {affected.size > pages.length && <p className="mt-2 mb-0 text-[13px] text-ink-muted">{affected.size - pages.length} more affected pages: see Issues found or <button type="button" className="p-0 border-0 bg-transparent underline cursor-pointer text-ink" onClick={() => onPick('urls')}>All URLs</button>.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
