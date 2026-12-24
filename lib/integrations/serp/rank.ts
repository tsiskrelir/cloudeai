// lib/integrations/serp/rank.ts — where a domain ranks in a result page.
import type { SerpItem } from '../dataforseo/client';

/** The registrable host without www, lower case. */
export const bareHost = (d: string) => d.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');

/** A result belongs to the domain when its host is the domain or a subdomain of it. */
export function hostMatches(host: string, domain: string): boolean {
  const h = bareHost(host), d = bareHost(domain);
  return !!d && (h === d || h.endsWith('.' + d));
}

/** The best (lowest) position of the domain, and its URL; null when not in the results. */
export function rankOf(items: SerpItem[], domain: string): { position: number; url: string } | null {
  let best: SerpItem | null = null;
  for (const it of items) if (hostMatches(it.domain || hostOf(it.url), domain) && (!best || it.position < best.position)) best = it;
  return best ? { position: best.position, url: best.url } : null;
}

const hostOf = (u: string) => { try { return new URL(u).hostname; } catch { return ''; } };

export interface StoredResult { position: number; domain: string; url: string }

/** The organic results as stored with each check (top 100): competitor positions and suggestions are read from them later. */
export const compactResults = (items: SerpItem[]): StoredResult[] => items.filter((i) => i.position >= 1 && i.position <= 100).map((i) => ({ position: i.position, domain: bareHost(i.domain || hostOf(i.url)), url: i.url.slice(0, 500) }));
