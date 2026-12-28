// lib/fetch/pageLinks.ts
//
// The link targets a page really has, read by the server itself. The full link
// check (/api/audit/links) uses it when it cannot verify the signed link list
// of the audit: without SHARE_SECRET or Redis every serverless function signs
// with its own random key, so the list signed by /api/audit cannot be verified
// by another function. Reloading the page keeps the guarantee that only URLs
// the page links to are requested, without a shared key.
import { fetchHtml } from './fetchHtml';
import { analyzeLinks } from '../audit/analyzers/links';

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 50;
const cache = new Map<string, { at: number; targets: Set<string> }>();

export class PageLinksError extends Error {}

/** Every unique link target of the page, as the audit's analyzer finds them. */
export async function pageLinkTargets(url: string, fetcher: typeof fetchHtml = fetchHtml): Promise<Set<string>> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.targets;
  let page;
  try {
    page = await fetcher(url);
  } catch (e) {
    throw new PageLinksError(`The page could not be loaded again to confirm its links: ${e instanceof Error ? e.message : 'error'}`);
  }
  if (page.status < 200 || page.status >= 300 || !page.html.trim()) {
    throw new PageLinksError(`The page answered HTTP ${page.status} when loaded again to confirm its links${page.status === 403 || page.status === 429 ? ' (probably bot protection)' : ''}.`);
  }
  const { JSDOM } = await import('jsdom');
  // Same base as the audit: links resolve against the URL the audit reported.
  const dom = new JSDOM(page.html, { url });
  let targets: Set<string>;
  try {
    const links = analyzeLinks(dom.window.document, url);
    targets = new Set([...(links.paginationUrls || []).map((l) => l.href), ...(links.allTargets?.internal ?? []), ...(links.allTargets?.external ?? [])]);
  } finally {
    dom.window.close();
  }
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(url, { at: Date.now(), targets });
  return targets;
}

export function clearPageLinkCache() {
  cache.clear();
}
