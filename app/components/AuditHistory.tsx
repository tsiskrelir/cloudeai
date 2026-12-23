'use client';
import { effectiveScore } from '@/lib/audit/attachments';

import React from 'react';
import type { AuditResult } from './types';
import { btn } from './shell/Brand';

interface AuditHistoryProps {
  auditHistory: AuditResult[];
  clearHistory: () => void;
  loadHistoryEntry: (entry: AuditResult) => void;
  copyShareLink: (entry: AuditResult) => void;
  exportBulkCsv: () => void;
  compareItems: AuditResult[];
  toggleCompare: (entry: AuditResult) => void;
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export const AuditHistory = ({ auditHistory, clearHistory, loadHistoryEntry, copyShareLink, exportBulkCsv, compareItems, toggleCompare }: AuditHistoryProps) => {
  const isSelected = (e: AuditResult) => compareItems.some((c) => c.url === e.url && c.timestamp === e.timestamp);
  return (
    <section className="flex-[999_1_480px] min-w-0" data-export-exclude="true">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h2 className="m-0 font-display font-bold text-[22px]" style={{ fontStretch: '112%' }}>Audit history</h2>
        {auditHistory.length > 0 && (
          <div className="flex gap-2">
            {auditHistory.length > 1 && <button type="button" onClick={exportBulkCsv} className={btn.link}>Export all as CSV</button>}
            <button type="button" onClick={clearHistory} className={btn.link}>Clear history</button>
          </div>
        )}
      </div>
      {compareItems.length > 0 && (
        <p role="status" className="mt-2 mb-0 text-[15px] text-ink-muted">
          {compareItems.length === 1 ? 'Pick one more audit to compare.' : 'Comparing two audits below.'}{' '}
          <button type="button" onClick={() => compareItems.forEach((c) => toggleCompare(c))} className={btn.link}>Cancel</button>
        </p>
      )}
      {auditHistory.length === 0 ? (
        <p className="mt-2 pt-4 border-t border-line-strong text-ink-muted">Audits you run are kept here, in this browser only.</p>
      ) : (
        <ul className="mt-2 p-0 list-none border-t border-line-strong max-h-[420px] overflow-y-auto">
          {auditHistory.map((entry, i) => {
            const selected = isSelected(entry);
            return (
              <li key={`${entry.url}-${entry.timestamp}-${i}`} className={`border-b border-line-strong py-4 flex flex-wrap items-center gap-x-5 gap-y-3 ${selected ? 'bg-[#EAF9FF]' : ''}`}>
                <div className="font-display font-bold text-[32px] leading-none tabular-nums" style={{ fontStretch: '115%' }}>{effectiveScore(entry)}<span className="text-[15px] font-medium text-ink-muted"> / 100</span></div>
                <div className="flex-[1_1_200px] min-w-0">
                  <a href="#" onClick={(e) => { e.preventDefault(); loadHistoryEntry(entry); }} className="font-semibold [overflow-wrap:anywhere]">{entry.url}</a>
                  <div className="text-[14px] text-ink-muted">{when(entry.timestamp)}</div>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => toggleCompare(entry)} aria-pressed={selected} className={btn.secondary}>{selected ? 'Selected' : 'Compare'}</button>
                  <button type="button" onClick={() => copyShareLink(entry)} className={btn.secondary}>Copy link</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
