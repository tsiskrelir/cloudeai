'use client';
// How complete the crawl is: its state, what was found, fetched, failed,
// blocked, skipped and still pending, robots.txt per host, sitemap problems,
// and every URL left out with the reason.
import React from 'react';
import { CRAWL_STATE_LABEL, type CrawlCounts, type CrawlState, type HostRobots, type SkippedUrl } from '@/lib/crawl/engine';
import { btn, H2 } from '../shell/Brand';
import { card, Paged } from './ui';
import { FullUrl } from './DuplicateContent';

export interface Coverage {
  state: CrawlState;
  counts: CrawlCounts;
  skipped: SkippedUrl[];
  skippedTotal: number;
  failed: { url: string; why: string }[];
  robotsHosts: HostRobots[];
  resourcesSkipped: number;
  sitemap: { urls: number; files: string[]; truncated: boolean; errors: string[] } | null;
  verified: number;
  restored: { at: string; hadCredentials: boolean } | null;
}

const TONE: Record<CrawlState, string> = { running: 'text-ink', complete: 'text-good', interrupted: 'text-[#6B4300]', truncated: 'text-[#6B4300]', 'partially-failed': 'text-bad' };

export function CrawlCoverage({ c, onRetry, busy }: { c: Coverage; onRetry: () => void; busy: boolean }) {
  const rows: [string, number, string][] = [
    ['Discovered', c.counts.discovered, 'URLs found by links, sitemaps or the list'],
    ['Fetched', c.counts.fetched, 'Answered and read'],
    ['Failed', c.counts.failed, 'No answer, a temporary error (429, 5xx) or not readable'],
    ['Blocked', c.counts.blocked, 'Disallowed by robots.txt, not fetched'],
    ['Skipped', c.counts.skipped, 'Left out by the URL or depth limit'],
    ['Pending', c.counts.pending, 'Still in the queue'],
  ];
  return (
    <section id="coverage" className="scroll-mt-4">
      <H2>Crawl coverage</H2>
      <p className={`mt-1 mb-0 font-semibold ${TONE[c.state]}`}>{CRAWL_STATE_LABEL[c.state]}</p>
      {c.state !== 'complete' && c.state !== 'running' && <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">Results that depend on the whole site (orphans, duplicates, link counts, soft 404 templates) can change when the missing URLs are crawled.</p>}
      {c.restored && <p className="mt-1 mb-0 text-ink-muted">Restored from this browser (saved {new Date(c.restored.at).toLocaleString('en')}).{c.restored.hadCredentials ? ' Credentials are never saved: enter them again in the crawl settings before continuing a protected crawl.' : ''}</p>}
      <dl className="mt-4 grid gap-3 grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
        {rows.map(([k, v, hint]) => <div key={k} className={`${card} p-4`} title={hint}><dt className="text-[14px] text-ink-muted">{k}</dt><dd className="m-0 mt-1 text-[24px] font-bold tabular-nums">{v.toLocaleString('en')}</dd></div>)}
      </dl>
      {c.verified > 0 && <p className="mt-2 mb-0 text-[14px] text-ink-muted">{c.verified} sitemap URL{c.verified === 1 ? '' : 's'} that no link led to {c.verified === 1 ? 'was' : 'were'} fetched to verify {c.verified === 1 ? 'it' : 'them'} (their links were not followed).</p>}
      {c.resourcesSkipped > 0 && <p className="mt-2 mb-0 text-[14px] text-[#6B4300]">{c.resourcesSkipped.toLocaleString('en')} linked files were not checked: the file limit was reached.</p>}

      <div className="mt-5 grid gap-6 grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))]">
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-2 text-[17px]">robots.txt per host</h3>
          <ul className="m-0 pl-0 list-none flex flex-col gap-1 text-[14px]">
            {c.robotsHosts.map((h) => <li key={h.host}><span className="font-semibold">{h.host}</span>: {h.state}{h.status ? ` (HTTP ${h.status})` : ''}{h.error ? ` · ${h.error}` : ''}</li>)}
            {!c.robotsHosts.length && <li className="text-ink-muted">Not read yet.</li>}
          </ul>
        </div>
        <div className={`${card} p-5`}>
          <h3 className="mt-0 mb-2 text-[17px]">Sitemaps</h3>
          {c.sitemap ? (
            <div className="text-[14px] flex flex-col gap-1">
              <span>{c.sitemap.urls.toLocaleString('en')} URLs in {c.sitemap.files.length} file{c.sitemap.files.length === 1 ? '' : 's'}</span>
              {c.sitemap.truncated && <span className="text-[#6B4300]">Reading stopped at the limit (15 files or 10,000 URLs): more URLs may exist.</span>}
              {c.sitemap.errors.map((e) => <span key={e} className="text-bad">{e}</span>)}
              {!c.sitemap.truncated && !c.sitemap.errors.length && <span className="text-good">Read without errors.</span>}
            </div>
          ) : <p className="m-0 text-[14px] text-ink-muted">Not read for this crawl.</p>}
        </div>
      </div>

      {c.failed.length > 0 && (
        <div className="mt-5">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="m-0 text-[17px]">Failed URLs ({c.failed.length})</h3>
            <button type="button" className={btn.secondary} onClick={onRetry} disabled={busy}>Retry failed URLs</button>
          </div>
          <div className={`mt-2 ${card} overflow-hidden`}>
            <Paged items={c.failed} size={50} render={(slice) => (
              <table className="data-table"><thead><tr><th scope="col">URL</th><th scope="col">Why</th></tr></thead>
                <tbody>{slice.map((f) => <tr key={f.url}><td><FullUrl u={f.url} /></td><td>{f.why}</td></tr>)}</tbody></table>
            )} />
          </div>
        </div>
      )}

      {c.skippedTotal > 0 && (
        <div className="mt-5">
          <h3 className="m-0 text-[17px]">Skipped URLs ({c.skippedTotal.toLocaleString('en')})</h3>
          {c.skippedTotal > c.skipped.length && <p className="mt-1 mb-0 text-[14px] text-ink-muted">The first {c.skipped.length.toLocaleString('en')} are listed.</p>}
          <div className={`mt-2 ${card} overflow-hidden`}>
            <Paged items={c.skipped} size={50} render={(slice) => (
              <table className="data-table"><thead><tr><th scope="col">URL</th><th scope="col">Reason</th><th scope="col">Found on</th></tr></thead>
                <tbody>{slice.map((x) => <tr key={x.url}><td><FullUrl u={x.url} /></td><td>{x.reason}</td><td>{x.from ? <FullUrl u={x.from} /> : '—'}</td></tr>)}</tbody></table>
            )} />
          </div>
        </div>
      )}
    </section>
  );
}
