'use client';

import { APP_VERSION } from '@/lib/audit/version';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { PageSpeedSection } from './components/PageSpeedSection';
import { RenderedSection } from './components/RenderedSection';
import { effectiveChecks } from '@/lib/audit/attachments';
import { effectiveIssues } from '@/lib/audit/renderIssues';
import { buildReportModel } from '@/lib/report/model';
import { reportToHtml } from '@/lib/report/html';
import { toCsv, parseUrlList, hostOf, readJson, apiError, reportFilename } from './components/utils';
import { loadHistory, saveHistory, clearHistory, mergeHistory } from './components/historyStore';

// Types & constants
import type { AuditResult } from './components/types';
import { COLORS, ALL_SECTIONS, getScoreColor } from './components/constants';

// Components
import { AuditForm } from './components/AuditForm';
import { AuditHistory } from './components/AuditHistory';
import { ScoreOverview } from './components/ScoreOverview';
import { IssuesList } from './components/IssuesList';
import { ComparisonView } from './components/ComparisonView';
import { PassedChecks } from './components/PassedChecks';
import { SitemapSection } from './components/SitemapSection';
import { CssSection } from './components/TechSocial';
import { ContentSection } from './components/ContentSection';
import { TechnicalSection } from './components/TechnicalSection';
import { LinksSection } from './components/LinksSection';
import { ImagesSection } from './components/ImagesSection';
import { Footer } from './components/Footer';
import {
  DomSection,
  AccessibilitySection,
  MobileSection,
  PerformanceSection,
  LoadedFilesSection,
  SecuritySection,
  InternationalSection,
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
  const [inputMode, setInputMode] = useState<'url' | 'html' | 'sitemap'>('url');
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
              body: JSON.stringify({ url: urls[i] })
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
        body: JSON.stringify({ html: htmlInput, url })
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
      const blob = new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = reportFilename(results, 'json'); a.click();
    } else if (format === 'csv') {
      const rows = [['Category', 'Issue', 'Severity', 'Location', 'Fix', 'Verification status', 'Audit URL', 'Version']];
      effectiveIssues(results).forEach(i => rows.push([i.category, i.issue, i.severity, i.location, i.fix, i.status || 'failed', results.url, results.version || 'legacy']));
      effectiveChecks(results).filter(c => !c.id.startsWith('finding-')).forEach(c => rows.push(['Verification', c.label, '', '', c.evidence, c.status, results.url, results.version || 'legacy']));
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
  const attachToResult = (target: AuditResult, patch: Partial<AuditResult>) => {
    const same = (r: AuditResult) => r.url === target.url && r.timestamp === target.timestamp;
    const apply = (r: AuditResult) => (same(r) ? { ...r, ...patch } : r);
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
      String(e.score),
      new Date(e.timestamp).toLocaleString(),
      String(e.summary.criticalIssues),
      String(e.summary.highIssues),
      String(e.summary.mediumIssues),
      String(e.summary.lowIssues),
      String(e.summary.totalChecks),
      String(e.summary.passedChecks),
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

  return (
    <div id="seo-audit-report" className="min-h-screen" style={{ background: `linear-gradient(135deg, ${COLORS.primary} 0%, ${COLORS.primaryLight} 50%, ${COLORS.primary} 100%)` }}>
      {/* Header */}
      <div style={{ background: `linear-gradient(90deg, #e5e7eb 0%, ${COLORS.secondary} 55%, ${COLORS.primaryLight} 100%)` }} className="text-white">
        <div className="max-w-6xl mx-auto px-6 py-6">
          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-4">
            <div className="flex items-center justify-start">
              <a href="https://www.web-seo.pro/" target="_blank" rel="noopener noreferrer" aria-label="Web & SEO homepage">
                <img
                  src="https://www.web-seo.pro/wp-content/uploads/2024/07/webseologo.png"
                  alt="Web & SEO logo"
                  className="w-16 h-16 object-contain"
                />
              </a>
            </div>
            <div className="text-center">
              <h1 className="text-3xl font-bold" style={{ color: COLORS.primary }}>SEO Audit Tool <span className="text-sm font-medium text-gray-500 align-middle">v{APP_VERSION}</span></h1>
              <p style={{ color: COLORS.primaryLight }} className="mt-1">Complete On-Page & Technical SEO Analysis</p>
            </div>
            <div className="w-12 h-12" aria-hidden="true" />
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-8">
        {/* Input Form */}
        <AuditForm
          url={url} setUrl={setUrl}
          htmlInput={htmlInput} setHtmlInput={setHtmlInput}
          inputMode={inputMode} setInputMode={setInputMode}
          loading={loading} error={error}
          isDragging={isDragging} setIsDragging={setIsDragging}
          totalUrls={totalUrls} currentUrlIndex={currentUrlIndex}
          handleAnalyze={handleAnalyze}
          toggleAllSections={toggleAllSections}
          setResults={() => setResults(null)}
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
        />

        {/* Audit History */}
        <AuditHistory
          auditHistory={auditHistory}
          clearHistory={handleClearHistory}
          loadHistoryEntry={loadHistoryEntry}
          copyShareLink={copyShareLink}
          exportBulkCsv={exportBulkCsv}
          compareItems={compareItems}
          toggleCompare={toggleCompare}
        />

        {/* Comparison View */}
        {compareItems.length === 2 && (
          <ComparisonView
            a={compareItems[0]}
            b={compareItems[1]}
            onClose={() => setCompareItems([])}
          />
        )}

        {/* Multi-URL Results Selector */}
        {multiResults.length > 1 && (
          <div className="bg-white rounded-2xl shadow-xl p-4 mb-6">
            <div className="flex items-center gap-2 flex-wrap max-h-48 overflow-auto">
              <span className="font-medium" style={{ color: COLORS.primary }}>Results for {multiResults.length} pages:</span>
              {multiResults.map((r, i) => (
                <button
                  key={i}
                  onClick={() => setResults(r)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${results?.url === r.url ? 'text-white' : 'bg-gray-100 hover:bg-gray-200'}`}
                  style={results?.url === r.url ? { backgroundColor: COLORS.primary } : {}}
                >
                  <span className="flex items-center gap-2">
                    <span className={`w-3 h-3 rounded-full ${r.score >= 70 ? 'bg-green-500' : r.score >= 50 ? 'bg-yellow-500' : 'bg-red-500'}`} />
                    {new URL(r.url).pathname || '/'}
                    <span className="opacity-70">({r.score})</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Results */}
        {results && (
          <div className="space-y-6">
            <ScoreOverview results={results} expanded={expanded} setExpanded={setExpanded} exportData={exportData} exportPdf={exportPdf} pdfLoading={pdfLoading} copyShareLink={copyShareLink} />
            <IssuesList results={results} expanded={expanded} setExpanded={setExpanded} ignoredIssues={ignoredForCurrent} toggleIgnoreIssue={toggleIgnoreIssue} />
            <PassedChecks results={results} expanded={expanded} setExpanded={setExpanded} />
            <SitemapSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <ContentSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <TechnicalSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <DomSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <AccessibilitySection results={results} expanded={expanded} setExpanded={setExpanded} />
            <MobileSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <PageSpeedSection results={results} expanded={expanded} setExpanded={setExpanded} autoRun={multiResults.length <= 1} onAttach={(run) => attachToResult(results, { pageSpeed: { ...results.pageSpeed, [run.strategy]: run } })} />
            <RenderedSection results={results} expanded={expanded} setExpanded={setExpanded} autoRun={multiResults.length <= 1} onAttach={(rendered) => attachToResult(results, { rendered })} />
            <PerformanceSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <LoadedFilesSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <SecuritySection results={results} expanded={expanded} setExpanded={setExpanded} />
            <InternationalSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <LinksSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <ImagesSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <SchemaSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <SocialSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <PlatformSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <CssSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <AiContentSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <GeoSection results={results} expanded={expanded} setExpanded={setExpanded} />
            <TrustSection results={results} expanded={expanded} setExpanded={setExpanded} />
          </div>
        )}
      </div>

      <Footer />
    </div>
  );
}

