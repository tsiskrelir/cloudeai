'use client';
// Project insights that join several sources: content and linking
// opportunities, server log analysis, AI search visibility and the ranking
// signals overview. Every list names its source, its kind (measured, reported
// by a search engine, from a third party, heuristic, estimated, unavailable)
// and when it was observed.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { card, Url, Paged } from '../crawl/ui';
import { toCsv } from '../utils';
import { download, DailyBars } from './Integrations';

export type SourceKind = 'directly_measured' | 'search_engine_reported' | 'third_party_reported' | 'heuristic' | 'estimated' | 'unavailable';
export interface SourceNote { name: string; kind: SourceKind; observed: string | null; detail: string }
export const KIND_LABEL: Record<SourceKind, [string, string]> = {
  directly_measured: ['Measured', '#DDF5C8'], search_engine_reported: ['Search engine reported', '#DCE7FF'], third_party_reported: ['Third party', '#E6EAF4'],
  heuristic: ['Heuristic', '#FFEDBD'], estimated: ['Estimated', '#FFEDBD'], unavailable: ['Unavailable', '#F1F1F1'],
};
export const h3 = 'mt-8 mb-3 text-[20px] font-semibold scroll-mt-4';
export const h4 = 'mt-5 mb-2 text-[16px] font-semibold';
export const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-GB'));
export const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '—');

export function Kind({ k }: { k: SourceKind }) {
  const [label, bg] = KIND_LABEL[k];
  return <span className="inline-block px-2 py-0.5 rounded-md text-[13px] font-semibold text-ink whitespace-nowrap" style={{ background: bg }}>{label}</span>;
}
export function Sources({ list }: { list: SourceNote[] }) {
  return (
    <ul className="m-0 p-0 list-none flex flex-col gap-1 text-[14px]">
      {list.map((s) => <li key={s.name} className="flex flex-wrap items-center gap-2"><Kind k={s.kind} /><b>{s.name}</b><span className="text-ink-muted">{s.observed ? `${day(s.observed)} · ` : ''}{s.detail}</span></li>)}
    </ul>
  );
}
export function Tbl({ caption, head, children, min = 720, right = [] }: { caption: string; head: string[]; children: React.ReactNode; min?: number; right?: number[] }) {
  return (
    <div className={`mt-3 ${card} overflow-x-auto`}>
      <table className="data-table w-full" style={{ minWidth: min }}>
        <caption className="text-left px-4 pt-3 font-semibold">{caption}</caption>
        <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={right.includes(i) ? 'text-right' : undefined}>{h}</th>)}</tr></thead>
        {children}
      </table>
    </div>
  );
}
export const None = ({ cols, text }: { cols: number; text: string }) => <tbody><tr><td colSpan={cols} className="text-ink-muted">{text}</td></tr></tbody>;
const R = 'text-right tabular-nums';

/* ------------------------------------------------------------ opportunities */

interface Opp {
  sources: SourceNote[]; notes: string[];
  cannibalisation: { query: string; impressions: number; clicks: number; lang: string; pages: { url: string; clicks: number; impressions: number; position: number | null; share: number }[] }[];
  gaps: { kind: 'not-addressed' | 'competitor'; query: string; url: string | null; impressions: number | null; position: number | null; missing: string[]; competitors: { domain: string; position: number; url: string }[] }[];
  decay: { url: string; recentClicks: number; previousClicks: number; change: number; recentPosition: number | null; previousPosition: number | null; modified: string | null }[];
  weakLinks: { url: string; why: 'impressions' | 'sessions' | 'backlinks'; value: number; contentInlinks: number | null; inlinks: number; depth: number | null; suggestedFrom: string[] }[];
  orphans: { url: string; sources: string[]; clicks: number | null; sessions: number | null; referringDomains: number | null; inCrawl: boolean }[];
}
const WHY = { impressions: 'impressions (90 days)', sessions: 'sessions (90 days)', backlinks: 'referring domains' };

