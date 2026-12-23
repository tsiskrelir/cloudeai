// lib/audit/analyzers/technical.ts
import type { TechnicalData } from '../types';
import { engineDirectives } from '../../crawl/extract';
import { parseRobotsTxt, blocksEverything, isAllowed, otherDirectiveNotes } from '../../checks/robots';
import { AuditOptions, headerValue } from '../shared';
import { analyzeCanonical } from '../../checks/canonical';
import { xRobotsTagNoindex } from '../../checks/hreflang';

export function analyzeTechnical(doc: Document, sourceUrl: string, htmlLower: string, options?: AuditOptions): TechnicalData {
  const title = doc.querySelector('title')?.textContent?.trim() || '';
  const h1Element = doc.querySelector('h1');
  const visibleTitle = h1Element?.textContent?.trim() || title; // H1 is the visible title, fallback to <title>
  const metaDesc = doc.querySelector('head meta[name="description" i]')?.getAttribute('content')?.trim() || '';
  const canonical = analyzeCanonical(doc, sourceUrl, headerValue(options?.headers, 'link'));

  const robotsMeta = Array.from(doc.querySelectorAll('head meta[name="robots" i]')).map(e => e.getAttribute('content') || '').join(', ').toLowerCase() || null;
  const googlebotMeta = Array.from(doc.querySelectorAll('head meta[name="googlebot" i]')).map(e => e.getAttribute('content') || '').join(', ').toLowerCase();
  const viewport = doc.querySelector('meta[name="viewport" i]')?.getAttribute('content') || null;
  const headerCharset = headerValue(options?.headers, 'content-type')?.match(/charset=["']?([\w-]+)/i)?.[1] || null;
  const charset = doc.querySelector('meta[charset]')?.getAttribute('charset')
    || doc.querySelector('meta[http-equiv="content-type" i]')?.getAttribute('content')?.match(/charset=([\w-]+)/i)?.[1]
    || headerCharset;
  const language = doc.documentElement?.getAttribute('lang')?.trim() || null;
  const robotsTxt = options?.robotsTxt;

  // X-Robots-Tag: "noindex" or "googlebot: noindex" applies to Google; "otherbot: noindex" does not.
  const xRobotsTag = headerValue(options?.headers, 'x-robots-tag');
  const xRobotsNoindex = xRobotsTagNoindex(xRobotsTag);
  const metaNoindex = /\b(noindex|none)\b/.test(robotsMeta || '') || /\b(noindex|none)\b/.test(googlebotMeta);

  const robots = robotsTxt != null ? parseRobotsTxt(robotsTxt) : null;
  let pagePath = '/';
  try {
    const u = new URL(sourceUrl);
    pagePath = u.pathname + u.search;
  } catch {
    /* pasted HTML */
  }

  return {
    title: { value: title, visibleTitle, length: title.length, isOptimal: title.length >= 30 && title.length <= 60 },
    metaDesc: { value: metaDesc, length: metaDesc.length, isOptimal: metaDesc.length >= 120 && metaDesc.length <= 160 },
    canonical,
    robots: { meta: robotsMeta, hasNoindex: metaNoindex || xRobotsNoindex, hasNofollow: /\b(nofollow|none)\b/.test(robotsMeta || ''), xRobotsTag, engines: engineDirectives(Array.from(doc.querySelectorAll('meta[name]')).map((m) => ({ name: (m.getAttribute('name') || '').trim().toLowerCase(), content: (m.getAttribute('content') || '').trim() })), xRobotsTag ?? undefined) },
    robotsTxt: {
      state: options?.robotsTxtState ?? (robotsTxt != null ? 'found' : undefined),
      found: robotsTxt != null,
      content: robotsTxt?.substring(0, 5000) ?? null,
      ...(robots ? { errors: robots.errors.slice(0, 20), warnings: robots.warnings.slice(0, 20), notes: otherDirectiveNotes(robotsTxt ?? '') } : {}),
      blocksAll: robots ? blocksEverything(robots) : false,
      blocksPage: robots ? !isAllowed(robots, pagePath) : false,
      blocksBingbot: robots ? !isAllowed(robots, pagePath, 'bingbot') : false,
      hasSitemap: !!robots && robots.sitemaps.length > 0,
      sitemaps: robots?.sitemaps ?? [],
    },
    sitemap: { found: options?.sitemapFound ?? false, url: null },
    llmsTxt: { found: options?.llmsTxtFound ?? false, mentioned: htmlLower.includes('llms.txt') || htmlLower.includes('llms-txt') },
    language, charset,
    viewport: { content: viewport, isMobileOptimized: /\bwidth\s*=\s*device-width\b/i.test(viewport || '') },
    favicon: !!doc.querySelector('link[rel~="icon" i], link[rel="shortcut icon" i], link[rel~="apple-touch-icon" i]'),
    appleTouchIcon: !!doc.querySelector('link[rel="apple-touch-icon"]'),
    manifestJson: !!doc.querySelector('link[rel="manifest"]'),
    themeColor: doc.querySelector('meta[name="theme-color"]')?.getAttribute('content') || null,
  };
}

