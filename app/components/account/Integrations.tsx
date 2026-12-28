'use client';
// Project integrations: the user's own Search Console, Analytics and Bing
// connections, the property linked to this project, imports on request, and
// what the imported data says. Secrets never reach the browser: connections
// are listed by account label only.
import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { card, Url, Paged, useTip } from '../crawl/ui';
import { toCsv } from '../utils';
import { OffPage } from './OffPage';
import { Opportunities, ServerLogs } from './Insights';
import { RankingSignals, AiVisibility } from './Signals';

type Provider = 'google-search-console' | 'google-analytics' | 'bing-webmaster' | 'dataforseo' | 'serpapi';
export type State = 'success' | 'not_connected' | 'not_authorised' | 'unsupported' | 'quota_exhausted' | 'temporarily_unavailable' | 'partial' | 'stale' | 'error';
export type Reason = 'property_inaccessible' | 'permission_denied' | 'grant_revoked' | 'api_disabled' | 'no_data';
export interface Result<T> { provider: string; state: State; reason?: Reason; data: T | null; message?: string; property?: string | null; note?: string }
interface Connection { id: string; provider: Provider | string; authKind: string; accountLabel: string | null; status: string; lastError: string | null; mine: boolean; ownerEmail: string | null; createdAt: string }
interface Linked { connectionId: string; provider: Provider; property: string; accountLabel: string | null; status: string }
interface Perf { property: string | null; importedAt: string | null; from: string | null; to: string | null; daily: { day: string; clicks: number; impressions: number; position: number | null }[]; pages: { page: string; clicks: number; impressions: number; position: number | null }[]; queries: { query: string; clicks: number; impressions: number; position: number | null }[] }
interface Analytics { property: string | null; importedAt: string | null; from: string | null; to: string | null; daily: { day: string; sessions: number; engaged: number; keyEvents: number }[]; pages: { page: string; sessions: number; engaged: number; keyEvents: number; revenue: number }[]; channels: { channel: string; sessions: number; keyEvents: number }[] }
interface UUrl { url: string; crawl: { status: number; observed: boolean; indexable: boolean | null; reason: string | null; inlinks: number | null; inSitemap: boolean | null } | null; issues: string[]; google: { clicks: number; impressions: number; position: number | null } | null; bing: { clicks: number; impressions: number; position: number | null } | null; analytics: { sessions: number; keyEvents: number; revenue: number } | null; inspection: { verdict: string; coverageState: string | null; googleCanonical: string | null; inspectedAt: string } | null; priorityPage: boolean }
interface Priority { id: string; title: string; severity: string; affected: number; clicks: number | null; impressions: number | null; sessions: number | null; keyEvents: number | null; priorityPages: number; score: number; why: string[] }
interface Model { crawlId: string | null; crawlDate: string | null; days: number; sources: { crawl: boolean; google: boolean; googleFromCsv: boolean; bing: boolean; analytics: boolean; inspections: number }; urls: UUrl[]; priorities: Priority[] }

const NAME: Record<Provider, string> = { 'google-search-console': 'Google Search Console', 'google-analytics': 'Google Analytics 4', 'bing-webmaster': 'Bing Webmaster Tools', dataforseo: 'DataForSEO', serpapi: 'SerpApi' };
const STATE_LABEL: Record<State, string> = { success: 'OK', not_connected: 'Not connected', not_authorised: 'No access', unsupported: 'Not supported', quota_exhausted: 'Quota used up', temporarily_unavailable: 'Temporarily unavailable', partial: 'Partial data', stale: 'Older data', error: 'Error' };
/** Finer than the state, for Google: each case reads differently and none is a problem of the website. */
const REASON_LABEL: Record<Reason, string> = { property_inaccessible: 'Property not accessible', permission_denied: 'Permission not granted', grant_revoked: 'Access expired or revoked', api_disabled: 'API not enabled (tool setup)', no_data: 'No performance data' };
const SERIES = '#257de0';
const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('en-GB'));
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '—');
const input = 'min-h-[44px] px-3 border border-line-button rounded-lg';
const h3 = 'mt-8 mb-3 text-[20px] font-semibold scroll-mt-4';

export function download(name: string, csv: string) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Notice({ r }: { r: Result<unknown> | null }) {
  if (!r) return null;
  const tone = r.state === 'success' ? 'text-ink-muted' : r.state === 'not_connected' || r.state === 'not_authorised' ? 'text-ink' : 'text-bad';
  const label = r.reason ? REASON_LABEL[r.reason] : r.state !== 'success' ? STATE_LABEL[r.state] : null;
  return <p role="status" className={`m-0 text-[14px] ${tone}`}>{label && <b>{label}: </b>}{r.message}{r.note ? ` ${r.note}` : ''}</p>;
}

/** One measure per chart (never two scales): daily bars with a hover tip and a table view. */
export function DailyBars({ label, rows, value }: { label: string; rows: { day: string }[]; value: (r: never) => number }) {
  const { box, show, hide, layer } = useTip();
  const [table, setTable] = useState(false);
  const v = value as (r: { day: string }) => number;
  const max = Math.max(1, ...rows.map(v));
  if (!rows.length) return null;
  return (
    <div ref={box} className={`relative ${card} p-4`}>
      <p className="m-0 mb-2 font-semibold text-[15px]">{label}</p>
      {!table ? (
        <div role="img" aria-label={`${label} per day, ${rows.length} days`} className="flex items-end gap-[1px] h-[120px] border-b border-line">
          {rows.map((r) => {
            const tip = { value: n(v(r)), label: day(r.day), detail: label };
            return <span key={r.day} tabIndex={0} onPointerMove={(e) => show(e, tip)} onFocus={(e) => show(e, tip)} onPointerLeave={hide} onBlur={hide} className="flex-1 h-full flex items-end"><span className="w-full rounded-t-[2px] hover:brightness-110" style={{ height: `${Math.max(1, (v(r) / max) * 100)}%`, background: SERIES }} /></span>;
          })}
        </div>
      ) : (
        <div className="max-h-[260px] overflow-y-auto"><table className="data-table w-full"><thead><tr><th scope="col">Day</th><th scope="col" className="text-right">{label}</th></tr></thead><tbody>{rows.map((r) => <tr key={r.day}><td>{day(r.day)}</td><td className="text-right tabular-nums">{n(v(r))}</td></tr>)}</tbody></table></div>
      )}
      {layer}
      <div className="mt-1 flex justify-between text-[13px] text-ink-muted"><span>{day(rows[0].day)}</span><span>max {n(max)}</span><span>{day(rows[rows.length - 1].day)}</span></div>
      <button type="button" onClick={() => setTable((t) => !t)} className="mt-1 text-[14px] underline bg-transparent border-0 p-0 text-ink cursor-pointer">{table ? 'Show as chart' : 'Show as table'}</button>
    </div>
  );
}

