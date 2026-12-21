// lib/audit/analyzers/performance.ts
import type { PerformanceData } from '../types';


export function analyzePerformance(doc: Document, html: string, htmlLower: string): PerformanceData {
  const scripts = doc.querySelectorAll('script');
  const stylesheets = doc.querySelectorAll('link[rel="stylesheet"]');
  const headScripts = doc.querySelectorAll('head script[src]');
  const renderBlockingScripts = Array.from(headScripts).filter((s) => {
    const type = (s.getAttribute('type') || '').trim().toLowerCase();
    const isClassicJs = !type || /^(text|application)\/(x-)?(java|ecma)script$/.test(type);
    return isClassicJs && !s.hasAttribute('async') && !s.hasAttribute('defer');
  }).length;
  const preloads = doc.querySelectorAll('link[rel="preload"]');
  const preloadsWithoutAs = Array.from(preloads).filter((link) => !link.getAttribute('as')).length;
  const fontFaces = html.match(/@font-face\s*\{[^}]*\}/gi) || [];
  const fontsWithoutDisplay = fontFaces.filter((ff) => !ff.includes('font-display')).length;
  const htmlSize = new Blob([html]).size;
  const estimatedWeight = htmlSize > 1000000 ? `${(htmlSize / 1000000).toFixed(2)} MB` : `${(htmlSize / 1000).toFixed(2)} KB`;

  return {
    totalScripts: scripts.length, totalStylesheets: stylesheets.length, renderBlockingScripts, renderBlockingStyles: stylesheets.length,
    asyncScripts: doc.querySelectorAll('script[async]').length, deferScripts: doc.querySelectorAll('script[defer]').length, moduleScripts: doc.querySelectorAll('script[type="module"]').length,
    inlineScripts: doc.querySelectorAll('script:not([src])').length, inlineStyles: doc.querySelectorAll('style').length,
    preloads: preloads.length, preloadsWithoutAs, preconnects: doc.querySelectorAll('link[rel="preconnect"]').length, prefetches: doc.querySelectorAll('link[rel="prefetch"]').length, dnsPrefetches: doc.querySelectorAll('link[rel="dns-prefetch"]').length,
    fontsWithoutDisplay, webFonts: doc.querySelectorAll('link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]').length,
    criticalCssInlined: doc.querySelectorAll('style').length > 0, hasServiceWorker: htmlLower.includes('serviceworker') || htmlLower.includes('service-worker'), htmlSize, estimatedWeight,
  };
}

