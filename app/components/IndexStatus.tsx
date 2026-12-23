'use client';
// Google and Bing index status from public site: searches. With a search-results
// provider configured on the server (SERP_PROVIDER, SERPAPI_API_KEY), the
// searches run automatically through it; otherwise the person opens each
// search and records what they saw. Nothing here scrapes a search engine.
// site: results are a sample, and their result counts are the engine's rough
// estimate, so they are shown as "about N", never as an index count.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ENGINE_NAME, OUTCOME_LABEL, countLabel, domainRecord, latest, searchHref, type VisibilityEngine, type VisibilityOutcome, type VisibilityRecord } from '@/lib/visibility/search';
import { useVisibility } from './crawl/SearchVisibility';
import { btn } from './shell/Brand';

const ENGINES: VisibilityEngine[] = ['google', 'bing'];
const FRESH_MS = 24 * 3_600_000;

interface ProviderStatus { configured: boolean; provider: string | null; dailyBudget: number }

/** Provider status from the server (never the key). */
export function useProviderStatus() {
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/visibility').then((r) => r.json()).then((s: ProviderStatus) => { if (live) setStatus(s); }, () => { if (live) setStatus({ configured: false, provider: null, dailyBudget: 0 }); });
    return () => { live = false; };
  }, []);
  return status;
}

/** "site:example.com/path" for a page; "site:example.com" for the whole host. */
export function siteQuery(url: string, whole = false): string {
  try {
    const u = new URL(url);
    if (whole) return `site:${u.host}`;
    return `site:${(u.host + u.pathname + u.search).replace(/\/$/, u.pathname === '/' ? '' : '/')}`;
  } catch { return `site:${url}`; }
}

const TONE: Record<VisibilityOutcome, string> = { 'found-exact': 'text-good', 'found-other': 'text-[#6B4300]', 'not-observed': 'text-bad', failed: 'text-bad', 'not-checked': 'text-ink-muted' };
const PAGE_LABEL: Partial<Record<VisibilityOutcome, string>> = { 'found-exact': 'Indexed', 'found-other': 'Other URL shown', 'not-observed': 'Not found' };

async function providerCheck(url: string, engine: VisibilityEngine, query: string): Promise<{ outcome: VisibilityOutcome; returnedUrl?: string; evidence?: string; total?: number | null; error?: string; at?: string }> {
  try {
    const res = await fetch('/api/visibility', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, engine, query }) });
    const data = await res.json();
    if (!res.ok || !data.outcome) return { outcome: 'failed', error: data.error || `HTTP ${res.status}` };
    return data;
  } catch {
    return { outcome: 'failed', error: 'The request failed' };
  }
}

/**
 * Index status in Google and Bing: this page (site:URL) and, for the whole
 * domain, the engine's estimate of results for site:domain. `crawledIndexable`
 * puts that estimate next to the number of indexable pages a crawl found.
 */