export function Opportunities({ projectId, domain, version }: { projectId: string; domain: string; version: number }) {
  const [o, setO] = useState<Opp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { setErr(null); api<Opp>(`/api/projects/${projectId}/opportunities`).then(setO).catch((e: Error) => setErr(e.message)); }, [projectId]);
  useEffect(() => { load(); }, [load, version]);
  if (err) return <p role="alert" className="text-bad">{err}</p>;
  if (!o) return <p className="text-ink-muted">Loading…</p>;
  const exportAll = () => download(`${domain} – Content Opportunities – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([
    ['Type', 'Query', 'URL', 'Value', 'Evidence'],
    ...o.cannibalisation.flatMap((c) => c.pages.map((p) => ['Query cannibalisation', c.query, p.url, String(p.impressions), `${Math.round(p.share * 100)}% of impressions, position ${p.position ?? '—'}, language ${c.lang || 'unknown'}`])),
    ...o.gaps.map((g) => [g.kind === 'competitor' ? 'Competitor gap' : 'Query not addressed', g.query, g.url ?? '', String(g.impressions ?? ''), g.kind === 'competitor' ? g.competitors.map((c) => `${c.domain} #${c.position}`).join(' | ') : `missing: ${g.missing.join(', ')}; position ${g.position}`]),
    ...o.decay.map((d) => ['Content decay', '', d.url, String(d.recentClicks), `${d.previousClicks} → ${d.recentClicks} clicks (${d.change}%)`]),
    ...o.weakLinks.map((w) => ['Few contextual links', '', w.url, String(w.value), `${WHY[w.why]}; ${w.contentInlinks ?? '—'} contextual links; suggested from ${w.suggestedFrom.join(' | ')}`]),
    ...o.orphans.map((x) => ['Not linked internally', '', x.url, '', `${x.sources.join(', ')}${x.inCrawl ? '' : ' (not reached by the crawl)'}`]),
  ]));
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-ink-muted max-w-[85ch]">The latest saved crawl joined with imported search, analytics and backlink data. Cannibalisation and gaps are hypotheses supported by search data: several pages shown for one query can be right (different intents, sitelinks). Translations are compared only within their language.</p>
      <Sources list={o.sources} />
      {o.notes.map((x) => <p key={x} className="m-0 text-[14px] text-ink-muted">{x}</p>)}
      <div><button type="button" className={btn.secondary} onClick={exportAll}>Export all (CSV)</button> <button type="button" className={btn.link} onClick={load}>Refresh</button></div>

      <Tbl caption={`Queries with several pages of one language (${o.cannibalisation.length})`} head={['Query', 'Language', 'Impressions', 'Clicks', 'Pages (impressions share, position)']} right={[2, 3]} min={900}>
        {o.cannibalisation.length ? <Paged items={o.cannibalisation} size={30} render={(s) => <tbody>{s.map((c) => <tr key={c.query + c.lang}><td>{c.query}</td><td>{c.lang || '—'}</td><td className={R}>{n(c.impressions)}</td><td className={R}>{n(c.clicks)}</td><td><ul className="m-0 p-0 list-none">{c.pages.map((p) => <li key={p.url}><Url u={p.url} /> <span className="text-ink-muted text-[13px]">{Math.round(p.share * 100)}%, pos. {p.position ?? '—'}</span></li>)}</ul></td></tr>)}</tbody>} /> : <None cols={5} text="No query with two or more strong pages of one language, or no query and page data imported." />}
      </Tbl>
      <Tbl caption={`Content gaps (${o.gaps.length})`} head={['Query or keyword', 'Kind', 'Page', 'Impressions', 'Position', 'Evidence']} right={[3, 4]} min={960}>
        {o.gaps.length ? <Paged items={o.gaps} size={30} render={(s) => <tbody>{s.map((g, i) => <tr key={g.query + i}><td>{g.query}</td><td>{g.kind === 'competitor' ? 'Competitors rank, site does not' : 'Shown, but not addressed'}</td><td>{g.url ? <Url u={g.url} /> : '—'}</td><td className={R}>{n(g.impressions)}</td><td className={R}>{g.position ?? 'not in top 100'}</td><td>{g.kind === 'competitor' ? g.competitors.map((c) => `${c.domain} #${c.position}`).join(', ') : `Not in title or H1: ${g.missing.join(', ')}`}</td></tr>)}</tbody>} /> : <None cols={6} text="No gap found with the data available." />}
      </Tbl>
      <Tbl caption={`Content decay: clicks down 30% or more (${o.decay.length})`} head={['URL', 'Previous 28 days', 'Last 28 days', 'Change', 'Position before → now', 'Last updated']} right={[1, 2, 3]} min={900}>
        {o.decay.length ? <Paged items={o.decay} size={30} render={(s) => <tbody>{s.map((d) => <tr key={d.url}><td><Url u={d.url} /></td><td className={R}>{n(d.previousClicks)}</td><td className={R}>{n(d.recentClicks)}</td><td className={R}>{d.change}%</td><td>{d.previousPosition ?? '—'} → {d.recentPosition ?? '—'}</td><td>{d.modified ?? 'no date on page'}</td></tr>)}</tbody>} /> : <None cols={6} text="No page lost 30% of its clicks (needs 56 days of daily Search Console data and 20 clicks before)." />}
      </Tbl>
      <Tbl caption={`Valuable pages with few contextual internal links (${o.weakLinks.length})`} head={['URL', 'Valuable because', 'Contextual links', 'Linking pages', 'Depth', 'Suggested link sources (same topic)']} right={[2, 3, 4]} min={1000}>
        {o.weakLinks.length ? <Paged items={o.weakLinks} size={30} render={(s) => <tbody>{s.map((w) => <tr key={w.url}><td><Url u={w.url} /></td><td>{n(w.value)} {WHY[w.why]}</td><td className={R}>{w.contentInlinks ?? '—'}</td><td className={R}>{n(w.inlinks)}</td><td className={R}>{w.depth ?? '—'}</td><td>{w.suggestedFrom.length ? <ul className="m-0 p-0 list-none">{w.suggestedFrom.map((u) => <li key={u}><Url u={u} /></li>)}</ul> : '—'}</td></tr>)}</tbody>} /> : <None cols={6} text="No page with many impressions, sessions or backlinks lacks contextual links." />}
      </Tbl>
      <Tbl caption={`Pages known from other sources but not linked internally (${o.orphans.length})`} head={['URL', 'Known from', 'Clicks', 'Sessions', 'Referring domains', 'In crawl']} right={[2, 3, 4]} min={900}>
        {o.orphans.length ? <Paged items={o.orphans} size={50} render={(s) => <tbody>{s.map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td>{x.sources.join(', ')}</td><td className={R}>{n(x.clicks)}</td><td className={R}>{n(x.sessions)}</td><td className={R}>{n(x.referringDomains)}</td><td>{x.inCrawl ? 'yes, no internal links' : 'not reached'}</td></tr>)}</tbody>} /> : <None cols={6} text="Every page with clicks, sessions or backlinks is linked from the crawled site." />}
      </Tbl>
    </div>
  );
}

