// lib/integrations/normalization.ts
// Joining URLs from different sources (crawl, Search Console, Analytics,
// Bing, backlink tools): one key per page, regardless of fragments, default
// ports, trailing "index.html", letter case of the host, or tracking
// parameters. Paths stay case sensitive.

const TRACKING = /^(utm_[a-z]+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|mc_[a-z]+|_ga|_gl|igshid|srsltid)$/i;

export function urlKey(raw: string, base?: string): string | null {
  let u: URL;
  try { u = new URL(raw, base); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/index\.html?$/i, '/') || '/';
  return u.href;
}

/** GA4 reports paths ("/a/b?x=1"); this makes them absolute for one site. */
export function pathToUrl(path: string, origin: string): string | null {
  if (!path || path === '(not set)' || path === '(other)') return null;
  return urlKey(path.startsWith('/') ? path : `/${path}`, origin);
}

/** Same site? Hosts compared without "www.". */
export function sameSite(a: string, b: string): boolean {
  try { return new URL(a).hostname.replace(/^www\./, '').toLowerCase() === new URL(b).hostname.replace(/^www\./, '').toLowerCase(); } catch { return false; }
}

/** Dates as YYYY-MM-DD in UTC. */
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export function dayRange(days: number, endOffset = 0, now = new Date()): { startDate: string; endDate: string } {
  const end = new Date(now.getTime() - endOffset * 86_400_000);
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  return { startDate: isoDay(start), endDate: isoDay(end) };
}
