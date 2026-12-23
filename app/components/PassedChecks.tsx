'use client';

import React from 'react';
import { Icons } from './Icons';
import { Section } from './Section';
import type { AuditResult } from './types';
import { effectiveChecks, effectiveSummary } from '@/lib/audit/attachments';

interface PassedChecksProps {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export const PassedChecks = ({ results, expanded, setExpanded }: PassedChecksProps) => {
  const checks = effectiveChecks(results);
  return (
  <Section title="Verification status" icon={Icons.Check} id="passed" expanded={expanded} setExpanded={setExpanded} badge={<span className="px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-sm">{effectiveSummary(results).passedChecks} passed</span>}>
    <p className="text-sm text-gray-600 mt-4">Audit v{results.version || 'legacy'} · Score reflects detected failures, not audit completeness or ranking potential.</p>
    {results.checks ? (
      <div className="space-y-3 mt-4">
        {(['failed', 'warning', 'inconclusive', 'not-tested', 'not-applicable', 'passed'] as const).map(status => {
          const items = checks.filter(c => c.status === status);
          const color = status === 'passed' ? 'bg-green-50 text-green-800' : status === 'failed' ? 'bg-red-50 text-red-800' : status === 'warning' ? 'bg-amber-50 text-amber-900' : 'bg-gray-100 text-gray-700';
          return <details key={status} open={status !== 'passed'}><summary className={`p-2 rounded font-medium cursor-pointer ${color}`}>{status.replaceAll('-', ' ')} ({items.length})</summary>
            <ul className="divide-y text-sm">{items.map(c => <li key={c.id} className="py-2"><strong>{c.label}</strong><p className="text-gray-600">{c.evidence}</p></li>)}</ul>
          </details>;
        })}
      </div>
    ) : <p className="text-sm text-gray-600">Legacy audit; explicit verification status was not recorded. Re-run to get current coverage.</p>}
  </Section>
  );
};

