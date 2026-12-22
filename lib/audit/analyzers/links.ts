// lib/audit/analyzers/links.ts
import type { LinkData, LinkItem } from '../types';
import { PATTERNS } from '../../checks/patterns';

const GENERIC_ANCHORS = new Set(PATTERNS.GENERIC_ANCHORS);

// Second-level labels under which domains are registered (example.co.uk, example.com.ge).
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'gob', 'gv', 'or', 'ne', 'go', 'nic', 'mil', 'biz', 'info', 'in', 'kiev', 'msk', 'spb']);

/** The registrable domain of a host, without a public-suffix list: good enough to tell one site from another. */
export function siteOf(host: string): string {
  const h = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  if (!h || /^[\d.]+$/.test(h) || h.includes(':')) return h;
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const take = parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-take).join('.');
}

export function analyzeLinks(doc: Document, sourceUrl: string): LinkData {
  const links = Array.from(doc.querySelectorAll('a[href]'));
  let sourceHost = '';
  try { sourceHost = new URL(sourceUrl).host; } catch {}
  let internal = 0, external = 0, samePage = 0, contact = 0, other = 0, broken = 0, genericAnchors = 0, nofollow = 0, sponsored = 0, ugc = 0, unsafeExternalCount = 0;
  const brokenList: { href: string; text: string; status: number; reason: string; htmlTag: string }[] = [];
  const genericAnchorsList: { text: string; href: string }[] = [];
  const internalUrls = new Map<string, LinkItem>();
  const externalUrls = new Map<string, LinkItem>();
  const site = siteOf(sourceHost);
  const paginationUrls: { href: string; text: string }[] = [];
  const paginationSet = new Set<string>();
  const resolve = (href: string): URL | null => {
    try { const u = new URL(href, doc.baseURI); if (!/^https?:$/.test(u.protocol)) return null; u.hash = ''; return u; } catch { return null; }
  };
  const resolveInternalUrl = (href: string): string => { const u = resolve(href); return u && u.host === sourceHost ? u.href : ''; };

  links.forEach((a) => {
    const href = (a.getAttribute('href') || '').trim();
    const text = a.textContent?.replace(/\s+/g, ' ').trim() || '';
    // An image link's anchor text is the image's alt text.
    const imgAlt = text ? '' : (a.querySelector('img[alt]')?.getAttribute('alt') || '').trim();
    const anchor = text || (imgAlt ? `[image] ${imgAlt}` : a.querySelector('img, svg') ? '[image without alt]' : a.getAttribute('aria-label') ? `[aria-label] ${a.getAttribute('aria-label')}` : '');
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

    // Resolve against document base, preserve URL identity, deduplicate network targets.
    let isInternal = false;
    if (href.startsWith('#')) samePage++;
    else if (/^(mailto|tel|sms):/i.test(href)) contact++;
    else {
      const u = href ? resolve(href) : null;
      if (u && sourceHost) {
        // The same site: this host, its www variant, or another subdomain of the same domain.
        isInternal = u.host === sourceHost || (!!site && siteOf(u.host) === site);
        if (isInternal) internal++; else external++;
        const targets = isInternal ? internalUrls : externalUrls;
        const seen = targets.get(u.href);
        const relNorm = rel.toLowerCase().split(/\s+/).filter(Boolean);
        if (!seen) {
          targets.set(u.href, {
            href: u.href, text: anchor.substring(0, 80), count: 1, anchors: anchor ? [anchor.substring(0, 80)] : [],
            ...(relNorm.length ? { rel: relNorm.join(' ') } : {}), ...(a.getAttribute('target') ? { target: a.getAttribute('target')! } : {}),
            ...(isInternal && u.host !== sourceHost ? { otherHost: true } : {}),
          });
        } else {
          seen.count = (seen.count ?? 1) + 1;
          if (anchor && seen.anchors && seen.anchors.length < 5 && !seen.anchors.includes(anchor.substring(0, 80))) seen.anchors.push(anchor.substring(0, 80));
          // Mixed attributes across occurrences: keep every rel value seen.
          if (relNorm.length) seen.rel = [...new Set([...(seen.rel ? seen.rel.split(' ') : []), ...relNorm])].join(' ');
        }
      } else if (!sourceHost && href && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//')) internal++;
      else other++;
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
    if (!href || href.startsWith('#')) return;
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
    internalTargetCount: new Set([...internalUrls.keys(), ...paginationSet]).size, externalTargetCount: externalUrls.size,
    internalUrls: [...internalUrls.values()].slice(0, 300), // For redirect checking and display
    externalUrls: [...externalUrls.values()].slice(0, 300), // For 404 checking and display
    paginationUrls: paginationUrls.slice(0, 20), // For pagination-specific checks
    redirectLinks: 0, redirectList: [] as { href: string; text: string; status: number; location: string }[],
    brokenExternalLinks: 0, brokenExternalList: [] as { href: string; text: string; status: number; error?: string }[]
  };
}