/* ------------------------------------------------------------ server logs */

interface LogUploadInfo { id: string; fileName: string; format: string; lines: number; parsed: number; skipped: number; firstAt: string | null; lastAt: string | null; createdAt: string; expiresAt: string; summary: { humans?: number; truncatedPaths?: number; outOfRange?: number; verification?: Record<string, { verified: number; failed: number; unverified: number; rangesFrom: string | null }> | null } }
interface LogRep {
  uploads: number; from: string | null; to: string | null; crawlDate: string | null; notes: string[];
  bots: { bot: string; name: string; owner: string; kind: string; verified: number; failed: number; unverified: number; paths: number; days: number; avgMs: number | null }[];
  daily: { day: string; bot: string; hits: number }[];
  topUrls: { path: string; hits: number; statuses: string; inCrawl: string }[];
  folders: { folder: string; hits: number; paths: number }[];
  statuses: { bot: string; s2xx: number; s3xx: number; s4xx: number; s5xx: number }[];
  errors: { path: string; status: number; hits: number }[];
  parameters: { hits: number; share: number; top: { path: string; hits: number }[] };
  changes: { bot: string; firstHalf: number; secondHalf: number; change: number | null }[];
  notCrawled: { url: string; why: string }[];
  slow: { path: string; avgMs: number; hits: number }[];
  waste: { label: string; hits: number; share: number }[];
  fake: { bot: string; hits: number; paths: number }[];
}
const KIND_BOT: Record<string, string> = { search: 'Search engine', 'ai-search': 'AI search', 'ai-user': 'AI, on user request', 'ai-training': 'AI training', 'seo-tool': 'SEO tool', other: 'Other' };
const inputCls = 'min-h-[44px] px-3 border border-line-button rounded-lg';

