// lib/crawl/hreflangTargets.ts
//
// Cross-domain hreflang: targets on other hosts are outside the crawl scope,
// so the crawl cannot see them. On request, these targets are fetched once
// each (at most 40) and checked like in-scope targets: answers 200 without
// redirect, indexable, self-canonical, and declares a return link.
import { crawlPage, pool } from './fetchPage';
import { identity } from './hreflang';
import type { CrawledPage, FetchConfig } from './types';

export interface TargetPair { page: string; lang: string; target: string }
export interface TargetVerdict extends TargetPair {
  status: number; finalUrl: string | null;
  verdict: 'ok' | 'redirect' | 'error' | 'noindex' | 'canonicalised' | 'missing-return' | 'unreachable';
  detail: string;
}

export const MAX_TARGETS = 40;

export function judgeTarget(p: TargetPair, t: Pick<CrawledPage, 'status' | 'finalUrl' | 'redirects' | 'error' | 'noindex' | 'canonical' | 'hreflangs'>): TargetVerdict {
  const base = { ...p, status: t.status, finalUrl: t.finalUrl || null };
  if (!t.status) return { ...base, verdict: 'unreachable', detail: t.error || 'No answer' };
  if (t.redirects.length) return { ...base, verdict: 'redirect', detail: `Redirects to ${t.finalUrl}` };
  if (t.status >= 400) return { ...base, verdict: 'error', detail: `HTTP ${t.status}` };
  if (t.noindex) return { ...base, verdict: 'noindex', detail: 'The target is noindex' };
  if (t.canonical && identity(t.canonical) !== identity(p.target)) return { ...base, verdict: 'canonicalised', detail: `Canonical points to ${t.canonical}` };
  const back = (t.hreflangs ?? []).some((a) => identity(a.href) === identity(p.page));
  if (!back) return { ...base, verdict: 'missing-return', detail: 'The target does not declare a return hreflang to the source page (HTML and Link header checked; sitemap not read)' };
  return { ...base, verdict: 'ok', detail: 'Reciprocal and indexable' };
}

export async function checkTargets(pairs: TargetPair[], config: FetchConfig = { userAgent: 'googlebot-smartphone', render: 'html' }): Promise<TargetVerdict[]> {
  const list = pairs.filter((p) => identity(p.page) && identity(p.target)).slice(0, MAX_TARGETS);
  const targets = [...new Set(list.map((p) => identity(p.target)!))];
  const pages = new Map<string, CrawledPage | { error: string }>();
  await pool(targets, 4, async (t) => { try { pages.set(t, await crawlPage(t, config)); } catch (e) { pages.set(t, { error: e instanceof Error ? e.message : 'failed' }); } });
  return list.map((p) => {
    const t = pages.get(identity(p.target)!);
    if (!t || !('status' in t)) return { ...p, status: 0, finalUrl: null, verdict: 'unreachable' as const, detail: (t as { error?: string })?.error ?? 'Not fetched' };
    return judgeTarget(p, t);
  });
}
