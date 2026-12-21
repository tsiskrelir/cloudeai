// lib/audit/analyzers/platform.ts
import { PATTERNS } from '../../checks/patterns';
import type { RenderMethod, PlatformData } from '../types';

export function analyzePlatform(doc: Document, html: string, htmlLower: string, visibleWords: number): PlatformData {
  const cms: string[] = [], frameworks: string[] = [], analytics: string[] = [], advertising: string[] = [];
  const detect = (list: { name: string; patterns: RegExp[] }[], into: string[]) =>
    list.forEach((t) => { if (t.patterns.some((p) => p.test(html))) into.push(t.name); });
  detect(PATTERNS.CMS, cms);
  detect(PATTERNS.FRAMEWORKS, frameworks);
  detect(PATTERNS.ANALYTICS, analytics);
  detect(PATTERNS.ADVERTISING, advertising);

  // Client-side rendered: an app mount point and almost no text in the HTML that was served.
  const hasAppRoot = !!doc.querySelector('#root, #app, #__next, #__nuxt, [data-reactroot], [ng-version], app-root');
  const hasScripts = doc.querySelectorAll('script[src]').length > 0;
  const isCSR = hasAppRoot && hasScripts && visibleWords < 50;

  const root = doc.documentElement;
  const hasAMP = !!root && (root.hasAttribute('amp') || root.hasAttribute('⚡')) || !!doc.querySelector('link[rel="amphtml" i]');

  const renderMethod: RenderMethod = isCSR ? 'csr' : 'ssr';
  return { cms: [...new Set(cms)], frameworks: [...new Set(frameworks)], analytics: [...new Set(analytics)], advertising: [...new Set(advertising)], renderMethod, isCSR, isPWA: !!doc.querySelector('link[rel="manifest" i]') && htmlLower.includes('serviceworker'), hasAMP };
}
