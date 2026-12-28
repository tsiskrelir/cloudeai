'use client';

import React, { useEffect, useRef, useState } from 'react';
import { computeCategoryScores, profileScore } from '@/lib/audit/categories';
import { effectiveChecks, effectiveSummary, effectiveScore, auditCoverage, EFFECTIVE_SCORE_RULES } from '@/lib/audit/attachments';
import { effectiveIssues } from '@/lib/audit/renderIssues';
import { linkCounts } from '@/lib/audit/linkCheck';
import { APP_VERSION } from '@/lib/audit/version';
import type { AuditIssue, AuditResult } from '../types';
import { IssueExtras } from '../IssuesList';
import { BrandMark, BrandWord, btn, H2 } from './Brand';

const scoreWord = (s: number) => (s >= 90 ? 'Excellent' : s >= 70 ? 'Good' : s >= 50 ? 'Average' : 'Needs work');
const when = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/* ---------------------------------------------------------------- header */

export type ExportFormat = 'pdf' | 'html' | 'csv' | 'json';

export function ReportHeader({ url, onAnalyze, onHome, onShare, onExport, busy, pdfLoading }: {
  url: string;
  onAnalyze: (url: string) => void;
  onHome: () => void;
  onShare?: () => void;
  onExport?: (f: ExportFormat) => void;
  busy?: boolean;
  pdfLoading?: boolean;
}) {
  const [value, setValue] = useState(url);
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => setValue(url), [url]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  return (
    <header className="bg-white border-b border-line px-[clamp(16px,2.6vw,40px)] py-3" data-export-exclude="true">
      <div className="max-w-[1360px] mx-auto flex flex-wrap items-center gap-x-6 gap-y-3">
        <button type="button" onClick={onHome} aria-label="Start a new audit" className="flex items-center gap-2 min-h-[44px] bg-transparent border-0 p-0 cursor-pointer text-ink">
          <BrandMark /><BrandWord />
        </button>
        <form className="flex-[1_1_320px] min-w-0 max-w-[620px] flex gap-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) onAnalyze(value.trim()); }}>
          <label htmlFor="again" className="sr-only">Page address</label>
          <input id="again" type="url" value={value} onChange={(e) => setValue(e.target.value)} className="flex-1 min-w-0 h-11 px-[14px] border-[1.5px] border-line-field rounded-lg font-mono text-[15px] text-ink" />
          <button type="submit" disabled={busy} className={btn.primary}>{busy ? 'Analyzing…' : 'Analyze'}</button>
        </form>
        <div className="ml-auto flex flex-wrap gap-2 relative" ref={menu}>
          {onShare && <button type="button" onClick={onShare} className={btn.secondary}>Copy share link</button>}
          {onExport && (
            <>
              <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" className={btn.secondary}>
                {pdfLoading ? 'Making PDF…' : 'Export'}
                <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="#14215C" strokeWidth="2" /></svg>
              </button>
              {open && (
                <div role="menu" className="absolute z-20 right-0 top-[52px] min-w-[160px] p-1.5 bg-white border border-line-strong rounded-[10px] shadow-[0_16px_32px_-12px_rgba(11,20,64,0.35)] flex flex-col">
                  {(['pdf', 'html', 'csv', 'json'] as const).map((f) => (
                    <button key={f} role="menuitem" type="button" onClick={() => { setOpen(false); onExport(f); }} className="min-h-[44px] px-3 text-left bg-transparent border-0 rounded-md text-ink font-medium text-[15px] hover:bg-[#E3E8F5] cursor-pointer">{f.toUpperCase()}</button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </header>
  );
}

/* ---------------------------------------------------------------- sidebar */

/** Marks the last section whose top has passed the upper part of the screen as active while scrolling. */
export function useScrollSpy(ids: string[], onChange: (id: string) => void) {
  const key = ids.join('|');
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      let current: string | null = null;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 160) current = id;
      }
      if (current) onChange(current);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(check); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export interface NavItem { id: string; label: string; count?: React.ReactNode; alert?: boolean }
export interface NavGroup { title?: string; items: NavItem[] }

export function ReportNav({ groups, active, onPick, onActive }: { groups: NavGroup[]; active: string; onPick: (id: string) => void; onActive?: (id: string) => void }) {
  useScrollSpy(groups.flatMap((g) => g.items.map((i) => i.id)), onActive ?? (() => {}));
  return (
    <>
      <nav aria-label="Report sections" className="hidden min-[901px]:block flex-[0_0_248px] sticky top-4 self-start max-h-[calc(100vh-32px)] overflow-y-auto pb-6">
        {groups.map((g, gi) => (
          <div key={gi}>
            {g.title && <h2 className="mt-5 mb-1 px-3 text-[14px] font-semibold text-ink">{g.title}</h2>}
            {g.items.map((it) => {
              const on = active === it.id;
              return (
                <a key={it.id} href={`#${it.id}`} onClick={(e) => { e.preventDefault(); onPick(it.id); }} aria-current={on ? 'true' : undefined}
                  className={`flex justify-between gap-3 px-3 py-[7px] rounded-md text-[15px] no-underline ${on ? 'bg-ink text-white font-semibold hover:text-white' : 'text-ink-soft hover:bg-[#E3E8F5]'}`}>
                  <span>{it.label}</span>
                  {it.count !== undefined && <span className={it.alert && !on ? 'text-bad font-semibold' : ''}>{it.count}</span>}
                </a>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="min-[901px]:hidden flex flex-col gap-1.5">
        <label htmlFor="jump" className="font-semibold text-[15px]">Report section</label>
        <select id="jump" value={active} onChange={(e) => onPick(e.target.value)} className="w-full h-12 px-3 border-[1.5px] border-line-field rounded-lg bg-white text-ink font-medium">
          {groups.map((g, gi) => g.title
            ? <optgroup key={gi} label={g.title}>{g.items.map((it) => <option key={it.id} value={it.id}>{it.label}{typeof it.count === 'string' || typeof it.count === 'number' ? ` (${it.count})` : ''}</option>)}</optgroup>
            : g.items.map((it) => <option key={it.id} value={it.id}>{it.label}</option>))}
        </select>
      </div>
    </>
  );
}

/** The sidebar for a single-page audit, with counts from the result. */
export function auditNav(r: AuditResult): NavGroup[] {
  const issues = effectiveIssues(r);
  const summary = effectiveSummary(r);
  const lc = linkCounts(r);
  const broken = lc.broken + lc.serverErrors;
  const areas = computeCategoryScores(r).filter((c) => c.applicable).length;
  const cssErrors = r.css?.totals?.errors;
  const rendered = r.rendered;
  const psi = r.pageSpeed?.mobile || r.pageSpeed?.desktop;
  const langs = new Set((r.international?.hreflangs || []).map((t) => t.hreflang).filter((h) => h !== 'x-default')).size;
  const sitemapUrls = r.technical?.sitemap?.urlCount;
  return [
    { items: [
      { id: 'overview', label: 'Overview' },
      { id: 'issues', label: 'Issues found', count: issues.length },
      { id: 'areas', label: 'Scores by area', count: areas },
      { id: 'page-profile', label: 'About this page' },
      { id: 'sec-passed', label: 'Verification status', count: `${summary.passedChecks} passed` },
    ] },
    { title: 'Crawling', items: [
      { id: 'sec-sitemap', label: 'Sitemap & structure', count: sitemapUrls ? `${sitemapUrls} URLs` : undefined },
      { id: 'sec-technical', label: 'Technical details' },
      { id: 'sec-search-index', label: 'Indexed in Google / Bing' },
      { id: 'sec-international', label: 'Hreflang', count: langs ? `${langs} language${langs > 1 ? 's' : ''}` : undefined },
      { id: 'sec-links', label: 'Links', count: broken ? `${broken} broken` : undefined, alert: broken > 0 },
      { id: 'sec-link-status', label: 'Link status', count: lc.full ? `${lc.checked} checked` : undefined },
      { id: 'sec-security', label: 'Security' },
    ] },
    { title: 'Content', items: [
      { id: 'sec-content', label: 'Content & readability' },
      { id: 'sec-images', label: 'Images', count: r.images.total },
      { id: 'sec-schema', label: 'Schema.org', count: r.schema.count },
      { id: 'sec-social', label: 'Social media & signals' },
    ] },
    { title: 'Speed & mobile', items: [
      { id: 'sec-pagespeed', label: 'Core Web Vitals', count: psi ? undefined : 'Not run' },
      { id: 'sec-rendered', label: 'Rendered page', count: rendered?.check?.status === 'failed' ? 'Problems' : rendered ? undefined : 'Not run', alert: rendered?.check?.status === 'failed' },
      { id: 'sec-mobile', label: 'Mobile hints' },
      { id: 'sec-performance', label: 'Performance' },
      { id: 'sec-loaded-files', label: 'Loaded files' },
    ] },
    { title: 'Code', items: [
      { id: 'sec-dom', label: 'DOM analysis' },
      { id: 'sec-accessibility', label: 'Accessibility' },
      { id: 'sec-css', label: 'CSS validation', count: cssErrors ? `${cssErrors} errors` : undefined },
      { id: 'sec-platform', label: 'Technology' },
    ] },
    { title: 'AI & trust', items: [
      { id: 'sec-geo', label: 'AI search (GEO)' },
      { id: 'sec-ai', label: 'AI-style signals' },
      { id: 'sec-trust', label: 'Trust (E-E-A-T)' },
    ] },
  ];
}

/* ---------------------------------------------------------------- overview */

const TICK = { failed: '#FF6B45', warning: '#FFD25E', other: '#6373BD', passed: '#99FF00' };

export function OverviewHero({ r }: { r: AuditResult }) {
  const checks = effectiveChecks(r);
  const score = effectiveScore(r), coverage = auditCoverage(r);
  const n = (s: string) => checks.filter((c) => c.status === s).length;
  const failed = n('failed'), warn = n('warning'), passed = n('passed');
  const other = checks.length - failed - warn - passed;
  const ticks = [...Array(failed).fill(TICK.failed), ...Array(warn).fill(TICK.warning), ...Array(other).fill(TICK.other), ...Array(passed).fill(TICK.passed)];
  const legend: [string, string][] = [[TICK.failed, `${failed} failed`], [TICK.warning, `${warn} warnings`], [TICK.other, `${other} not tested or not applicable`], [TICK.passed, `${passed} passed`]];
  return (
    <section id="overview" className="scroll-mt-4 bg-ink text-white rounded-[14px] p-[clamp(20px,2.8vw,36px)]">
      <h1 className="m-0 font-display font-bold text-[clamp(22px,2.4vw,28px)] leading-tight [overflow-wrap:anywhere]" style={{ fontStretch: '112%' }}>{r.url}</h1>
      <p className="mt-1 mb-0 text-[15px] text-hero-soft">{r.pageType?.label ? `${r.pageType.label}, audited` : 'Audited'} {when(r.timestamp)}{r.fetchMethod === 'html' ? ' · from pasted HTML' : ''}</p>
      {r.fetchMethod === 'html' && <p className="mt-3 mb-0 text-[15px] text-[#FFD25E]">Made from pasted HTML, not fetched from the live site: network and rendered-page checks are not verified.</p>}
      <div className="mt-7 flex flex-wrap gap-x-14 gap-y-8 items-end">
        <div className="flex-none">
          <div className="font-display font-bold leading-[0.8] tracking-[-0.03em] text-[clamp(88px,9vw,128px)]" style={{ fontStretch: '120%' }}>
            {score}<span className="text-[24px] font-medium tracking-normal text-hero-soft"> / 100</span>
          </div>
          <div className="mt-5 font-semibold text-[18px]">{scoreWord(score)}</div>
        </div>
        <div className="flex-[1_1_420px] min-w-0">
          <div className="font-semibold text-[18px]">{checks.length} checks: {failed} failed, {passed} passed</div>
          {ticks.length > 0 && (
            <div role="img" aria-label={legend.map((l) => l[1]).join(', ')} className="mt-3.5 px-1.5 flex gap-[2px] h-[52px]">
              {ticks.map((c, i) => <span key={i} className="flex-1 min-w-0 skew-tick" style={{ background: c }} />)}
            </div>
          )}
          <ul className="mt-3.5 p-0 list-none flex flex-wrap gap-x-5 gap-y-1.5 text-[15px]">
            {legend.map(([c, t]) => <li key={t} className="flex items-center gap-2"><span aria-hidden className="w-2 h-4 skew-tick" style={{ background: c }} />{t}</li>)}
          </ul>
        </div>
      </div>
      <div className="mt-7 pt-4 border-t border-hero-rule text-[15px] text-hero-soft">
        The score reflects detected failures, warnings and measured performance. It does not measure search rankings. {coverage.percent !== null ? `Verification coverage: ${coverage.percent}% (${coverage.measured}/${coverage.applicable}); ${coverage.provisional ? "provisional score" : "all applicable checks assessed"}.` : "Verification coverage unavailable."}
        <details className="mt-1"><summary className="cursor-pointer underline underline-offset-2">How is it calculated?</summary><p className="mt-2 mb-0">{EFFECTIVE_SCORE_RULES}</p></details>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- issues */

const CHIP: Record<string, [string, string, string]> = {
  critical: ['#9A2A0B', '#FFFFFF', 'Critical'],
  high: ['#FFE0D6', '#8F2508', 'High'],
  medium: ['#FFEDBD', '#6B4300', 'Medium'],
  low: ['#DCE7FF', '#1F3F94', 'Low'],
  advice: ['#E6EAF4', '#414B77', 'Advice'],
};
const ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const kindOf = (i: AuditIssue) => (i.status === 'warning' ? 'advice' : i.severity);

export function FixFirst({ r, ignored, toggleIgnore }: { r: AuditResult; ignored: string[]; toggleIgnore: (id: string) => void }) {
  const all = effectiveIssues(r);
  const active = all.filter((i) => !ignored.includes(i.id)).sort((a, b) => (a.status === 'warning' ? 1 : 0) - (b.status === 'warning' ? 1 : 0) || ORDER[a.severity] - ORDER[b.severity]);
  const ignoredList = all.filter((i) => ignored.includes(i.id));
  const scored = active.filter((i) => i.status !== 'warning');
  const [filter, setFilter] = useState<string>('scored');
  const [open, setOpen] = useState<string | null>(null);
  const filters: [string, string, number][] = [
    ['scored', 'To fix', scored.length],
    ...(['critical', 'high', 'medium', 'low'] as const).filter((k) => k !== 'critical' || scored.some((i) => i.severity === 'critical')).map((k): [string, string, number] => [k, CHIP[k][2], scored.filter((i) => i.severity === k).length]),
    ['advice', 'Advice', active.length - scored.length],
  ];
  const rows = active.filter((i) => (filter === 'scored' ? i.status !== 'warning' : kindOf(i) === filter));

  return (
    <section id="issues" className="scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <H2>Fix these first</H2>
          <p className="mt-1 mb-0 text-ink-muted">{scored.length} issue{scored.length === 1 ? '' : 's'} lower the score. {active.length - scored.length} more {active.length - scored.length === 1 ? 'is advice and does' : 'are advice and do'} not.</p>
        </div>
        <div role="group" aria-label="Filter issues" className="flex flex-wrap gap-2">
          {filters.map(([k, label, count]) => {
            const on = filter === k;
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => { setFilter(k); setOpen(null); }}
                className={`min-h-[44px] px-[14px] rounded-lg border text-[15px] font-medium cursor-pointer ${on ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button hover:bg-[#F7F9FD]'}`}>
                {label} {count}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-5 bg-white border border-line rounded-[14px] overflow-hidden">
        {rows.length === 0 && <p className="m-0 p-6 text-ink-muted">Nothing in this group.</p>}
        {rows.map((i, n) => {
          const key = `${i.id}|${n}`;
          const isOpen = open === key;
          const [bg, ink, label] = CHIP[kindOf(i)];
          return (
            <div key={key} className={n ? 'border-t border-line-row' : ''}>
              <button type="button" onClick={() => setOpen(isOpen ? null : key)} aria-expanded={isOpen}
                className="w-full px-[clamp(14px,2vw,24px)] py-4 border-0 bg-transparent text-left text-ink text-[16px] leading-[1.45] cursor-pointer flex items-start gap-3.5 hover:bg-[#F7F9FD]">
                <span className="flex-1 min-w-0 flex flex-wrap gap-x-4 gap-y-1.5">
                  <span className="flex-[0_0_82px]"><span className="inline-block px-2.5 py-0.5 rounded-[5px] text-[14px] font-semibold" style={{ background: bg, color: ink }}>{label}</span></span>
                  <span className="flex-[1_1_240px] min-w-0"><span className="block font-semibold">{i.issue}</span><span className="block text-[15px] text-ink-muted">{i.fix}</span></span>
                </span>
                <svg width="14" height="24" viewBox="0 0 14 24" aria-hidden="true" className="flex-none" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}><path d="M2 9l5 6 5-6" fill="none" stroke="#4A5480" strokeWidth="2" /></svg>
              </button>
              {isOpen && (
                <div className="px-[clamp(14px,2vw,24px)] pb-5 flex flex-wrap gap-x-4">
                  <div className="flex-[0_1_82px]" />
                  <div className="flex-[1_1_240px] min-w-0 flex flex-col gap-3.5 items-start">
                    {i.details && <p className="m-0 max-w-[70ch] text-ink-soft">{i.details}</p>}
                    <code className="block max-w-full px-3.5 py-2.5 rounded-md bg-[#EEF1F8] font-mono text-[14px] leading-relaxed text-ink [overflow-wrap:anywhere] whitespace-pre-line">{[i.location, i.current ? `Current: ${i.current}` : ''].filter(Boolean).join('\n')}</code>
                    <div className="w-full text-[14px]"><IssueExtras issue={i} results={r} /></div>
                    <p className="m-0 text-[14px] text-ink-muted">Area: {i.category}</p>
                    <button type="button" onClick={() => toggleIgnore(i.id)} className={btn.secondary}>Ignore this issue</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {ignoredList.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-ink-muted text-[15px] py-1">{ignoredList.length} ignored issue{ignoredList.length > 1 ? 's' : ''}</summary>
          <ul className="mt-2 p-0 list-none flex flex-col gap-2">
            {ignoredList.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white border border-line rounded-lg text-ink-muted">
                <span>{i.issue}</span>
                <button type="button" onClick={() => toggleIgnore(i.id)} className={btn.secondary}>Restore</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- areas, expectations, facts */

const WEIGHT = ['Not relevant', 'Minor', 'Normal', 'Major'];

const H3 = ({ children }: { children: React.ReactNode }) => (
  <h3 className="m-0 font-display font-bold text-[19px] leading-snug" style={{ fontStretch: '112%' }}>{children}</h3>
);
const panel = 'bg-white border border-line rounded-[14px] p-[clamp(16px,2vw,24px)] min-w-0';
const MET = {
  true: { label: 'Found', cls: 'bg-[#E9F7DF] text-good' },
  false: { label: 'Missing', cls: 'bg-[#FFF1EC] text-bad' },
  unclear: { label: 'Unclear', cls: 'bg-[#EEF0F6] text-ink-muted' },
} as const;

export function AreasPanel({ r }: { r: AuditResult }) {
  const cats = computeCategoryScores(r).filter((c) => c.applicable).sort((a, b) => a.score - b.score || b.weight - a.weight);
  const weighted = profileScore(computeCategoryScores(r));
  const pt = r.pageType;
  const brokenLinks = ((c) => c.broken + c.serverErrors)(linkCounts(r));
  const pageLabel = pt?.label ? pt.label.toLowerCase() : 'page';
  const facts: { label: string; value: string | number; bad?: boolean }[] = [
    { label: 'Words', value: r.content.wordCount.toLocaleString('en') },
    { label: 'Images', value: r.images.total },
    { label: 'Schema items', value: r.schema.count },
    { label: 'Internal links', value: r.links.internal },
    { label: 'External links', value: r.links.external },
    { label: 'Broken links', value: brokenLinks, bad: brokenLinks > 0 },
    ...(r.content.readability?.fleschScore ? [{ label: 'Readability (Flesch)', value: r.content.readability.fleschScore.toFixed(0) }] : []),
  ];
  const profiles = r.siteProfile?.profiles ?? [];
  return (
    <div className="flex flex-col gap-10">
      <section id="areas" className="scroll-mt-4 min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <H2>Scores by area</H2>
          {pt && <p className="m-0 text-ink-muted">Weighted for a {pageLabel}: <strong className="text-ink tabular-nums">{weighted}</strong></p>}
        </div>
        <p className="mt-1 mb-0 text-ink-muted">Lowest first. Weight shows how much an area matters for a {pageLabel}.</p>
        <div className="mt-5 overflow-x-auto bg-white border border-line rounded-[14px]">
          <table className="w-full min-w-[520px] text-[15px] border-separate border-spacing-0 tabular-nums">
            <thead><tr>
              <th scope="col" className="w-[40%] py-3 pr-3 pl-6 text-left font-semibold text-ink-muted border-b border-line-strong">Area</th>
              <th scope="col" className="w-[16%] p-3 text-left font-semibold text-ink-muted border-b border-line-strong">Weight</th>
              <th scope="col" className="w-[16%] p-3 text-right font-semibold text-ink-muted border-b border-line-strong">Score</th>
              <th scope="col" className="w-[28%] py-3 pl-3 pr-6 text-left font-semibold text-ink-muted border-b border-line-strong">Found</th>
            </tr></thead>
            <tbody>
              {cats.map((c, i) => {
                const last = i === cats.length - 1 ? '' : 'border-b border-line-row';
                return (
                  <tr key={c.id} title={c.basis}>
                    <th scope="row" className={`py-3 pr-3 pl-6 text-left font-semibold ${last}`}>{c.label}</th>
                    <td className={`p-3 ${last}`}>{WEIGHT[c.weight]}</td>
                    <td className={`p-3 text-right font-semibold text-[18px] ${c.score < 80 ? 'text-bad' : ''} ${last}`}>{c.score}</td>
                    <td className={`py-3 pl-3 pr-6 ${last}`}>{c.issues ? `${c.issues} issue${c.issues > 1 ? 's' : ''}` : c.id === 'performance' && !r.pageSpeed ? 'Speed not tested yet' : 'No scored issues'}{c.warnings ? <span className="text-ink-muted">, {c.warnings} advice</span> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section id="page-profile" className="scroll-mt-4 min-w-0">
        <H2>About this page</H2>
        <p className="mt-1 mb-0 text-ink-muted">What a {pageLabel} usually needs, the page in numbers{profiles.length ? ', and points to check for this kind of site' : ''}. None of this changes the score.</p>
        <div className="mt-5 grid gap-4 grid-cols-1 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {pt && (
            <div className={panel}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <H3>Expected on a {pageLabel}</H3>
                {pt.confidence === 'low' && <span className="text-[13px] text-ink-muted">Page type is a guess</span>}
              </div>
              {pt.expectations.length ? (
                <ul className="mt-3 mb-0 p-0 list-none">
                  {pt.expectations.map((e, i) => {
                    const m = MET[e.met === true ? 'true' : e.met === false ? 'false' : 'unclear'];
                    return (
                      <li key={e.id} className={`flex items-start gap-3 py-2.5 text-[15px] ${i ? 'border-t border-line-row' : ''}`}>
                        <span className={`shrink-0 w-[74px] text-center rounded-full px-2 py-0.5 text-[13px] font-semibold ${m.cls}`}>{m.label}</span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{e.label}{e.detail ? <span className="text-ink-muted"> ({e.detail})</span> : null}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="mt-3 mb-0 text-[15px]">{pt.focus}</p>}
            </div>
          )}
          <div className={panel}>
            <H3>Page facts</H3>
            <dl className="mt-3 mb-0 grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2 tabular-nums">
              {facts.map((f) => (
                <div key={f.label} className="rounded-[10px] bg-[#F7F9FD] px-3 py-2.5">
                  <dd className={`m-0 font-display font-bold text-[22px] leading-tight ${f.bad ? 'text-bad' : ''}`}>{f.value}</dd>
                  <dt className="text-[13px] text-ink-muted">{f.label}</dt>
                </div>
              ))}
            </dl>
          </div>
          {profiles.length > 0 && (
            <div id="site-profile" className={`${panel} md:col-span-2`}>
              <H3>Points to check for this kind of site</H3>
              <div className="mt-4 grid gap-x-8 gap-y-5 grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))]">
                {profiles.map((p) => (
                  <div key={p.id} className="min-w-0">
                    <div className="font-semibold">{p.label}</div>
                    <div className="text-[13px] text-ink-muted">Detected: {p.reason}</div>
                    <ul className="mt-2 mb-0 p-0 list-none flex flex-col gap-2 text-[15px]">
                      {p.considerations.map((c) => (
                        <li key={c} className="flex gap-2.5"><span aria-hidden className="mt-[9px] shrink-0 w-1.5 h-1.5 rounded-full bg-ink-muted" />{c}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- CTA and footer */

export const ReportCta = () => (
  <section className="border-t border-line-strong pt-7 flex flex-wrap items-center justify-between gap-x-8 gap-y-4" data-export-exclude="true">
    <h2 className="m-0 font-display font-bold text-[22px] leading-tight" style={{ fontStretch: '112%' }}>Want help fixing these?</h2>
    <a href="https://www.web-seo.pro/en/contact-us/" target="_blank" rel="noopener noreferrer" className={btn.ink}>Book your SEO consultation</a>
  </section>
);

export const VersionLine = () => <footer className="text-[14px] text-ink-muted">SEO Audit Tool v{APP_VERSION}, {new Date().getFullYear()} · <a href="/privacy" className="underline text-ink-muted">Privacy policy</a></footer>;