export function ServerLogs({ projectId, edit, version }: { projectId: string; edit: boolean; version: number }) {
  const [uploads, setUploads] = useState<LogUploadInfo[] | null>(null);
  const [rep, setRep] = useState<LogRep | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [retention, setRetention] = useState(90);
  const [bot, setBot] = useState('googlebot-smartphone');
  const load = useCallback(async () => {
    try {
      const [u, r] = await Promise.all([api<{ uploads: LogUploadInfo[] }>(`/api/projects/${projectId}/logs`), api<LogRep>(`/api/projects/${projectId}/logs?report=1${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`)]);
      setUploads(u.uploads); setRep(r); setErr(null);
    } catch (e) { setErr((e as Error).message); }
  }, [projectId, from, to]);
  useEffect(() => { void load(); }, [load, version]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr(null); setBusy('Reading the file…');
    try {
      const { analyseLogFile } = await import('@/lib/logs/read');
      const r = await analyseLogFile(f, {
        from: from ? Date.parse(`${from}T00:00:00Z`) : null, to: to ? Date.parse(`${to}T00:00:00Z`) + 86_400_000 : null,
        verify: async (operator, ips) => (await api<{ results: Record<string, { status: 'verified' | 'failed' | 'unverified' }> }>(`/api/projects/${projectId}/logs/verify`, { method: 'POST', json: { operator, ips } })).results,
        onProgress: (p) => setBusy(p.pass === 1 ? `Pass 1 of 2: ${p.lines.toLocaleString('en-GB')} lines, collecting crawler addresses…` : `Pass 2 of 2: ${p.lines.toLocaleString('en-GB')} lines aggregated…`),
      });
      if (!r.summary.parsed) throw new Error(`No request could be read (${r.summary.lines} lines, format ${r.format}).`);
      setBusy('Saving the aggregates…');
      await api(`/api/projects/${projectId}/logs`, { method: 'POST', json: { action: 'upload', fileName: f.name, format: r.format, summary: r.summary, hits: r.hits, retentionDays: retention } });
      await load();
    } catch (e) { setErr((e as Error).message); }
    setBusy(null);
  };
  const act = async (json: Record<string, unknown>) => { try { await api(`/api/projects/${projectId}/logs`, { method: 'POST', json }); await load(); } catch (e) { setErr((e as Error).message); } };
  const daily = rep ? [...new Set(rep.daily.map((d) => d.day))].map((d) => ({ day: d, hits: rep.daily.filter((x) => x.day === d && x.bot === bot).reduce((s, x) => s + x.hits, 0) })) : [];
  const nameOf = (id: string) => rep?.bots.find((b) => b.bot === id)?.name ?? id;

  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-ink-muted max-w-[85ch]">Upload an access log (Apache, Nginx, Cloudflare Logpush JSON lines or IIS W3C; plain or .gz). The file is read in your browser. Requests claiming to be Googlebot or bingbot are verified by IP (published ranges, then reverse and forward DNS); a user-agent string alone proves nothing. Only daily totals per crawler, path and status are saved: no IP address, no user agent, no query values, and no visitor requests.</p>
      {edit && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-[14px]">From<input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="flex flex-col text-[14px]">To<input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <label className="flex flex-col text-[14px]">Keep for<select className={inputCls} value={retention} onChange={(e) => setRetention(Number(e.target.value))}>{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>
          <label className={`${btn.secondary} cursor-pointer`}>Upload log file<input type="file" className="sr-only" accept=".log,.txt,.gz,.json,.ndjson,.csv" disabled={!!busy} onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
        </div>
      )}
      {busy && <p role="status" className="m-0">{busy}</p>}
      {err && <p role="alert" className="m-0 text-bad">{err}</p>}
      {uploads && uploads.length > 0 && (
        <Tbl caption="Uploads" head={['File', 'Format', 'Lines read', 'Period', 'Crawler verification', 'Deleted on', '']} min={900} right={[2]}>
          <tbody>{uploads.map((u) => <tr key={u.id}><td>{u.fileName}</td><td>{u.format}</td><td className={R}>{n(u.parsed)} of {n(u.lines)}</td><td>{day(u.firstAt)} – {day(u.lastAt)}</td>
            <td className="text-[13px]">{u.summary.verification ? Object.entries(u.summary.verification).map(([op, c]) => `${op === 'google' ? 'Google' : 'Bing'}: ${c.verified} verified, ${c.failed} failed${c.unverified ? `, ${c.unverified} unchecked` : ''} IPs`).join(' · ') : '—'}</td>
            <td>{edit ? <select aria-label="Retention" className={`${inputCls} max-w-[170px]`} value="" onChange={(e) => e.target.value && void act({ action: 'retention', upload: u.id, days: Number(e.target.value) })}><option value="">{day(u.expiresAt)}</option>{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>{d} days after upload</option>)}</select> : day(u.expiresAt)}</td>
            <td>{edit && <button type="button" className={btn.link} onClick={() => void act({ action: 'delete', upload: u.id })}>Delete</button>}</td></tr>)}</tbody>
        </Tbl>
      )}
      {rep && rep.bots.length > 0 && <LogReportView rep={rep} bot={bot} setBot={setBot} daily={daily} nameOf={nameOf} />}
      {rep && !rep.bots.length && uploads?.length === 0 && <p className="m-0 text-ink-muted">No log uploaded yet.</p>}
    </div>
  );
}

