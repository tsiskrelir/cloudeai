'use client';
// Off-page data of a project: backlink snapshots (DataForSEO or a CSV export
// from any tool), tracked keywords with positions checked on request, and
// competitors in the same result pages. Every number says where it comes from.
// No link is judged "toxic" and no disavow file is produced.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { card, Url, Paged } from '../crawl/ui';
import { toCsv } from '../utils';
import { Notice, download, type Result } from './Integrations';

type Category = 'brand' | 'url' | 'exact' | 'partial' | 'generic' | 'empty' | 'other';
interface Row { sourceUrl: string; targetUrl: string; anchor: string; rel: string; linkType: string; firstSeen: string | null; lastSeen: string | null; lost: boolean; sourceMetric: number | null }
interface Snapshot { id: string; source: string; origin: 'api' | 'csv'; label: string | null; fetchedAt: string; totals: Record<string, unknown>; cost: number | null; metricName: string | null; links: number }
interface Report {
  snapshots: Snapshot[];
  snapshot: Snapshot | null; previous: Snapshot | null; crawlCompared: boolean;
  analysis: null | {
    totals: { links: number; live: number; lost: number; referringDomains: number; followLinks: number; followShare: number; imageLinks: number; targets: number };
    domains: { domain: string; links: number; follow: number; targets: number; firstSeen: string | null; lastSeen: string | null; metric: number | null }[];
    anchors: { anchor: string; links: number; domains: number; category: Category }[];
    anchorMix: Record<Category, number>;
    targets: { url: string; links: number; domains: number; crawl: string | null; problem: 'error' | 'redirect' | 'noindex' | null }[];
    changes: { compared: boolean; newLinks: Row[]; lostLinks: Row[]; newDomains: string[]; lostDomains: string[]; newCount: number; lostCount: number };
    observations: { id: string; title: string; detail: string; examples: string[] }[];
  };
}
interface Keyword {
  id: string; keyword: string; country: string; language: string; location: string; device: 'desktop' | 'mobile'; branded: boolean; targetUrl: string | null;
  latest: { position: number | null; url: string | null; checkedAt: string; provider: string; features: string[]; error: string | null } | null;
  previous: { position: number | null; checkedAt: string } | null;
  gsc: { position: number; clicks: number; impressions: number; source: string } | null;
  competitors: Record<string, number | null>;
  history: { checkedAt: string; position: number | null }[];
}
interface Competitor { id: string; domain: string; label: string | null }
interface CompRow { domain: string; own: boolean; label: string | null; keywords: number; ranked: number; top3: number; top10: number; avgPosition: number | null; visibility: number }
interface DfsSummary { backlinks: number; referringDomains: number; referringMainDomains: number; brokenBacklinks: number; brokenPages: number; rank: number | null }

const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-GB'));
const pct = (v: number) => `${Math.round(v * 100)} %`;
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '—');
const input = 'min-h-[44px] px-3 border border-line-button rounded-lg';
const h3 = 'mt-8 mb-3 text-[20px] font-semibold scroll-mt-4';
const h4 = 'mt-5 mb-2 text-[16px] font-semibold';
const tile = 'border border-line rounded-lg p-3';
const SOURCE: Record<string, string> = { dataforseo: 'DataForSEO API', 'ahrefs-csv': 'Ahrefs export', 'semrush-csv': 'Semrush export', 'majestic-csv': 'Majestic export', 'moz-csv': 'Moz export', 'search-console-csv': 'Search Console links export', 'dataforseo-csv': 'DataForSEO export', 'csv-import': 'CSV import' };
const CAT: Record<Category, string> = { brand: 'Brand', url: 'URL', exact: 'Exact keyword', partial: 'Partial keyword', generic: 'Generic', empty: 'Empty / image', other: 'Other' };
const FEATURE: Record<string, string> = { answer_box: 'answer box', featured_snippet: 'featured snippet', ai_overview: 'AI overview', knowledge_graph: 'knowledge panel', local_results: 'local pack', local_pack: 'local pack', related_questions: 'people also ask', people_also_ask: 'people also ask', top_stories: 'top stories', inline_images: 'images', images: 'images', inline_videos: 'videos', video: 'videos', shopping_results: 'shopping', immersive_products: 'products' };

/** Reads an export as text; Ahrefs writes UTF-16 with a byte-order mark. */
async function readText(f: File): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}

/* ------------------------------------------------------------ backlinks */