/* ------------------------------------------------------------ connections */

function Connections({ projectId, workspaceId, edit, linked, onChange }: { projectId: string; workspaceId: string; edit: boolean; linked: Linked[]; onChange: () => void }) {
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [choices, setChoices] = useState<Record<string, Result<{ properties: { property: string; label: string; permission?: string }[]; suggested: string | null }>>>({});
  const [pick, setPick] = useState<Record<string, string>>({});
  const [bingKey, setBingKey] = useState('');
  const [dfs, setDfs] = useState({ login: '', password: '' });
  const [serpKey, setSerpKey] = useState('');
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { try { setConns((await api<{ connections: Connection[] }>(`/api/workspaces/${workspaceId}/connections`)).connections); } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not load connections'); } }, [workspaceId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('connect');
    if (!s) return;
    setMsg({ ok: 'The account is connected. Choose the property for this project below.', cancelled: 'Connecting was cancelled.', 'scope-missing': 'Google did not grant read access to the product (the box on the consent screen was not ticked). Nothing was stored.', 'no-refresh-token': 'Google did not return a long-lived grant. Remove the app at myaccount.google.com/permissions and connect again.', failed: 'Connecting failed.' }[s] ?? 'Connecting failed.');
    const u = new URL(window.location.href); u.searchParams.delete('connect'); window.history.replaceState(null, '', u.pathname + u.search);
  }, []);
  const returnTo = `/projects?project=${projectId}`;
  const connectHref = (p: Provider) => `/api/integrations/google/connect?product=${p}&workspace=${workspaceId}&returnTo=${encodeURIComponent(returnTo)}`;
  const listProps = async (c: Connection) => {
    setChoices((x) => ({ ...x, [c.id]: { provider: c.provider, state: 'success', data: null, message: 'Loading properties…' } }));
    const r = await api<Result<{ properties: { property: string; label: string; permission?: string }[]; suggested: string | null }>>(`/api/connections/${c.id}/properties?project=${projectId}`).catch((e: Error) => ({ provider: c.provider, state: 'error' as State, data: null, message: e.message }));
    setChoices((x) => ({ ...x, [c.id]: r })); if (r.data?.suggested) setPick((p) => ({ ...p, [c.id]: r.data!.suggested! }));
  };
  const link = async (c: Connection) => { setMsg(''); try { await api(`/api/projects/${projectId}/properties`, { method: 'POST', json: { connectionId: c.id, property: pick[c.id] } }); onChange(); setMsg('Linked.'); } catch (e) { setMsg(e instanceof Error ? e.message : 'Linking failed'); } };
  const unlink = async (p: Provider) => { await api(`/api/projects/${projectId}/properties?provider=${p}`, { method: 'DELETE' }); onChange(); };
  const remove = async (c: Connection) => { if (!window.confirm(`Disconnect ${c.accountLabel ?? NAME[c.provider as Provider]}? Its grant is revoked, and projects using it lose their link.`)) return; await api(`/api/connections/${c.id}`, { method: 'DELETE' }); await load(); onChange(); };
  const addBing = async (e: React.FormEvent) => { e.preventDefault(); setMsg(''); try { const r = await api<{ sites: number }>('/api/integrations/bing', { method: 'POST', json: { workspaceId, apiKey: bingKey } }); setBingKey(''); setMsg(`Bing key saved (${r.sites} verified site${r.sites === 1 ? '' : 's'}).`); await load(); } catch (err) { setMsg(err instanceof Error ? err.message : 'Saving failed'); } };

  const addDfs = async (e: React.FormEvent) => { e.preventDefault(); setMsg(''); try { const r = await api<{ balance: number | null }>('/api/integrations/dataforseo', { method: 'POST', json: { workspaceId, ...dfs } }); setDfs({ login: '', password: '' }); setMsg(`DataForSEO login saved${r.balance != null ? ` (balance $${r.balance.toFixed(2)})` : ''}. Link it to this project below; each request is charged to that DataForSEO account.`); await load(); } catch (err) { setMsg(err instanceof Error ? err.message : 'Saving failed'); } };
  const addSerp = async (e: React.FormEvent) => { e.preventDefault(); setMsg(''); try { const r = await api<{ searchesLeft: number | null }>('/api/integrations/serpapi', { method: 'POST', json: { workspaceId, apiKey: serpKey } }); setSerpKey(''); setMsg(`SerpApi key saved${r.searchesLeft != null ? ` (${r.searchesLeft} searches left this month)` : ''}. Link it to this project below.`); await load(); } catch (err) { setMsg(err instanceof Error ? err.message : 'Saving failed'); } };

  return (
    <div className={`${card} p-4`}>
      <div className="grid gap-3 sm:grid-cols-3">
        {(Object.keys(NAME) as Provider[]).map((p) => {
          const l = linked.find((x) => x.provider === p);
          return (
            <div key={p} className="border border-line rounded-lg p-3">
              <p className="m-0 font-semibold">{NAME[p]}</p>
              {l ? <p className="m-0 mt-1 text-[14px] [overflow-wrap:anywhere]">Linked: <span className="font-mono text-[13px]">{l.property}</span><br /><span className="text-ink-muted">via {l.accountLabel ?? 'a connection'}{l.status === 'needs-reauth' ? ' · needs to be connected again' : ''}</span>{edit && <><br /><button type="button" className={btn.link} onClick={() => void unlink(p)}>Unlink</button></>}</p>
                : <p className="m-0 mt-1 text-[14px] text-ink-muted">Not linked. Optional: the audit works without it, and a missing connection never lowers the score.</p>}
            </div>
          );
        })}
      </div>
      {conns && conns.length > 0 && (
        <div className="mt-4 overflow-x-auto"><table className="data-table w-full">
          <thead><tr><th scope="col">Connection</th><th scope="col">Account</th><th scope="col">Added by</th><th scope="col">Status</th><th scope="col">Property for this project</th></tr></thead>
          <tbody>{conns.map((c) => {
            const ch = choices[c.id];
            return (
              <tr key={c.id}>
                <td>{NAME[c.provider as Provider] ?? c.provider}</td>
                <td className="[overflow-wrap:anywhere]">{c.accountLabel ?? '—'}</td>
                <td className="[overflow-wrap:anywhere]">{c.mine ? 'you' : c.ownerEmail ?? 'a member'}</td>
                <td>{c.status === 'active' ? (c.lastError ? <span title={c.lastError}>active · last request failed</span> : 'active') : c.status === 'needs-reauth' ? 'needs to be connected again' : c.status}</td>
                <td>
                  {!c.mine ? <span className="text-[14px] text-ink-muted">Only {c.ownerEmail ?? 'the person who added it'} can link its properties.</span>
                    : !ch?.data ? <><button type="button" className={btn.link} disabled={!edit} onClick={() => void listProps(c)}>Choose property</button>{ch && <Notice r={ch} />}</>
                      : ch.data.properties.length === 0 ? <span className="text-[14px]">{c.provider === 'google-search-console' ? 'This account has no verified Search Console property.' : 'No properties found for this account.'}</span>
                        : <span className="flex flex-wrap gap-2 items-center">
                          <select aria-label="Property" value={pick[c.id] ?? ''} onChange={(e) => setPick((x) => ({ ...x, [c.id]: e.target.value }))} className={`${input} bg-white max-w-[360px]`}><option value="">Choose…</option>{ch.data.properties.map((p) => <option key={p.property} value={p.property}>{p.label}{p.property === ch.data!.suggested ? ' (matches this site)' : ''}</option>)}</select>
                          <button type="button" className={btn.secondary} disabled={!pick[c.id]} onClick={() => void link(c)}>Link</button>
                        </span>}
                  {c.mine && <button type="button" className={`${btn.link} ml-2`} onClick={() => void remove(c)}>Disconnect</button>}
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {edit && (
        <div className="mt-4 flex flex-wrap gap-2 items-start">
          <a className={btn.secondary} href={connectHref('google-search-console')}>Connect Search Console</a>
          <a className={btn.secondary} href={connectHref('google-analytics')}>Connect Google Analytics</a>
          <form onSubmit={addBing} className="flex flex-wrap gap-2 items-center">
            <label htmlFor="bing-key" className="sr-only">Bing Webmaster Tools API key</label>
            <input id="bing-key" type="password" autoComplete="off" placeholder="Bing Webmaster API key" value={bingKey} onChange={(e) => setBingKey(e.target.value)} className={`${input} w-[260px]`} />
            <button type="submit" className={btn.secondary} disabled={bingKey.trim().length < 16}>Add Bing</button>
          </form>
          <form onSubmit={addDfs} className="flex flex-wrap gap-2 items-center">
            <label htmlFor="dfs-login" className="sr-only">DataForSEO API login</label>
            <input id="dfs-login" autoComplete="off" placeholder="DataForSEO API login" value={dfs.login} onChange={(e) => setDfs((x) => ({ ...x, login: e.target.value }))} className={`${input} w-[220px]`} />
            <label htmlFor="dfs-password" className="sr-only">DataForSEO API password</label>
            <input id="dfs-password" type="password" autoComplete="off" placeholder="API password" value={dfs.password} onChange={(e) => setDfs((x) => ({ ...x, password: e.target.value }))} className={`${input} w-[180px]`} />
            <button type="submit" className={btn.secondary} disabled={!dfs.login.trim() || !dfs.password.trim()}>Add DataForSEO</button>
          </form>
          <form onSubmit={addSerp} className="flex flex-wrap gap-2 items-center">
            <label htmlFor="serp-key" className="sr-only">SerpApi API key</label>
            <input id="serp-key" type="password" autoComplete="off" placeholder="SerpApi API key" value={serpKey} onChange={(e) => setSerpKey(e.target.value)} className={`${input} w-[260px]`} />
            <button type="submit" className={btn.secondary} disabled={serpKey.trim().length < 32}>Add SerpApi</button>
          </form>
        </div>
      )}
      <p className="mt-3 mb-0 text-[13px] text-ink-muted">Google asks for read-only access (Search Console: webmasters.readonly; Analytics: analytics.readonly). The Bing key comes from Bing Webmaster Tools → Settings → API Access. DataForSEO (backlinks, rankings) uses the API login and password from its API Access page, SerpApi (rankings) the key from its dashboard; both are paid services billed to your own account, and every request runs only when you start it. Grants and keys are stored encrypted on the server and can be removed at any time.</p>
      {msg && <p role="status" className="mt-2 mb-0 text-[14px]">{msg}</p>}
    </div>
  );
}

/* ------------------------------------------------------------ data views */

function SearchPerformance({ projectId, source, title, edit, linked, onImported }: { projectId: string; source: 'google-search-console' | 'bing-webmaster-tools'; title: string; edit: boolean; linked: boolean; onImported: () => void }) {
  const [data, setData] = useState<Perf | null>(null);
  const [csvData, setCsvData] = useState<Perf | null>(null);
  const [res, setRes] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(90);
  const [csv, setCsv] = useState<{ text: string; name: string } | null>(null);
  const [range, setRange] = useState({ startDate: '', endDate: '' });
  const load = useCallback(async () => {
    setData(await api<Perf>(`/api/projects/${projectId}/performance?source=${source}&days=${days}`).catch(() => null));
    if (source === 'google-search-console') setCsvData(await api<Perf>(`/api/projects/${projectId}/performance?source=google-search-console-csv&days=480`).catch(() => null));
  }, [projectId, source, days]);
  useEffect(() => { void load(); }, [load]);
  const run = async () => {
    setBusy(true); setRes(null);
    const r = await api<Result<unknown>>(`/api/projects/${projectId}/import`, { method: 'POST', json: { source: source === 'google-search-console' ? 'google-search-console' : 'bing-webmaster', days: 480 } }).catch((e: Error) => ({ provider: source, state: 'error' as State, data: null, message: e.message }));
    setRes(r.state === 'success' && !('reason' in r && r.reason === 'no_data') ? { ...r, message: `Imported ${n((r.data as { rows: number }).rows)} rows.`, note: (r.data as { note?: string }).note } : r);
    setBusy(false); await load(); onImported();
  };
  const importCsv = async () => {
    if (!csv) return;
    setBusy(true); setRes(null);
    try { const r = await api<{ rows: number; note?: string }>(`/api/projects/${projectId}/import-csv`, { method: 'POST', json: { csv: csv.text, ...range } }); setRes({ provider: 'csv-import', state: 'success', data: null, message: r.note }); setCsv(null); await load(); onImported(); }
    catch (e) { setRes({ provider: 'csv-import', state: 'error', data: null, message: e instanceof Error ? e.message : 'Import failed' }); }
    setBusy(false);
  };
  const shown = data?.importedAt ? data : csvData?.importedAt ? csvData : null;
  const fromCsv = shown === csvData && !!csvData;
  const totals = data?.daily.reduce((t, d) => ({ clicks: t.clicks + d.clicks, impressions: t.impressions + d.impressions }), { clicks: 0, impressions: 0 });
  const domain = (() => { try { return new URL(shown?.pages[0]?.page ?? '').hostname; } catch { return 'site'; } })();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2 items-center">
        {edit && linked && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void run()}>{busy ? 'Importing…' : data?.importedAt ? 'Refresh data' : 'Import data'}</button>}
        {!linked && <span className="text-[14px] text-ink-muted">Link a {title} property above to import data{source === 'google-search-console' ? ', or import a Performance CSV export below' : ''}.</span>}
        {data?.importedAt && <label className="text-[14px] flex items-center gap-2">Period<select value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${input} bg-white`}>{[28, 90, 180, 365, 480].map((d) => <option key={d} value={d}>last {d} days</option>)}</select></label>}
        {shown && <span className="text-[13px] text-ink-muted">Imported {day(shown.importedAt)} · {shown.property}{fromCsv ? ' (CSV totals)' : ` · ${day(shown.from)} – ${day(shown.to)}`}</span>}
      </div>
      <Notice r={res} />
      {data?.importedAt && totals && (
        <>
          <p className="m-0 text-[15px]"><b>{n(totals.clicks)}</b> clicks · <b>{n(totals.impressions)}</b> impressions{totals.impressions ? <> · CTR <b>{(100 * totals.clicks / totals.impressions).toFixed(1)} %</b></> : null}{source === 'bing-webmaster-tools' && <span className="text-ink-muted"> · Bing impressions do not prove that a page is indexed.</span>}</p>
          <div className="grid gap-3 lg:grid-cols-2">
            <DailyBars label="Clicks" rows={data.daily} value={((r: { clicks: number }) => r.clicks) as never} />
            <DailyBars label="Impressions" rows={data.daily} value={((r: { impressions: number }) => r.impressions) as never} />
          </div>
        </>
      )}
      {shown && (
        <div className="grid gap-3 xl:grid-cols-2">
          {(['pages', 'queries'] as const).map((k) => (
            <div key={k} className={`${card} overflow-x-auto`}>
              <div className="flex justify-between items-center px-4 pt-3"><p className="m-0 font-semibold">Top {k} ({shown[k].length})</p>
                <button type="button" className={btn.link} onClick={() => download(`${domain} – ${title} ${k} – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([[k === 'pages' ? 'Page' : 'Query', 'Clicks', 'Impressions', 'Position'], ...shown[k].map((r) => [k === 'pages' ? (r as { page: string }).page : (r as { query: string }).query, r.clicks, r.impressions, r.position ?? ''])]))}>CSV</button></div>
              <Paged items={shown[k] as { clicks: number; impressions: number; position: number | null; page?: string; query?: string }[]} size={25} render={(slice) => (
                <table className="data-table w-full"><thead><tr><th scope="col">{k === 'pages' ? 'Page' : 'Query'}</th><th scope="col" className="text-right">Clicks</th><th scope="col" className="text-right">Impr.</th><th scope="col" className="text-right">Pos.</th></tr></thead>
                  <tbody>{slice.map((r, i) => <tr key={i}><td>{r.page ? <Url u={r.page} /> : <span className="[overflow-wrap:anywhere]">{r.query}</span>}</td><td className="text-right tabular-nums">{n(r.clicks)}</td><td className="text-right tabular-nums">{n(r.impressions)}</td><td className="text-right tabular-nums">{r.position ?? '—'}</td></tr>)}</tbody></table>
              )} />
            </div>
          ))}
        </div>
      )}
      {source === 'google-search-console' && edit && (
        <details className="text-[14px]"><summary className="cursor-pointer">Import a Search Console CSV instead</summary>
          <div className="mt-2 flex flex-wrap gap-2 items-end">
            <label className="flex flex-col gap-1">File (Performance → Export → CSV: Pages.csv or Queries.csv)<input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv({ name: f.name, text: await f.text() }); }} /></label>
            <label className="flex flex-col gap-1">From<input type="date" value={range.startDate} onChange={(e) => setRange((r) => ({ ...r, startDate: e.target.value }))} className={input} /></label>
            <label className="flex flex-col gap-1">To<input type="date" value={range.endDate} onChange={(e) => setRange((r) => ({ ...r, endDate: e.target.value }))} className={input} /></label>
            <button type="button" className={btn.secondary} disabled={!csv || !range.startDate || !range.endDate || busy} onClick={() => void importCsv()}>Import CSV</button>
          </div>
          <p className="mt-1 mb-0 text-ink-muted">The export has totals, not daily values: give the period it covers. Imported totals feed the URL table and issue priorities, not the daily charts.</p>
        </details>
      )}
    </div>
  );
}

