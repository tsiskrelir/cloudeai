// lib/audit/analyzers/platform.ts
import { PATTERNS } from '../../checks/patterns';
import type { RenderMethod, PlatformData } from '../types';

export function analyzePlatform(doc: Document, htmlLower: string, visibleWords: number): PlatformData {
  const cms: string[] = [], frameworks: string[] = [], analytics: string[] = [], advertising: string[] = [];
  PATTERNS.CMS.forEach((c) => { if (c.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) cms.push(c.name); });
  PATTERNS.FRAMEWORKS.forEach((f) => { if (f.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) frameworks.push(f.name); });
  PATTERNS.ANALYTICS.forEach((a) => { if (a.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) analytics.push(a.name); });
  PATTERNS.ADVERTISING.forEach((a) => { if (a.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) advertising.push(a.name); });

  // Client-side rendered: an app mount point and almost no text in the HTML that was served.
  const hasAppRoot = !!doc.querySelector('#root, #app, #__next, #__nuxt, [data-reactroot], [ng-version], app-root');
  const hasScripts = doc.querySelectorAll('script[src]').length > 0;
  const isCSR = hasAppRoot && hasScripts && visibleWords < 50;

  const html = doc.documentElement;
  const hasAMP = !!html && (html.hasAttribute('amp') || html.hasAttribute('⚡')) || !!doc.querySelector('link[rel="amphtml" i]');

  const renderMethod: RenderMethod = isCSR ? 'csr' : 'ssr';
  return { cms: [...new Set(cms)], frameworks: [...new Set(frameworks)], analytics: [...new Set(analytics)], advertising: [...new Set(advertising)], renderMethod, isCSR, isPWA: !!doc.querySelector('link[rel="manifest" i]') && htmlLower.includes('serviceworker'), hasAMP };
}