export function IndexStatus({ url, host, crawledIndexable, autoRun = true }: { url?: string; host: string; crawledIndexable?: number; autoRun?: boolean }) {
  const { records, add } = useVisibility(host);
  const provider = useProviderStatus();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [manualCount, setManualCount] = useState<Record<string, string>>({});
  const ran = useRef(new Set<string>());
  const domainUrl = `https://${host}/`;
  const last = latest(records);

  const run = useCallback(async (engine: VisibilityEngine, kind: 'url-site' | 'domain-site') => {
    const target = kind === 'url-site' && url ? url : domainUrl;
    const query = siteQuery(target, kind === 'domain-site');
    const key = `${engine}:${kind}`;
    setBusy((b) => ({ ...b, [key]: true }));
    const a = await providerCheck(target, engine, query);
    setBusy((b) => ({ ...b, [key]: false }));
    setErrors((e) => ({ ...e, [key]: a.error ?? '' }));
    // For site:domain, any result is a page of the domain: that answers "is the site indexed".
    const outcome: VisibilityOutcome = kind === 'domain-site' && a.outcome !== 'failed' ? ((a.total ?? 0) > 0 ? 'found-exact' : 'not-observed') : a.outcome;
    add({ url: target, engine, kind, query, outcome, ...(a.returnedUrl && kind === 'url-site' ? { returnedUrl: a.returnedUrl } : {}), at: a.at || new Date().toISOString(),
      evidence: a.error || a.evidence, source: 'provider', ...(typeof a.total === 'number' ? { count: a.total } : {}) });
  }, [add, url, domainUrl]);

  // With a provider, check what has no recent answer (the server caches and budgets the searches).
  useEffect(() => {
    if (!autoRun || !provider?.configured) return;
    for (const engine of ENGINES) {
      for (const kind of (url ? ['url-site', 'domain-site'] : ['domain-site']) as ('url-site' | 'domain-site')[]) {
        const target = kind === 'url-site' && url ? url : domainUrl;
        const key = `${target}|${engine}|${kind}`;
        const prev = latest(records).get(`${target}\u0000${engine}\u0000${kind}`);
        if (ran.current.has(key) || (prev && prev.outcome !== 'failed' && Date.now() - Date.parse(prev.at) < FRESH_MS)) continue;
        ran.current.add(key);
        void run(engine, kind);
      }
    }
  }, [autoRun, provider?.configured, records, url, domainUrl, run]);

  const recordPage = (engine: VisibilityEngine, outcome: VisibilityOutcome) => {
    if (!url) return;
    add({ url, engine, kind: 'url-site', query: siteQuery(url), outcome, at: new Date().toISOString(), source: 'manual' });
  };
  const recordCount = (engine: VisibilityEngine) => {
    const n = Number((manualCount[engine] || '').replace(/[^\d]/g, ''));
    if (!manualCount[engine]?.trim() || !Number.isFinite(n)) return;
    add({ url: domainUrl, engine, kind: 'domain-site', query: siteQuery(domainUrl, true), outcome: n > 0 ? 'found-exact' : 'not-observed', at: new Date().toISOString(), source: 'manual', count: n, evidence: 'Result count read from the search page' });
    setManualCount((m) => ({ ...m, [engine]: '' }));
  };

  return (
    <div className="flex flex-col gap-3" data-index-status>
      <div className="overflow-x-auto">
        <table className="data-table min-w-[640px]">
          <thead><tr><th scope="col">Search engine</th>{url && <th scope="col">This page (site:URL)</th>}<th scope="col">Whole site (site:{host})</th></tr></thead>
          <tbody>
            {ENGINES.map((engine) => {
              const page = url ? last.get(`${url}\u0000${engine}\u0000url-site`) : undefined;
              const dom = domainRecord(records, host, engine);
              return (
                <tr key={engine} className="align-top">
                  <th scope="row" className="font-semibold">{ENGINE_NAME[engine]}</th>
                  {url && (
                    <td>
                      <Status rec={page} busy={busy[`${engine}:url-site`]} label={page ? PAGE_LABEL[page.outcome] ?? OUTCOME_LABEL[page.outcome] : undefined} />
                      {page?.returnedUrl && page.outcome === 'found-other' && <div className="text-[12px] text-ink-muted [overflow-wrap:anywhere]">Shown: {page.returnedUrl}</div>}
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
                        <a href={searchHref(engine, siteQuery(url))} target="_blank" rel="noopener noreferrer">Open search</a>
                        {provider?.configured
                          ? <button type="button" className="underline text-[13px]" disabled={busy[`${engine}:url-site`]} onClick={() => void run(engine, 'url-site')}>Check again</button>
                          : <>
                              <button type="button" className="underline text-[13px]" onClick={() => recordPage(engine, 'found-exact')}>Mark indexed</button>
                              <button type="button" className="underline text-[13px]" onClick={() => recordPage(engine, 'not-observed')}>Mark not found</button>
                            </>}
                      </div>
                      {errors[`${engine}:url-site`] && <div className="text-[12px] text-bad">{errors[`${engine}:url-site`]}</div>}
                    </td>
                  )}
                  <td>
                    <Status rec={dom ?? undefined} busy={busy[`${engine}:domain-site`]} label={dom ? (dom.count !== undefined ? `${countLabel(dom.count)} results` : PAGE_LABEL[dom.outcome] ?? OUTCOME_LABEL[dom.outcome]) : undefined} />
                    {dom?.count !== undefined && crawledIndexable !== undefined && <div className="text-[12px] text-ink-muted">Crawl found {crawledIndexable.toLocaleString('en')} indexable page{crawledIndexable === 1 ? '' : 's'}</div>}
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                      <a href={searchHref(engine, siteQuery(domainUrl, true))} target="_blank" rel="noopener noreferrer">Open search</a>
                      {provider?.configured
                        ? <button type="button" className="underline text-[13px]" disabled={busy[`${engine}:domain-site`]} onClick={() => void run(engine, 'domain-site')}>Count again</button>
                        : <span className="inline-flex items-center gap-1">
                            <label htmlFor={`count-${engine}-${host}`} className="sr-only">Result count shown by {ENGINE_NAME[engine]}</label>
                            <input id={`count-${engine}-${host}`} inputMode="numeric" value={manualCount[engine] ?? ''} onChange={(e) => setManualCount((m) => ({ ...m, [engine]: e.target.value }))} placeholder="Count you see" className="w-[120px] h-8 px-2 border-[1.5px] border-line-field rounded-md" />
                            <button type="button" className={btn.secondary} onClick={() => recordCount(engine)}>Save</button>
                          </span>}
                    </div>
                    {errors[`${engine}:domain-site`] && <div className="text-[12px] text-bad">{errors[`${engine}:domain-site`]}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-[13px] text-ink-muted max-w-[90ch]">
        {provider?.configured
          ? `Checked automatically through ${provider.provider} (results cached for a day, at most ${provider.dailyBudget} searches a day). `
          : 'No search-results provider is set up on this server, so the searches are not run automatically: open each search, then record what you see. Automatic checks need a provider key (SERP_PROVIDER=serpapi and SERPAPI_API_KEY) set by the site operator; Google and Bing are never scraped. '}
        site: shows a sample, and its result count is the engine&apos;s rough estimate, not the number of indexed pages. For exact numbers use Google Search Console (Pages report) and Bing Webmaster Tools.
      </p>
    </div>
  );
}

function Status({ rec, busy, label }: { rec?: VisibilityRecord; busy?: boolean; label?: string }) {
  if (busy) return <span className="text-ink-muted">Checking…</span>;
  if (!rec) return <span className="text-ink-muted">Not checked</span>;
  return (
    <span className={`font-semibold ${TONE[rec.outcome]}`}>
      {label}
      <span className="block font-normal text-[12px] text-ink-muted">{new Date(rec.at).toLocaleDateString('en')} · {rec.source === 'provider' ? 'provider' : 'recorded by you'}</span>
    </span>
  );
}
