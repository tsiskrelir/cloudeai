'use client';

import { AccountMenu } from './components/account/AccountMenu';
import { APP_VERSION } from '@/lib/audit/version';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { PageSpeedSection } from './components/PageSpeedSection';
import { RenderedSection } from './components/RenderedSection';
import { effectiveChecks, effectiveScore, effectiveSummary, auditCoverage, auditMetrics } from '@/lib/audit/attachments';
import { effectiveIssues } from '@/lib/audit/renderIssues';
import { buildReportModel } from '@/lib/report/model';
import { reportToHtml } from '@/lib/report/html';
import { toCsv, parseUrlList, hostOf, readJson, apiError, reportFilename } from './components/utils';
import { loadHistory, saveHistory, clearHistory, mergeHistory } from './components/historyStore';

// Types & constants
import type { AuditResult } from './components/types';
import { COLORS, ALL_SECTIONS, getScoreColor } from './components/constants';

// Components
import { AuditForm, type InputMode } from './components/AuditForm';
import { AuditHistory } from './components/AuditHistory';
import { ComparisonView } from './components/ComparisonView';
import { PassedChecks } from './components/PassedChecks';
import { SitemapSection } from './components/SitemapSection';
import { CssSection } from './components/TechSocial';
import { ContentSection } from './components/ContentSection';
import { TechnicalSection } from './components/TechnicalSection';
import { LinkStatusSection } from './components/LinkStatusSection';
import { LinksSection } from './components/LinksSection';
import { ImagesSection } from './components/ImagesSection';
import { BrandMark, BrandWord, btn } from './components/shell/Brand';
import { ReportHeader, ReportNav, OverviewHero, FixFirst, AreasPanel, ReportCta, VersionLine, auditNav, type ExportFormat } from './components/shell/Report';
import { CrawlSetup } from './components/crawl/CrawlSetup';
import { CrawlReport } from './components/crawl/CrawlReport';
import { useSiteCrawl } from './components/crawl/useSiteCrawl';
import {
  DomSection,
  AccessibilitySection,
  MobileSection,
  PerformanceSection,
  LoadedFilesSection,
  SecuritySection,
  InternationalSection,
  SearchIndexSection,
  SchemaSection,
  GeoSection,
  SocialSection,
  PlatformSection,
  AiContentSection,
  TrustSection,
} from './components/MiscSections';

