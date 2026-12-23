'use client';

import React from 'react';
import { SitemapUrlList } from './SitemapUrlList';
import { btn } from './shell/Brand';
import { SITE_PROFILES } from '@/lib/audit/siteProfile';
import type { SiteProfileId } from '@/lib/audit/types';

export type InputMode = 'url' | 'html' | 'sitemap' | 'crawl';

interface AuditFormProps {
  url: string;
  setUrl: (v: string) => void;
  htmlInput: string;
  setHtmlInput: (v: string) => void;
  inputMode: InputMode;
  setInputMode: (v: InputMode) => void;
  loading: boolean;
  error: string;
  isDragging: boolean;
  setIsDragging: (v: boolean) => void;
  totalUrls: number;
  currentUrlIndex: number;
  handleAnalyze: () => void;
  setError: (v: string) => void;
  handleDrop: (e: React.DragEvent) => void;
  // Sitemap mode
  sitemapUrl: string;
  setSitemapUrl: (v: string) => void;
  sitemapLoading: boolean;
  sitemapStatus: string;
  foundSitemapUrls: string[];
  handleSitemapFetch: () => void;
  handleSitemapScan: (start: number, count?: number) => void;
  sitemapScan: Record<string, { score?: number; error?: string; scanning?: boolean }>;
  showSitemapResult: (url: string) => void;
  shownUrl?: string;
  /** The site crawl set-up, shown in its own tab. */
  crawlPanel: React.ReactNode;
  siteProfile: string;
  setSiteProfile: (v: string) => void;
}

/** Recommendations only: the checks and scores are the same for every profile. */
const ProfilePicker = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <div className="flex flex-wrap items-center gap-3 text-[15px]">
    <label htmlFor="site-profile" className="font-semibold">Site profile</label>
    <select id="site-profile" value={value} onChange={(e) => onChange(e.target.value)} className="h-11 px-3 border-[1.5px] border-line-field rounded-lg bg-white text-ink">
      <option value="">Detect from the page</option>
      {(Object.entries(SITE_PROFILES) as [SiteProfileId, { label: string }][]).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
    </select>
    <span className="text-ink-muted">Adds considerations for this kind of site; it does not change checks or scores.</span>
  </div>
);

const TABS: [InputMode, string][] = [['url', 'By URL'], ['html', 'Paste HTML'], ['sitemap', 'Sitemap crawler'], ['crawl', 'Site crawl']];
const area = 'box-border border-[1.5px] border-line-field rounded-lg bg-white text-ink font-mono px-4 py-3.5 resize-y';
const go = 'flex-[1_0_168px] box-border min-h-[56px] flex items-center justify-center rounded-lg bg-lime text-ink-deep font-semibold text-[18px] border-0 cursor-pointer hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed';
const hint = 'mt-1 mb-0 text-[15px] text-ink-muted';

