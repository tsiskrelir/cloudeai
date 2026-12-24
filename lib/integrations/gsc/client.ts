// lib/integrations/gsc/client.ts — Search Console API calls (read only).
import { googleApi, type Fetcher } from '../google/http';
import { fromGoogle } from '../webmaster';
import type { IndexInspection } from '../webmaster';

export interface GscSite { siteUrl: string; permissionLevel: string }
export interface GscRow { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }

const enc = (p: string) => encodeURIComponent(p);

/** Verified properties the account can read (unverified entries are dropped). */
export async function listSites(fetcher: Fetcher, token: string): Promise<GscSite[]> {
  const data = await googleApi<{ siteEntry?: { siteUrl?: string; permissionLevel?: string }[] }>(fetcher, 'https://www.googleapis.com/webmasters/v3/sites', token);
  return (data.siteEntry ?? []).filter((s) => s.siteUrl && s.permissionLevel && s.permissionLevel !== 'siteUnverifiedUser')
    .map((s) => ({ siteUrl: s.siteUrl!, permissionLevel: s.permissionLevel! }));
}

export interface AnalyticsQuery { startDate: string; endDate: string; dimensions: ('date' | 'page' | 'query' | 'country' | 'device')[]; type?: 'web' | 'image' | 'video' | 'news' | 'discover' | 'googleNews'; dataState?: 'final' | 'all'; maxRows?: number }

/** Search Analytics with paging (25,000 rows per request). */
export async function searchAnalytics(fetcher: Fetcher, token: string, property: string, q: AnalyticsQuery, onRequest?: () => Promise<void>): Promise<{ rows: GscRow[]; truncated: boolean }> {
  const max = q.maxRows ?? 50_000;
  const rows: GscRow[] = [];
  for (let startRow = 0; startRow < max; startRow += 25_000) {
    await onRequest?.();
    const data = await googleApi<{ rows?: GscRow[] }>(fetcher, `https://www.googleapis.com/webmasters/v3/sites/${enc(property)}/searchAnalytics/query`, token, {
      startDate: q.startDate, endDate: q.endDate, dimensions: q.dimensions, type: q.type ?? 'web', dataState: q.dataState ?? 'final',
      rowLimit: Math.min(25_000, max - startRow), startRow, aggregationType: q.dimensions.includes('page') ? 'byPage' : 'auto',
    });
    const got = data.rows ?? [];
    rows.push(...got);
    if (got.length < 25_000) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export async function inspectUrl(fetcher: Fetcher, token: string, property: string, url: string): Promise<IndexInspection> {
  const data = await googleApi<Parameters<typeof fromGoogle>[2]>(fetcher, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', token, { inspectionUrl: url, siteUrl: property, languageCode: 'en-US' });
  return fromGoogle(url, property, data);
}

export interface GscSitemap { path: string; lastSubmitted: string | null; lastDownloaded: string | null; isPending: boolean; errors: number; warnings: number; submitted: number | null }
export async function listSitemaps(fetcher: Fetcher, token: string, property: string): Promise<GscSitemap[]> {
  const data = await googleApi<{ sitemap?: { path: string; lastSubmitted?: string; lastDownloaded?: string; isPending?: boolean; errors?: string; warnings?: string; contents?: { submitted?: string }[] }[] }>(fetcher, `https://www.googleapis.com/webmasters/v3/sites/${enc(property)}/sitemaps`, token);
  return (data.sitemap ?? []).map((s) => ({
    path: s.path, lastSubmitted: s.lastSubmitted ?? null, lastDownloaded: s.lastDownloaded ?? null, isPending: !!s.isPending,
    errors: Number(s.errors ?? 0), warnings: Number(s.warnings ?? 0),
    submitted: s.contents?.length ? s.contents.reduce((n, c) => n + Number(c.submitted ?? 0), 0) : null,
  }));
}
