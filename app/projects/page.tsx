'use client';
// Projects: saved crawl history per website, compared over time. Needs an
// account; without accounts on the server the page explains what is missing.
import React, { useEffect, useMemo, useState } from 'react';
import { api, useMe, signInHref, type ProjectInfo } from '../components/account/api';
import { AccountMenu } from '../components/account/AccountMenu';
import { BackgroundCrawls } from '../components/account/BackgroundCrawls';
import { Integrations } from '../components/account/Integrations';
import { ProjectNav } from '../components/account/ProjectNav';
import { ProjectIssues } from '../components/account/ProjectIssues';
import { ProjectReports } from '../components/account/ProjectReports';
import { DeleteAccount } from '../components/account/DeleteAccount';
import { BrandMark, BrandWord, btn, H2 } from '../components/shell/Brand';
import { card, Url, Paged, useTip } from '../components/crawl/ui';
import { compareCrawls, compareHealth, type HistoricCrawl } from '@/lib/crawl/history';
import { ISSUE_STATE_LABEL, UNVERIFIED_LABEL, type IssueChange } from '@/lib/crawl/issueStates';
import { toCsv } from '../components/utils';

const PROFILES: [string, string][] = [['general', 'General website'], ['wordpress', 'WordPress website'], ['ecommerce', 'E-commerce'], ['legal', 'Legal website'], ['professional-services', 'Professional services'], ['healthcare', 'Healthcare'], ['travel', 'Travel'], ['publisher', 'Publisher / blog'], ['local-business', 'Local business'], ['b2b', 'B2B / SaaS'], ['multilingual', 'Multilingual website']];
const SERIES = '#257de0';

interface CrawlRow { id: string; hasReport: boolean; label: string | null; state: string; crawlerVersion: string; scoringVersion: string | null; weightsVersion: string | null; configurationHash: string; overallScore: number | null; provisional: boolean | null; urls: number; completedAt: string | null; createdAt: string }
interface ProjectFull extends ProjectInfo { role: string; settings: { priorityPages: string[]; brandedTerms: string[] } }

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const canEdit = (role: string) => ['owner', 'admin', 'editor'].includes(role);

function download(name: string, csv: string) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ScoreHistory({ crawls }: { crawls: CrawlRow[] }) {
  const { box, show, hide, layer } = useTip();
  const [table, setTable] = useState(false);
  const rows = [...crawls].reverse().slice(-40);
  if (!rows.some((c) => c.overallScore !== null)) return <p className="text-ink-muted">Scores appear for crawls saved from version 2.0 on.</p>;
  return (
    <div ref={box} className={`relative ${card} p-4`}>
      {!table ? (
        <div role="img" aria-label={`Site health over ${rows.length} crawls`} className="flex items-end gap-[2px] h-[160px] border-b border-line">
          {rows.map((c, i) => {
            const changed = i > 0 && (rows[i - 1].scoringVersion !== c.scoringVersion || rows[i - 1].weightsVersion !== c.weightsVersion);
            const tip = { value: c.overallScore === null ? '—' : String(c.overallScore), label: fmt(c.completedAt ?? c.createdAt), detail: `${c.label ? `${c.label} · ` : ''}${c.state}${c.provisional ? ' · provisional' : ''}${changed ? ' · scoring method changed' : ''}` };
            return (
              <span key={c.id} tabIndex={0} onPointerMove={(e) => show(e, tip)} onFocus={(e) => show(e, tip)} onPointerLeave={hide} onBlur={hide}
                className={`relative flex-1 max-w-[24px] h-full flex items-end outline-offset-2 ${changed ? 'border-l-2 border-dashed border-[#8C93AD] pl-[2px]' : ''}`}>
                <span className="w-full rounded-t-[4px] hover:brightness-110" style={{ height: `${Math.max(2, c.overallScore ?? 0)}%`, background: SERIES, opacity: c.provisional ? 0.55 : 1 }} />
              </span>
            );
          })}
        </div>
      ) : (
        <table className="data-table w-full"><thead><tr><th scope="col">Crawl</th><th scope="col" className="text-right">Score</th><th scope="col">State</th><th scope="col">Method</th></tr></thead>
          <tbody>{rows.map((c) => <tr key={c.id}><td>{fmt(c.completedAt ?? c.createdAt)}{c.label ? ` · ${c.label}` : ''}</td><td className="text-right tabular-nums">{c.overallScore ?? '—'}</td><td>{c.state}{c.provisional ? ' (provisional)' : ''}</td><td>{c.scoringVersion ?? '—'}</td></tr>)}</tbody></table>
      )}
      {layer}
      <p className="mt-2 mb-0 text-[13px] text-ink-muted">Oldest left. Faded bars: provisional scores (incomplete crawls). A dashed line marks a change of scoring method: scores on either side are not comparable.</p>
      <button type="button" onClick={() => setTable((t) => !t)} className="mt-2 text-[14px] underline bg-transparent border-0 p-0 text-ink cursor-pointer">{table ? 'Show as chart' : 'Show as table'}</button>
    </div>
  );
}

