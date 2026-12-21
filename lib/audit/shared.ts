// lib/audit/shared.ts
// Helpers and types shared by the analyzers, the issue list and the passed-check list.
import type { AuditResult, ContentData } from './types';
import type { LanguageGuess } from '../checks/language';

/** Content analysis plus the language guess the other analyzers need; the guess is not sent to clients. */
export type AnalyzedContent = ContentData & { languageGuess: LanguageGuess };

/** Everything the analyzers produce for one page: the input of collectIssues and collectPassed. */
export type PageAnalysis = Pick<
  AuditResult,
  'technical' | 'international' | 'links' | 'images' | 'schema' | 'social' | 'accessibility' | 'dom' | 'performance' | 'security' | 'platform' | 'trustSignals' | 'mobile' | 'urlStructure' | 'geo'
> & { content: AnalyzedContent };

export interface AuditOptions {
  robotsTxt?: string | null;
  sitemapFound?: boolean;
  llmsTxtFound?: boolean;
  /** Content of /llms.txt, when fetched. */
  llmsTxt?: string | null;
  /** Response headers of the page (lower-case names), when it was fetched. */
  headers?: Record<string, string | string[] | undefined>;
}

export const headerValue = (headers: AuditOptions['headers'], name: string): string | null => {
  const v = headers?.[name];
  if (v === undefined) return null;
  return Array.isArray(v) ? v.join(', ') : v;
};

export function getCanonicalLinks(doc: Document): HTMLLinkElement[] {
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel]'));
  return links.filter((link) => {
    const rel = link.getAttribute('rel');
    if (!rel) return false;
    return rel
      .split(/\s+/)
      .some((token) => token.toLowerCase() === 'canonical');
  });
}

/** Normalize a URL for comparison: lower case, no trailing slash, decoded path, www ignored. */
export function normalizeUrlForComparison(url: string | null | undefined): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    // Normalize www/non-www - remove www for comparison
    const hostname = parsed.hostname.replace(/^www\./, '');
    // Normalize path - decode percent-encoding and remove trailing slash
    const pathname = decodeURIComponent(parsed.pathname).replace(/\/$/, '') || '/';
    // Re-encode but keep it lowercase for comparison
    return `${parsed.protocol}//${hostname}${pathname}`.toLowerCase();
  } catch {
    try {
      // If URL parsing fails, try simple decoding
      const decoded = decodeURIComponent(url);
      return encodeURI(decoded).toLowerCase().replace(/\/$/, '').replace(/^(https?:\/\/)www\./, '$1');
    } catch {
      // If decoding fails, just lowercase and remove trailing slash
      return url.toLowerCase().replace(/\/$/, '').replace(/^(https?:\/\/)www\./, '$1');
    }
  }
}

/** Parse an inline style attribute into lower-case property → value (last one wins, !important dropped). */
export function parseInlineStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of style.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const value = part.slice(idx + 1).replace(/!important/i, '').trim();
    if (prop && value) out[prop] = value;
  }
  return out;
}
