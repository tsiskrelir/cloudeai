// lib/audit/analyzers/externalResources.ts
import type { ExternalResourcesData } from '../types';
import { scriptBlocking } from './performance';

export function analyzeExternalResources(doc: Document, sourceUrl: string): ExternalResourcesData {
  let sourceDomain = '';
  try {
    sourceDomain = new URL(sourceUrl).hostname;
  } catch {}

  const isThirdParty = (url: string): boolean => {
    try {
      const urlDomain = new URL(url, sourceUrl).hostname;
      return urlDomain !== sourceDomain;
    } catch {
      return false;
    }
  };

  const getDomain = (url: string): string => {
    try {
      return new URL(url, sourceUrl).hostname;
    } catch {
      return '';
    }
  };

  // CSS Files
  const stylesheets = doc.querySelectorAll('link[rel="stylesheet"]');
  const cssFiles: { url: string; isThirdParty: boolean }[] = [];

  stylesheets.forEach((link) => {
    const href = link.getAttribute('href');
    if (href) {
      cssFiles.push({
        url: href,
        isThirdParty: isThirdParty(href)
      });
    }
  });

  // JavaScript Files
  const scripts = doc.querySelectorAll('script[src]');
  const jsFiles: ExternalResourcesData['jsFiles'] = [];

  scripts.forEach((script) => {
    const src = script.getAttribute('src');
    if (src) {
      jsFiles.push({
        url: src,
        isThirdParty: isThirdParty(src),
        async: script.hasAttribute('async'),
        defer: script.hasAttribute('defer'),
        module: script.getAttribute('type') === 'module',
        blocking: scriptBlocking(script),
      });
    }
  });

  // Font Files
  const fontFiles: { url: string; format: string | null }[] = [];
  const googleFonts: string[] = [];

  // Check link tags for fonts
  doc.querySelectorAll('link[rel="preload"][as="font"], link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]').forEach((link) => {
    const href = link.getAttribute('href');
    if (href) {
      if (href.includes('fonts.googleapis.com')) {
        // Extract font family names from Google Fonts URL
        const familyMatch = href.match(/family=([^&]+)/);
        if (familyMatch) {
          const families = familyMatch[1].split('|').map(f => f.split(':')[0].replace(/\+/g, ' '));
          googleFonts.push(...families);
        }
      }
      fontFiles.push({
        url: href,
        format: href.includes('.woff2') ? 'woff2' : href.includes('.woff') ? 'woff' : href.includes('.ttf') ? 'ttf' : null
      });
    }
  });

  // Also check @font-face in style tags
  const styleTags = doc.querySelectorAll('style');
  styleTags.forEach((style) => {
    const content = style.textContent || '';
    const fontFaceMatches = content.match(/url\(['"]?([^'")\s]+\.(woff2?|ttf|otf|eot))['"]?\)/gi) || [];
    fontFaceMatches.forEach((match) => {
      const urlMatch = match.match(/url\(['"]?([^'")\s]+)['"]?\)/);
      if (urlMatch) {
        fontFiles.push({
          url: urlMatch[1],
          format: urlMatch[1].includes('.woff2') ? 'woff2' : urlMatch[1].includes('.woff') ? 'woff' : 'other'
        });
      }
    });
  });

  // Collect all third-party domains
  const thirdPartyDomainsSet = new Set<string>();

  cssFiles.forEach((f) => {
    if (f.isThirdParty) thirdPartyDomainsSet.add(getDomain(f.url));
  });
  jsFiles.forEach((f) => {
    if (f.isThirdParty) thirdPartyDomainsSet.add(getDomain(f.url));
  });
  fontFiles.forEach((f) => {
    const domain = getDomain(f.url);
    if (domain && domain !== sourceDomain) thirdPartyDomainsSet.add(domain);
  });

  // Also check images for third-party domains
  doc.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src');
    if (src && isThirdParty(src)) {
      thirdPartyDomainsSet.add(getDomain(src));
    }
  });

  const thirdPartyDomains = Array.from(thirdPartyDomainsSet).filter(Boolean);

  // Suggest preconnects for frequently used third-party domains
  const suggestedPreconnects: string[] = [];
  thirdPartyDomains.forEach((domain) => {
    // Check if already has preconnect
    const hasPreconnect = !!doc.querySelector(`link[rel="preconnect"][href*="${domain}"]`);
    if (!hasPreconnect && domain) {
      suggestedPreconnects.push(domain);
    }
  });

  return {
    cssFiles,
    cssCount: cssFiles.length,
    jsFiles,
    jsCount: jsFiles.length,
    fontFiles,
    fontCount: fontFiles.length,
    googleFonts: [...new Set(googleFonts)],
    thirdPartyDomains,
    thirdPartyCount: thirdPartyDomains.length,
    suggestedPreconnects: suggestedPreconnects.slice(0, 5)
  };
}