export default function SEOChecker() {
  const [url, setUrl] = useState('');
  const [htmlInput, setHtmlInput] = useState('');
  // Site profile for recommendations; empty: detected from the page.
  const [siteProfile, setSiteProfile] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('url');
  const crawl = useSiteCrawl();
  const [showCrawl, setShowCrawl] = useState(false);
  const [activeSection, setActiveSection] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<AuditResult | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [isDragging, setIsDragging] = useState(false);

  // Multi-URL analysis state
  const [multiResults, setMultiResults] = useState<AuditResult[]>([]);
  const [currentUrlIndex, setCurrentUrlIndex] = useState(0);
  const [totalUrls, setTotalUrls] = useState(0);
  const [auditHistory, setAuditHistory] = useState<AuditResult[]>([]);
  const historyLoaded = useRef(false);

  // Ignore list — global, by issue ID
  const [ignoredIssues, setIgnoredIssues] = useState<string[]>([]);

  // Comparison
  const [compareItems, setCompareItems] = useState<AuditResult[]>([]);

  // PDF generation loading state
  const [pdfLoading, setPdfLoading] = useState(false);

  // Sitemap crawler state
  const [sitemapUrl, setSitemapUrl] = useState('');
  const [sitemapLoading, setSitemapLoading] = useState(false);
  const [sitemapStatus, setSitemapStatus] = useState('');
  const [foundSitemapUrls, setFoundSitemapUrls] = useState<string[]>([]);
  /** Outcome per sitemap URL scanned in this session: score, or the error. */
  const sitemapAudits = useRef(new Map<string, AuditResult>());
  const [sitemapScan, setSitemapScan] = useState<Record<string, { score?: number; error?: string; scanning?: boolean }>>({});

  const toggleAllSections = (expandAll: boolean) => {
    setExpanded(ALL_SECTIONS.reduce((acc, sectionId) => ({ ...acc, [sectionId]: expandAll }), {}));
  };

  /**
   * Audit the given URLs one by one. Takes the list as an argument: the sitemap
   * button calls it right after setUrl(), before React has re-rendered.
   */
  const auditUrls = async (urls: string[], opts: { append?: boolean; onEach?: (url: string, outcome: { score?: number; error?: string }, audit?: AuditResult) => void } = {}) => {
    setError('');
    if (!opts.append) {
      setResults(null);
      setMultiResults([]);
    }
    setLoading(true);

    try {
      if (urls.length === 0) {
        throw new Error('Please enter at least one valid URL. URL must start with http:// or https://');
      }

      setTotalUrls(urls.length);
      const successfulResults: AuditResult[] = [];
      const failedUrls: string[] = [];

      for (let i = 0; i < urls.length; i++) {
        setCurrentUrlIndex(i + 1);
        try {
          let res: Response | null = null;
          // Long batches hit the per-minute limit: wait as the server asks, then go on.
          for (let attempt = 0; attempt < 3; attempt++) {
            res = await fetch('/api/audit', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: urls[i], ...(siteProfile ? { profile: siteProfile } : {}) })
            });
            if (res.status !== 429) break;
            const wait = Math.min(Number(res.headers.get('Retry-After')) || 30, 60);
            await new Promise((r) => setTimeout(r, wait * 1000));
          }

          const data = await readJson(res!);
          if (res!.ok && data) {
            const audit = data as unknown as AuditResult;
            successfulResults.push(audit);
            opts.onEach?.(urls[i], { score: audit.score }, audit);
            if (opts.append) {
              setMultiResults((prev) => [...prev.filter((r) => r.url !== audit.url), audit]);
              setResults((cur) => cur ?? audit);
            }
          } else {
            const apiMessage = apiError(data);
            failedUrls.push(`${urls[i]} — HTTP ${res!.status} ${res!.statusText}. ${apiMessage}`);
            opts.onEach?.(urls[i], { error: `HTTP ${res!.status}. ${apiMessage}` });
          }
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Unknown network error';
          failedUrls.push(`${urls[i]} — Request failed. ${reason}`);
          opts.onEach?.(urls[i], { error: reason });
        }
      }

      if (successfulResults.length === 0) {
        const fullReason = failedUrls.length > 0
          ? `Failed to analyze all URLs:\n${failedUrls.join('\n')}`
          : 'Failed to analyze any URLs for an unknown reason.';
        throw new Error(fullReason);
      }

      if (!opts.append) {
        setMultiResults(successfulResults);
        setResults(successfulResults[0]);
      }
      setExpanded(ALL_SECTIONS.reduce((acc, s) => ({ ...acc, [s]: true }), {}));
      saveToHistory(successfulResults);

      if (failedUrls.length > 0) {
        setError(`Some URLs could not be analyzed:\n${failedUrls.join('\n')}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'An unknown error occurred while running the audit.');
    } finally {
      setLoading(false);
      setCurrentUrlIndex(0);
      setTotalUrls(0);
    }
  };

  const auditPastedHtml = async () => {
    setError('');
    setResults(null);
    setMultiResults([]);
    setLoading(true);

    try {
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: htmlInput, url, ...(siteProfile ? { profile: siteProfile } : {}) })
      });

      const data = await readJson(res);
      if (!res.ok) {
        const apiMessage = apiError(data);
        throw new Error(`Audit failed. HTTP ${res.status} ${res.statusText}. ${apiMessage}`);
      }

      if (!data) {
        throw new Error(`Audit failed. HTTP ${res.status} ${res.statusText}. Empty response body.`);
      }

      const result = data as unknown as AuditResult;
      setResults(result);
      setMultiResults([result]);
      setExpanded(ALL_SECTIONS.reduce((acc, s) => ({ ...acc, [s]: true }), {}));
      saveToHistory([result]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'An unknown error occurred while running the audit.');
    } finally {
      setLoading(false);
      setCurrentUrlIndex(0);
      setTotalUrls(0);
    }
  };

  const handleAnalyze = () => {
    if (inputMode === 'html') return auditPastedHtml();
    return auditUrls(parseUrlList(url));
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && (file.type === 'text/html' || file.name.endsWith('.html'))) {
      const reader = new FileReader();
      reader.onload = (ev) => { setHtmlInput(ev.target?.result as string); setInputMode('html'); };
      reader.readAsText(file);
    }
  }, []);

  const exportData = (format: 'json' | 'csv' | 'html') => {
    if (!results) return;
    if (format === 'json') {
      const blob = new Blob([JSON.stringify({ ...results, reportMetrics: auditMetrics(results) }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = reportFilename(results, 'json'); a.click();
    } else if (format === 'csv') {
      const rows = [['Category', 'Issue', 'Severity', 'Location', 'Fix', 'Verification status', 'Audit URL', 'Version', 'Effective score', 'Verification coverage %']];
      effectiveIssues(results).forEach(i => rows.push([i.category, i.issue, i.severity, i.location, i.fix, i.status || 'failed', results.url, results.version || 'legacy', String(effectiveScore(results)), String(auditCoverage(results).percent ?? '')]));
      effectiveChecks(results).filter(c => !c.id.startsWith('finding-')).forEach(c => rows.push(['Verification', c.label, '', '', c.evidence, c.status, results.url, results.version || 'legacy', String(effectiveScore(results)), String(auditCoverage(results).percent ?? '')]));
      const csv = toCsv(rows);
      const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = reportFilename(results, 'csv'); a.click();
    } else {
      // Built from the audit data, not from the page on screen, so it is complete
      // whichever sections are open, and holds no app styles or scripts.
      const html = reportToHtml(buildReportModel(results));
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = reportFilename(results, 'html'); a.click();
    }
  };

  const saveToHistory = (items: AuditResult[]) => {
    if (!items.length) return;
    setAuditHistory((prev) => {
      const merged = mergeHistory(items, prev);
      // Until the stored history has loaded, writing would overwrite it.
      if (historyLoaded.current) void saveHistory(merged);
      return merged;
    });
  };

  /**
   * Adds data that arrives after the audit (PageSpeed, rendering) to the shown
   * result, the batch list and the saved history entry.
   */
  /** Adds data to the audit it was made for (same URL and timestamp), never to whichever report is open now. */
  const attachToResult = (target: AuditResult, patch: Partial<AuditResult> | ((r: AuditResult) => Partial<AuditResult>)) => {
    const same = (r: AuditResult) => r.url === target.url && r.timestamp === target.timestamp;
    const apply = (r: AuditResult) => (same(r) ? { ...r, ...(typeof patch === 'function' ? patch(r) : patch) } : r);
    setResults((r) => (r ? apply(r) : r));
    setMultiResults((list) => list.map(apply));
    setAuditHistory((prev) => {
      const next = prev.map(apply);
      if (historyLoaded.current) void saveHistory(next);
      return next;
    });
  };

  const loadHistoryEntry = (entry: AuditResult) => {
    setResults(entry);
    setMultiResults([entry]);
    toggleAllSections(true);
    setError('');
  };

  const handleClearHistory = () => {
    setAuditHistory([]);
    void clearHistory();
  };

  // Ignore list: entries are "host|issue-id", so ignoring an issue on one site
  // leaves it visible on others. Entries saved before this (a bare ID) stay global.
  const currentHost = results ? hostOf(results.url) : '';
  const ignoredForCurrent = ignoredIssues.flatMap((entry) => {
    const sep = entry.indexOf('|');
    if (sep < 0) return [entry];
    return entry.slice(0, sep) === currentHost ? [entry.slice(sep + 1)] : [];
  });
  const toggleIgnoreIssue = (issueId: string) => {
    setIgnoredIssues(prev => {
      const key = `${currentHost}|${issueId}`;
      const next = prev.includes(key) || prev.includes(issueId)
        ? prev.filter(e => e !== key && e !== issueId)
        : [...prev, key];
      try { localStorage.setItem('seo-audit-ignored', JSON.stringify(next)); } catch { /* quota */ }
      return next;
    });
  };

  // Comparison
  const toggleCompare = (entry: AuditResult) => {
    setCompareItems(prev => {
      const exists = prev.find(c => c.url === entry.url && c.timestamp === entry.timestamp);
      if (exists) return prev.filter(c => c !== exists);
      if (prev.length >= 2) return [prev[1], entry]; // replace oldest
      return [...prev, entry];
    });
  };

  // PDF export (lazy-loads @react-pdf/renderer to avoid SSR issues)
  const exportPdf = async (result: AuditResult) => {
    setPdfLoading(true);
    try {
      const [{ pdf }, { PdfReport, registerPdfFonts }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('./components/PdfReport'),
      ]);
      registerPdfFonts(window.location.origin);
      const blob = await pdf(PdfReport({ result }) as Parameters<typeof pdf>[0]).toBlob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = reportFilename(result, 'pdf');
      a.click();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF generation failed');
    } finally {
      setPdfLoading(false);
    }
  };

  // Bulk CSV — one row per history entry
  const exportBulkCsv = () => {
    if (auditHistory.length === 0) return;
    const header = ['URL', 'Score', 'Date', 'Critical', 'High', 'Medium', 'Low', 'Total Checks', 'Passed'];
    const rows = auditHistory.map(e => [
      e.url,
      String(effectiveScore(e)),
      new Date(e.timestamp).toLocaleString(),
      String(effectiveSummary(e).criticalIssues),
      String(effectiveSummary(e).highIssues),
      String(effectiveSummary(e).mediumIssues),
      String(effectiveSummary(e).lowIssues),
      String(effectiveSummary(e).totalChecks),
      String(effectiveSummary(e).passedChecks),
    ]);
    const csv = toCsv([header, ...rows]);
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `seo-audit-history-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

  // Sitemap crawler
  const SITEMAP_BATCH = 50;
  const handleSitemapFetch = async () => {
    if (!sitemapUrl) return;
    setSitemapLoading(true);
    setSitemapStatus('');
    setFoundSitemapUrls([]);
    setSitemapScan({});
    sitemapAudits.current.clear();
    try {
      const res = await fetch('/api/sitemap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: sitemapUrl }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.urls) {
        setSitemapStatus(`Error: ${data?.error || 'Failed to fetch sitemap'}`);
        return;
      }
      setFoundSitemapUrls(data.urls);
      setSitemapStatus(
        data.truncated
          ? `Found ${data.total} URLs; listing the first ${data.urls.length}. Scan them 50 at a time.`
          : `Found ${data.urls.length} URL${data.urls.length !== 1 ? 's' : ''}. Scan them 50 at a time.`
      );
    } catch (e) {
      setSitemapStatus(`Error: ${e instanceof Error ? e.message : 'Unknown error'}`);
    } finally {
      setSitemapLoading(false);
    }
  };

  /** Audit sitemap URLs [start, start + count): results add up across batches. */
  const handleSitemapScan = (start: number, count = SITEMAP_BATCH) => {
    const batch = parseUrlList(foundSitemapUrls.slice(start, start + count).join('\n'));
    if (batch.length === 0) return;
    setSitemapScan((prev) => ({ ...prev, ...Object.fromEntries(batch.map((u) => [u, { scanning: true }])) }));
    void auditUrls(batch, {
      append: true,
      onEach: (u, outcome, audit) => {
        if (audit) sitemapAudits.current.set(u, audit);
        setSitemapScan((prev) => ({ ...prev, [u]: outcome }));
      },
    }).finally(() => setSitemapScan((prev) => Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, v.scanning ? { error: 'Not scanned' } : v]))));
  };

  const showSitemapResult = (pageUrl: string) => {
    const hit = sitemapAudits.current.get(pageUrl) || multiResults.find((r) => r.url === pageUrl);
    if (hit) setResults(hit);
  };

  const createShareLink = async (audit: AuditResult) => {
    const res = await fetch('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audit })
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.id) {
      const details = data?.details || data?.error || 'Unknown error while creating share link';
      throw new Error(`Could not create share link: ${details}`);
    }

    return `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(data.id)}`;
  };

  const copyShareLink = async (audit: AuditResult) => {
    try {
      const link = await createShareLink(audit);
      await navigator.clipboard.writeText(link);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not copy share link.');
    }
  };

  useEffect(() => {
    // Entries added while this loads (a shared audit) come first.
    loadHistory().then((stored) => {
      historyLoaded.current = true;
      setAuditHistory((prev) => {
        if (!prev.length) return stored;
        const merged = mergeHistory(prev, stored);
        void saveHistory(merged);
        return merged;
      });
    });
    try {
      const raw = localStorage.getItem('seo-audit-ignored');
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) setIgnoredIssues(parsed);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    const loadSharedAudit = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const shareId = params.get('share');
        // "Open report" of a background crawl saved in a project.
        const report = params.get('report');
        if (report && /^[0-9a-f-]{36}$/i.test(report)) {
          window.history.replaceState(null, '', '/');
          const res = await fetch(`/api/crawls/${report}/snapshot`, { credentials: 'same-origin' });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.snapshot) { setError(data?.error || 'Could not open the saved crawl.'); return; }
          await crawl.restore(data.snapshot);
          setShowCrawl(true);
          // Links from a project's navigation open one section of the report.
          const section = params.get('section');
          if (section && /^[a-z0-9-]{1,80}$/.test(section)) {
            const until = Date.now() + 10_000;
            // Sections above the target can finish rendering after the first scroll and push it down:
            // re-align for a few seconds, unless the reader has started scrolling.
            let userMoved = false;
            const stop = () => { userMoved = true; };
            for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown'] as const) window.addEventListener(ev, stop, { once: true, passive: true });
            const align = (left: number) => {
              const el = document.getElementById(section);
              if (!el || userMoved) return;
              if (Math.abs(el.getBoundingClientRect().top) > 48) el.scrollIntoView({ block: 'start' });
              if (left > 0) setTimeout(() => align(left - 1), 400);
            };
            const go = () => { const el = document.getElementById(section); if (el) { el.scrollIntoView({ block: 'start' }); setTimeout(() => align(8), 400); } else if (Date.now() < until) setTimeout(go, 200); };
            setTimeout(go, 300);
          }
          return;
        }
        // "New crawl" from a project: open the crawl form with its start URL.
        const crawlStart = params.get('crawl');
        if (crawlStart && /^https?:\/\//i.test(crawlStart)) {
          crawl.setSettings((st) => ({ ...st, startUrl: crawlStart.slice(0, 2000) }));
          setInputMode('crawl');
          window.history.replaceState(null, '', '/');
        }

        if (shareId) {
          const res = await fetch(`/api/share?id=${encodeURIComponent(shareId)}`);
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.audit) {
            const details = data?.details || data?.error || 'Unknown error while loading shared audit';
            setError(`Could not load shared audit: ${details}`);
            return;
          }
          const parsed = data.audit as AuditResult;
          if (parsed && parsed.url && typeof parsed.score === 'number') {
            setResults(parsed);
            setMultiResults([parsed]);
            toggleAllSections(true);
            saveToHistory([parsed]);
            setError('');
          }
          return;
        }

      } catch {
        // Ignore invalid shared payloads
      }
    };

    loadSharedAudit();
  }, []);

  const view: 'start' | 'report' | 'crawl' = crawl.active && showCrawl ? 'crawl' : results ? 'report' : 'start';
  const goHome = () => { setResults(null); setMultiResults([]); setShowCrawl(false); setError(''); window.scrollTo({ top: 0 }); };
  const pickSection = (id: string) => {
    setActiveSection(id);
    if (id.startsWith('sec-')) setExpanded((s) => ({ ...s, [id.slice(4)]: true }));
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const auditFromCrawl = (pageUrl: string) => { setShowCrawl(false); void auditUrls([pageUrl]); };

  if (view === 'crawl') {
    return (
      <CrawlReport
        settings={crawl.engine?.settings ?? crawl.settings}
        info={crawl.engine?.info ?? null}
        records={crawl.engine?.records ?? new Map()}
        rows={crawl.analysis?.rows ?? []}
        analysis={crawl.analysis}
        findings={crawl.findings}
        resources={crawl.resources}
        extraction={crawl.extraction}
        rules={crawl.runningRules}
        progress={crawl.progress}
        onStop={crawl.stop}
        onResume={crawl.resume}
        onHome={goHome}
        onExport={crawl.exportAs}
        onAudit={auditFromCrawl}
        keyOf={crawl.keyOf}
        isInternal={crawl.isInternal}
        dup={crawl.dup}
        coverage={crawl.coverage}
        onRetryFailed={crawl.retryFailed}
        dupBusy={crawl.dupBusy}
        dupError={crawl.dupError}
        dupThreshold={crawl.dupThreshold}
        onDupThreshold={crawl.setDupThreshold}
        complete={!!crawl.engine?.complete}
        hreflang={crawl.hreflang}
        runId={crawl.engine?.runId ?? ""}
        score={crawl.score}
        measurements={crawl.engine?.measurements}
        measuring={crawl.measuring}
        measureError={crawl.measureError}
        onMeasure={(k) => void crawl.measure(k)}
        onStopMeasure={crawl.stopMeasure}
        content={crawl.content}
        onCheckAi={() => void crawl.checkAiAccess()}
        snapshotOf={crawl.snapshotOf}
        aiChecking={crawl.aiChecking}
        aiError={crawl.aiError}
      />
    );
  }

  const form = (
    <AuditForm
      url={url} setUrl={setUrl}
      htmlInput={htmlInput} setHtmlInput={setHtmlInput}
      siteProfile={siteProfile} setSiteProfile={setSiteProfile}
      inputMode={inputMode} setInputMode={setInputMode}
      loading={loading} error={error}
      isDragging={isDragging} setIsDragging={setIsDragging}
      totalUrls={totalUrls} currentUrlIndex={currentUrlIndex}
      handleAnalyze={handleAnalyze}
      setError={setError}
      handleDrop={handleDrop}
      sitemapUrl={sitemapUrl} setSitemapUrl={setSitemapUrl}
      sitemapLoading={sitemapLoading} sitemapStatus={sitemapStatus}
      foundSitemapUrls={foundSitemapUrls}
      handleSitemapFetch={handleSitemapFetch}
      handleSitemapScan={handleSitemapScan}
      sitemapScan={sitemapScan}
      showSitemapResult={showSitemapResult}
      shownUrl={results?.url}
      crawlPanel={<CrawlSetup saved={crawl.active ? null : crawl.saved} onRestore={() => { void crawl.restore().then(() => { setShowCrawl(true); window.scrollTo({ top: 0 }); }); }} onDiscard={crawl.discardSaved} settings={crawl.settings} setSettings={crawl.setSettings} rules={crawl.rules} setRules={crawl.setRules} busy={['starting', 'crawling', 'resources'].includes(crawl.progress.phase) && crawl.active} onStart={() => { crawl.start(); setShowCrawl(true); window.scrollTo({ top: 0 }); }} />}
    />
  );

  if (view === 'start' || !results) {
    return (
      <div id="seo-audit-report" className="min-h-screen bg-paper text-ink">
        <div className="bg-ink text-white px-[clamp(16px,4vw,56px)] pb-[132px]">
          <header className="max-w-[1120px] mx-auto min-h-[88px] flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3">
            <a href="https://www.web-seo.pro/" aria-label="Web & SEO homepage" className="flex items-center gap-2 min-h-[44px] no-underline text-white hover:text-white"><BrandMark dark /><BrandWord /></a>
            <div className="flex flex-wrap items-center gap-2">
              <AccountMenu dark />
              <a href="https://www.web-seo.pro/en/contact-us/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-[44px] px-[18px] border border-[#6E7DC4] rounded-lg text-white font-medium text-[15px] no-underline hover:text-white hover:bg-white/10">Book a consultation</a>
            </div>
          </header>
          <div className="max-w-[1120px] mx-auto pt-[clamp(24px,4vw,48px)]">
            <h1 className="m-0 max-w-[17ch] font-display font-bold text-[clamp(34px,5vw,60px)] leading-[1.04] tracking-[-0.015em] [text-wrap:balance]" style={{ fontStretch: '118%' }}>SEO Audit Tool</h1>
            <p className="mt-3.5 mb-0 max-w-[56ch] text-[18px] text-hero-text">Complete on-page and technical SEO analysis. Paste an address and see what to fix first, or crawl a whole site.</p>
          </div>
        </div>

        <main className="max-w-[1120px] mx-auto -mt-[92px] px-[clamp(16px,4vw,56px)] pb-14 box-content flex flex-col gap-12">
          {form}
          {crawl.active && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-line rounded-[14px] px-5 py-4">
              <span>Site crawl in this tab: {crawl.progress.crawled} URLs{['starting', 'crawling', 'resources'].includes(crawl.progress.phase) ? ', still running' : ''}.</span>
              <button type="button" onClick={() => setShowCrawl(true)} className={btn.primary}>Back to the crawl</button>
            </div>
          )}
          {compareItems.length === 2 && <ComparisonView a={compareItems[0]} b={compareItems[1]} onClose={() => setCompareItems([])} />}
          <div className="flex flex-wrap gap-x-16 gap-y-10 items-start">
            <AuditHistory
              auditHistory={auditHistory}
              clearHistory={handleClearHistory}
              loadHistoryEntry={loadHistoryEntry}
              copyShareLink={copyShareLink}
              exportBulkCsv={exportBulkCsv}
              compareItems={compareItems}
              toggleCompare={toggleCompare}
            />
            <section className="flex-[1_1_380px] min-w-0">
              <h2 className="m-0 min-h-[44px] flex items-center font-display font-bold text-[22px]" style={{ fontStretch: '112%' }}>What gets checked</h2>
              <ul className="mt-2 pt-4 border-t border-line-strong list-none p-0 grid grid-cols-[repeat(auto-fit,minmax(min(168px,100%),1fr))] gap-x-6 gap-y-2 text-[15px] text-ink-soft">
                {['Indexing & crawling', 'Titles, snippets & headings', 'Content', 'Structured data', 'Links & media', 'Performance', 'Mobile & accessibility', 'International', 'Security', 'AI search & trust', 'Internal linking (site crawl)', 'Duplicate content (site crawl)'].map((t) => <li key={t}>{t}</li>)}
              </ul>
            </section>
          </div>
          <VersionLine />
          <VersionLine />
        </main>
      </div>
    );
  }

  const exportReport = (f: ExportFormat) => (f === 'pdf' ? exportPdf(results) : exportData(f));
  return (
    <div id="seo-audit-report" className="min-h-screen bg-paper text-ink">
      <ReportHeader url={results.url} busy={loading} pdfLoading={pdfLoading} onHome={goHome} onAnalyze={(u) => { setUrl(u); void auditUrls(parseUrlList(u)); }} onShare={() => copyShareLink(results)} onExport={exportReport} />
      <div className="max-w-[1360px] mx-auto px-[clamp(16px,2.6vw,40px)] pt-6 pb-14 flex flex-col gap-6 min-[901px]:flex-row min-[901px]:gap-10 min-[901px]:items-start">
        <ReportNav groups={auditNav(results)} active={activeSection} onPick={pickSection} onActive={setActiveSection} />
        <main className="flex-1 min-w-0 flex flex-col gap-10">
          {(error || loading || multiResults.length > 1 || crawl.active) && (
            <div className="flex flex-col gap-3" data-export-exclude="true">
              {crawl.active && <div><button type="button" onClick={() => setShowCrawl(true)} className={btn.secondary}>← Back to the site crawl</button></div>}
              {loading && <div role="status" className="text-ink-muted">Analyzing{totalUrls > 1 ? ` page ${currentUrlIndex} of ${totalUrls}` : ''}…</div>}
              {error && <div role="alert" className="p-4 rounded-lg border border-[#F3B6A5] bg-[#FFF1EC] text-bad whitespace-pre-line">{error}</div>}
              {multiResults.length > 1 && (
                <div className="bg-white border border-line rounded-[14px] p-4">
                  <div className="font-semibold mb-2">{multiResults.length} pages audited</div>
                  <div className="flex flex-wrap gap-2 max-h-48 overflow-auto">
                    {multiResults.map((r, i) => (
                      <button key={i} type="button" onClick={() => setResults(r)} aria-pressed={results.url === r.url}
                        className={`min-h-[40px] px-3 rounded-lg border text-[14px] font-medium cursor-pointer ${results.url === r.url ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line-button'}`}>
                        {(() => { try { return new URL(r.url).pathname; } catch { return r.url; } })()} <span className="opacity-70">{effectiveScore(r)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <OverviewHero r={results} />
          <FixFirst r={results} ignored={ignoredForCurrent} toggleIgnore={toggleIgnoreIssue} />
          <AreasPanel r={results} />
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3" data-export-exclude="true">
              <h2 className="m-0 font-display font-bold text-[28px] leading-tight" style={{ fontStretch: '112%' }}>All checks</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => toggleAllSections(true)} className={btn.secondary}>Open all</button>
                <button type="button" onClick={() => toggleAllSections(false)} className={btn.secondary}>Close all</button>
              </div>
            </div>
            <PassedChecks results={results} expanded={expanded} setExpanded={setExpanded} />
            <SitemapSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <TechnicalSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <SearchIndexSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <InternationalSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <LinksSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <LinkStatusSection results={results} expanded={expanded} setExpanded={setExpanded} autoRun={multiResults.length <= 1} onAttach={(linkCheck) => attachToResult(results, { linkCheck })} />
            <SecuritySection results={results} expanded={expanded} setExpanded={setExpanded} />
            <ContentSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <ImagesSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <SchemaSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <SocialSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <PageSpeedSection results={results} expanded={expanded} setExpanded={setExpanded} autoRun={multiResults.length <= 1} onAttach={(run) => { if (run.url === results.url) attachToResult(results, (r) => ({ pageSpeed: { ...r.pageSpeed, [run.strategy]: run } })); }} />
            <RenderedSection results={results} expanded={expanded} setExpanded={setExpanded} autoRun={multiResults.length <= 1} onAttach={(rendered) => attachToResult(results, { rendered })} />
            <MobileSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <PerformanceSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <LoadedFilesSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <DomSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <AccessibilitySection results={results} expanded={expanded} setExpanded={setExpanded} />
            <CssSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <PlatformSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <GeoSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <AiContentSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <TrustSection results={results} expanded={expanded} setExpanded={setExpanded} />
          </div>
          <ReportCta />
          <VersionLine />
        </main>
      </div>
    </div>
  );
}
