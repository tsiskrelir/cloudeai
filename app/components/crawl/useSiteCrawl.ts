'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CrawlEngine, DEFAULT_SETTINGS, type CrawlProgress, type CrawlSettings, type CrawlRecord, type CrawlSnapshot } from '@/lib/crawl/engine';
import { saveSnapshot, loadSnapshot, clearSnapshot } from './persist';
import { summariseCrawl, duplicateInput, type CrawlSummary } from '@/lib/crawl/summary';
import { siteHealthCsv } from '@/lib/crawl/scoring';
import { SCORING_METHOD } from '@/lib/crawl/scoringRules';
import { extractFromPage, JsSandbox, type ExtractionRule, type ExtractionValues } from '@/lib/crawl/extraction';
import { toGraphML } from '@/lib/crawl/graphml';
import { ENGINE_STATUS_LABEL } from '@/lib/crawl/engineStatus';
import { loadVisibility, visibilityCsv } from './SearchVisibility';
import type { ContentDuplicates } from '@/lib/crawl/duplicates';
import { runDuplicateAnalysis, type DupJob } from '@/lib/crawl/dupClient';
import { duplicateJson, duplicateRows } from '@/lib/crawl/dupExport';
import { toCsv } from '../utils';
import { loadCrawlSettings, saveCrawlSettings } from './CrawlSetup';
import { loadRules, saveRules } from './RuleEditor';
import type { CrawlExport } from './CrawlReport';
import { sampleUrls, type CwvSample, type RenderSample } from '@/lib/crawl/samples';
import { buildSitemaps, sitemapCandidates } from '@/lib/crawl/diagnostics';

const IDLE: CrawlProgress = { phase: 'starting', crawled: 0, queued: 0, errors: 0, resourcesChecked: 0, resourcesQueued: 0, current: [] };

