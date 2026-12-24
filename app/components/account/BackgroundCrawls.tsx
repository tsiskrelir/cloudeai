'use client';
// Background crawls of a project: start one (the crawl runs on the server and
// continues with this page closed), follow its progress, pause, resume,
// cancel or retry it. Crawls start only when a user asks; nothing is scheduled.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { card } from '../crawl/ui';

export interface JobView {
  id: string; state: 'queued' | 'running' | 'paused' | 'cancelled' | 'failed' | 'succeeded'; control: 'pause' | 'cancel' | null;
  progress: { phase?: string; crawled?: number; queued?: number; errors?: number; discovered?: number; message?: string | null; at?: string };
  attempts: number; maxAttempts: number; error: string | null; resultId: string | null; label: string | null;
  settings?: { startUrl: string; maxUrls: number; mode: string }; createdAt: string; startedAt: string | null; finishedAt: string | null; heartbeatAt: string | null; hasCheckpoint: boolean;
}

const STATE: Record<JobView['state'], string> = { queued: 'Waiting for the worker', running: 'Crawling', paused: 'Paused', cancelled: 'Cancelled', failed: 'Failed', succeeded: 'Finished' };
const active = (j: JobView) => ['queued', 'running', 'paused'].includes(j.state);
const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export function BackgroundCrawls({ projectId, startUrl, canEdit, onFinished }: { projectId: string; startUrl: string; canEdit: boolean; onFinished: () => void }) {
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [form, setForm] = useState({ startUrl, maxUrls: 500, mode: 'spider', speed: 'normal', useSitemaps: true, render: 'html', userAgent: 'chrome-mobile', label: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const finished = useRef(onFinished);
  finished.current = onFinished;
  const load = useCallback(async () => {
    try {
      const r = await api<{ jobs: JobView[] }>(`/api/projects/${projectId}/jobs`);
      setJobs((prev) => {
        if (prev.some((p) => active(p) && r.jobs.find((j) => j.id === p.id)?.state === 'succeeded')) setTimeout(() => finished.current(), 0);
        return r.jobs;
      });
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load background crawls'); }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  // While a crawl is unfinished, ask for its state every 4 s (this also gives the worker time).
  const watching = jobs.find((j) => j.state === 'queued' || j.state === 'running')?.id;
  useEffect(() => {
    if (!watching) return;
    const t = setInterval(async () => {
      try { await api(`/api/jobs/${watching}`); } catch { /* shown by load */ }
      void load();
    }, 4000);
    return () => clearInterval(t);
  }, [watching, load]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api(`/api/projects/${projectId}/jobs`, { method: 'POST', json: {
        idempotencyKey: crypto.randomUUID(), label: form.label || null,
        settings: { startUrl: form.startUrl, maxUrls: form.maxUrls, mode: form.mode, speed: form.speed, useSitemaps: form.useSitemaps, fetch: { render: form.render, userAgent: form.userAgent } },
      } });
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not start the crawl'); }
    setBusy(false);
  };
  const act = async (id: string, action: string) => {
    if (action === 'cancel' && !window.confirm('Cancel this crawl? Pages crawled so far are discarded.')) return;
    try { await api(`/api/jobs/${id}`, { method: 'POST', json: { action } }); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
  };
  const field = 'min-h-[44px] px-2 border border-line-button rounded-lg bg-white';

  return (
    <div>
      {canEdit && (
        <details className={`${card} p-4`}>
          <summary className="cursor-pointer font-semibold">Start a background crawl</summary>
          <p className="mt-2 text-[14px] text-ink-muted">Runs on the server and continues when you close this page. The result is saved to this project. Public pages only: protected sites and custom extraction need a crawl in the browser.</p>
          <form onSubmit={start} className="grid gap-3 sm:grid-cols-2 min-[1100px]:grid-cols-4 items-end">
            <label className="flex flex-col gap-1 text-[14px] sm:col-span-2">Start URL<input required type="url" value={form.startUrl} onChange={(e) => setForm({ ...form, startUrl: e.target.value })} className={field} /></label>
            <label className="flex flex-col gap-1 text-[14px]">Mode<select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className={field}><option value="spider">Follow links</option><option value="sitemap">Sitemap URLs</option></select></label>
            <label className="flex flex-col gap-1 text-[14px]">Maximum URLs<input type="number" min={1} max={2000} value={form.maxUrls} onChange={(e) => setForm({ ...form, maxUrls: Number(e.target.value) })} className={field} /></label>
            <label className="flex flex-col gap-1 text-[14px]">Speed<select value={form.speed} onChange={(e) => setForm({ ...form, speed: e.target.value })} className={field}><option value="gentle">Gentle</option><option value="normal">Normal</option><option value="fast">Fast</option></select></label>
            <label className="flex flex-col gap-1 text-[14px]">Pages as<select value={form.render} onChange={(e) => setForm({ ...form, render: e.target.value })} className={field}><option value="html">HTML (fast)</option><option value="js">Rendered with JavaScript</option></select></label>
            <label className="flex flex-col gap-1 text-[14px]">User agent<select value={form.userAgent} onChange={(e) => setForm({ ...form, userAgent: e.target.value })} className={field}><option value="chrome-mobile">Chrome, phone</option><option value="chrome-desktop">Chrome, desktop</option><option value="googlebot-smartphone">Googlebot smartphone</option><option value="bingbot-desktop">Bingbot</option></select></label>
            <label className="flex flex-col gap-1 text-[14px]">Label (optional)<input value={form.label} maxLength={120} onChange={(e) => setForm({ ...form, label: e.target.value })} className={field} /></label>
            <label className="flex items-center gap-2 text-[14px] min-h-[44px]"><input type="checkbox" checked={form.useSitemaps} onChange={(e) => setForm({ ...form, useSitemaps: e.target.checked })} /> Also read the sitemaps</label>
            <button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Starting…' : 'Start crawl'}</button>
          </form>
        </details>
      )}
      {error && <p role="alert" className="text-bad">{error}</p>}
      {jobs.length > 0 && (
        <div className={`mt-3 ${card} overflow-x-auto`}>
          <table className="data-table w-full">
            <thead><tr><th scope="col">Started</th><th scope="col">Crawl</th><th scope="col">State</th><th scope="col">Progress</th>{canEdit && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{jobs.map((j) => {
              const p = j.progress;
              const stale = j.state === 'running' && j.heartbeatAt && Date.now() - Date.parse(j.heartbeatAt) > 120_000;
              return (
                <tr key={j.id}>
                  <td className="whitespace-nowrap">{fmt(j.createdAt)}</td>
                  <td className="[overflow-wrap:anywhere]">{j.label ? <strong className="block">{j.label}</strong> : null}{j.settings?.startUrl} <span className="text-ink-muted text-[13px]">(up to {j.settings?.maxUrls} URLs)</span></td>
                  <td>
                    {j.control === 'pause' ? 'Pausing…' : j.control === 'cancel' ? 'Cancelling…' : STATE[j.state]}
                    {stale && <span className="block text-[13px] text-[#6B4300]">No sign of the worker for a while; it continues when one picks it up.</span>}
                    {j.error && <span className="block text-[13px] text-bad">{j.state === 'failed' ? '' : `Attempt ${j.attempts} of ${j.maxAttempts} failed: `}{j.error}</span>}
                  </td>
                  <td className="text-[14px]">
                    {p.crawled !== undefined ? <>{p.crawled} crawled{p.queued ? `, ${p.queued} queued` : ''}{p.errors ? `, ${p.errors} errors` : ''}</> : '—'}
                    {p.message && active(j) && <span className="block text-ink-muted">{p.message}</span>}
                    {j.state === 'succeeded' && j.resultId && <span className="block"><a className="underline text-ink" href={`/?report=${j.resultId}`}>Open the report</a></span>}
                  </td>
                  {canEdit && <td className="whitespace-nowrap">
                    {(j.state === 'queued' || (j.state === 'running' && !j.control)) && <button type="button" className={btn.link} onClick={() => void act(j.id, 'pause')}>Pause</button>}
                    {(j.state === 'paused' || j.control === 'pause') && <button type="button" className={btn.link} onClick={() => void act(j.id, 'resume')}>Resume</button>}
                    {j.state === 'failed' && <button type="button" className={btn.link} onClick={() => void act(j.id, 'retry')}>Retry</button>}
                    {(active(j) || j.state === 'failed') && j.control !== 'cancel' && <button type="button" className={btn.link} onClick={() => void act(j.id, 'cancel')}>Cancel</button>}
                  </td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
