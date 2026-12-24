'use client';
// Saves a finished crawl to a project's history (accounts only). The crawl is
// sent once per run id; saving again updates the same record.
import React, { useEffect, useState } from 'react';
import type { HistoricCrawl } from '@/lib/crawl/history';
import type { SiteScore } from '@/lib/crawl/scoringTypes';
import type { CrawlSnapshot } from '@/lib/crawl/engine';
import { api, useMe, signInHref, type ProjectInfo } from './api';
import { btn } from '../shell/Brand';

/** Gzip in the browser; the server stores it as it is. */
async function gzipJson(v: unknown): Promise<Blob> {
  const stream = new Blob([JSON.stringify(v)]).stream().pipeThrough(new CompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Response(stream).blob();
}

export function SaveToProject({ historic, snapshotOf, score, startUrl, coverage }: { historic: HistoricCrawl | null; snapshotOf?: () => CrawlSnapshot | null; score: SiteScore | null; startUrl: string; coverage: Record<string, unknown> | null }) {
  const me = useMe();
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null);
  const [pick, setPick] = useState('');
  const [state, setState] = useState<{ busy?: boolean; saved?: { project: string; id: string; report: string | null }; error?: string }>({});
  const host = (() => { try { return new URL(startUrl).hostname.toLowerCase(); } catch { return ''; } })();
  useEffect(() => {
    if (!me?.user) return;
    void api<{ projects: ProjectInfo[] }>('/api/projects').then((r) => {
      setProjects(r.projects);
      setPick((p) => p || r.projects.find((x) => x.domain === host)?.id || '');
    }).catch((e: Error) => setState({ error: e.message }));
  }, [me?.user, host]);
  if (!me?.accounts) return null;
  if (!me.user) return <p className="m-0 text-[15px]"><a href={signInHref('/')} className="underline text-ink">Sign in</a> to keep this crawl in a project's history on the server.</p>;
  if (!historic) return <p className="m-0 text-[15px] text-ink-muted">A finished public crawl can be saved to a project. Crawls with credentials are never saved.</p>;

  const save = async () => {
    setState({ busy: true });
    try {
      let projectId = pick;
      if (projectId === 'new') {
        const ws = me.workspaces?.find((w) => ['owner', 'admin', 'editor'].includes(w.role));
        if (!ws) throw new Error('You cannot create projects in any workspace.');
        const r = await api<{ project: ProjectInfo }>('/api/projects', { method: 'POST', json: { workspaceId: ws.id, startUrl } });
        projectId = r.project.id;
        setProjects((p) => [r.project, ...(p ?? [])]);
        setPick(projectId);
      }
      if (!projectId) throw new Error('Choose a project.');
      const r = await api<{ id: string }>(`/api/projects/${projectId}/crawls`, { method: 'POST', json: { historic, score, coverage, idempotencyKey: historic.id } });
      // The full crawl, so the report can be opened again from the project.
      let report: string | null = null;
      const snap = snapshotOf?.();
      if (snap && !snap.hadCredentials) {
        try {
          const body = await gzipJson(snap);
          const res = await fetch(`/api/crawls/${r.id}/snapshot`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/gzip' }, body });
          if (!res.ok) report = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`;
        } catch (e) { report = e instanceof Error ? e.message : 'upload failed'; }
      }
      setState({ saved: { project: projectId, id: r.id, report } });
    } catch (e) { setState({ error: e instanceof Error ? e.message : 'Saving failed' }); }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-[15px]">Save to
        <select value={pick} onChange={(e) => setPick(e.target.value)} className="min-h-[44px] px-2 border border-line-button rounded-lg bg-white max-w-[260px]">
          <option value="">Choose a project…</option>
          {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{p.domain !== p.name ? ` (${p.domain})` : ''}</option>)}
          <option value="new">New project for {host}</option>
        </select>
      </label>
      <button type="button" className={btn.secondary} disabled={state.busy || !pick} onClick={() => void save()}>{state.busy ? 'Saving…' : 'Save crawl'}</button>
      {state.saved && <span className="text-[15px]">Saved{state.saved.report ? ` (history only: the full report was not kept: ${state.saved.report})` : ' with its full report'}. <a className="underline text-ink" href={`/projects?project=${state.saved.project}`}>Open project history</a></span>}
      {state.error && <span className="text-[15px] text-bad" role="alert">{state.error}</span>}
    </div>
  );
}
