'use client';

import React from 'react';
import { Icons } from './Icons';

/** A report section: a white card whose heading opens and closes it. The sidebar links to #sec-<id>. */
export const Section = ({ title, id, children, badge, expanded, setExpanded }: {
  title: string;
  /** Kept for older callers; the redesign shows no section icons. */
  icon?: React.FC;
  id: string;
  children: React.ReactNode;
  badge?: React.ReactNode;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}) => (
  <section id={`sec-${id}`} className="scroll-mt-4 bg-white rounded-[14px] border border-line overflow-hidden">
    <h2 className="m-0">
      <button
        type="button"
        onClick={() => setExpanded(s => ({ ...s, [id]: !s[id] }))}
        aria-expanded={!!expanded[id]}
        className="w-full min-h-[60px] px-[clamp(14px,2vw,24px)] py-3 flex items-center justify-between gap-4 text-left hover:bg-[#F7F9FD]"
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-display font-bold text-[20px] leading-tight text-ink" style={{ fontStretch: '112%' }}>
          {title}
          {badge && <span className="font-sans font-medium text-[14px]" style={{ fontStretch: 'normal' }}>{badge}</span>}
        </span>
        <span className="shrink-0 text-ink-muted" aria-hidden>{expanded[id] ? <Icons.ChevronUp /> : <Icons.ChevronDown />}</span>
      </button>
    </h2>
    <div data-report-section-body hidden={!expanded[id]} className="px-[clamp(14px,2vw,24px)] pb-6 border-t border-line-row">{children}</div>
  </section>
);

export const CheckBadge = ({ ok, label }: { ok: boolean; label: string }) => (
  <div className={`flex items-center gap-1.5 text-sm ${ok ? 'text-good' : 'text-bad'}`}>
    {ok ? <Icons.Check /> : <Icons.Alert />} {label}
  </div>
);
