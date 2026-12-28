'use client';

// Redirect paths and canonical clusters drawn as boxes and arrows: each box is
// a URL, each arrow the answer it gave. Data: lib/crawl/flows.ts (the project
// report draws the same in lib/report/flowsHtml.ts).
import React from 'react';
import { CANONICAL_STATE_LABEL, REDIRECT_PROBLEM_LABEL, statusTone, statusWord, type CanonicalFlow, type RedirectGroup, type RedirectProblem } from '@/lib/crawl/flows';
import { Paged } from './ui';
import { safeHref } from '../constants';

const BAD: RedirectProblem[] = ['loop', 'broken-target', 'downgrade'];
const short = (u: string) => u.replace(/^https?:\/\//, '');

function Node({ url, status, hub = false, tone }: { url: string; status?: number | null; hub?: boolean; tone?: 'bad' }) {
  const t = tone ?? (status == null ? null : statusTone(status));
  const href = safeHref(url);
  const cls = t === 'ok' ? 'border-[#2E7D4F]' : t === 'bad' ? 'border-[#B42318] bg-[#FDF0EF]' : t === 'none' ? 'border-dashed border-line-strong' : 'border-line-strong';
  return (
    <span className={`inline-block max-w-[340px] rounded-md bg-white px-2 py-1 font-mono text-[12.5px] leading-snug [overflow-wrap:anywhere] ${hub ? 'border-[2.5px]' : 'border-[1.5px]'} ${cls}`}>
      {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-ink no-underline hover:underline" title={url}>{short(url)}</a> : short(url)}
      {status != null && <span className="block font-sans text-[11px] text-ink-muted">{status ? `${status} ${statusWord(status)}` : 'not checked'}</span>}
    </span>
  );
}
function Arrow({ label, sub, tone }: { label: string; sub: string; tone?: 'temp' | 'bad' | null }) {
  return (
    <span className="inline-flex min-w-[64px] flex-col items-center px-1.5 text-[11px] leading-tight text-ink-muted">
      <b className={`whitespace-nowrap text-[12px] ${tone === 'temp' ? 'text-[#8A5300]' : tone === 'bad' ? 'text-[#B42318]' : 'text-ink'}`}>{label} →</b>
      <span>{sub}</span>
    </span>
  );
}
const Tag = ({ children, tone }: { children: React.ReactNode; tone: 'bad' | 'warn' | 'ok' | 'plain' }) => (
  <span className={`inline-block rounded-full px-2 py-px text-[12px] font-medium ${tone === 'bad' ? 'bg-[#FDE8E6] text-[#8A1C12]' : tone === 'warn' ? 'bg-[#FFF1D6] text-[#6B4200]' : tone === 'ok' ? 'bg-[#E3F4EA] text-[#1F5C38]' : 'bg-[#EEF1F8] text-ink'}`}>{children}</span>
);
const ProblemTag = ({ p }: { p: RedirectProblem }) => <Tag tone={BAD.includes(p) ? 'bad' : 'warn'}>{REDIRECT_PROBLEM_LABEL[p]}</Tag>;

function RedirectCard({ g, maxPaths = 10 }: { g: RedirectGroup; maxPaths?: number }) {
  return (
    <li className="rounded-[10px] border border-line bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
        {g.loop ? <>Redirect loop starting at <Node url={g.target} tone="bad" /></> : <>{g.paths.length === 1 ? '1 URL redirects' : `${g.paths.length} URLs redirect`} to <Node url={g.target} status={g.targetStatus} hub /></>}
        {g.problems.map((p) => <ProblemTag key={p} p={p} />)}
      </div>
      <ul className="m-0 mt-2 list-none p-0">
        {g.paths.slice(0, maxPaths).map((p) => (
          <li key={p.from} className="my-2 flex flex-wrap items-center gap-y-1.5">
            {p.nodes.map((n, i) => {
              const last = i === p.nodes.length - 1;
              if (last && !g.loop) return <Node key={i} url={n.url} status={n.status} />;
              const tone = statusTone(n.status);
              return (
                <React.Fragment key={i}>
                  <Node url={n.url} />
                  <Arrow label={String(n.status)} sub={statusWord(n.status)} tone={tone === 'temp' ? 'temp' : tone === 'bad' ? 'bad' : null} />
                  {last && g.loop && <span className="inline-block rounded-md border-[1.5px] border-[#B42318] bg-[#FDF0EF] px-2 py-1 font-mono text-[12.5px]">{short(p.nodes[0].url)}<span className="block font-sans text-[11px] text-ink-muted">back to the start</span></span>}
                </React.Fragment>
              );
            })}
            {p.problems.length > 0 && <span className="ml-2 inline-flex flex-wrap gap-1">{p.problems.map((x) => <ProblemTag key={x} p={x} />)}</span>}
          </li>
        ))}
      </ul>
      {g.paths.length > maxPaths && <p className="m-0 text-[13px] text-ink-muted">and {g.paths.length - maxPaths} more URLs on the same path.</p>}
    </li>
  );
}

export function RedirectDiagram({ groups }: { groups: RedirectGroup[] }) {
  if (!groups.length) return <p className="mt-3">Nothing to show.</p>;
  return (
    <div className="mt-3">
      <Paged items={groups} size={20} render={(slice) => <ul className="m-0 flex list-none flex-col gap-3 p-0">{slice.map((g) => <RedirectCard key={(g.loop ? 'loop ' : '') + g.target} g={g} />)}</ul>} />
    </div>
  );
}

function CanonicalCard({ c, maxMembers = 8 }: { c: CanonicalFlow; maxMembers?: number }) {
  const ok = c.targetState === 'indexable';
  return (
    <li className="rounded-[10px] border border-line bg-white p-3">
      <div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
        {c.members.length} page{c.members.length === 1 ? '' : 's'} name{c.members.length === 1 ? 's' : ''} this URL as canonical
        <Tag tone={ok ? 'ok' : c.targetState === 'not-crawled' ? 'plain' : 'bad'}>Target: {CANONICAL_STATE_LABEL[c.targetState]}</Tag>
      </div>
      <div className="mt-2 grid grid-cols-1 items-center gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.1fr)]">
        <div className="flex flex-col items-start gap-1 border-line md:border-r-[3px] md:pr-3">
          {c.members.slice(0, maxMembers).map((m) => <Node key={m} url={m} />)}
          {c.members.length > maxMembers && <span className="text-[13px] text-ink-muted">and {c.members.length - maxMembers} more pages</span>}
        </div>
        <Arrow label="rel=canonical" sub={c.members.length > 1 ? 'all point to' : 'points to'} />
        <div className="flex flex-wrap items-center gap-y-1.5">
          <Node url={c.target} status={c.targetStatus} hub tone={!ok && c.targetState !== 'not-crawled' ? 'bad' : undefined} />
          {c.next && <><Arrow label={c.next.via === 'redirect' ? 'redirects' : 'canonical'} sub={c.next.via === 'redirect' ? 'to' : 'names'} tone="bad" /><Node url={c.next.url} status={c.next.status} /></>}
        </div>
      </div>
    </li>
  );
}

export function CanonicalDiagram({ flows }: { flows: CanonicalFlow[] }) {
  if (!flows.length) return <p className="mt-3">Nothing to show.</p>;
  return (
    <div className="mt-3">
      <Paged items={flows} size={20} render={(slice) => <ul className="m-0 flex list-none flex-col gap-3 p-0">{slice.map((c) => <CanonicalCard key={c.target} c={c} />)}</ul>} />
    </div>
  );
}