function AnalyticsView({ projectId, edit, linked, onImported }: { projectId: string; edit: boolean; linked: boolean; onImported: () => void }) {
  const [data, setData] = useState<Analytics | null>(null);
  const [res, setRes] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setData(await api<Analytics>(`/api/projects/${projectId}/analytics?days=90`).catch(() => null)); }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  const run = async () => {
    setBusy(true); setRes(null);
    const r = await api<Result<{ rows: number; note?: string }>>(`/api/projects/${projectId}/import`, { method: 'POST', json: { source: 'google-analytics', days: 400 } }).catch((e: Error) => ({ provider: 'google-analytics', state: 'error' as State, data: null, message: e.message }));
    setRes(r.state === 'success' && r.data ? { ...r, message: `Imported ${n(r.data.rows)} rows.`, note: r.data.note } : r);
    setBusy(false); await load(); onImported();
  };
  const t = data?.daily.reduce((a, d) => ({ s: a.s + d.sessions, e: a.e + d.engaged, k: a.k + d.keyEvents }), { s: 0, e: 0, k: 0 });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2 items-center">
        {edit && linked && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void run()}>{busy ? 'Importing…' : data?.importedAt ? 'Refresh data' : 'Import data'}</button>}
        {!linked && <span className="text-[14px] text-ink-muted">Link a Google Analytics 4 property above to import sessions and key events per landing page.</span>}
        {data?.importedAt && <span className="text-[13px] text-ink-muted">Imported {day(data.importedAt)} · {data.property} · last 90 days to {day(data.to)}</span>}
      </div>
      <Notice r={res} />
      {data?.importedAt && t && (
        <>
          <p className="m-0 text-[15px]"><b>{n(t.s)}</b> sessions · <b>{t.s ? (100 * t.e / t.s).toFixed(0) : 0} %</b> engaged · <b>{n(Math.round(t.k))}</b> key events</p>
          <DailyBars label="Sessions" rows={data.daily} value={((r: { sessions: number }) => r.sessions) as never} />
          <div className="grid gap-3 xl:grid-cols-[1fr_2fr]">
            <div className={`${card} overflow-x-auto`}><table className="data-table w-full"><caption className="text-left font-semibold px-4 pt-3">Channels</caption><thead><tr><th scope="col">Channel</th><th scope="col" className="text-right">Sessions</th><th scope="col" className="text-right">Key events</th></tr></thead><tbody>{data.channels.map((c) => <tr key={c.channel}><td>{c.channel}</td><td className="text-right tabular-nums">{n(c.sessions)}</td><td className="text-right tabular-nums">{n(Math.round(c.keyEvents))}</td></tr>)}</tbody></table></div>
            <div className={`${card} overflow-x-auto`}><p className="m-0 px-4 pt-3 font-semibold">Landing pages ({data.pages.length})</p><Paged items={data.pages} size={25} render={(slice) => <table className="data-table w-full"><thead><tr><th scope="col">Landing page</th><th scope="col" className="text-right">Sessions</th><th scope="col" className="text-right">Engaged</th><th scope="col" className="text-right">Key events</th></tr></thead><tbody>{slice.map((p) => <tr key={p.page}><td>{/^https?:/.test(p.page) ? <Url u={p.page} /> : p.page}</td><td className="text-right tabular-nums">{n(p.sessions)}</td><td className="text-right tabular-nums">{n(p.engaged)}</td><td className="text-right tabular-nums">{n(Math.round(p.keyEvents))}</td></tr>)}</tbody></table>} /></div>
          </div>
        </>
      )}
    </div>
  );
}

