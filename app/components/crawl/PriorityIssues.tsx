'use client';
// Every score deduction, ranked: what each issue costs, how many eligible
// pages it affects, how important they are and how sure the detection is.
import React, { useMemo, useState } from 'react';
import type { SiteScore, ScoreDeduction } from '@/lib/crawl/scoringTypes';
import { CATEGORY_LABEL } from '@/lib/crawl/scoringRules';
import { H2 } from '../shell/Brand';
import { CHIP, card, Paged } from './ui';

type SortKey = 'points' | 'affected' | 'importance' | 'confidence';
const SORTS: [SortKey, string][] = [['points', 'Points lost'], ['affected', 'Affected URLs'], ['importance', 'Page importance'], ['confidence', 'Confidence']];

export function PriorityIssues({ score, onOpenFinding }: { score: SiteScore; onOpenFinding: (id: string) => void }) {
  const [sort, setSort] = useState<SortKey>('points');
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return score.scoreDeductions
      .filter((d) => !needle || d.title.toLowerCase().includes(needle) || d.issueId.includes(needle) || CATEGORY_LABEL[d.category].toLowerCase().includes(needle))
      .sort((a, b) => (b[sort] as number) - (a[sort] as number) || b.points - a.points || a.issueId.localeCompare(b.issueId));
  }, [score, sort, q]);
  if (!score.scoreDeductions.length) return null;
  return (
    <section id="priority-issues" className="scroll-mt-4">
      <H2>Score deductions</H2>
      <p className="mt-1 mb-0 text-ink-muted max-w-[75ch]">Impact = severity weight × √(affected ÷ eligible URLs) × page importance × detection confidence. Advice and inconclusive tests are not scored. A URL hit by several issues with the same cause is counted once.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[15px]">Sort by
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="min-h-[44px] px-2 border border-line-button rounded-lg bg-white">{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter issues" aria-label="Filter deductions" className="min-h-[44px] px-3 border border-line-button rounded-lg flex-[0_1_260px]" />
      </div>
      <div className={`mt-3 ${card} overflow-x-auto`}>
        <Paged items={rows} size={25} render={(slice: ScoreDeduction[]) => (
          <table className="data-table w-full">
            <thead><tr><th scope="col">Issue</th><th scope="col">Category</th><th scope="col">Severity</th><th scope="col" className="text-right">Affected / eligible</th><th scope="col" className="text-right">Importance</th><th scope="col" className="text-right">Confidence</th><th scope="col" className="text-right">Points</th></tr></thead>
            <tbody>{slice.map((d) => (
              <tr key={d.issueId}>
                <td><button type="button" onClick={() => onOpenFinding(d.issueId)} className="p-0 border-0 bg-transparent underline cursor-pointer text-ink text-left">{d.title}</button></td>
                <td>{CATEGORY_LABEL[d.category]}</td>
                <td><span className="inline-block px-2 py-0.5 rounded-[5px] text-[13px] font-semibold" style={{ background: CHIP[d.severity][0], color: CHIP[d.severity][1] }}>{CHIP[d.severity][2]}</span></td>
                <td className="text-right tabular-nums">{d.siteWide ? 'site-wide' : `${d.affected.toLocaleString('en')} / ${d.eligible.toLocaleString('en')}`}</td>
                <td className="text-right tabular-nums">×{d.importance}</td>
                <td className="text-right tabular-nums">{Math.round(d.confidence * 100)}%</td>
                <td className="text-right tabular-nums">−{d.points}</td>
              </tr>
            ))}</tbody>
          </table>
        )} />
      </div>
    </section>
  );
}
