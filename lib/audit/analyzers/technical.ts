// lib/audit/analyzers/technical.ts
import type { TechnicalData } from '../types';
import { parseRobotsTxt, blocksEverything, isAllowed } from '../../checks/robots';
import { AuditOptions, headerValue, getCanonicalLinks } from '../shared';

export function analyzeTechnical(doc: Document, sourceUrl: string, htmlLower: string, options?: AuditOptions): TechnicalData {
  const title = doc.querySelector('title')?.textContent?.trim() || '';
  const h1Element = doc.querySelector('h1');
  const visibleTitle = h1Element?.textContent?.trim() || title; // H1 is the visible title, fallback to <title>
  const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || '';
  const canonicals = getCanonicalLinks(doc);
  const canonicalHref = canonicals[0]?.getAttribute('href')?.trim() || null;
  let isCrossDomain = false;
  if (canonicalHref && sourceUrl) {
    try {
      isCrossDomain = new URL(canonicalHref, sourceUrl).hostname !== new URL(sourceUrl).hostname;
    } catch {}
  }

  const robotsMeta = doc.querySelector('meta[name="robots" i]')?.getAttribute('content')?.toLowerCase() || null;
  const googlebotMeta = doc.querySelector('meta[name="googlebot" i]')?.getAttribute('content')?.toLowerCase() || '';
  const viewport = doc.querySelector('meta[name="viewport" i]')?.getAttribute('content') || null;
  const headerCharset = headerValue(options?.headers, 'content-type')?.match(/charset=["']?([\w-]+)/i)?.[1] || null;
  const charset = doc.querySelector('meta[charset]')?.getAttribute('charset')
    || doc.querySelector('meta[http-equiv="content-type" i]')?.getAttribute('content')?.match(/charset=([\w-]+)/i)?.[1]
    || headerCharset;
  const language = doc.documentElement?.getAttribute('lang')?.trim() || null;
  const robotsTxt = options?.robotsTxt;

  // X-Robots-Tag: "noindex" or "googlebot: noindex" applies to Google; "otherbot: noindex" does not.
  const xRobotsTag = headerValue(options?.headers, 'x-robots-tag');
  let xRobotsNoindex = false;
  if (xRobotsTag) {
    let agent: string | null = null;
    for (const token of xRobotsTag.toLowerCase().split(/\s*,\s*/)) {
      const m = token.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
      let directive = token;
      if (m && !/^(unavailable_after|max-snippet|max-image-preview|max-video-preview)$/.test(m[1])) {
        agent = m[1];
        directive = m[2];
      }
      if ((agent === null || agent === 'googlebot') && /^(noindex|none)$/.test(directive.trim())) xRobotsNoindex = true;
    }
  }
  const metaNoindex = /\b(noindex|none)\b/.test(robotsMeta || '') || /\b(noindex|none)\b/.test(googlebotMeta);

  const robots = robotsTxt ? parseRobotsTxt(robotsTxt) : null;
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
    canonical: { href: canonicalHref, count: canonicals.length, isCrossDomain },
    robots: { meta: robotsMeta, hasNoindex: metaNoindex || xRobotsNoindex, hasNofollow: /\b(nofollow|none)\b/.test(robotsMeta || ''), xRobotsTag },
    robotsTxt: {
      found: robotsTxt != null,
      content: robotsTxt?.substring(0, 5000) ?? null,
      blocksAll: robots ? blocksEverything(robots) : false,
      blocksPage: robots ? !isAllowed(robots, pagePath) : false,
      hasSitemap: !!robots && robots.sitemaps.length > 0,
      sitemaps: robots?.sitemaps ?? [],
    },
    sitemap: { found: options?.sitemapFound ?? false, url: null },
    llmsTxt: { found: options?.llmsTxtFound ?? false, mentioned: htmlLower.includes('llms.txt') || htmlLower.includes('llms-txt') },
    language, charset,
    viewport: { content: viewport, isMobileOptimized: viewport?.includes('width=device-width') ?? false },
    favicon: !!doc.querySelector('link[rel~="icon" i], link[rel="shortcut icon" i], link[rel~="apple-touch-icon" i]'),
    appleTouchIcon: !!doc.querySelector('link[rel="apple-touch-icon"]'),
    manifestJson: !!doc.querySelector('link[rel="manifest"]'),
    themeColor: doc.querySelector('meta[name="theme-color"]')?.getAttribute('content') || null,
  };
}
