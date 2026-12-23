'use client';
// Small building blocks shared by the site crawl report sections.
import React, { useState } from 'react';
import type { FindingSeverity } from '@/lib/crawl/findings';
import { safeHref } from '../constants';
import { btn } from '../shell/Brand';

export const CHIP: Record<FindingSeverity, [string, string, string]> = {
  critical: ['#9A2A0B', '#FFFFFF', 'Critical'],
  high: ['#FFE0D6', '#8F2508', 'High'],
  medium: ['#FFEDBD', '#6B4300', 'Medium'],
  low: ['#DCE7FF', '#1F3F94', 'Low'],
  advice: ['#E6EAF4', '#414B77', 'Advice'],
};
export const card = 'bg-white border border-line rounded-[14px]';
export const kb = (b: number | null) => (b === null ? '—' : b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const path = (u: string) => { try { const x = new URL(u); return x.pathname + x.search; } catch { return u; } };

export function Url({ u, full = false }: { u: string; full?: boolean }) {
  const href = safeHref(u);
  const text = full ? u : path(u);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-mono text-[13px] [overflow-wrap:anywhere]" title={u}>{text}</a> : <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{text}</span>;
}

/** Table cell text: URLs become links, multi-line values become lists. */
export function Cell({ value }: { value: string }) {
  if (value.includes('\n')) return <ul className="m-0 p-0 list-none flex flex-col gap-0.5">{value.split('\n').map((v, i) => <li key={i}><Cell value={v} /></li>)}</ul>;
  if (/^https?:\/\//.test(value)) return <Url u={value} />;
  return <span className="[overflow-wrap:anywhere]">{value}</span>;
}

export function Paged<T>({ items, render, size = 100 }: { items: T[]; render: (slice: T[]) => React.ReactNode; size?: number }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(page, pages - 1);
  return (
    <>
      {render(items.slice(p * size, p * size + size))}
      {pages > 1 && (
        <div className="flex items-center gap-3 px-4 py-3 border-t border-line-row text-[14px]">
          <button type="button" className={btn.secondary} disabled={p === 0} onClick={() => setPage(p - 1)}>Previous</button>
          <span>{p * size + 1}–{Math.min(items.length, p * size + size)} of {items.length}</span>
          <button type="button" className={btn.secondary} disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Next</button>
        </div>
      )}
    </>
  );
}

