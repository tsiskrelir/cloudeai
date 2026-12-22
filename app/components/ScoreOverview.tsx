'use client';

import { SCORE_RULES } from '@/lib/audit/score';
import React from 'react';
import { Icons } from './Icons';
import { COLORS, getScoreColor } from './constants';
import { DonutChart, BarChart, PieChart } from './charts';
import { Section } from './Section';
import type { AuditResult } from './types';
import { CategoryScores } from './CategoryScores';
import { effectiveSummary } from '@/lib/audit/attachments';
import { effectiveIssues } from '@/lib/audit/renderIssues';

interface ScoreOverviewProps {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  exportData: (format: 'json' | 'csv' | 'html') => void;
  exportPdf: (result: AuditResult) => Promise<void>;
  pdfLoading: boolean;
  copyShareLink: (audit: AuditResult) => void;
}

export const ScoreOverview = ({ results, expanded, setExpanded, exportData, exportPdf, pdfLoading, copyShareLink }: ScoreOverviewProps) => {
  const emptyHrefs = results.links.brokenList?.length || 0;
  const brokenInternal = results.links.brokenInternalList?.length || 0;
  const brokenExternal = results.links.brokenExternalList?.length || 0;
  const otherLinks = (results.links.samePage || 0) + (results.links.contact || 0) + (results.links.other || 0);
  const brokenCount = emptyHrefs + brokenInternal + brokenExternal;
  const redirectedCount = results.links.redirectList?.length || 0;

  return (
    <Section title="Overview" icon={Icons.Chart} id="overview" expanded={expanded} setExpanded={setExpanded}>
      {results.fetchMethod === 'html' && (
        <div className="mt-4 p-3 rounded-lg border border-yellow-300 bg-yellow-50 text-sm text-yellow-800">
          This report was made from pasted HTML, not fetched from the live site. The optional source URL is supplied by you, not inferred from the canonical. Network and rendered-page checks are not verified.
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-4">
        {/* Score Donut */}
        <div className="flex flex-col items-center justify-center p-6 bg-gradient-to-br from-gray-50 to-gray-100 rounded-xl">
          <div className="relative">
            <DonutChart value={results.score} size={140} strokeWidth={12} color={getScoreColor(results.score)} />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center">
                <div className="text-4xl font-bold" style={{ color: getScoreColor(results.score) }}>{results.score}</div>
                <div className="text-gray-500 text-sm">/ 100</div>
              </div>
            </div>
          </div>
          <div className="mt-4 text-center">
            <div className="font-semibold text-gray-800">{results.score >= 90 ? 'Excellent' : results.score >= 70 ? 'Good' : results.score >= 50 ? 'Average' : 'Needs Improvement'}</div>
            <div className="text-sm text-gray-500 mt-1 truncate max-w-xs">{results.url}</div>
            <details className="mt-2 text-left max-w-xs">
              <summary className="text-xs text-gray-500 cursor-pointer hover:text-gray-700">How is this calculated?</summary>
              <p className="mt-1 text-xs text-gray-600">{SCORE_RULES} Core Web Vitals feed the Performance area below, not this score. Not measured: other pages of the site.</p>
            </details>
          </div>
        </div>

        {/* Issues Bar Chart */}
        <div className="p-6 bg-gray-50 rounded-xl">
          <h3 className="font-semibold text-gray-800 mb-4">Scored Issues by Severity</h3>
          <BarChart data={[
            { label: 'Critical', value: results.summary.criticalIssues, color: '#ef4444' },
            { label: 'High', value: results.summary.highIssues, color: '#f97316' },
            { label: 'Medium', value: results.summary.mediumIssues, color: '#eab308' },
            { label: 'Low', value: results.summary.lowIssues, color: '#3b82f6' },
          ]} />
        </div>

        {/* Links Pie Chart */}
        <div className="p-6 bg-gray-50 rounded-xl">
          <h3 className="font-semibold text-gray-800 mb-4">Links Distribution</h3>
          <div className="flex items-center justify-center gap-4">
            <PieChart data={[
              { label: 'Internal', value: results.links.internal, color: COLORS.accent },
              { label: 'External', value: results.links.external, color: COLORS.secondary },
              { label: 'Other', value: otherLinks, color: '#94a3b8' },
            ]} size={100} />
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS.accent }} /><span>Internal: {results.links.internal}</span></div>
              <div className="flex items-center gap-2"><div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS.secondary }} /><span>External: {results.links.external}</span></div>
              {otherLinks > 0 && (
                <div className="flex items-center gap-2" title="Links that lead to no other page: jump links within this page (#…), e-mail and phone links, javascript: and similar">
                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: '#94a3b8' }} />
                  <span>Other: {otherLinks} <span className="text-gray-500 text-xs">({[results.links.samePage ? `${results.links.samePage} same-page #` : '', results.links.contact ? `${results.links.contact} mail/phone` : '', results.links.other ? `${results.links.other} script/other` : ''].filter(Boolean).join(', ')})</span></span>
                </div>
              )}
              <div className="pt-1 text-xs text-gray-600 border-t border-gray-200">Broken: {brokenCount} · Redirecting (sampled): {redirectedCount}</div>
            </div>
          </div>
        </div>
      </div>

      <CategoryScores results={results} />

      {/* Quick Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mt-6">
        <div className="p-3 rounded-lg text-center" style={{ backgroundColor: `${COLORS.primary}10` }}><div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{effectiveSummary(results).totalChecks}</div><div className="text-xs text-gray-600">Checks</div></div>
        <div className="p-3 bg-green-50 rounded-lg text-center"><div className="text-2xl font-bold text-green-700">{effectiveSummary(results).passedChecks}</div><div className="text-xs text-green-600">Passed</div></div>
        <div className="p-3 bg-red-50 rounded-lg text-center"><div className="text-2xl font-bold text-red-700">{effectiveIssues(results).filter(i => i.status !== 'warning').length}</div><div className="text-xs text-red-600">Issues</div></div>
        <div className="p-3 rounded-lg text-center" style={{ backgroundColor: `${COLORS.secondary}15` }}><div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{results.content.wordCount}</div><div className="text-xs text-gray-600">Words</div></div>
        <div className="p-3 rounded-lg text-center" style={{ backgroundColor: `${COLORS.highlight}10` }}><div className="text-2xl font-bold" style={{ color: COLORS.highlight }}>{results.images.total}</div><div className="text-xs text-gray-600">Images</div></div>
        <div className="p-3 bg-amber-50 rounded-lg text-center"><div className="text-2xl font-bold text-amber-700">{results.schema.count}</div><div className="text-xs text-amber-600">Schema</div></div>
        <div className="p-3 bg-teal-50 rounded-lg text-center"><div className="text-2xl font-bold text-teal-700">{results.content.readability?.fleschScore ? results.content.readability.fleschScore.toFixed(1) : '—'}</div><div className="text-xs text-teal-600">Flesch Score</div></div>
      </div>

      {results.checks && <div className="mt-3 text-sm text-gray-700 bg-gray-50 rounded p-3">Report v{results.version} · {effectiveSummary(results).warnings} warnings · {effectiveSummary(results).notTestedChecks} not tested · {effectiveSummary(results).notApplicableChecks} not applicable. The score is not a measure of search rankings or completeness.</div>}
      {/* Export Buttons */}
      <div className="flex flex-wrap gap-2 mt-6">
        <button onClick={() => exportData('json')} className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg flex items-center gap-2 text-sm"><Icons.Download /> Export JSON</button>
        <button onClick={() => exportData('csv')} className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg flex items-center gap-2 text-sm"><Icons.Download /> Export CSV</button>
        <button onClick={() => exportData('html')} className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg flex items-center gap-2 text-sm"><Icons.Download /> Export HTML</button>
        <button
          onClick={() => exportPdf(results)}
          disabled={pdfLoading}
          className="px-4 py-2 rounded-lg flex items-center gap-2 text-sm font-semibold disabled:opacity-60 disabled:cursor-not-allowed transition-all"
          style={{ backgroundColor: COLORS.primary, color: COLORS.accent }}
        >
          {pdfLoading ? <Icons.Loader /> : <Icons.Download />}
          {pdfLoading ? 'Generating PDF…' : 'Export PDF'}
        </button>
        <button onClick={() => copyShareLink(results)} className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg flex items-center gap-2 text-sm"><Icons.Link /> Copy Share Link</button>
      </div>
    </Section>
  );
};