const VERDICT: Record<string, string> = { indexed: 'Indexed', 'not-indexed': 'Not indexed', unknown: 'Unknown' };

function UrlModel({ projectId, edit, gscLinked, version }: { projectId: string; edit: boolean; gscLinked: boolean; version: number }) {
  const [m, setM] = useState<Model | null>(null);
  const [filter, setFilter] = useState<'all' | 'issues' | 'traffic-issues' | 'indexable-no-impr' | 'priority'>('all');
  const [res, setRes] = useState<Result<unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setM(await api<Model>(`/api/projects/${projectId}/urls?days=90`).catch(() => null)); }, [projectId]);
  useEffect(() => { void load(); }, [load, version]);
  if (!m) return <p className="text-ink-muted">Loading…</p>;
  if (!m.sources.crawl && !m.sources.google && !m.sources.analytics && !m.sources.bing) return <p className="text-ink-muted">Save a crawl or import data first: this table joins them per URL.</p>;
  const traffic = (u: UUrl) => (u.google?.clicks ?? 0) + (u.bing?.clicks ?? 0) + (u.analytics?.sessions ?? 0);
  const rows = m.urls.filter((u) => filter === 'all' || (filter === 'issues' && u.issues.length > 0) || (filter === 'traffic-issues' && u.issues.length > 0 && traffic(u) > 0)
    || (filter === 'indexable-no-impr' && u.crawl?.indexable && m.sources.google && !(u.google?.impressions)) || (filter === 'priority' && u.priorityPage));
  const toInspect = rows.filter((u) => u.crawl?.indexable && !u.inspection).slice(0, 50).map((u) => u.url);
  const inspect = async () => {
    setBusy(true); setRes(null);
    const r = await api<Result<unknown[]>>(`/api/projects/${projectId}/inspect`, { method: 'POST', json: { urls: toInspect } }).catch((e: Error) => ({ provider: 'google-search-console', state: 'error' as State, data: null, message: e.message }));
    setRes(r.state === 'success' ? { ...r, message: `Inspected ${r.data?.length ?? 0} URLs.` } : r); setBusy(false); await load();
  };
  const src = [m.sources.crawl && `crawl of ${day(m.crawlDate)}`, m.sources.google && (m.sources.googleFromCsv ? 'Search Console (CSV totals)' : 'Search Console'), m.sources.bing && 'Bing', m.sources.analytics && 'Analytics', m.sources.inspections && `${m.sources.inspections} URL inspections`].filter(Boolean).join(', ');
  const host = (() => { try { return new URL(m.urls[0]?.url).hostname; } catch { return 'site'; } })();
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[14px] text-ink-muted">Sources: {src}. Traffic is the last {m.days} days. “—” means the source has no data for the URL, not zero.</p>
      {m.priorities.length > 0 && (
        <div className={`${card} overflow-x-auto`}>
          <p className="m-0 px-4 pt-3 font-semibold">Issues by priority</p>
          <p className="m-0 px-4 text-[13px] text-ink-muted">Priority = severity × reach (share of clicks, sessions, impressions and pages affected) × priority pages. It orders the work; it does not change the health score.</p>
          <Paged items={m.priorities} size={20} render={(slice) => (
            <table className="data-table w-full"><thead><tr><th scope="col" className="text-right">Priority</th><th scope="col">Issue</th><th scope="col">Severity</th><th scope="col" className="text-right">Pages</th><th scope="col" className="text-right">Clicks</th><th scope="col" className="text-right">Sessions</th><th scope="col">Why</th></tr></thead>
              <tbody>{slice.map((p) => <tr key={p.id}><td className="text-right tabular-nums font-semibold">{p.score}</td><td>{p.title}</td><td>{p.severity}</td><td className="text-right tabular-nums">{n(p.affected)}</td><td className="text-right tabular-nums">{n(p.clicks)}</td><td className="text-right tabular-nums">{n(p.sessions)}</td><td className="text-[13px]">{p.why.join(' · ')}</td></tr>)}</tbody></table>
          )} />
        </div>
      )}
      <div className={`${card} overflow-x-auto`}>
        <div className="flex flex-wrap gap-2 items-center px-4 pt-3">
          <p className="m-0 font-semibold mr-auto">URLs ({rows.length})</p>
          <label className="text-[14px] flex items-center gap-2">Show<select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className={`${input} bg-white`}>
            <option value="all">All URLs</option><option value="issues">With issues</option><option value="traffic-issues">With issues and traffic</option>
            {m.sources.google && <option value="indexable-no-impr">Indexable, no Google impressions</option>}<option value="priority">Priority pages</option></select></label>
          {edit && gscLinked && <button type="button" className={btn.secondary} disabled={busy || toInspect.length === 0} onClick={() => void inspect()}>{busy ? 'Inspecting…' : `Inspect ${toInspect.length} in Search Console`}</button>}
          <button type="button" className={btn.link} onClick={() => download(`${host} – URL data – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([['URL', 'Status', 'Indexable', 'Reason', 'Inlinks', 'In sitemap', 'Issues', 'Google clicks', 'Google impressions', 'Google position', 'Bing clicks', 'Bing impressions', 'Sessions', 'Key events', 'Inspection', 'Coverage', 'Google canonical', 'Priority page'],
            ...rows.map((u) => [u.url, u.crawl?.status ?? '', u.crawl ? (u.crawl.indexable ? 'yes' : 'no') : '', u.crawl?.reason ?? '', u.crawl?.inlinks ?? '', u.crawl?.inSitemap == null ? '' : u.crawl.inSitemap ? 'yes' : 'no', u.issues.join(' '), u.google?.clicks ?? '', u.google?.impressions ?? '', u.google?.position ?? '', u.bing?.clicks ?? '', u.bing?.impressions ?? '', u.analytics?.sessions ?? '', u.analytics?.keyEvents ?? '', u.inspection ? VERDICT[u.inspection.verdict] ?? u.inspection.verdict : '', u.inspection?.coverageState ?? '', u.inspection?.googleCanonical ?? '', u.priorityPage ? 'yes' : ''])]))}>CSV</button>
        </div>
        <div className="px-4"><Notice r={res} /></div>
        <Paged items={rows} size={50} render={(slice) => (
          <table className="data-table w-full"><thead><tr><th scope="col">URL</th><th scope="col">Crawl</th><th scope="col" className="text-right">Issues</th><th scope="col" className="text-right">Google clicks</th><th scope="col" className="text-right">Impr.</th><th scope="col" className="text-right">Bing clicks</th><th scope="col" className="text-right">Sessions</th><th scope="col">Google index</th></tr></thead>
            <tbody>{slice.map((u) => <tr key={u.url}>
              <td><Url u={u.url} />{u.priorityPage && <span className="ml-1 text-[12px] font-semibold">priority</span>}</td>
              <td className="text-[13px]">{u.crawl ? `${u.crawl.status || '—'}${u.crawl.indexable === false ? ` · ${u.crawl.reason ?? 'not indexable'}` : ''}` : 'not crawled'}</td>
              <td className="text-right tabular-nums" title={u.issues.join(', ')}>{u.crawl ? u.issues.length : '—'}</td>
              <td className="text-right tabular-nums">{n(u.google?.clicks)}</td><td className="text-right tabular-nums">{n(u.google?.impressions)}</td>
              <td className="text-right tabular-nums">{n(u.bing?.clicks)}</td><td className="text-right tabular-nums">{n(u.analytics?.sessions)}</td>
              <td className="text-[13px]">{u.inspection ? <span title={`${u.inspection.coverageState ?? ''} · ${day(u.inspection.inspectedAt)}`}>{VERDICT[u.inspection.verdict] ?? u.inspection.verdict}</span> : '—'}</td>
            </tr>)}</tbody></table>
        )} />
      </div>
    </div>
  );
}

interface TagAudit { pages: { url: string; status: number | null; error?: string; ga4: string[]; universal: string[]; gtm: string[]; consentDefault: boolean }[]; issues: { id: string; severity: string; status: string; title: string; detail: string; urls: string[] }[]; expected: string | null; expectedSource: State | null }

function TagAuditView({ projectId, edit }: { projectId: string; edit: boolean }) {
  const [r, setR] = useState<TagAudit | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => { setBusy(true); setErr(''); try { setR(await api<TagAudit>(`/api/projects/${projectId}/tag-audit`, { method: 'POST', json: {} })); } catch (e) { setErr(e instanceof Error ? e.message : 'Failed'); } setBusy(false); };
  return (
    <div className={`${card} p-4`}>
      <p className="m-0 text-[14px] text-ink-muted">Reads the public HTML of the start page, priority pages and the most linked pages: Google tag and Tag Manager IDs, left-over Universal Analytics, double tagging and consent defaults. Tags that Tag Manager loads later are not visible here and are reported as inconclusive.</p>
      {edit && <button type="button" className={`${btn.secondary} mt-2`} disabled={busy} onClick={() => void run()}>{busy ? 'Checking…' : r ? 'Check again' : 'Check analytics tags'}</button>}
      {err && <p role="alert" className="text-bad">{err}</p>}
      {r && (
        <div className="mt-3 flex flex-col gap-3">
          <p className="m-0 text-[14px]">{r.expected ? <>Linked GA4 stream: <b>{r.expected}</b></> : r.expectedSource === 'success' ? 'The linked GA4 property has no web stream for this host.' : 'No GA4 property linked: IDs are not compared with a property.'}</p>
          {r.issues.length === 0 ? <p className="m-0">No tagging problems found on {r.pages.filter((p) => p.status === 200).length} pages.</p> : (
            <ul className="m-0 pl-5 flex flex-col gap-2">{r.issues.map((i) => <li key={i.id}><b>{i.title}</b> <span className="text-[13px] text-ink-muted">({i.status === 'inconclusive' ? 'inconclusive' : i.severity}, {i.urls.length} page{i.urls.length === 1 ? '' : 's'})</span><br /><span className="text-[14px]">{i.detail}</span></li>)}</ul>
          )}
          <div className="overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Page</th><th scope="col">GA4</th><th scope="col">Tag Manager</th><th scope="col">Universal</th><th scope="col">Consent default</th></tr></thead>
            <tbody>{r.pages.map((p) => <tr key={p.url}><td><Url u={p.url} />{p.status !== 200 && <span className="text-bad text-[13px]"> · {p.error ?? `HTTP ${p.status}`}</span>}</td><td className="font-mono text-[13px]">{p.ga4.join(', ') || '—'}</td><td className="font-mono text-[13px]">{p.gtm.join(', ') || '—'}</td><td className="font-mono text-[13px]">{p.universal.join(', ') || '—'}</td><td>{p.consentDefault ? 'yes' : '—'}</td></tr>)}</tbody></table></div>
        </div>
      )}
    </div>
  );
}

interface BingCrawl { stats: { date: string | null; crawledPages: number; inIndex: number; crawlErrors: number; code4xx: number; code5xx: number; blockedByRobots: number }[]; issues: { url: string; httpCode: number; inLinks: number; issues: string }[] }
interface IndexNow { keyFileUrl: string; status: number | null; matches: boolean; problems: string[]; scope: string }

function BingTools({ projectId, startUrl, linked }: { projectId: string; startUrl: string; linked: boolean }) {
  const [crawl, setCrawl] = useState<Result<BingCrawl> | null>(null);
  const [key, setKey] = useState('');
  const [inow, setInow] = useState<IndexNow | null>(null);
  const [err, setErr] = useState('');
  const loadCrawl = async () => setCrawl(await api<Result<BingCrawl>>(`/api/projects/${projectId}/bing-crawl`).catch((e: Error) => ({ provider: 'bing-webmaster', state: 'error' as State, data: null, message: e.message })));
  const check = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { setInow(await api<IndexNow>('/api/indexnow', { method: 'POST', json: { url: startUrl, key } })); } catch (x) { setErr(x instanceof Error ? x.message : 'Failed'); } };
  const last = crawl?.data?.stats.filter((s) => s.date).slice(-1)[0];
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <div className={`${card} p-4`}>
        <p className="m-0 font-semibold">Bing crawl statistics</p>
        {!linked ? <p className="text-[14px] text-ink-muted">Link a Bing site above to read Bing’s crawl statistics and crawl issues.</p> : <button type="button" className={`${btn.secondary} mt-2`} onClick={() => void loadCrawl()}>{crawl ? 'Reload' : 'Load from Bing'}</button>}
        <Notice r={crawl && crawl.state !== 'success' ? crawl : null} />
        {last && <p className="text-[14px]">On {day(last.date)} Bing crawled <b>{n(last.crawledPages)}</b> pages and reports <b>{n(last.inIndex)}</b> in its index; {n(last.crawlErrors)} crawl errors ({n(last.code4xx)} 4xx, {n(last.code5xx)} 5xx), {n(last.blockedByRobots)} blocked by robots.txt.</p>}
        {crawl?.data && crawl.data.issues.length > 0 && <Paged items={crawl.data.issues} size={20} render={(slice) => <table className="data-table w-full"><thead><tr><th scope="col">URL</th><th scope="col" className="text-right">HTTP</th><th scope="col">Issue</th></tr></thead><tbody>{slice.map((i) => <tr key={i.url}><td><Url u={i.url} /></td><td className="text-right">{i.httpCode}</td><td>{i.issues}</td></tr>)}</tbody></table>} />}
        {crawl?.data && crawl.data.issues.length === 0 && <p className="text-[14px]">Bing lists no crawl issues.</p>}
      </div>
      <div className={`${card} p-4`}>
        <p className="m-0 font-semibold">IndexNow key check</p>
        <p className="mt-1 text-[14px] text-ink-muted">Checks that the key file is served the way Bing and other IndexNow engines expect. Nothing is submitted.</p>
        <form onSubmit={check} className="flex flex-wrap gap-2"><label htmlFor="inow" className="sr-only">IndexNow key</label><input id="inow" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Your IndexNow key" className={`${input} w-[280px] font-mono text-[13px]`} /><button type="submit" className={btn.secondary} disabled={!key.trim()}>Check</button></form>
        {err && <p role="alert" className="text-bad">{err}</p>}
        {inow && <div className="mt-2 text-[14px]"><p className="m-0"><Url u={inow.keyFileUrl} full /> → {inow.status ?? 'no answer'} · {inow.matches ? <b>key matches</b> : <b className="text-bad">key not confirmed</b>}</p>{inow.problems.length > 0 && <ul className="mt-1 mb-0 pl-5">{inow.problems.map((p) => <li key={p}>{p}</li>)}</ul>}</div>}
      </div>
    </div>
  );
}

interface GscSitemap { path: string; lastSubmitted: string | null; lastDownloaded: string | null; isPending: boolean; errors: number; warnings: number; submitted: number | null }

function GscSitemaps({ projectId }: { projectId: string }) {
  const [r, setR] = useState<Result<GscSitemap[]> | null>(null);
  const load = async () => setR(await api<Result<GscSitemap[]>>(`/api/projects/${projectId}/sitemaps`).catch((e: Error) => ({ provider: 'google-search-console', state: 'error' as State, data: null, message: e.message })));
  return (
    <div className={`${card} p-4`}>
      <p className="m-0 font-semibold">Sitemaps known to Search Console</p>
      <button type="button" className={`${btn.secondary} mt-2`} onClick={() => void load()}>{r ? 'Reload' : 'Load sitemaps'}</button>
      <Notice r={r && r.state !== 'success' ? r : null} />
      {r?.data && (r.data.length === 0 ? <p className="text-[14px]">No sitemap is submitted in Search Console for this property.</p> : (
        <div className="mt-2 overflow-x-auto"><table className="data-table w-full"><thead><tr><th scope="col">Sitemap</th><th scope="col">Submitted</th><th scope="col">Last read by Google</th><th scope="col" className="text-right">URLs</th><th scope="col" className="text-right">Errors</th><th scope="col" className="text-right">Warnings</th></tr></thead>
          <tbody>{r.data.map((m) => <tr key={m.path}><td><Url u={m.path} full /></td><td>{day(m.lastSubmitted)}</td><td>{m.isPending ? 'pending' : day(m.lastDownloaded)}</td><td className="text-right tabular-nums">{n(m.submitted)}</td><td className={`text-right tabular-nums ${m.errors ? 'text-bad font-semibold' : ''}`}>{n(m.errors)}</td><td className="text-right tabular-nums">{n(m.warnings)}</td></tr>)}</tbody></table></div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ section */

export function Integrations({ projectId, workspaceId, startUrl, edit }: { projectId: string; workspaceId: string; startUrl: string; edit: boolean }) {
  const [linked, setLinked] = useState<Linked[]>([]);
  const [version, setVersion] = useState(0);
  const loadLinked = useCallback(async () => { setLinked((await api<{ properties: Linked[] }>(`/api/projects/${projectId}/properties`).catch(() => ({ properties: [] }))).properties); }, [projectId]);
  useEffect(() => { void loadLinked(); }, [loadLinked]);
  const has = (p: Provider) => linked.some((l) => l.provider === p);
  const bump = () => setVersion((v) => v + 1);
  return (
    <>
      <h3 id="ranking-signals" className={h3}>Ranking signals and search opportunities</h3>
      <RankingSignals projectId={projectId} version={version} />
      <h3 id="connections" className={h3}>Connections</h3>
      <Connections projectId={projectId} workspaceId={workspaceId} edit={edit} linked={linked} onChange={() => { void loadLinked(); bump(); }} />
      <h3 id="url-data" className={h3}>Priorities and URL data</h3>
      <UrlModel projectId={projectId} edit={edit} gscLinked={has('google-search-console')} version={version} />
      <h3 id="gsc" className={h3}>Google Search Console</h3>
      <SearchPerformance projectId={projectId} source="google-search-console" title="Search Console" edit={edit} linked={has('google-search-console')} onImported={bump} />
      {has('google-search-console') && <div className="mt-3"><GscSitemaps projectId={projectId} /></div>}
      <h3 id="ga4" className={h3}>Google Analytics 4</h3>
      <AnalyticsView projectId={projectId} edit={edit} linked={has('google-analytics')} onImported={bump} />
      <h3 id="analytics-implementation" className={h3}>Analytics implementation</h3>
      <TagAuditView projectId={projectId} edit={edit} />
      <h3 id="bing" className={h3}>Bing Webmaster Tools</h3>
      <SearchPerformance projectId={projectId} source="bing-webmaster-tools" title="Bing" edit={edit} linked={has('bing-webmaster')} onImported={bump} />
      <div className="mt-3"><BingTools projectId={projectId} startUrl={startUrl} linked={has('bing-webmaster')} /></div>
      <OffPage projectId={projectId} startUrl={startUrl} edit={edit} dfsLinked={has('dataforseo')} serpLinked={has('serpapi')} version={version} />
      <h3 id="ai-visibility" className={h3}>AI search visibility</h3>
      <AiVisibility projectId={projectId} edit={edit} serpLinked={has('serpapi') || has('dataforseo')} version={version} />
      <h3 id="server-logs" className={h3}>Server log analysis</h3>
      <ServerLogs projectId={projectId} edit={edit} version={version} />
      <h3 id="opportunities" className={h3}>Content and linking opportunities (joined data)</h3>
      <Opportunities projectId={projectId} domain={(() => { try { return new URL(startUrl).hostname.replace(/^www\./, ''); } catch { return 'website'; } })()} version={version} />
    </>
  );
}
