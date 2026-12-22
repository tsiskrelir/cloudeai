'use client';

import React from 'react';
import { computeCategoryScores, profileScore } from '@/lib/audit/categories';
import { getScoreColor } from './constants';
import type { AuditResult } from './types';

const WEIGHT_LABEL = ['not relevant', 'minor', 'normal', 'major'];
const CONFIDENCE = { high: 'sure', medium: 'fairly sure', low: 'a guess' } as const;

/**
 * Page type and the score per area. Recomputed in the browser so PageSpeed
 * results added after the audit count in Performance.
 */
export const CategoryScores = ({ results }: { results: AuditResult }) => {
  const categories = computeCategoryScores(results);
  const typeScore = profileScore(categories);
  const pt = results.pageType;
  const shown = categories.filter((c) => c.applicable);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-6">
      <div className="p-5 bg-gray-50 rounded-xl">
        <div className="text-xs uppercase tracking-wide text-gray-500">Page type</div>
        <div className="text-lg font-semibold text-gray-800 mt-1">{pt ? pt.label : 'Not detected (older report)'}</div>
        {pt && (
          <>
            <div className="text-xs text-gray-500 mt-1">Detection: {CONFIDENCE[pt.confidence]}{pt.evidence.length ? ` · ${pt.evidence.join(', ')}` : ''}</div>
            <p className="text-sm text-gray-700 mt-3">{pt.focus}</p>
            {pt.expectations.length > 0 && (
              <ul className="mt-3 space-y-1">
                {pt.expectations.map((e) => (
                  <li key={e.id} className="text-sm flex items-start gap-2">
                    <span className={e.met === true ? 'text-green-600' : e.met === false ? 'text-amber-600' : 'text-gray-400'} aria-hidden>{e.met === true ? '✓' : e.met === false ? '○' : '–'}</span>
                    <span className={e.met === false ? 'text-gray-800' : 'text-gray-600'}>{e.label}{e.detail ? <span className="text-gray-400"> ({e.detail})</span> : null}{e.met === null ? <span className="text-gray-400"> (could not tell)</span> : null}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <div className="mt-4 pt-3 border-t border-gray-200 flex items-baseline gap-2">
          <span className="text-3xl font-bold" style={{ color: getScoreColor(typeScore) }}>{typeScore}</span>
          <span className="text-sm text-gray-600">score weighted for this page type</span>
        </div>
        <p className="text-xs text-gray-500 mt-1">{pt?.confidence === 'low' ? 'The page type is a guess, so the areas are weighted as for a general page.' : 'Average of the area scores, with the areas that matter most for this kind of page counting up to three times as much.'} Missing expectations above are recommendations and do not lower it.</p>
      </div>

      <div className="lg:col-span-2 p-5 bg-gray-50 rounded-xl">
        <h3 className="font-semibold text-gray-800 mb-3">Scores by area</h3>
        <div className="space-y-3">
          {shown.map((c) => (
            <div key={c.id} title={c.basis}>
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-800">{c.label} <span className="text-xs text-gray-400">· {WEIGHT_LABEL[c.weight]} for this page</span></span>
                <span className="font-semibold" style={{ color: getScoreColor(c.score) }}>{c.score}</span>
              </div>
              <div className="mt-1 h-2 bg-gray-200 rounded-full overflow-hidden" role="img" aria-label={`${c.label}: ${c.score} of 100`}>
                <div className="h-full rounded-full" style={{ width: `${c.score}%`, background: getScoreColor(c.score) }} />
              </div>
              <div className="text-xs text-gray-500 mt-0.5">{c.basis}{c.warnings ? `; ${c.warnings} warning${c.warnings > 1 ? 's' : ''} not scored` : ''}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