function Comparison({ project, a, b, accepted, onAccept }: { project: ProjectFull; a: HistoricCrawl; b: HistoricCrawl; accepted: Record<string, string | null>; onAccept: (id: string, on: boolean) => void }) {
  const [filter, setFilter] = useState<'changed' | 'all'>('changed');
  const health = useMemo(() => compareHealth(a, b), [a, b]);
  const urls = useMemo(() => compareCrawls(a, b), [a, b]);
  const issues = (health.issues ?? []).map((c) => (accepted[c.id] !== undefined && c.after > 0 ? { ...c, state: 'accepted_exception' as const } : c));
  const shown = issues.filter((c) => filter === 'all' || c.state !== 'unchanged');
  const details = (c: IssueChange) => [c.newUrls.length && `${c.newUrls.length} newly affected`, c.fixedUrls.length && `${c.fixedUrls.length} fixed`, c.firstCheckedUrls.length && `${c.firstCheckedUrls.length} not crawled before`, c.unverifiedUrls.length && `${c.unverifiedUrls.length} not re-checked (${[...new Set(c.unverifiedUrls.map((u) => UNVERIFIED_LABEL[u.reason].toLowerCase()))].join('; ')})`].filter(Boolean).join(' · ');
  const exportCsv = () => {
    const rows: string[][] = [['Type', 'Issue / URL', 'State / change', 'Before', 'After', 'Details']];
    for (const c of issues) {
      rows.push(['Issue', c.title, ISSUE_STATE_LABEL[c.state], String(c.before), String(c.after), details(c)]);
      for (const u of c.fixedUrls) rows.push(['Fixed URL', u, c.id, 'affected', 'not affected', '']);
      for (const u of c.newUrls) rows.push(['New URL', u, c.id, '', 'affected', '']);
      for (const u of c.firstCheckedUrls) rows.push(['First checked', u, c.id, 'not crawled', 'affected', '']);
      for (const u of c.unverifiedUrls) rows.push(['Not re-checked', u.url, c.id, 'affected', '', UNVERIFIED_LABEL[u.reason]]);
    }
    for (const c of urls.changes) rows.push(['URL change', c.url, c.change, c.before, c.after, '']);
    download(`${project.domain} – Crawl Comparison – ${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
  };
  return (
    <section id="comparison" className="mt-6 scroll-mt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="m-0 text-[20px] font-semibold">Comparison</h3>
        <button type="button" className={btn.secondary} onClick={exportCsv}>Export comparison (CSV)</button>
      </div>
      <p className="mb-1">{fmt(a.date)} → {fmt(b.date)}. {urls.comparable ? 'Same settings and version, both complete.' : 'Different settings, versions or an incomplete crawl: URLs missing from one crawl are not evidence of removal.'}</p>
      <p className="mt-0">{health.score ? (health.score.comparable && urls.comparable ? `Site health ${a.score?.overall ?? '—'} → ${b.score?.overall ?? '—'} (${(health.score.delta ?? 0) > 0 ? '+' : ''}${health.score.delta}).` : health.score.note ?? `Site health ${a.score?.overall ?? '—'} then, ${b.score?.overall ?? '—'} now: not compared.`) : 'No scores to compare.'}</p>
      {health.issues ? <>
        <label className="text-[15px]">Show <select className="border rounded p-1" value={filter} onChange={(e) => setFilter(e.target.value as 'changed' | 'all')}><option value="changed">changed issues</option><option value="all">all issues</option></select></label>
        <div className={`mt-2 ${card} overflow-x-auto`}>
          <table className="data-table w-full"><thead><tr><th scope="col">Issue</th><th scope="col">State</th><th scope="col" className="text-right">Before</th><th scope="col" className="text-right">After</th><th scope="col">Details</th>{canEdit(project.role) && <th scope="col">Exception</th>}</tr></thead>
            <tbody>{shown.map((c) => <tr key={c.id}><td>{c.title}</td><td>{ISSUE_STATE_LABEL[c.state]}</td><td className="text-right tabular-nums">{c.before}</td><td className="text-right tabular-nums">{c.after}</td><td className="text-[14px]">{details(c)}</td>
              {canEdit(project.role) && <td><label className="inline-flex items-center gap-1.5 text-[14px]"><input type="checkbox" checked={accepted[c.id] !== undefined} onChange={(e) => onAccept(c.id, e.target.checked)} /> Accepted</label></td>}</tr>)}</tbody></table>
          {shown.length === 0 && <p className="m-0 p-4 text-ink-muted">No issue changed.</p>}
        </div>
      </> : <p className="text-ink-muted">Issue states need both crawls saved from version 2.0 on.</p>}
      <h4 className="mt-5 mb-2 text-[17px] font-semibold">URL changes ({urls.changes.length})</h4>
      {urls.changes.length > 0 && <div className={`${card} overflow-x-auto`}><Paged items={urls.changes} size={50} render={(slice) => (
        <table className="data-table w-full"><thead><tr><th scope="col">URL</th><th scope="col">Change</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
          <tbody>{slice.map((c, i) => <tr key={i}><td><Url u={c.url} /></td><td>{c.change}</td><td className="[overflow-wrap:anywhere]">{c.before}</td><td className="[overflow-wrap:anywhere]">{c.after}</td></tr>)}</tbody></table>)} /></div>}
    </section>
  );
}

function ProjectView({ id, onGone }: { id: string; onGone: () => void }) {
  const [project, setProject] = useState<ProjectFull | null>(null);
  const [crawls, setCrawls] = useState<CrawlRow[]>([]);
  const [accepted, setAccepted] = useState<Record<string, string | null>>({});
  const [pair, setPair] = useState<[string, string] | null>(null);
  const [loaded, setLoaded] = useState<[HistoricCrawl, HistoricCrawl] | null>(null);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState({ priority: '', branded: '' });

  const reload = async () => {
    try {
      const [p, c, a] = await Promise.all([api<{ project: ProjectFull }>(`/api/projects/${id}`), api<{ crawls: CrawlRow[] }>(`/api/projects/${id}/crawls`), api<{ accepted: Record<string, string | null> }>(`/api/projects/${id}/issues`)]);
      setProject(p.project); setCrawls(c.crawls); setAccepted(a.accepted);
      setSettings({ priority: p.project.settings.priorityPages.join('\n'), branded: p.project.settings.brandedTerms.join('\n') });
      if (c.crawls.length >= 2) {
        const latest = c.crawls[0];
        const prev = c.crawls.slice(1).find((x) => x.configurationHash === latest.configurationHash && x.state === 'complete') ?? c.crawls[1];
        setPair((cur) => cur ?? [prev.id, latest.id]);
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the project'); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setPair(null); setLoaded(null); void reload(); }, [id]);
  useEffect(() => {
    if (!pair) return;
    let live = true;
    void Promise.all(pair.map((c) => api<{ crawl: HistoricCrawl }>(`/api/crawls/${c}`))).then(([x, y]) => {
      if (!live) return;
      const [older, newer] = x.crawl.date <= y.crawl.date ? [x.crawl, y.crawl] : [y.crawl, x.crawl];
      setLoaded([older, newer]);
    }).catch((e: Error) => setError(e.message));
    return () => { live = false; };
  }, [pair]);

  if (error) return <p role="alert" className="text-bad">{error}</p>;
  if (!project) return <p>Loading…</p>;
  const reloadCb = () => { void reload(); };
  const edit = canEdit(project.role);
  const patch = async (body: Record<string, unknown>) => { try { await api(`/api/projects/${id}`, { method: 'PATCH', json: body }); await reload(); } catch (e) { setError(e instanceof Error ? e.message : 'Saving failed'); } };
  const accept = async (issueId: string, on: boolean, note: string | null = null) => {
    try { await api(`/api/projects/${id}/issues`, { method: 'POST', json: { issueId, accepted: on, note } }); setAccepted((a) => { const n = { ...a }; if (on) n[issueId] = note; else delete n[issueId]; return n; }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Saving failed'); }
  };

  return (
    <div>
      <div id="project-overview" className="flex flex-wrap items-end justify-between gap-3 scroll-mt-4">
        <div>
          <H2>{project.name}</H2>
          <p className="mt-1 mb-0 text-ink-muted"><Url u={project.startUrl} full /> · your role: {project.role}</p>
        </div>
        <a className={btn.primary} href={`/?crawl=${encodeURIComponent(project.startUrl)}`}>New crawl</a>
      </div>

      <ProjectNav crawls={crawls} />

      <details id="project-settings" className={`mt-5 ${card} p-4 scroll-mt-4`}>
        <summary className="cursor-pointer font-semibold">Project settings</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[15px]">Website profile
            <select disabled={!edit} value={project.profile} onChange={(e) => void patch({ profile: e.target.value })} className="min-h-[44px] px-2 border border-line-button rounded-lg bg-white">{PROFILES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-[15px]">Name
            <input disabled={!edit} defaultValue={project.name} onBlur={(e) => e.target.value.trim() && e.target.value !== project.name && void patch({ name: e.target.value })} className="min-h-[44px] px-3 border border-line-button rounded-lg" />
          </label>
          <label className="flex flex-col gap-1 text-[15px]">Priority pages (one URL per line)
            <textarea disabled={!edit} rows={4} value={settings.priority} onChange={(e) => setSettings((s) => ({ ...s, priority: e.target.value }))} className="p-2 border border-line-button rounded-lg font-mono text-[13px]" />
          </label>
          <label className="flex flex-col gap-1 text-[15px]">Branded terms (one per line)
            <textarea disabled={!edit} rows={4} value={settings.branded} onChange={(e) => setSettings((s) => ({ ...s, branded: e.target.value }))} className="p-2 border border-line-button rounded-lg" />
          </label>
        </div>
        {edit && <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btn.secondary} onClick={() => void patch({ priorityPages: settings.priority.split('\n'), brandedTerms: settings.branded.split('\n') })}>Save settings</button>
          <button type="button" className={btn.secondary} onClick={() => void patch({ archived: !project.archivedAt })}>{project.archivedAt ? 'Restore project' : 'Archive project'}</button>
          {['owner', 'admin'].includes(project.role) && <button type="button" className={btn.secondary} onClick={async () => { if (window.confirm(`Delete ${project.name} and all its saved crawls? This cannot be undone.`)) { await api(`/api/projects/${id}`, { method: 'DELETE' }); onGone(); } }}>Delete project</button>}
        </div>}
      </details>

      <h3 className="mt-8 mb-3 text-[20px] font-semibold">Background crawls</h3>
      <BackgroundCrawls projectId={project.id} startUrl={project.startUrl} canEdit={edit} onFinished={reloadCb} />

      <h3 id="site-health-history" className="mt-8 mb-3 text-[20px] font-semibold scroll-mt-4">Site health over time</h3>
      <ScoreHistory crawls={crawls} />

      <h3 id="saved-crawls" className="mt-8 mb-3 text-[20px] font-semibold scroll-mt-4">Saved crawls ({crawls.length})</h3>
      {crawls.length === 0 ? <p className="text-ink-muted">No crawl saved yet. Run a crawl and use “Save crawl” in its Crawl comparison section.</p> : (
        <div className={`${card} overflow-x-auto`}>
          <table className="data-table w-full">
            <thead><tr><th scope="col">Compare</th><th scope="col">Finished</th><th scope="col">Label</th><th scope="col">State</th><th scope="col" className="text-right">URLs</th><th scope="col" className="text-right">Score</th><th scope="col">Version</th>{edit && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{crawls.map((c) => (
              <tr key={c.id}>
                <td><input type="checkbox" aria-label={`Compare crawl of ${fmt(c.completedAt)}`} checked={!!pair?.includes(c.id)} onChange={(e) => setPair((p) => { const cur = (p ?? []).filter((x) => x !== c.id); const next = e.target.checked ? [...cur, c.id].slice(-2) : cur; return next.length === 2 ? [next[0], next[1]] : (next.length ? [next[0], next[0]] : null); })} /></td>
                <td className="whitespace-nowrap">{fmt(c.completedAt ?? c.createdAt)}</td>
                <td>{c.label ?? '—'}{c.hasReport && <a className="block text-[14px] underline text-ink" href={`/?report=${c.id}`}>Open the report</a>}</td>
                <td>{c.state}</td>
                <td className="text-right tabular-nums">{c.urls}</td>
                <td className="text-right tabular-nums">{c.overallScore ?? '—'}{c.provisional ? '*' : ''}</td>
                <td className="text-[13px]">{c.crawlerVersion}</td>
                {edit && <td className="whitespace-nowrap">
                  <button type="button" className={btn.link} onClick={async () => { const l = window.prompt('Label for this crawl', c.label ?? ''); if (l !== null) { await api(`/api/crawls/${c.id}`, { method: 'PATCH', json: { label: l } }); await reload(); } }}>Rename</button>
                  <button type="button" className={btn.link} onClick={async () => { if (window.confirm('Delete this saved crawl?')) { await api(`/api/crawls/${c.id}`, { method: 'DELETE' }); setPair(null); setLoaded(null); await reload(); } }}>Delete</button>
                </td>}
              </tr>
            ))}</tbody>
          </table>
          <p className="m-0 px-4 py-2 text-[13px] text-ink-muted">* provisional score (incomplete crawl). Tick two crawls to compare them.</p>
        </div>
      )}
      {loaded && pair && pair[0] !== pair[1] && <Comparison project={project} a={loaded[0]} b={loaded[1]} accepted={accepted} onAccept={(i, on) => void accept(i, on)} />}

      <h3 id="issues" className="mt-8 mb-3 text-[20px] font-semibold scroll-mt-4">Issues and tasks</h3>
      <ProjectIssues domain={project.domain} crawls={crawls} accepted={accepted} edit={edit} onDecide={accept} />

      <h3 id="reports" className="mt-8 mb-3 text-[20px] font-semibold scroll-mt-4">Reports</h3>
      <ProjectReports projectId={project.id} domain={project.domain} hasCrawl={crawls.length > 0} />

      <Integrations projectId={project.id} workspaceId={project.workspaceId} startUrl={project.startUrl} edit={edit} />
    </div>
  );
}

export default function ProjectsPage() {
  const me = useMe();
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', startUrl: '', profile: 'general', workspaceId: '' });
  const [error, setError] = useState('');
  const load = async () => { try { setProjects((await api<{ projects: ProjectInfo[] }>('/api/projects?archived=1')).projects); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load projects'); } };
  useEffect(() => {
    if (!me?.user) return;
    void load();
    setSelected(new URLSearchParams(window.location.search).get('project'));
    setForm((f) => ({ ...f, workspaceId: f.workspaceId || me.workspaces?.find((w) => w.role !== 'viewer')?.id || '' }));
  }, [me?.user, me?.workspaces]);
  const choose = (id: string | null) => { setSelected(id); window.history.replaceState(null, '', id ? `/projects?project=${id}` : '/projects'); };
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { const r = await api<{ project: ProjectInfo }>('/api/projects', { method: 'POST', json: form }); setForm((f) => ({ ...f, name: '', startUrl: '' })); await load(); choose(r.project.id); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not create the project'); }
  };

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="bg-white border-b border-line px-[clamp(16px,2.6vw,40px)] py-3">
        <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <a href="/" className="flex items-center gap-2 min-h-[44px] no-underline text-ink"><BrandMark /><BrandWord /></a>
          <AccountMenu />
        </div>
      </header>
      <main className="max-w-[1360px] mx-auto px-[clamp(16px,2.6vw,40px)] py-8">
        {!me ? <p>Loading…</p> : !me.accounts ? (
          <div className={`${card} p-6 max-w-[70ch]`}><H2>Projects are not available here</H2><p>This installation runs without accounts: audits and crawls work without signing in, and crawl history stays in your browser. The operator can enable accounts (see docs/DATABASE.md and docs/INTEGRATIONS.md).</p><a className={btn.secondary} href="/">Back to the audit tool</a></div>
        ) : !me.user ? (
          <div className={`${card} p-6 max-w-[70ch]`}><H2>Sign in to use projects</H2><p>Projects keep the crawl history of a website on the server, so you can compare any two crawls and follow the site health score over time.</p><a className={btn.primary} href={signInHref('/projects')}>Sign in with Google</a></div>
        ) : (
          <div className="flex flex-col gap-8 min-[1000px]:flex-row">
            <aside className="min-[1000px]:w-[300px] flex-none">
              <H2>Projects</H2>
              <ul className="mt-3 mb-0 p-0 list-none flex flex-col gap-1">
                {projects.map((p) => <li key={p.id}><button type="button" onClick={() => choose(p.id)} className={`w-full text-left min-h-[44px] px-3 rounded-lg border-0 cursor-pointer ${selected === p.id ? 'bg-ink text-white' : 'bg-transparent text-ink hover:bg-[#E3E8F5]'}`}><span className="block font-semibold">{p.name}</span><span className={`block text-[13px] ${selected === p.id ? 'text-hero-soft' : 'text-ink-muted'}`}>{p.domain}{p.archivedAt ? ' · archived' : ''}</span></button></li>)}
                {projects.length === 0 && <li className="text-ink-muted">No projects yet.</li>}
              </ul>
              <form onSubmit={create} className={`mt-5 ${card} p-4 flex flex-col gap-3`}>
                <h3 className="m-0 text-[16px] font-semibold">New project</h3>
                <label className="flex flex-col gap-1 text-[14px]">Start URL<input required type="url" placeholder="https://example.com/" value={form.startUrl} onChange={(e) => setForm({ ...form, startUrl: e.target.value })} className="min-h-[44px] px-3 border border-line-button rounded-lg" /></label>
                <label className="flex flex-col gap-1 text-[14px]">Name (optional)<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="min-h-[44px] px-3 border border-line-button rounded-lg" /></label>
                <label className="flex flex-col gap-1 text-[14px]">Website profile<select value={form.profile} onChange={(e) => setForm({ ...form, profile: e.target.value })} className="min-h-[44px] px-2 border border-line-button rounded-lg bg-white">{PROFILES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                {(me.workspaces?.length ?? 0) > 1 && <label className="flex flex-col gap-1 text-[14px]">Workspace<select value={form.workspaceId} onChange={(e) => setForm({ ...form, workspaceId: e.target.value })} className="min-h-[44px] px-2 border border-line-button rounded-lg bg-white">{me.workspaces!.filter((w) => w.role !== 'viewer').map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
                <button type="submit" className={btn.primary} disabled={!form.workspaceId}>Create project</button>
                {error && <p role="alert" className="m-0 text-bad text-[14px]">{error}</p>}
              </form>
              <DeleteAccount email={me.user.email} />
            </aside>
            <section className="flex-1 min-w-0">{selected ? <ProjectView key={selected} id={selected} onGone={() => { choose(null); void load(); }} /> : <p className="text-ink-muted">Choose a project, or create one.</p>}</section>
          </div>
        )}
      </main>
    </div>
  );
}
