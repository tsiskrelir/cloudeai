// lib/audit/analyzers/performance.ts
import type { PerformanceData } from '../types';

/** Where a script blocks: 'head' delays the first render, 'body' pauses parsing; null when it does not block. */
export function scriptBlocking(script: Element): 'head' | 'body' | null {
  if (!script.hasAttribute('src') || script.hasAttribute('async') || script.hasAttribute('defer')) return null;
  const type = (script.getAttribute('type') || '').trim().toLowerCase();
  const isClassicJs = !type || /^(text|application)\/(x-)?(java|ecma)script$/.test(type);
  if (!isClassicJs) return null; // modules are deferred; JSON, templates etc. are not run
  return script.closest('head') ? 'head' : 'body';
}

export function isRenderBlockingStylesheet(link: Element): boolean {
  if (!link.closest('head') || link.hasAttribute('disabled')) return false;
  return !/^\s*print\s*$/i.test(link.getAttribute('media') || ''); // print-only sheets do not block
}

export function analyzePerformance(doc: Document, html: string, htmlLower: string): PerformanceData {
  const scripts = doc.querySelectorAll('script');
  const stylesheets = doc.querySelectorAll('link[rel="stylesheet"]');
  const blocking = Array.from(doc.querySelectorAll('script[src]')).map(scriptBlocking);
  const renderBlockingScripts = blocking.filter((b) => b === 'head').length;
  const parserBlockingBodyScripts = blocking.filter((b) => b === 'body').length;
  const preloads = doc.querySelectorAll('link[rel="preload"]');
  const preloadsWithoutAs = Array.from(preloads).filter((link) => !link.getAttribute('as')).length;
  const fontFaces = html.match(/@font-face\s*\{[^}]*\}/gi) || [];
  const fontsWithoutDisplay = fontFaces.filter((ff) => !ff.includes('font-display')).length;
  const htmlSize = new Blob([html]).size;
  const estimatedWeight = htmlSize > 1000000 ? `${(htmlSize / 1000000).toFixed(2)} MB` : `${(htmlSize / 1000).toFixed(2)} KB`;

  return {
    totalScripts: scripts.length, totalStylesheets: stylesheets.length, renderBlockingScripts, parserBlockingBodyScripts, renderBlockingStyles: Array.from(stylesheets).filter(isRenderBlockingStylesheet).length,
    asyncScripts: doc.querySelectorAll('script[async]').length, deferScripts: doc.querySelectorAll('script[defer]').length, moduleScripts: doc.querySelectorAll('script[type="module"]').length,
    inlineScripts: doc.querySelectorAll('script:not([src])').length, inlineStyles: doc.querySelectorAll('style').length,
    preloads: preloads.length, preloadsWithoutAs, preconnects: doc.querySelectorAll('link[rel="preconnect"]').length, prefetches: doc.querySelectorAll('link[rel="prefetch"]').length, dnsPrefetches: doc.querySelectorAll('link[rel="dns-prefetch"]').length,
    fontsWithoutDisplay, webFonts: doc.querySelectorAll('link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]').length,
    criticalCssInlined: doc.querySelectorAll('style').length > 0, hasServiceWorker: htmlLower.includes('serviceworker') || htmlLower.includes('service-worker'), htmlSize, estimatedWeight,
  };
}

