import type { CrawlRecord, CrawlSettings, CrawlState } from './engine';
import type { UrlRow } from './analyze';
import type { Finding } from './findings';
import { APP_VERSION } from '../audit/version';

export interface HistoricUrl {
  url: string;
  status: number;
  observed: boolean;
  indexable: boolean | null;
  canonical: string | null;
  title: string | null;
  description: string | null;
  h1: string;
  hash: string | null;
  inlinks: number;
  hreflang: string | null;
  soft404: string | null;
}
export interface HistoricCrawl {
  version: 1; appVersion: string; id: string; date: string; scope: string; host: string; state: CrawlState;
  urls: HistoricUrl[]; findings: Record<string, number>;
}
export const HISTORY_LIMIT = 20;
export function crawlScope(settings: CrawlSettings, start: string): string {
  // Settings affecting discovery and evidence, not secrets or execution speed.
  const { fetch: f } = settings;
  return JSON.stringify([start, settings.mode, settings.sitemapUrl, [...settings.urlList].sort(), settings.maxUrls,
    settings.maxDepth, settings.subdomains, settings.params, [...settings.stripParams].sort(),
    [...settings.include].sort(), [...settings.exclude].sort(), settings.respectRobots, settings.followNofollow,
    settings.useSitemaps, f.userAgent, f.customUserAgent ?? '', f.render, Object.entries(settings.resources).sort()]);
}
export function makeHistoricCrawl(id: string, settings: CrawlSettings, start: string, state: CrawlState,
  rows: UrlRow[], records: Map<string, CrawlRecord>, findings: Finding[]): HistoricCrawl {
  return { version: 1, appVersion: APP_VERSION, id, date: new Date().toISOString(), scope: crawlScope(settings, start), host: new URL(start).host, state,
    urls: rows.map(r => {
      const rec = records.get(r.url);
      const observed = !!rec?.ms && !rec.error && !rec.blockedByRobots && !rec.renderIncomplete && !!rec.status;
      const html = observed && rec?.isHtml && rec.status >= 200 && rec.status < 300 && !rec.redirects.length;
      return { url: r.url, status: r.status, observed, indexable: observed ? r.indexable : null, canonical: html ? rec!.canonical : null,
        title: html ? rec!.title : null, description: html ? rec!.metaDescription : null, h1: html ? rec!.h1.join(' | ') : '',
        hash: html ? rec!.contentHash : null, inlinks: r.uniqueInlinks,
        hreflang: observed && rec?.hreflangs && !rec.hreflangsTruncated ? JSON.stringify(rec.hreflangs.map(a => [a.lang.toLowerCase(), a.href, a.source]).sort()) : null,
        soft404: observed ? r.soft404 ?? null : null };
    }), findings: Object.fromEntries(findings.filter(f => f.severity !== 'advice' && f.group !== 'duplicates').map(f => [f.id, f.count])) };
}
export interface CrawlChange { url: string; change: string; before: string; after: string }
export function compareCrawls(before: HistoricCrawl, after: HistoricCrawl) {
  const comparable = before.scope === after.scope && before.appVersion === after.appVersion && before.state === 'complete' && after.state === 'complete';
  const older = new Map(before.urls.map(r => [r.url, r])), newer = new Map(after.urls.map(r => [r.url, r]));
  const changes: CrawlChange[] = [];
  const text = (v: unknown) => v === null || v === undefined ? '(unknown / absent)' : String(v);
  for (const [url, next] of newer) {
    const prev = older.get(url);
    if (!prev) { changes.push({ url, change: comparable ? 'Newly discovered' : 'Observed only in current crawl', before: '', after: String(next.status) }); continue; }
    if (!prev.observed || !next.observed) { if (prev.observed !== next.observed) changes.push({ url, change: 'Observation coverage changed', before: String(prev.observed), after: String(next.observed) }); continue; }
    for (const key of ['status', 'indexable', 'canonical', 'title', 'description', 'h1', 'hash', 'soft404', 'hreflang', 'inlinks'] as const) {
      if ((key === 'inlinks' && !comparable) || (key === 'hreflang' && (prev.hreflang === null || next.hreflang === null))) continue;
      if (prev[key] !== next[key]) changes.push({ url, change: key === 'hash' ? 'Main content changed' : key, before: text(prev[key]), after: text(next[key]) });
    }
  }
  for (const [url, prev] of older) if (!newer.has(url)) changes.push({ url, change: comparable ? 'No longer discovered (not proof of deletion)' : 'Not observed in current crawl', before: String(prev.status), after: '' });
  const issueChanges = [...new Set([...Object.keys(before.findings), ...Object.keys(after.findings)])].flatMap(id => {
    const old = before.findings[id] ?? 0, now = after.findings[id] ?? 0;
    return old === now ? [] : [{ id, before: old, after: now, delta: now - old }];
  });
  return { comparable, changes, issueChanges };
}
