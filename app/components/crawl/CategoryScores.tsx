'use client';
// Category scores of the site health score: one bar per category (single
// hue), its weight and coverage, and on demand the checks and deductions.
import React, { useState } from 'react';
import type { SiteScore, CheckStatus } from '@/lib/crawl/scoringTypes';
import { H2 } from '../shell/Brand';
import { CHIP, card, useTip } from './ui';
import { SERIES } from './SiteHealthScore';

const CHECK: Record<CheckStatus, [string, string, string]> = {
  passed: ['✓', 'Passed', '#0aac23'],
  warning: ['!', 'Minor issues', '#fbb315'],
  failed: ['✕', 'Failed', '#dc3c3d'],
  inconclusive: ['?', 'Inconclusive', '#8C93AD'],
  untested: ['○', 'Not tested', '#8C93AD'],
  not_applicable: ['–', 'Does not apply', '#8C93AD'],
};

function StatusMark({ s }: { s: CheckStatus }) {
  const [icon, label, color] = CHECK[s];
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><span aria-hidden className="inline-grid place-items-center w-[18px] h-[18px] rounded-full text-white text-[11px] font-bold" style={{ background: color }}>{icon}</span>{label}</span>;
}

export function CategoryScores({ score, onOpenFinding }: { score: SiteScore; onOpenFinding: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const { box, show, hide, layer } = useTip();
  return (
    <section id="category-scores" className="scroll-mt-4">
      <H2>Category scores</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[75ch]">Each category starts at 100 and loses points per scored issue. Its weight in the overall score shrinks with the share of its checks that ran; categories that were not tested or do not apply are left out and the rest is reweighted.</p>
      <div ref={box} className={`relative mt-4 ${card} p-[clamp(14px,2vw,24px)]`}>
        {!table ? (
          <ul className="m-0 p-0 list-none flex flex-col" aria-label="Score per category">
            {score.categoryScores.map((c, i) => {
              const isOpen = open === c.category;
              const tip = { value: c.score === null ? (c.status === 'not_applicable' ? 'n/a' : 'Not tested') : `${c.score} / 100`, label: c.label, detail: `Weight ${c.weight}% · counts ${c.effectiveWeight}% · ${Math.round(c.coverage * 100)}% tested` };
              return (
                <li key={c.category} className={i ? 'border-t border-line-row' : ''}>
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.category)}
                    onPointerMove={(e) => show(e, tip)} onFocus={(e) => show(e, tip)} onPointerLeave={hide} onBlur={hide}
                    className="w-full grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(180px,280px)_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 px-1 border-0 bg-transparent text-left text-ink cursor-pointer hover:bg-[#F7F9FD] rounded-md">
                    <span className="font-semibold text-[15px]">{c.label}</span>
                    <span className="hidden sm:flex items-center gap-2 min-w-0">
                      {c.score === null
                        ? <span className="text-[14px] text-ink-muted"><StatusMark s={c.status === 'not_applicable' ? 'not_applicable' : 'untested'} /></span>
                        : <span className="relative h-[16px] w-full rounded-[4px] bg-[#EEF1F8]"><span className="absolute inset-y-0 left-0 rounded-r-[4px]" style={{ width: `max(3px, ${c.score}%)`, background: SERIES }} /></span>}
                    </span>
                    <span className="text-right text-[14px] tabular-nums whitespace-nowrap"><strong className="text-[16px]">{c.score ?? '—'}</strong> <span className="text-ink-muted">· {c.effectiveWeight}%</span></span>
                  </button>
                  {isOpen && (
                    <div className="px-1 pb-4 text-[14px]">
                      <p className="mt-0 mb-2 text-ink-soft">{c.explanation} Configured weight {c.weight}%, counts {c.effectiveWeight}% in this crawl.</p>
                      <table className="data-table w-full">
                        <thead><tr><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Findings</th></tr></thead>
                        <tbody>{c.checks.map((k) => (
                          <tr key={k.id}><td>{k.label}</td><td><StatusMark s={k.status} />{k.note && <div className="text-ink-muted text-[13px]">{k.note}</div>}</td>
                            <td>{k.findings.length ? <ul className="m-0 p-0 list-none">{k.findings.map((id) => <li key={id}><button type="button" className="p-0 border-0 bg-transparent underline cursor-pointer text-ink text-left" onClick={() => onOpenFinding(id)}>{id}</button></li>)}</ul> : '—'}</td></tr>
                        ))}</tbody>
                      </table>
                      {c.deductions.length > 0 && (
                        <table className="data-table w-full mt-3">
                          <thead><tr><th scope="col">Deduction</th><th scope="col">Severity</th><th scope="col" className="text-right">Affected</th><th scope="col" className="text-right">Confidence</th><th scope="col" className="text-right">Points</th></tr></thead>
                          <tbody>{c.deductions.map((d) => (
                            <tr key={d.issueId}><td><button type="button" className="p-0 border-0 bg-transparent underline cursor-pointer text-ink text-left" onClick={() => onOpenFinding(d.issueId)}>{d.title}</button>{d.suppressed > 0 && <div className="text-[13px] text-ink-muted">{d.suppressed} URLs already counted under the same cause</div>}</td>
                              <td><span className="inline-block px-2 py-0.5 rounded-[5px] text-[13px] font-semibold" style={{ background: CHIP[d.severity][0], color: CHIP[d.severity][1] }}>{CHIP[d.severity][2]}</span></td>
                              <td className="text-right tabular-nums">{d.siteWide ? 'site-wide' : `${d.affected} / ${d.eligible}`}</td>
                              <td className="text-right tabular-nums">{Math.round(d.confidence * 100)}%</td>
                              <td className="text-right tabular-nums">−{d.points}</td></tr>
                          ))}</tbody>
                        </table>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <table className="data-table w-full">
            <thead><tr><th scope="col">Category</th><th scope="col" className="text-right">Score</th><th scope="col" className="text-right">Weight</th><th scope="col" className="text-right">Counts</th><th scope="col" className="text-right">Tested</th><th scope="col" className="text-right">Affected pages</th></tr></thead>
            <tbody>{score.categoryScores.map((c) => <tr key={c.category}><td>{c.label}</td><td className="text-right tabular-nums">{c.score ?? (c.status === 'not_applicable' ? 'n/a' : 'not tested')}</td><td className="text-right tabular-nums">{c.weight}%</td><td className="text-right tabular-nums">{c.effectiveWeight}%</td><td className="text-right tabular-nums">{Math.round(c.coverage * 100)}%</td><td className="text-right tabular-nums">{c.affectedPages}</td></tr>)}</tbody>
          </table>
        )}
        {layer}
        <button type="button" onClick={() => setTable((t) => !t)} className="mt-3 text-[14px] underline bg-transparent border-0 p-0 text-ink cursor-pointer">{table ? 'Show as chart' : 'Show as table'}</button>
      </div>
    </section>
  );
}
