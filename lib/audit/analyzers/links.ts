// lib/audit/analyzers/links.ts
import type { LinkData } from '../types';
import { PATTERNS } from '../../checks/patterns';

const GENERIC_ANCHORS = new Set(PATTERNS.GENERIC_ANCHORS);

export function analyzeLinks(doc: Document, sourceUrl: string): LinkData {
  const links = Array.from(doc.querySelectorAll('a[href]'));
  let sourceHost = '';
  let baseUrl = '';
  let sourceProtocol = '';
  try {
    const parsed = new URL(sourceUrl);
    sourceHost = parsed.hostname;
    baseUrl = `${parsed.protocol}//${parsed.host}`;
    sourceProtocol = parsed.protocol;
  } catch {}

  let internal = 0, external = 0, samePage = 0, contact = 0, other = 0, broken = 0, genericAnchors = 0, nofollow = 0, sponsored = 0, ugc = 0, unsafeExternalCount = 0;
  const brokenList: { href: string; text: string; status: number; reason: string; htmlTag: string }[] = [];
  const genericAnchorsList: { text: string; href: string }[] = [];
  const internalUrls: { href: string; text: string }[] = []; // For redirect checking
  const externalUrls: { href: string; text: string }[] = []; // For 404 checking
  const paginationUrls: { href: string; text: string }[] = [];
  const paginationSet = new Set<string>();
  const normalizeProtocolRelativeUrl = (href: string) => {
    if (!href.startsWith('//')) return href;
    const protocol = sourceProtocol || 'https:';
    return `${protocol}${href}`;
  };

  const resolveInternalUrl = (href: string): string => {
    if (href.startsWith('http')) {
      try {
        const linkHost = new URL(href).hostname;
        if (linkHost === sourceHost) return href;
      } catch {}
      return '';
    }
    if (href.startsWith('//')) {
      try {
        const normalizedHref = normalizeProtocolRelativeUrl(href);
        const linkHost = new URL(normalizedHref).hostname;
        if (linkHost === sourceHost) return normalizedHref;
      } catch {}
      return '';
    }
    if (href.startsWith('/')) return baseUrl + href;
    if (href.startsWith('./') || (!href.includes(':') && href && !href.startsWith('#'))) {
      try { return new URL(href, sourceUrl).href; } catch {}
    }
    return '';
  };

  links.forEach((a) => {
    const href = a.getAttribute('href') || '';
    const text = a.textContent?.trim() || '';
    const textLower = text.toLowerCase();
    const rel = a.getAttribute('rel') || '';

    // Check for empty/invalid hrefs (but NOT anchor links starting with #)
    if (PATTERNS.EMPTY_HREFS.includes(href)) {
      broken++;
      const reason = href === '' ? 'Empty href attribute' :
                     href.startsWith('javascript:') ? 'JavaScript void link (not crawlable)' :
                     href === 'about:blank' ? 'about:blank is not a valid link' : 'Invalid href';
      const displayText = text.substring(0, 60) || '(no text)';
      const displayHref = href === '' ? '""' : href;
      const htmlTag = `<a href="${displayHref}">${displayText}</a>`;
      brokenList.push({ href: displayHref, text: displayText, status: 0, reason, htmlTag });
    }

    // Track internal vs external and collect full internal URLs
    let isInternal = false;
    let fullUrl = '';
    if (href.startsWith('http') || href.startsWith('//')) {
      const normalizedHref = normalizeProtocolRelativeUrl(href);
      try {
        const linkHost = new URL(normalizedHref).hostname;
        if (linkHost === sourceHost) {
          isInternal = true;
          fullUrl = normalizedHref;
        } else {
          external++;
          // Collect external URLs for 404 checking and display
          if (externalUrls.length < 50) {
            externalUrls.push({ href: normalizedHref, text: text.substring(0, 80) });
          }
        }
      } catch {}
    } else if (href.startsWith('/')) {
      isInternal = true;
      fullUrl = baseUrl + href;
    } else if (href.startsWith('./') || (!href.includes(':') && href && !href.startsWith('#'))) {
      isInternal = true;
      try { fullUrl = new URL(href, sourceUrl).href; } catch {}
    } else if (href.startsWith('#') && href.length > 1) {
      samePage++;
    } else if (/^(mailto|tel|sms):/i.test(href)) {
      contact++;
    } else {
      other++;
    }

    if (isInternal) {
      internal++;
      if (fullUrl && !href.includes('#') && internalUrls.length < 50) {
        internalUrls.push({ href: fullUrl, text: text.substring(0, 80) });
      }
    }

    if (GENERIC_ANCHORS.has(textLower.replace(/\s+/g, ' ').replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, ''))) { genericAnchors++; genericAnchorsList.push({ text: textLower, href: href.substring(0, 50) }); }
    if (rel.includes('nofollow')) nofollow++;
    if (rel.includes('sponsored')) sponsored++;
    if (rel.includes('ugc')) ugc++;
    // Only external targets matter, and only for old browsers: since 2021 all major
    // browsers treat target="_blank" as noopener by default.
    if (!isInternal && /^(https?:)?\/\//i.test(href) && a.getAttribute('target') === '_blank' && !/\bno(opener|referrer)\b/.test(rel)) unsafeExternalCount++;
  });

  const paginationSelectors = [
    'link[rel="prev"][href]',
    'link[rel="next"][href]',
    'a[rel="prev"][href]',
    'a[rel="next"][href]',
    'nav[aria-label*="pagination" i] a[href]',
    '.pagination a[href]',
    '.pager a[href]',
    '.page-numbers[href]',
    '.page-numbers a[href]'
  ];

  doc.querySelectorAll(paginationSelectors.join(',')).forEach((el) => {
    const href = el.getAttribute('href');
    if (!href || href.includes('#')) return;
    const fullUrl = resolveInternalUrl(href);
    if (!fullUrl) return;
    if (paginationSet.has(fullUrl)) return;
    paginationSet.add(fullUrl);
    const text = el.textContent?.trim() || '';
    paginationUrls.push({ href: fullUrl, text: text.substring(0, 80) });
  });

  return {
    total: links.length, internal, external, samePage, contact, other, broken, brokenList: brokenList.slice(0, 10),
    genericAnchors, genericAnchorsList: genericAnchorsList.slice(0, 10),
    nofollow, sponsored, ugc, unsafeExternalCount,
    hasFooterLinks: !!doc.querySelector('footer a'), hasNavLinks: !!doc.querySelector('nav a'),
    internalUrls: internalUrls.slice(0, 50), // For redirect checking and display
    externalUrls: externalUrls.slice(0, 50), // For 404 checking and display
    paginationUrls: paginationUrls.slice(0, 20), // For pagination-specific checks
    redirectLinks: 0, redirectList: [] as { href: string; text: string; status: number; location: string }[],
    brokenExternalLinks: 0, brokenExternalList: [] as { href: string; text: string; status: number; error?: string }[]
  };
}