export const AuditForm = ({
  url, setUrl, htmlInput, setHtmlInput, inputMode, setInputMode,
  loading, error, isDragging, setIsDragging,
  totalUrls, currentUrlIndex, handleAnalyze, setError, handleDrop,
  sitemapUrl, setSitemapUrl, sitemapLoading, sitemapStatus,
  foundSitemapUrls, handleSitemapFetch, handleSitemapScan, sitemapScan, showSitemapResult, shownUrl, crawlPanel, siteProfile, setSiteProfile,
}: AuditFormProps) => (
  <section aria-label="New audit" className="bg-white rounded-[14px] shadow-[0_18px_40px_-18px_rgba(11,20,64,0.35)] overflow-hidden" data-export-exclude="true">
    <div role="tablist" aria-label="Audit type" className="flex flex-wrap border-b border-line px-[clamp(8px,2vw,24px)]">
      {TABS.map(([mode, label]) => {
        const on = inputMode === mode;
        return (
          <button key={mode} role="tab" type="button" aria-selected={on} onClick={() => { setInputMode(mode); setError(''); }}
            className="min-h-[56px] px-[clamp(10px,1.2vw,16px)] border-0 bg-transparent text-[15px] font-semibold cursor-pointer"
            style={{ color: on ? '#14215C' : '#4A5480', boxShadow: on ? 'inset 0 -4px 0 #14215C' : 'none' }}>
            {label}
          </button>
        );
      })}
    </div>

    <div className="p-[clamp(18px,2.6vw,32px)]">
      {inputMode === 'url' && (
        <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); handleAnalyze(); }}>
          <label htmlFor="urls" className="font-semibold">Page addresses, one per line</label>
          <div className="flex flex-wrap gap-3 items-stretch">
            <textarea id="urls" rows={3} value={url} onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleAnalyze(); }}
              placeholder={'https://example.com\nhttps://example.com/page2'} className={`flex-[999_1_280px] min-w-0 min-h-[104px] text-[16px] leading-[1.55] ${area}`} />
            <button type="submit" disabled={loading || !url.trim()} className={go}>{loading ? 'Analyzing…' : 'Analyze'}</button>
          </div>
          <p className={hint}>Site protected by Cloudflare? Use Paste HTML instead. To audit a whole site, use Site crawl.</p>
          <ProfilePicker value={siteProfile} onChange={setSiteProfile} />
        </form>
      )}

      {inputMode === 'html' && (
        <div className="flex flex-col gap-5" onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={handleDrop}>
          <div className="flex flex-col gap-2">
            <label htmlFor="src" className="font-semibold">Page source</label>
            <textarea id="src" rows={6} value={htmlInput} onChange={(e) => setHtmlInput(e.target.value)} placeholder="Paste the HTML here, or drop an HTML file"
              className={`w-full text-[15px] leading-[1.55] ${area}`} style={isDragging ? { borderStyle: 'dashed', borderColor: '#00A3D9', background: '#EAF9FF' } : undefined} />
            <p className="m-0 text-[15px] text-ink-muted">Open the page, press Ctrl+U (Cmd+Option+U on a Mac), select all, copy, then paste.{htmlInput ? ` ${htmlInput.length.toLocaleString('en')} characters.` : ''}</p>
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-[999_1_280px] min-w-0 flex flex-col gap-2">
              <label htmlFor="srcurl" className="font-semibold">Page address (optional)</label>
              <input id="srcurl" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" className={`w-full h-14 text-[16px] ${area} py-0`} />
            </div>
            <button type="button" onClick={handleAnalyze} disabled={loading || !htmlInput} className={go}>{loading ? 'Analyzing…' : 'Analyze'}</button>
          </div>
          <ProfilePicker value={siteProfile} onChange={setSiteProfile} />
        </div>
      )}

      {inputMode === 'sitemap' && (
        <div className="flex flex-col gap-2.5">
          <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); if (!sitemapLoading && sitemapUrl) handleSitemapFetch(); }}>
            <label htmlFor="smap" className="font-semibold">Sitemap address</label>
            <div className="flex flex-wrap gap-3">
              <input id="smap" type="url" value={sitemapUrl} onChange={(e) => setSitemapUrl(e.target.value)} placeholder="https://example.com/sitemap.xml" className={`flex-[999_1_280px] min-w-0 h-14 text-[16px] ${area} py-0`} />
              <button type="submit" disabled={sitemapLoading || !sitemapUrl} className={go}>{sitemapLoading ? 'Fetching…' : 'Fetch URLs'}</button>
            </div>
          </form>
          {sitemapStatus && <p role="status" className={`m-0 text-[15px] ${sitemapStatus.startsWith('Error') ? 'text-bad' : 'text-good'}`}>{sitemapStatus}</p>}
          {foundSitemapUrls.length > 0
            ? <SitemapUrlList urls={foundSitemapUrls} scan={sitemapScan} loading={loading} onScan={handleSitemapScan} onShow={showSitemapResult} shownUrl={shownUrl} />
            : <p className={hint}>Reads the sitemap, index files and child sitemaps, and lists every URL. You then run a full audit on them in batches of 50.</p>}
        </div>
      )}

      {inputMode === 'crawl' && crawlPanel}

      {loading && totalUrls > 1 && (
        <div className="mt-5" role="status">
          <div className="text-[15px]">Analyzing page {currentUrlIndex} of {totalUrls}…</div>
          <div className="mt-2 h-2 bg-line-row rounded-full overflow-hidden"><div className="h-full bg-ink transition-all" style={{ width: `${(currentUrlIndex / totalUrls) * 100}%` }} /></div>
        </div>
      )}
      {error && <div role="alert" className="mt-5 p-4 rounded-lg border border-[#F3B6A5] bg-[#FFF1EC] text-bad whitespace-pre-line">{error}</div>}
    </div>
  </section>
);

export { btn };