function download(name: string, body: string, type: string) {
  const blob = new Blob([type.startsWith('text/csv') ? '\ufeff' + body : body], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
}

/** Runs a site crawl in the browser and keeps the analysis up to date. */
export function useSiteCrawl() {
  const [settings, setSettings] = useState<CrawlSettings>(DEFAULT_SETTINGS);
  const [rules, setRules] = useState<ExtractionRule[]>([]);
  const [progress, setProgress] = useState<CrawlProgress>(IDLE);
  const [version, setVersion] = useState(0);
  const [active, setActive] = useState(false);
  const engine = useRef<CrawlEngine | null>(null);
  const extraction = useRef(new Map<string, ExtractionValues>());
  const queue = useRef<{ url: string; html: string }[]>([]);
  const sandbox = useRef<JsSandbox | null>(null);
  const runningRules = useRef<ExtractionRule[]>([]);
  const extracting = useRef(false);
  const lastRender = useRef(0);
  // Duplicate content runs in a worker; the threshold filters its pairs.
  const [dup, setDup] = useState<ContentDuplicates | null>(null);
  const [dupBusy, setDupBusy] = useState(false);
  const [dupError, setDupError] = useState<string | null>(null);
  const [dupThreshold, setDupThreshold] = useState(0.85);
  const dupJob = useRef<DupJob | null>(null);
  const dupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The last crawl survives a reload (IndexedDB, without credentials).
  const [saved, setSaved] = useState<{ host: string; urls: number; at: string; hadCredentials: boolean } | null>(null);
  const lastSave = useRef(0);
  const restoredFrom = useRef<{ at: string; hadCredentials: boolean } | null>(null);
  const persist = useCallback((force = false) => {
    const e = engine.current;
    if (!e || !e.info) return;
    const now = Date.now();
    if (!force && now - lastSave.current < 5000) return;
    lastSave.current = now;
    void saveSnapshot(e.snapshot());
  }, []);
  useEffect(() => {
    void loadSnapshot().then((s) => {
      if (!s) return;
      let host = 'site';
      try { host = new URL(s.info?.start || s.settings.startUrl).host; } catch { /* keep */ }
      setSaved({ host, urls: s.records.length, at: s.savedAt, hadCredentials: s.hadCredentials });
    });
  }, []);

  useEffect(() => { setSettings(loadCrawlSettings()); setRules(loadRules()); }, []);
  useEffect(() => { saveRules(rules); }, [rules]);

  // Extraction runs one page at a time, next to the crawl.
  const pump = useCallback(async () => {
    if (extracting.current) return;
    extracting.current = true;
    try {
      while (queue.current.length) {
        const { url, html } = queue.current.shift()!;
        sandbox.current ??= new JsSandbox();
        try {
          extraction.current.set(url, await extractFromPage(runningRules.current, html, url, sandbox.current));
        } catch (e) {
          extraction.current.set(url, Object.fromEntries(runningRules.current.map((r) => [r.id, [`Error: ${e instanceof Error ? e.message : 'failed'}`]])));
        }
      }
    } finally {
      extracting.current = false;
      setVersion((v) => v + 1);
    }
  }, []);

  // A restored crawl has no credentials: take the ones entered in the settings since.
  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  const withCredentials = useCallback((e: CrawlEngine) => {
    const f = settingsRef.current.fetch;
    if (restoredFrom.current && f.authorised && f.auth) e.setCredentials(f);
  }, []);
  const onProgress = useCallback((p: CrawlProgress) => {
    setProgress(p);
    // Re-render the report at most every 1.5 s while crawling, and save the crawl every 5 s.
    const now = Date.now();
    const end = ['done', 'stopped', 'error'].includes(p.phase);
    if (now - lastRender.current > 1500 || end) { lastRender.current = now; setVersion((v) => v + 1); }
    persist(end);
  }, [persist]);

  /** Shows the saved crawl again; it can continue with Resume (credentials must be entered again). */
  const restore = useCallback(async (from?: CrawlSnapshot) => {
    const s = from ?? await loadSnapshot();
    if (!s) { setSaved(null); return; }
    engine.current?.stop();
    const e = CrawlEngine.restore(s, { onProgress });
    restoredFrom.current = { at: s.savedAt, hadCredentials: s.hadCredentials };
    engine.current = e;
    extraction.current = new Map();
    runningRules.current = [];
    dupJob.current?.cancel();
    setDup(null);
    setProgress(e.progress);
    setActive(true);
    setVersion((v) => v + 1);
  }, [onProgress]);
  const discardSaved = useCallback(() => { void clearSnapshot(); setSaved(null); }, []);
  const retryFailed = useCallback(() => { const e = engine.current; if (!e) return; withCredentials(e); void e.retryFailed(); }, [withCredentials]);

  const start = useCallback(() => {
    engine.current?.stop();
    saveCrawlSettings(settings);
    extraction.current = new Map();
    queue.current = [];
    runningRules.current = rules.filter((r) => r.expr.trim());
    const withRules = runningRules.current.length > 0;
    const startUrl = settings.mode === 'list' && settings.urlList[0] ? settings.startUrl || new URL(settings.urlList[0]).origin + '/' : settings.startUrl.trim();
    const e = new CrawlEngine({ ...settings, startUrl, fetch: { ...settings.fetch, includeHtml: withRules } }, {
      onProgress,
      onPage: withRules ? (rec: CrawlRecord) => { if (rec.html) { queue.current.push({ url: rec.key, html: rec.html }); void pump(); } } : undefined,
    });
    engine.current = e;
    restoredFrom.current = null;
    dupJob.current?.cancel();
    setDup(null);
    setActive(true);
    setProgress({ ...IDLE });
    void e.run();
  }, [settings, rules, pump, onProgress]);

  const stop = useCallback(() => engine.current?.stop(), []);
  const resume = useCallback(() => { const e = engine.current; if (!e) return; withCredentials(e); void e.resume(); }, [withCredentials]);

  const derived = useMemo(() => {
    const e = engine.current;
    if (!e) return { records: [], analysis: null, findings: [], hreflang: null, resources: [], coverage: null, score: null } as CrawlSummary;
    return summariseCrawl(e, { dup: dup ? { result: dup, threshold: dupThreshold } : null, restored: restoredFrom.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, dup, dupThreshold]);

  // Re-run the duplicate analysis as pages come in (at most every 4 s), and once more at the end.
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const finished = !['starting', 'crawling'].includes(e.progress.phase);
    if (dupTimer.current) clearTimeout(dupTimer.current);
    dupTimer.current = setTimeout(() => {
      const pages = duplicateInput(e);
      if (pages.length < 2) return;
      dupJob.current?.cancel();
      const job = runDuplicateAnalysis(pages);
      dupJob.current = job;
      setDupBusy(true);
      job.promise.then((r) => { if (dupJob.current === job) { setDup(r); setDupError(null); setDupBusy(false); } })
        .catch((err: Error) => { if (dupJob.current === job && err.message !== 'cancelled') { setDupError(err.message); setDupBusy(false); } });
    }, finished ? 50 : 4000);
    return () => { if (dupTimer.current) clearTimeout(dupTimer.current); };
  }, [version]);

  // Sampled checks: Core Web Vitals and rendering for up to 10 pages, one request per page.
  const [measuring, setMeasuring] = useState<{ kind: 'cwv' | 'render'; done: number; total: number } | null>(null);
  const [measureError, setMeasureError] = useState<string | null>(null);
  const cancelMeasure = useRef(false);
  const measure = useCallback(async (kind: 'cwv' | 'render') => {
    const e = engine.current;
    if (!e || !derived.analysis || measuring) return;
    const urls = sampleUrls(derived.analysis.rows, e.records, e.info?.start ? e.key(e.info.start) : null);
    if (!urls.length) { setMeasureError('No indexable HTML page to measure.'); return; }
    cancelMeasure.current = false;
    setMeasureError(null);
    setMeasuring({ kind, done: 0, total: urls.length });
    const fetchedAt = () => new Date().toISOString();
    for (let i = 0; i < urls.length && !cancelMeasure.current; i++) {
      const url = urls[i];
      let entry: CwvSample | RenderSample;
      try {
        const res = await fetch('/api/crawl/sample', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, url }) });
        const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        if (res.status === 429 || res.status === 503) { setMeasureError(data.error || 'The server is busy; try again later.'); break; }
        entry = res.ok ? data : kind === 'cwv' ? { url, fetchedAt: fetchedAt(), state: 'error', error: data.error || `HTTP ${res.status}`, field: null, lab: null } : { url, fetchedAt: fetchedAt(), error: data.error || `HTTP ${res.status}`, rawVsRendered: [], parity: null, mobile: null, axe: null, jsErrors: 0 };
      } catch (err) {
        entry = kind === 'cwv' ? { url, fetchedAt: fetchedAt(), state: 'error', error: err instanceof Error ? err.message : 'failed', field: null, lab: null } : { url, fetchedAt: fetchedAt(), error: err instanceof Error ? err.message : 'failed', rawVsRendered: [], parity: null, mobile: null, axe: null, jsErrors: 0 };
      }
      const list = (e.measurements[kind] as (CwvSample | RenderSample)[]).filter((x) => x.url !== url);
      (e.measurements as unknown as Record<string, unknown[]>)[kind] = [...list, entry];
      setMeasuring({ kind, done: i + 1, total: urls.length });
      setVersion((v) => v + 1);
    }
    setMeasuring(null);
    persist(true);
  }, [derived, measuring, persist]);
  const stopMeasure = useCallback(() => { cancelMeasure.current = true; }, []);

  // llms.txt and the answers to AI and search crawler user agents, for the start page.
  const [aiChecking, setAiChecking] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const checkAiAccess = useCallback(async () => {
    const e = engine.current;
    const url = e?.info?.start || e?.settings.startUrl;
    if (!e || !url || aiChecking) return;
    setAiChecking(true); setAiError(null);
    try {
      const res = await fetch('/api/crawl/ai-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) setAiError(data.error || `HTTP ${res.status}`);
      else { e.measurements.aiAccess = [...(e.measurements.aiAccess ?? []), data].slice(-5); setVersion((v) => v + 1); persist(true); }
    } catch (err) { setAiError(err instanceof Error ? err.message : 'Check failed'); }
    setAiChecking(false);
  }, [aiChecking, persist]);

  // Read the engine at call time; stable identities keep the link list memoised.
  const keyOf = useCallback((u: string) => engine.current?.key(u) ?? null, []);
  /** The crawl as plain data (no credentials), to keep its report with a project. */
  const snapshotOf = useCallback((): CrawlSnapshot | null => engine.current?.snapshot() ?? null, []);
  const isInternal = useCallback((u: string) => engine.current?.scope.isInternal(u) ?? false, []);

  const exportAs = useCallback((what: CrawlExport) => {
    const e = engine.current;
    if (!e) return;
    const host = (() => { try { return new URL(e.info?.start || e.settings.startUrl).hostname; } catch { return 'site'; } })();
    const day = new Date().toISOString().slice(0, 10);
    const name = (part: string, ext: string) => `crawl-${host}-${part}-${day}.${ext}`;
    const rows = derived.analysis?.rows ?? [];
    if (what === 'urls') {
      download(name('urls', 'csv'), toCsv([
        ['URL', 'Status', 'Indexable', 'Reason', 'Google: technical status', 'Google: why', 'Bing: technical status', 'Bing: why', 'Soft 404 signal', 'Conflicting signals', 'Title', 'Meta description', 'H1', 'Canonical', 'Redirects to', 'Click depth', 'Inlinks', 'Unique linking pages', 'Follow inlinks', 'Nofollow inlinks', 'Outlinks', 'External outlinks', 'Link score', 'Top anchors', 'In sitemap', 'Orphan', 'Words', 'Response ms'],
        ...rows.map((r) => { const rec = e.records.get(r.url); return [r.url, r.statusLabel, r.indexable ? 'yes' : 'no', r.reason ?? '', ENGINE_STATUS_LABEL[r.engines.google?.status ?? 'not-tested'], r.engines.google?.reason ?? '', ENGINE_STATUS_LABEL[r.engines.bing?.status ?? 'not-tested'], r.engines.bing?.reason ?? '', r.soft404 ?? '', r.conflicts.join(' | '), rec?.title ?? '', rec?.metaDescription ?? '', rec?.h1[0] ?? '', r.canonical ?? '', r.redirectTo ?? '', r.depth === null ? '' : String(r.depth), String(r.inlinks), String(r.uniqueInlinks), String(r.followInlinks), String(r.nofollowInlinks), String(r.outlinks), String(r.externalOutlinks), String(r.linkScore), r.anchors.map((a) => `${a.text} (${a.count})`).join(' | '), r.inSitemap ? 'yes' : 'no', r.orphan ? 'yes' : 'no', String(r.wordCount), String(r.responseMs)]; }),
      ]), 'text/csv;charset=utf-8');
    } else if (what === 'links') {
      const rowOf = new Map(rows.map((r) => [r.url, r]));
      const out = [['From', 'To', 'Anchor text', 'rel', 'Follow', 'Position', 'Internal', 'Target status', 'Target indexable']];
      for (const rec of e.records.values()) for (const l of rec.links) {
        const internal = e.scope.isInternal(l.url);
        const t = internal ? rowOf.get(e.key(l.url) ?? '') : undefined;
        out.push([rec.key, l.url, l.anchor, l.rel, l.follow ? 'yes' : 'no', l.position, internal ? 'yes' : 'no', t?.statusLabel ?? '', t ? (t.indexable ? 'yes' : 'no') : '']);
      }
      download(name('links', 'csv'), toCsv(out), 'text/csv;charset=utf-8');
    } else if (what === 'duplicates' || what === 'duplicates-json') {
      if (!dup) return;
      if (what === 'duplicates') download(name('duplicate-content', 'csv'), toCsv(duplicateRows(dup, rows, dupThreshold)), 'text/csv;charset=utf-8');
      else download(name('duplicate-content', 'json'), JSON.stringify(duplicateJson(dup, rows, dupThreshold, { complete: e.complete, crawled: e.records.size }), null, 2), 'application/json');
    } else if (what === 'visibility') {
      download(name('search-visibility', 'csv'), visibilityCsv(loadVisibility(new URL(e.info?.start || e.settings.startUrl).host)), 'text/csv;charset=utf-8');
    } else if (what === 'graphml') {
      download(name('link-graph', 'graphml'), toGraphML(e.records.values(), rows, (u) => e.key(u), e.scope.isInternal), 'application/graphml+xml');
    } else if (what === 'hreflang') {
      if (!derived.hreflang) return;
      download(name('hreflang', 'csv'), toCsv([['Type', 'Source URL', 'Language', 'Target URL', 'Status / Evidence'], ...derived.hreflang.annotations.map(a => ['Declaration (' + a.source + ')', a.page, a.lang, a.target, '']), ...derived.hreflang.problems.map(p => [p.code, p.page, p.lang, p.target, p.severity + ': ' + p.detail])]), 'text/csv;charset=utf-8');
    } else if (what === 'sitemap') {
      // Verified indexable pages only, no <lastmod>; one file up to 50,000 URLs (an index for more).
      const { files } = buildSitemaps(sitemapCandidates(rows, [...e.records.values()]), (() => { try { return new URL(e.info?.start || e.settings.startUrl).origin; } catch { return null; } })());
      for (const f of files) download(files.length > 1 ? f.name : name('sitemap', 'xml'), f.xml, 'application/xml');
    } else if (what === 'health') {
      const sc = derived.score;
      if (!sc) return;
      download(name('site-health', 'csv'), toCsv(siteHealthCsv(sc)), 'text/csv;charset=utf-8');
    } else if (what === 'findings') {
      // Every row of every finding; the finding's own column names are in "Columns".
      const width = Math.max(1, ...derived.findings.map((f) => f.columns.length));
      const out = [['Severity', 'Finding ID', 'Issue', 'Count', 'Fix', 'Columns', ...Array.from({ length: width }, (_, i) => `Column ${i + 1}`)]];
      for (const f of derived.findings) for (const r of f.rows) out.push([f.severity, f.id, f.title, String(f.count), f.fix, f.columns.join(' | '), ...r.map((v) => v.replace(/\n/g, ' | '))]);
      download(name('issues', 'csv'), toCsv(out), 'text/csv;charset=utf-8');
    } else if (what === 'extraction') {
      const rs = runningRules.current;
      download(name('extraction', 'csv'), toCsv([['URL', ...rs.map((r) => r.name)], ...[...extraction.current.entries()].map(([u, v]) => [u, ...rs.map((r) => (v[r.id] || []).join(' | '))])]), 'text/csv;charset=utf-8');
    } else if (what === 'resources') {
      download(name('files', 'csv'), toCsv([['File', 'Type', 'Content type', 'Status', 'Bytes', 'Redirects', 'Final URL', 'Used on (pages)', 'Used on'], ...[...e.resources.values()].map((r) => [r.url, r.kind, r.contentType, r.status ? String(r.status) : r.error || '', r.bytes === null ? '' : String(r.bytes), String(r.redirects), r.finalUrl, String(r.usedOn ?? r.from.length), r.from.join(' | ') + ((r.usedOn ?? 0) > r.from.length ? ` | (first ${r.from.length} of ${r.usedOn} listed)` : '')])]), 'text/csv;charset=utf-8');
    } else {
      const { fetch: f, ...rest } = e.settings;
      download(name('crawl', 'json'), JSON.stringify({
        settings: { ...rest, fetch: { ...f, auth: f.auth ? { host: f.auth.host, kind: f.auth.kind } : undefined } },
        robots: e.info?.robots, sitemap: e.info?.sitemap ? { files: e.info.sitemap.files, urls: e.info.sitemap.urls.length } : null,
        siteHealth: derived.score ? { ...derived.score, method: SCORING_METHOD } : null,
        urls: rows, findings: derived.findings, hreflang: derived.hreflang, duplicates: derived.analysis?.duplicates, internal: derived.analysis?.internal,
        searchVisibility: (() => { try { return loadVisibility(new URL(e.info?.start || e.settings.startUrl).host); } catch { return []; } })(),
        duplicateContent: dup ? duplicateJson(dup, rows, dupThreshold, { complete: e.complete, crawled: e.records.size }) : null,
        indexability: derived.analysis?.indexability, linkGraph: derived.analysis?.graph, anchors: derived.analysis?.anchors, missingPageTest: derived.analysis?.indexability.missingPages ?? null,
        extraction: Object.fromEntries(extraction.current), rules: runningRules.current, resources: [...e.resources.values()],
        content: derived.content ?? null,
      }, null, 2), 'application/json');
    }
  }, [derived, dup, dupThreshold]);

  return {
    settings, setSettings, rules, setRules, progress, active, setActive, start, stop, resume, exportAs,
    keyOf, isInternal, snapshotOf,
    dup, dupBusy, dupError, dupThreshold, setDupThreshold,
    saved, restore, discardSaved, retryFailed,
    measure, stopMeasure, measuring, measureError,
    checkAiAccess, aiChecking, aiError,
    engine: engine.current, extraction: extraction.current, runningRules: runningRules.current,
    ...derived,
  };
}