function Backlinks({ projectId, domain, edit, linked, version }: { projectId: string; domain: string; edit: boolean; linked: boolean; version: number }) {
  const [chosen, setChosen] = useState<string>('');
  const [rep, setRep] = useState<Report | null>(null);
  const [res, setRes] = useState<Result<unknown> | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [max, setMax] = useState(1000);
  const [label, setLabel] = useState('');
  const load = useCallback(async () => setRep(await api<Report>(`/api/projects/${projectId}/backlinks${chosen ? `?snapshot=${chosen}` : ''}`).catch(() => null)), [projectId, chosen]);
  useEffect(() => { void load(); }, [load, version]);

  const fetchApi = async () => {
    if (!window.confirm(`Fetch up to ${max.toLocaleString('en-GB')} backlinks from DataForSEO? This makes ${1 + Math.ceil(max / 1000)} paid requests on the linked DataForSEO account.`)) return;
    setBusy(true); setRes(null); setMsg('');
    const r = await api<Result<{ links: number; total: number; cost: number }>>(`/api/projects/${projectId}/backlinks`, { method: 'POST', json: { source: 'dataforseo', max } }).catch((e: Error) => ({ provider: 'dataforseo', state: 'error' as const, data: null, message: e.message }));
    setRes(r.state === 'success' ? null : r);
    if (r.state === 'success' && r.data) setMsg(`Fetched ${n(r.data.links)} of ${n(r.data.total)} backlinks (DataForSEO charged $${r.data.cost.toFixed(4)}).`);
    setBusy(false); setChosen(''); await load();
  };
  const importCsv = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 19 * 1024 * 1024) { setMsg('The file is larger than 19 MB. Export fewer rows or split it.'); return; }
    setBusy(true); setMsg(''); setRes(null);
    try {
      const r = await api<{ links: number; skipped: number; truncated: boolean; metricName: string | null }>(`/api/projects/${projectId}/backlinks`, { method: 'POST', json: { csv: await readText(f), label: label || f.name } });
      setMsg(`Imported ${n(r.links)} links${r.skipped ? `, ${n(r.skipped)} rows without a linking URL skipped` : ''}${r.truncated ? ' (only the first 100,000 rows)' : ''}${r.metricName ? `. Metric column: ${r.metricName}` : ''}.`);
      setLabel(''); setChosen('');
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Import failed'); }
    setBusy(false); await load();
  };
  const exportRows = async () => {
    if (!rep?.snapshot) return;
    const { rows } = await api<{ rows: Row[] }>(`/api/projects/${projectId}/backlinks?snapshot=${rep.snapshot.id}&rows=1`);
    download(`${domain} – Backlink Report – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([['Linking page', 'Target', 'Anchor', 'rel', 'Type', 'First seen', 'Last seen', 'Lost', rep.snapshot.metricName ?? 'Metric'], ...rows.map((r) => [r.sourceUrl, r.targetUrl, r.anchor, r.rel, r.linkType, r.firstSeen, r.lastSeen, r.lost ? 'yes' : '', r.sourceMetric])]));
  };
  const remove = async () => {
    if (!rep?.snapshot || !window.confirm('Delete this backlink snapshot?')) return;
    await api(`/api/projects/${projectId}/backlinks?snapshot=${rep.snapshot.id}`, { method: 'DELETE' });
    setChosen(''); await load();
  };

  const snaps = rep?.snapshots ?? [];
  const a = rep?.analysis;
  const s = rep?.snapshot;
  const dfsTotals = s?.origin === 'api' ? (s.totals as { summary?: DfsSummary; total?: number; fetched?: number; truncated?: boolean }) : null;
  return (
    <div className={`${card} p-4`}>
      <div className="flex flex-wrap gap-2 items-center">
        {snaps.length > 0 && <>
          <label htmlFor="bl-snap" className="text-[14px]">Snapshot</label>
          <select id="bl-snap" value={chosen || s?.id || ''} onChange={(e) => setChosen(e.target.value)} className={`${input} bg-white max-w-[360px]`}>
            {snaps.map((x) => <option key={x.id} value={x.id}>{when(x.fetchedAt)} · {SOURCE[x.source] ?? x.source}{x.label ? ` · ${x.label}` : ''} · {n(x.links)} links</option>)}
          </select>
        </>}
        {s && <button type="button" className={btn.secondary} onClick={() => void exportRows()}>Export CSV</button>}
        {s && edit && <button type="button" className={btn.link} onClick={() => void remove()}>Delete snapshot</button>}
      </div>
      {edit && (
        <div className="mt-3 flex flex-wrap gap-4 items-center">
          {linked ? <span className="flex flex-wrap gap-2 items-center">
            <label htmlFor="bl-max" className="text-[14px]">From DataForSEO, up to</label>
            <select id="bl-max" value={max} onChange={(e) => setMax(Number(e.target.value))} className={`${input} bg-white`}>{[1000, 2000, 5000].map((m) => <option key={m} value={m}>{m.toLocaleString('en-GB')} links</option>)}</select>
            <button type="button" className={btn.primary} disabled={busy} onClick={() => void fetchApi()}>{busy ? 'Working…' : 'Fetch backlinks'}</button>
          </span> : <span className="text-[14px] text-ink-muted">Link a DataForSEO login under Connections to fetch backlinks, or import an export:</span>}
          <span className="flex flex-wrap gap-2 items-center">
            <label htmlFor="bl-label" className="sr-only">Label for the import</label>
            <input id="bl-label" placeholder="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} className={`${input} w-[180px]`} />
            <label className={`${btn.secondary} cursor-pointer`}>Import CSV<input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" disabled={busy} onChange={(e) => { void importCsv(e.target.files?.[0]); e.target.value = ''; }} /></label>
          </span>
        </div>
      )}
      <p className="mt-2 mb-0 text-[13px] text-ink-muted">CSV exports from Ahrefs, Semrush, Majestic, Moz, the Search Console “Latest links” report or any file with a column of linking page URLs. Each tool’s own metric is kept under its own name; metrics of different tools are not comparable.</p>
      <Notice r={res} />
      {msg && <p role="status" className="mt-2 mb-0 text-[14px]">{msg}</p>}

      {!s && <p className="mt-4 mb-0 text-[14px] text-ink-muted">No backlink data yet. Backlinks are optional: their absence never lowers the site health score.</p>}
      {s && a && <>
        <p className="mt-4 mb-0 text-[14px]">Source: <b>{SOURCE[s.source] ?? s.source}</b>, {when(s.fetchedAt)}{s.cost != null ? ` · cost $${s.cost.toFixed(4)}` : ''}{rep?.previous ? ` · compared with ${when(rep.previous.fetchedAt)}` : ' · no earlier snapshot from this source to compare with'}.</p>
        {dfsTotals?.summary && <p className="m-0 text-[14px] text-ink-muted">DataForSEO index for the whole domain: {n(dfsTotals.summary.backlinks)} backlinks from {n(dfsTotals.summary.referringDomains)} referring domains{dfsTotals.truncated ? `; ${n(dfsTotals.fetched ?? 0)} were fetched for the analysis below` : ''}.</p>}
        <div className="mt-3 grid gap-3 grid-cols-2 sm:grid-cols-5">
          <div className={tile}><p className="m-0 text-[13px] text-ink-muted">Live links</p><p className="m-0 text-[22px] font-semibold tabular-nums">{n(a.totals.live)}</p></div>
          <div className={tile}><p className="m-0 text-[13px] text-ink-muted">Referring domains</p><p className="m-0 text-[22px] font-semibold tabular-nums">{n(a.totals.referringDomains)}</p></div>
          <div className={tile}><p className="m-0 text-[13px] text-ink-muted">Followed</p><p className="m-0 text-[22px] font-semibold tabular-nums">{pct(a.totals.followShare)}</p></div>
          <div className={tile}><p className="m-0 text-[13px] text-ink-muted">Linked pages</p><p className="m-0 text-[22px] font-semibold tabular-nums">{n(a.totals.targets)}</p></div>
          <div className={tile}><p className="m-0 text-[13px] text-ink-muted">{a.changes.compared ? 'New / lost links' : 'Lost (reported)'}</p><p className="m-0 text-[22px] font-semibold tabular-nums">{a.changes.compared ? `+${n(a.changes.newCount)} / −${n(a.changes.lostCount)}` : n(a.totals.lost)}</p></div>
        </div>

        <h4 className={h4}>Patterns to review</h4>
        {a.observations.length === 0 ? <p className="m-0 text-[14px] text-ink-muted">Nothing stands out.</p> : (
          <ul className="m-0 pl-5 text-[14px]">{a.observations.map((o) => <li key={o.id} className="mb-2"><b>{o.title}.</b> {o.detail}{o.examples.length > 0 && <span className="block text-ink-muted [overflow-wrap:anywhere]">{o.examples.join(' · ')}</span>}</li>)}</ul>
        )}
        <p className="mt-2 mb-0 text-[13px] text-ink-muted">These are observations, not verdicts. No link is classified as toxic and no disavow file is created: Google ignores most unnatural links by itself, and a disavow file is only for links you placed or bought and cannot remove, after a manual review.</p>

        <h4 id="lost-backlinks" className={`${h4} scroll-mt-4`}>Lost and broken backlinks</h4>
        <LostAndBroken a={a} previous={rep?.previous?.fetchedAt ?? null} crawlCompared={!!rep?.crawlCompared} />

        <h4 className={h4}>Linked pages</h4>
        {!rep?.crawlCompared && <p className="m-0 mb-2 text-[13px] text-ink-muted">Save a crawl of this project to see which linked pages are broken or redirected.</p>}
        <Paged items={a.targets} size={50} render={(slice) => (
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Page</th><th scope="col" className="text-right">Domains</th><th scope="col" className="text-right">Links</th><th scope="col">In the latest crawl</th></tr></thead>
            <tbody>{slice.map((t) => <tr key={t.url}><td><Url u={t.url} /></td><td className="text-right tabular-nums">{n(t.domains)}</td><td className="text-right tabular-nums">{n(t.links)}</td><td className={t.problem === 'error' ? 'text-bad font-semibold' : ''}>{t.crawl ?? 'not crawled'}{t.problem === 'error' ? ' · reclaim: restore or redirect' : t.problem === 'redirect' ? ' · redirected: consider asking for the link to be updated' : ''}</td></tr>)}</tbody></table></div>
        )} />

        <h4 className={h4}>Anchors</h4>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] mb-2">{(Object.keys(CAT) as Category[]).filter((c) => a.anchorMix[c]).map((c) => <span key={c}>{CAT[c]}: <b className="tabular-nums">{pct(a.anchorMix[c] / Math.max(1, a.totals.live))}</b></span>)}</div>
        <Paged items={a.anchors} size={50} render={(slice) => (
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Anchor</th><th scope="col">Kind</th><th scope="col" className="text-right">Domains</th><th scope="col" className="text-right">Links</th></tr></thead>
            <tbody>{slice.map((x) => <tr key={x.anchor}><td className="[overflow-wrap:anywhere]">{x.anchor || <i className="text-ink-muted">(empty)</i>}</td><td>{CAT[x.category]}</td><td className="text-right tabular-nums">{n(x.domains)}</td><td className="text-right tabular-nums">{n(x.links)}</td></tr>)}</tbody></table></div>
        )} />

        <h4 id="referring-domains" className={`${h4} scroll-mt-4`}>Referring domains</h4>
        <Paged items={a.domains} size={50} render={(slice) => (
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Domain</th><th scope="col" className="text-right">Links</th><th scope="col" className="text-right">Followed</th><th scope="col" className="text-right">Pages linked</th><th scope="col">First seen</th>{s.metricName && <th scope="col" className="text-right">{s.metricName}</th>}</tr></thead>
            <tbody>{slice.map((d) => <tr key={d.domain}><td className="[overflow-wrap:anywhere]">{d.domain}</td><td className="text-right tabular-nums">{n(d.links)}</td><td className="text-right tabular-nums">{n(d.follow)}</td><td className="text-right tabular-nums">{n(d.targets)}</td><td>{day(d.firstSeen)}</td>{s.metricName && <td className="text-right tabular-nums">{n(d.metric)}</td>}</tr>)}</tbody></table></div>
        )} />
      </>}
    </div>
  );
}

/* ------------------------------------------------------------ keywords */

function Keywords({ projectId, edit, dfsLinked, serpLinked, version, onChecked }: { projectId: string; edit: boolean; dfsLinked: boolean; serpLinked: boolean; version: number; onChecked: () => void }) {
  const [data, setData] = useState<{ keywords: Keyword[]; competitors: Competitor[]; domain: string } | null>(null);
  const [text, setText] = useState('');
  const [opts, setOpts] = useState({ country: '', language: '', location: '', device: 'desktop' });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [provider, setProvider] = useState<'serpapi' | 'dataforseo'>('serpapi');
  const [res, setRes] = useState<Result<unknown> | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setData(await api<{ keywords: Keyword[]; competitors: Competitor[]; domain: string }>(`/api/projects/${projectId}/keywords`).catch(() => null)), [projectId]);
  useEffect(() => { void load(); }, [load, version]);
  useEffect(() => { if (!serpLinked && dfsLinked) setProvider('dataforseo'); if (serpLinked && !dfsLinked) setProvider('serpapi'); }, [serpLinked, dfsLinked]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg('');
    const keywords = text.split(/\r?\n/).map((k) => k.trim()).filter(Boolean).map((keyword) => ({ keyword, ...opts }));
    try { const r = await api<{ added: number }>(`/api/projects/${projectId}/keywords`, { method: 'POST', json: { action: 'add', keywords } }); setText(''); setMsg(`${r.added} keyword${r.added === 1 ? '' : 's'} added${r.added < keywords.length ? ' (the others were already tracked)' : ''}.`); await load(); } catch (err) { setMsg(err instanceof Error ? err.message : 'Adding failed'); }
  };
  const ids = [...sel];
  const check = async () => {
    setBusy(true); setRes(null); setMsg('');
    const r = await api<Result<{ checked: number; failed: number; remaining: number; cost: number; provider: string }>>(`/api/projects/${projectId}/keywords`, { method: 'POST', json: { action: 'check', ids, provider } }).catch((e: Error) => ({ provider, state: 'error' as const, data: null, message: e.message }));
    if (r.state === 'success' && r.data) setMsg(`Checked ${r.data.checked} keyword${r.data.checked === 1 ? '' : 's'}${r.data.failed ? `, ${r.data.failed} failed` : ''}${r.data.remaining ? `; ${r.data.remaining} more not checked (10 per run)` : ''}${r.data.cost ? ` · cost $${r.data.cost.toFixed(4)}` : ''}.`);
    else setRes(r);
    setBusy(false); await load(); onChecked();
  };
  const remove = async () => {
    if (!ids.length || !window.confirm(`Stop tracking ${ids.length} keyword${ids.length === 1 ? '' : 's'}? Their ranking history is deleted.`)) return;
    await api(`/api/projects/${projectId}/keywords`, { method: 'POST', json: { action: 'remove', ids } }); setSel(new Set()); await load();
  };
  const kws = data?.keywords ?? [];
  const comps = data?.competitors ?? [];
  const exportCsv = () => download(`${data?.domain ?? 'website'} – Keyword Rankings – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([
    ['Keyword', 'Country', 'Language', 'Location', 'Device', 'Branded', 'Position', 'Previous', 'URL', 'Checked', 'Provider', 'GSC avg. position (28 days)', 'GSC clicks', 'SERP features', ...comps.map((c) => c.domain)],
    ...kws.map((k) => [k.keyword, k.country, k.language, k.location, k.device, k.branded ? 'yes' : '', k.latest?.error ? 'error' : k.latest ? (k.latest.position ?? 'not in results') : '', k.previous?.position ?? '', k.latest?.url ?? '', k.latest?.checkedAt ?? '', k.latest?.provider ?? '', k.gsc?.position ?? '', k.gsc?.clicks ?? '', (k.latest?.features ?? []).map((f) => FEATURE[f] ?? f).join('; '), ...comps.map((c) => k.competitors[c.domain] ?? '')]),
  ]));
  const anyLinked = dfsLinked || serpLinked;
  const searches = Math.min(10, ids.length || kws.length);
  return (
    <div className={`${card} p-4`}>
      {edit && <form onSubmit={add} className="flex flex-wrap gap-2 items-end">
        <span className="flex flex-col"><label htmlFor="kw-text" className="text-[14px]">Keywords, one per line</label><textarea id="kw-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} className="px-3 py-2 border border-line-button rounded-lg w-[300px]" /></span>
        <span className="flex flex-col"><label htmlFor="kw-country" className="text-[14px]">Country</label><input id="kw-country" placeholder="de" maxLength={2} value={opts.country} onChange={(e) => setOpts((o) => ({ ...o, country: e.target.value }))} className={`${input} w-[70px]`} /></span>
        <span className="flex flex-col"><label htmlFor="kw-lang" className="text-[14px]">Language</label><input id="kw-lang" placeholder="de" maxLength={2} value={opts.language} onChange={(e) => setOpts((o) => ({ ...o, language: e.target.value }))} className={`${input} w-[70px]`} /></span>
        <span className="flex flex-col"><label htmlFor="kw-loc" className="text-[14px]">Location (optional)</label><input id="kw-loc" placeholder="Berlin,Germany" value={opts.location} onChange={(e) => setOpts((o) => ({ ...o, location: e.target.value }))} className={`${input} w-[170px]`} /></span>
        <span className="flex flex-col"><label htmlFor="kw-dev" className="text-[14px]">Device</label><select id="kw-dev" value={opts.device} onChange={(e) => setOpts((o) => ({ ...o, device: e.target.value }))} className={`${input} bg-white`}><option value="desktop">Desktop</option><option value="mobile">Mobile</option></select></span>
        <button type="submit" className={btn.secondary} disabled={!text.trim()}>Add</button>
      </form>}
      {kws.length > 0 && <div className="mt-3 flex flex-wrap gap-2 items-center">
        {edit && anyLinked && <>
          {dfsLinked && serpLinked && <select aria-label="Provider" value={provider} onChange={(e) => setProvider(e.target.value as 'serpapi' | 'dataforseo')} className={`${input} bg-white`}><option value="serpapi">SerpApi</option><option value="dataforseo">DataForSEO</option></select>}
          <button type="button" className={btn.primary} disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : ids.length ? `Check ${Math.min(10, ids.length)} selected` : `Check ${Math.min(10, kws.length)} keywords`}</button>
          <span className="text-[13px] text-ink-muted">{provider === 'serpapi' ? `Uses at least ${searches} and up to ${searches * 3} SerpApi searches (pages of 10 until the site is found, top 30).` : `Uses ${searches} DataForSEO requests (top 100).`}</span>
        </>}
        {edit && !anyLinked && <span className="text-[14px] text-ink-muted">Link a SerpApi key or DataForSEO login under Connections to check positions.</span>}
        <button type="button" className={btn.secondary} onClick={exportCsv}>Export CSV</button>
        {edit && ids.length > 0 && <button type="button" className={btn.link} onClick={() => void remove()}>Remove selected</button>}
      </div>}
      <Notice r={res} />
      {msg && <p role="status" className="mt-2 mb-0 text-[14px]">{msg}</p>}
      {kws.length === 0 ? <p className="mt-3 mb-0 text-[14px] text-ink-muted">No tracked keywords. Positions are checked only when you ask; nothing runs on a schedule.</p> : (
        <Paged items={kws} size={50} render={(slice) => (
          <div className="mt-3 overflow-x-auto"><table className="data-table w-full">
            <thead><tr>{edit && <th scope="col"><span className="sr-only">Select</span></th>}<th scope="col">Keyword</th><th scope="col">Market</th><th scope="col" className="text-right">Position</th><th scope="col" className="text-right">Change</th><th scope="col">Ranking URL</th><th scope="col" className="text-right">GSC avg.</th><th scope="col">SERP features</th>{comps.map((c) => <th key={c.id} scope="col" className="text-right [overflow-wrap:anywhere]">{c.label ?? c.domain}</th>)}<th scope="col">Checked</th></tr></thead>
            <tbody>{slice.map((k) => {
              const p = k.latest?.error ? null : k.latest?.position ?? null;
              const prev = k.previous?.position ?? null;
              const delta = p != null && prev != null ? prev - p : null;
              return (
                <tr key={k.id}>
                  {edit && <td><input type="checkbox" aria-label={`Select ${k.keyword}`} checked={sel.has(k.id)} onChange={(e) => setSel((s) => { const x = new Set(s); if (e.target.checked) x.add(k.id); else x.delete(k.id); return x; })} /></td>}
                  <td className="[overflow-wrap:anywhere]">{k.keyword}{k.branded && <span className="ml-1 text-[12px] text-ink-muted">brand</span>}</td>
                  <td className="text-[13px] whitespace-nowrap">{[k.country.toUpperCase() || 'any', k.language || '', k.device].filter(Boolean).join(' · ')}{k.location && <span className="block text-ink-muted">{k.location}</span>}</td>
                  <td className="text-right tabular-nums font-semibold">{k.latest?.error ? <span className="text-bad font-normal" title={k.latest.error}>failed</span> : !k.latest ? '—' : p ?? <span className="font-normal text-ink-muted">not found</span>}</td>
                  <td className={`text-right tabular-nums ${delta && delta > 0 ? 'text-good' : delta && delta < 0 ? 'text-bad' : ''}`}>{delta == null ? (p != null && k.previous && prev == null ? 'new' : '—') : delta === 0 ? '±0' : delta > 0 ? `▲ ${delta}` : `▼ ${-delta}`}</td>
                  <td>{k.latest?.url ? <Url u={k.latest.url} /> : '—'}{k.targetUrl && k.latest?.url && k.latest.url !== k.targetUrl && <span className="block text-[12px] text-ink-muted">not the target page</span>}</td>
                  <td className="text-right tabular-nums" title={k.gsc ? `${k.gsc.clicks} clicks, ${k.gsc.impressions} impressions in the last 28 days of imported Search Console data` : 'No Search Console data for this query'}>{k.gsc ? k.gsc.position : '—'}</td>
                  <td className="text-[13px]">{(k.latest?.features ?? []).map((f) => FEATURE[f] ?? f).filter((f, i, a) => a.indexOf(f) === i).join(', ') || '—'}</td>
                  {comps.map((c) => <td key={c.id} className="text-right tabular-nums">{k.latest && !k.latest.error ? k.competitors[c.domain] ?? '—' : ''}</td>)}
                  <td className="text-[13px] whitespace-nowrap">{k.latest ? `${day(k.latest.checkedAt)} · ${k.latest.provider === 'serpapi' ? 'SerpApi' : 'DataForSEO'}` : 'never'}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )} />
      )}
      <p className="mt-2 mb-0 text-[13px] text-ink-muted">Position: one live result page from the provider for the market shown (personalisation and location make Google’s results vary). “Not found” means not in the results that were fetched. GSC avg.: impression-weighted average position from imported Search Console data, all countries and devices.</p>
    </div>
  );
}

/* ------------------------------------------------------------ competitors */

function Competitors({ projectId, edit, dfsLinked, version, onChange }: { projectId: string; edit: boolean; dfsLinked: boolean; version: number; onChange: () => void }) {
  const [data, setData] = useState<{ competitors: Competitor[]; rows: CompRow[]; suggestions: { domain: string; keywords: number }[]; keywordsChecked: number; keywordsTracked: number } | null>(null);
  const [domain, setDomain] = useState('');
  const [msg, setMsg] = useState('');
  const [bl, setBl] = useState<Result<{ domain: string; own: boolean; summary: DfsSummary | null }[]> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setData(await api<NonNullable<typeof data>>(`/api/projects/${projectId}/competitors`).catch(() => null)), [projectId]);
  useEffect(() => { void load(); }, [load, version]);
  const add = async (d: string) => { setMsg(''); try { await api(`/api/projects/${projectId}/competitors`, { method: 'POST', json: { action: 'add', domain: d } }); setDomain(''); await load(); onChange(); } catch (e) { setMsg(e instanceof Error ? e.message : 'Adding failed'); } };
  const remove = async (c: Competitor) => { await api(`/api/projects/${projectId}/competitors`, { method: 'POST', json: { action: 'remove', id: c.id } }); await load(); onChange(); };
  const backlinks = async () => {
    if (!window.confirm(`Fetch public backlink totals for ${1 + (data?.competitors.length ?? 0)} domains from DataForSEO? One paid request per domain (cached for a day).`)) return;
    setBusy(true);
    setBl(await api<Result<{ domain: string; own: boolean; summary: DfsSummary | null }[]>>(`/api/projects/${projectId}/competitors`, { method: 'POST', json: { action: 'backlinks' } }).catch((e: Error) => ({ provider: 'dataforseo', state: 'error' as const, data: null, message: e.message })));
    setBusy(false);
  };
  const rows = useMemo(() => [...(data?.rows ?? [])].sort((a, b) => b.visibility - a.visibility), [data]);
  return (
    <div className={`${card} p-4`}>
      {edit && <form onSubmit={(e) => { e.preventDefault(); void add(domain); }} className="flex flex-wrap gap-2 items-center">
        <label htmlFor="comp-domain" className="sr-only">Competitor domain</label>
        <input id="comp-domain" placeholder="competitor.example" value={domain} onChange={(e) => setDomain(e.target.value)} className={`${input} w-[260px]`} />
        <button type="submit" className={btn.secondary} disabled={!domain.trim()}>Add competitor</button>
        {dfsLinked && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void backlinks()}>{busy ? 'Working…' : 'Compare backlink totals'}</button>}
      </form>}
      {msg && <p role="status" className="mt-2 mb-0 text-[14px]">{msg}</p>}
      {data && data.keywordsChecked === 0 ? <p className="mt-3 mb-0 text-[14px] text-ink-muted">Check the positions of tracked keywords to compare visibility. Competitors are compared only on public result pages, never with their private data.</p> : data && (
        <div className="mt-3 overflow-x-auto"><table className="data-table w-full">
          <thead><tr><th scope="col">Domain</th><th scope="col" className="text-right">Ranked</th><th scope="col" className="text-right">Top 3</th><th scope="col" className="text-right">Top 10</th><th scope="col" className="text-right">Avg. position</th><th scope="col" className="text-right">Visibility</th>{edit && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{rows.map((r) => { const c = data.competitors.find((x) => x.domain === r.domain); return (
            <tr key={r.domain} className={r.own ? 'font-semibold' : ''}>
              <td className="[overflow-wrap:anywhere]">{r.label ?? r.domain}{r.own && ' (this site)'}</td>
              <td className="text-right tabular-nums">{r.ranked} / {r.keywords}</td><td className="text-right tabular-nums">{r.top3}</td><td className="text-right tabular-nums">{r.top10}</td>
              <td className="text-right tabular-nums">{r.avgPosition ?? '—'}</td><td className="text-right tabular-nums">{r.visibility} %</td>
              {edit && <td>{c && <button type="button" className={btn.link} onClick={() => void remove(c)}>Remove</button>}</td>}
            </tr>); })}</tbody>
        </table>
          <p className="mt-2 mb-0 text-[13px] text-ink-muted">From the latest check of {data.keywordsChecked} of {data.keywordsTracked} tracked keywords. Visibility is an estimate: the share of clicks a site would get from these keywords with a typical click-through rate per position (100 % = first on every keyword), not measured traffic.</p>
        </div>
      )}
      {data && data.suggestions.length > 0 && <>
        <h4 className={h4}>Often in the top 10 for your keywords</h4>
        <ul className="m-0 pl-5 text-[14px]">{data.suggestions.map((s) => <li key={s.domain}>{s.domain} <span className="text-ink-muted">({s.keywords} keywords)</span>{edit && <button type="button" className={`${btn.link} ml-2`} onClick={() => void add(s.domain)}>Add</button>}</li>)}</ul>
      </>}
      {bl && (bl.state !== 'success' || !bl.data ? <div className="mt-3"><Notice r={bl} /></div> : <>
        <h4 className={h4}>Backlink totals (DataForSEO index)</h4>
        <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Domain</th><th scope="col" className="text-right">Backlinks</th><th scope="col" className="text-right">Referring domains</th><th scope="col" className="text-right">Broken backlinks</th><th scope="col" className="text-right">DataForSEO rank</th></tr></thead>
          <tbody>{bl.data.map((d) => <tr key={d.domain} className={d.own ? 'font-semibold' : ''}><td>{d.domain}{d.own && ' (this site)'}</td><td className="text-right tabular-nums">{n(d.summary?.backlinks)}</td><td className="text-right tabular-nums">{n(d.summary?.referringDomains)}</td><td className="text-right tabular-nums">{n(d.summary?.brokenBacklinks)}</td><td className="text-right tabular-nums">{n(d.summary?.rank)}</td></tr>)}</tbody></table></div>
      </>)}
    </div>
  );
}

/** Lost referring domains and links (between snapshots of one source) and linked pages that no longer work. */
type Analysis = NonNullable<Report['analysis']>;

function LostAndBroken({ a, previous, crawlCompared }: { a: Analysis; previous: string | null; crawlCompared: boolean }) {
  const broken = a.targets.filter((t) => t.problem === 'error' || t.problem === 'redirect');
  return (
    <div className="text-[14px]">
      {a.changes.compared ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="m-0 font-semibold">Lost referring domains since {when(previous)} ({a.changes.lostDomains.length})</p><p className="m-0 [overflow-wrap:anywhere]">{a.changes.lostDomains.slice(0, 200).join(', ') || '—'}</p></div>
          <div><p className="m-0 font-semibold">New referring domains ({a.changes.newDomains.length})</p><p className="m-0 [overflow-wrap:anywhere]">{a.changes.newDomains.slice(0, 200).join(', ') || '—'}</p></div>
        </div>
      ) : <p className="m-0 text-ink-muted">{a.totals.lost ? `${n(a.totals.lost)} links are marked lost by the source.` : 'No lost links reported.'} New and lost domains need two snapshots from the same source.</p>}
      {a.changes.compared && a.changes.lostLinks.length > 0 && <>
        <p className="mt-3 mb-1 font-semibold">Lost links ({n(a.changes.lostLinks.length)})</p>
        <Paged items={a.changes.lostLinks} size={25} render={(slice) => (
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Linking page</th><th scope="col">Target</th><th scope="col">Anchor</th></tr></thead>
            <tbody>{slice.map((l, i) => <tr key={i}><td><Url u={l.sourceUrl} /></td><td><Url u={l.targetUrl} /></td><td className="[overflow-wrap:anywhere]">{l.anchor || '—'}</td></tr>)}</tbody></table></div>
        )} />
      </>}
      <p className="mt-3 mb-1 font-semibold">Linked pages that are broken or redirected ({broken.length})</p>
      {!crawlCompared ? <p className="m-0 text-ink-muted">Save a crawl of this project to check the linked pages.</p> : broken.length === 0 ? <p className="m-0 text-ink-muted">Every linked page found in the latest crawl works.</p> : (
        <Paged items={broken} size={25} render={(slice) => (
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Linked page</th><th scope="col" className="text-right">Domains</th><th scope="col">In the latest crawl</th><th scope="col">Action</th></tr></thead>
            <tbody>{slice.map((t) => <tr key={t.url}><td><Url u={t.url} /></td><td className="text-right tabular-nums">{n(t.domains)}</td><td>{t.crawl}</td><td>{t.problem === 'error' ? 'Restore the page or redirect it to its closest replacement' : 'Ask the linking sites to update the link'}</td></tr>)}</tbody></table></div>
        )} />
      )}
    </div>
  );
}

interface LinkGap { domains: { domain: string; rank: number | null; competitors: { target: string; backlinks: number; firstSeen: string | null }[] }[]; total: number; competitors: string[]; site: string; fetchedAt: string; cost: number }

/** Competitor backlink gap (DataForSEO, on request) and where the free opportunities are. */
function LinkOpportunities({ projectId, edit, dfsLinked, version }: { projectId: string; edit: boolean; dfsLinked: boolean; version: number }) {
  const [gap, setGap] = useState<Result<LinkGap | null> | null>(null);
  const [busy, setBusy] = useState(false);
  const [min, setMin] = useState(1);
  const call = useCallback((cachedOnly: boolean) => api<Result<LinkGap | null>>(`/api/projects/${projectId}/competitors`, { method: 'POST', json: { action: 'link-gap', cachedOnly } })
    .catch((e: Error) => ({ provider: 'dataforseo', state: 'error' as const, data: null, message: e.message })), [projectId]);
  useEffect(() => { if (dfsLinked && edit) void call(true).then(setGap); }, [call, dfsLinked, edit, version]);
  const run = async () => {
    if (!window.confirm('Fetch the domains that link to your competitors but not to this site from DataForSEO? One paid request (kept for a day).')) return;
    setBusy(true); setGap(await call(false)); setBusy(false);
  };
  const g = gap?.state === 'success' ? gap.data : null;
  const rows = useMemo(() => (g?.domains ?? []).filter((d) => d.competitors.length >= min), [g, min]);
  const exportCsv = () => g && download(`${g.site} – Link Opportunities – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([['Referring domain', 'Links to competitors', 'Competitors', 'Backlinks per competitor', 'Rank (DataForSEO, 0-100)'], ...rows.map((d) => [d.domain, String(d.competitors.length), d.competitors.map((c) => c.target).join(' '), d.competitors.map((c) => `${c.target}: ${c.backlinks}`).join('; '), d.rank == null ? '' : String(d.rank)])]));
  return (
    <div className={`${card} p-4 text-[14px]`}>
      <ul className="m-0 pl-5">
        <li><a className="underline text-ink" href="#lost-backlinks">Link reclamation</a>: links to pages that are broken or redirected, and lost referring domains (from your backlink snapshots).</li>
        <li><a className="underline text-ink" href="#opportunities">Internal links</a> for pages with impressions but few internal links, and link suggestions between related pages in the saved crawl reports (Topics and link ideas).</li>
        <li>Competitor backlink gap: domains that link to competitors but not to this site{dfsLinked ? '.' : ' (needs a DataForSEO login under Connections and competitors added above).'}</li>
      </ul>
      {dfsLinked && edit && <div className="mt-3 flex flex-wrap gap-2 items-center">
        <button type="button" className={btn.secondary} disabled={busy} onClick={() => void run()}>{busy ? 'Working…' : g ? 'Fetch the gap again' : 'Find the competitor backlink gap'}</button>
        {g && <><label htmlFor="gap-min">Linking to at least</label><select id="gap-min" value={min} onChange={(e) => setMin(Number(e.target.value))} className={`${input} bg-white`}>{[1, 2, 3].map((m) => <option key={m} value={m}>{m} competitor{m > 1 ? 's' : ''}</option>)}</select>
          <button type="button" className={btn.secondary} onClick={exportCsv} disabled={!rows.length}>Export CSV</button></>}
      </div>}
      {gap && gap.state !== 'success' && <div className="mt-3"><Notice r={gap} /></div>}
      {g && <>
        <p className="mt-3 mb-2 text-ink-muted">{n(rows.length)} of {n(g.domains.length)} domains shown{g.total > g.domains.length ? ` (DataForSEO counts ${n(g.total)}; the 500 with the most links were fetched)` : ''}, from {new Date(g.fetchedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}, cost ${g.cost.toFixed(4)}. Competitors: {g.competitors.join(', ')}. Domains linking to several competitors are the likeliest to link to you too; review each by hand: this is a research list, not a list of links to acquire automatically.</p>
        <Paged items={rows} size={50} render={(slice) => (
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Referring domain</th><th scope="col" className="text-right">Competitors linked</th><th scope="col">Backlinks per competitor</th><th scope="col" className="text-right">Rank</th></tr></thead>
            <tbody>{slice.map((d) => <tr key={d.domain}><td className="[overflow-wrap:anywhere]">{d.domain}</td><td className="text-right tabular-nums">{d.competitors.length}</td><td className="[overflow-wrap:anywhere]">{d.competitors.map((c) => `${c.target}: ${n(c.backlinks)}`).join(' · ')}</td><td className="text-right tabular-nums">{d.rank ?? '—'}</td></tr>)}</tbody></table></div>
        )} />
      </>}
    </div>
  );
}

export function OffPage({ projectId, startUrl, edit, dfsLinked, serpLinked, version }: { projectId: string; startUrl: string; edit: boolean; dfsLinked: boolean; serpLinked: boolean; version: number }) {
  const [v, setV] = useState(0);
  const bump = () => setV((x) => x + 1);
  const domain = (() => { try { return new URL(startUrl).hostname.replace(/^www\./, ''); } catch { return 'website'; } })();
  return (
    <>
      <h3 id="backlinks" className={h3}>Backlinks</h3>
      <Backlinks projectId={projectId} domain={domain} edit={edit} linked={dfsLinked} version={version} />
      <h3 id="keywords" className={h3}>Keywords and rankings</h3>
      <Keywords projectId={projectId} edit={edit} dfsLinked={dfsLinked} serpLinked={serpLinked} version={version + v} onChecked={bump} />
      <h3 id="competitors" className={h3}>Competitors</h3>
      <Competitors projectId={projectId} edit={edit} dfsLinked={dfsLinked} version={version + v} onChange={bump} />
      <h3 id="link-opportunities" className={h3}>Link opportunities</h3>
      <LinkOpportunities projectId={projectId} edit={edit} dfsLinked={dfsLinked} version={version + v} />
    </>
  );
}