function LogReportView({ rep, bot, setBot, daily, nameOf }: { rep: LogRep; bot: string; setBot: (b: string) => void; daily: { day: string; hits: number }[]; nameOf: (id: string) => string }) {
  return (
    <>
      <p className="m-0 text-[14px] text-ink-muted"><Kind k="directly_measured" /> Your server logs, {day(rep.from)} – {day(rep.to)}{rep.crawlDate ? `, joined with the crawl of ${day(rep.crawlDate)}` : ''}.</p>
      {rep.notes.map((x) => <p key={x} className="m-0 text-[14px] text-ink-muted">{x}</p>)}
      <Tbl caption="Crawlers" head={['Crawler', 'Operator', 'Kind', 'Verified', 'Failed verification', 'Not verified', 'Paths', 'Days', 'Avg response']} right={[3, 4, 5, 6, 7, 8]} min={1000}>
        <tbody>{rep.bots.map((b) => <tr key={b.bot}><td>{b.name}</td><td>{b.owner}</td><td>{KIND_BOT[b.kind]}</td><td className={R}>{n(b.verified)}</td><td className={R}>{n(b.failed)}</td><td className={R}>{n(b.unverified)}</td><td className={R}>{n(b.paths)}</td><td className={R}>{b.days}</td><td className={R}>{b.avgMs == null ? '—' : `${b.avgMs} ms`}</td></tr>)}</tbody>
      </Tbl>
      <p className="m-0 text-[13px] text-ink-muted">Only Googlebot and bingbot can be verified here. Other crawlers are counted by user agent and stay “not verified”.</p>
      {rep.fake.length > 0 && <p className="m-0 text-[14px]"><b>Fake crawlers:</b> {rep.fake.map((f) => `${n(f.hits)} requests claiming to be ${nameOf(f.bot)} came from other networks`).join('; ')}. They are left out of every view below.</p>}
      <h4 className={h4}>Requests per day</h4>
      <label className="text-[14px]">Crawler <select className={inputCls} value={bot} onChange={(e) => setBot(e.target.value)}>{rep.bots.map((b) => <option key={b.bot} value={b.bot}>{b.name}</option>)}</select></label>
      {daily.length > 0 && <DailyBars label={`${nameOf(bot)} requests`} rows={daily} value={((r: { hits: number }) => r.hits) as (r: never) => number} />}
      {rep.changes.length > 0 && (
        <Tbl caption="Crawl activity: first half against second half of the period (requests per day)" head={['Crawler', 'First half', 'Second half', 'Change']} right={[1, 2, 3]}>
          <tbody>{rep.changes.map((c) => <tr key={c.bot}><td>{nameOf(c.bot)}</td><td className={R}>{c.firstHalf}</td><td className={R}>{c.secondHalf}</td><td className={R}>{c.change == null ? '—' : `${c.change > 0 ? '+' : ''}${c.change}%`}</td></tr>)}</tbody>
        </Tbl>
      )}
      <Tbl caption="Crawl waste indicators (verified Googlebot and bingbot)" head={['Requests to', 'Requests', 'Share']} right={[1, 2]}>
        <tbody>{rep.waste.map((w) => <tr key={w.label}><td>{w.label}</td><td className={R}>{n(w.hits)}</td><td className={R}>{w.share}%</td></tr>)}</tbody>
      </Tbl>
      <Tbl caption="Status codes" head={['Crawler', '2xx', '3xx', '4xx', '5xx']} right={[1, 2, 3, 4]}>
        <tbody>{rep.statuses.map((s) => <tr key={s.bot}><td>{nameOf(s.bot)}</td><td className={R}>{n(s.s2xx)}</td><td className={R}>{n(s.s3xx)}</td><td className={R}>{n(s.s4xx)}</td><td className={R}>{n(s.s5xx)}</td></tr>)}</tbody>
      </Tbl>
      <Tbl caption="Most requested URLs (verified search crawlers)" head={['Path', 'Requests', 'Status codes', 'In the crawl']} right={[1]} min={860}>
        {rep.topUrls.length ? <Paged items={rep.topUrls} size={50} render={(s) => <tbody>{s.map((u) => <tr key={u.path}><td className="font-mono text-[13px] [overflow-wrap:anywhere]">{u.path}</td><td className={R}>{n(u.hits)}</td><td>{u.statuses}</td><td>{u.inCrawl}</td></tr>)}</tbody>} /> : <None cols={4} text="No verified request." />}
      </Tbl>
      <Tbl caption="Most requested folders" head={['Folder', 'Requests', 'Paths']} right={[1, 2]}>
        {rep.folders.length ? <tbody>{rep.folders.slice(0, 30).map((f) => <tr key={f.folder}><td className="font-mono text-[13px]">{f.folder}</td><td className={R}>{n(f.hits)}</td><td className={R}>{n(f.paths)}</td></tr>)}</tbody> : <None cols={3} text="No verified request." />}
      </Tbl>
      <Tbl caption={`Redirects and errors crawled (${rep.errors.length})`} head={['Path', 'Status', 'Requests']} right={[1, 2]}>
        {rep.errors.length ? <Paged items={rep.errors} size={50} render={(s) => <tbody>{s.map((e) => <tr key={e.status + e.path}><td className="font-mono text-[13px] [overflow-wrap:anywhere]">{e.path}</td><td className={R}>{e.status}</td><td className={R}>{n(e.hits)}</td></tr>)}</tbody>} /> : <None cols={3} text="No redirect or error requested." />}
      </Tbl>
      <Tbl caption={`URLs with parameters: ${n(rep.parameters.hits)} requests (${rep.parameters.share}%)`} head={['Path (values removed)', 'Requests']} right={[1]}>
        {rep.parameters.top.length ? <tbody>{rep.parameters.top.map((p) => <tr key={p.path}><td className="font-mono text-[13px] [overflow-wrap:anywhere]">{p.path}</td><td className={R}>{n(p.hits)}</td></tr>)}</tbody> : <None cols={2} text="No parameter URL requested." />}
      </Tbl>
      <Tbl caption={`Indexable pages not requested by verified Googlebot (${rep.notCrawled.length})`} head={['URL', 'Why listed']}>
        {rep.notCrawled.length ? <Paged items={rep.notCrawled} size={50} render={(s) => <tbody>{s.map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td>{x.why}</td></tr>)}</tbody>} /> : <None cols={2} text={rep.crawlDate ? 'Every indexable page of the crawl was requested.' : 'Save a crawl to compare.'} />}
      </Tbl>
      <Tbl caption="Slowest responses to crawlers (three or more timed requests)" head={['Path', 'Average', 'Requests']} right={[1, 2]}>
        {rep.slow.length ? <tbody>{rep.slow.slice(0, 50).map((x) => <tr key={x.path}><td className="font-mono text-[13px] [overflow-wrap:anywhere]">{x.path}</td><td className={R}>{n(x.avgMs)} ms</td><td className={R}>{n(x.hits)}</td></tr>)}</tbody> : <None cols={3} text="No response times in the logs." />}
      </Tbl>
    </>
  );
}
