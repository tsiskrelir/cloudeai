import type { HreflangAnnotation, SitemapAlternate } from './types';
import type { CrawlRecord } from './engine';
import { hreflangCodeProblem } from '../checks/isoCodes';

export const MAX_ALTERNATES = 250;
export function identity(value: string): string | null {
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.hash) return null;
    return u.href;
  } catch { return null; }
}
export function htmlAlternates(doc: Document, _base: string): HreflangAnnotation[] {
  return Array.from(doc.querySelectorAll('link[rel~="alternate" i][hreflang]')).map(el => ({
    lang: el.getAttribute('hreflang') ?? '', href: (el.getAttribute('href') ?? '').trim(), source: 'html', inBody: !el.closest('head'),
  }));
}
export function headerAlternates(header: string | string[] | undefined, _base: string): HreflangAnnotation[] {
  const value = Array.isArray(header) ? header.join(',') : header ?? '';
  // Commas within a quoted parameter or URI are not separators.
  const links = value.match(/<[^>]*>(?:[^,"<]|"[^"]*")*/g) ?? [];
  return links.flatMap(link => {
    const href = link.match(/^<([^>]*)>/)?.[1] ?? '';
    const params = [...link.matchAll(/;\s*([\w-]+)\s*=\s*(?:"([^"]*)"|([^;,\s]+))/g)];
    const get = (name: string) => params.find(p => p[1].toLowerCase() === name)?.slice(2).find(v => v !== undefined);
    const lang = get('hreflang');
    return lang !== undefined && get('rel')?.toLowerCase().split(/\s+/).includes('alternate') ? [{ lang, href: href.trim(), source: 'http' as const }] : [];
  });
}
export type HreflangSeverity = 'high' | 'medium' | 'advice';
export interface HreflangProblem {
  code: string; severity: HreflangSeverity; page: string; lang: string; target: string; detail: string;
}
export interface HreflangReport {
  pages: number; declarations: number; verified: number; unverified: number; problems: HreflangProblem[];
  annotations: { page: string; lang: string; target: string; source: string }[];
}
export function validateHreflang(records: CrawlRecord[], sitemap: SitemapAlternate[] = [], sitemapIncomplete = false): HreflangReport {
  const byUrl = new Map(records.map(r => [identity(r.key), r]));
  const declarations = new Map<string, HreflangAnnotation[]>();
  for (const r of records) if (!r.redirects.length && r.hreflangs?.length) declarations.set(r.key, [...r.hreflangs]);
  for (const { page, ...a } of sitemap) {
    const key = identity(page);
    if (!key) continue;
    const list = declarations.get(key) ?? [];
    list.push(a);
    declarations.set(key, list);
  }
  const out: HreflangReport = { pages: declarations.size, declarations: 0, verified: 0, unverified: 0, problems: [], annotations: [] };
  const problem = (code: string, severity: HreflangSeverity, page: string, lang: string, target: string, detail: string) => out.problems.push({ code, severity, page, lang, target, detail });
  const valid = (a: HreflangAnnotation) => !a.inBody && !hreflangCodeProblem(a.lang) && identity(a.href) !== null;
  function targetReason(r: CrawlRecord): string | null {
    if (r.redirects.length || (r.status >= 300 && r.status < 400)) return 'Target redirects';
    if (r.status >= 400) return 'Target returned HTTP ' + r.status;
    if (r.noindex || r.directives?.engines?.google.noindex) return 'Target is noindex';
    if (r.canonical && identity(r.canonical) !== identity(r.key)) return 'Target canonical points elsewhere';
    return null;
  }
  for (const [page, list] of declarations) {
    const source = byUrl.get(identity(page));
    const unknownSource = !source || !source.ms || !!source.error || !!source.blockedByRobots || !!source.renderIncomplete || !!source.hreflangsTruncated;
    const sourceReason = source && targetReason(source);
    if (sourceReason) problem('nonindexable-source', 'high', page, '', page, sourceReason.replace('Target', 'Source'));
    const perMethod = new Map<string, Set<string>>();
    const byLang = new Map<string, Set<string>>();
    const validList = list.filter(valid);
    for (const a of list) {
      out.declarations++;
      const lang = a.lang.trim().toLowerCase(), target = identity(a.href);
      out.annotations.push({ page, lang: a.lang, target: a.href, source: a.source });
      const codeProblem = hreflangCodeProblem(a.lang);
      if (codeProblem) problem('invalid-code', 'high', page, a.lang, a.href, codeProblem);
      if (!target) problem('invalid-url', 'high', page, a.lang, a.href, 'Use an absolute HTTP(S) URL without credentials or a fragment');
      if (a.inBody) problem('outside-head', 'high', page, a.lang, a.href, 'HTML declaration is outside the head');
      if (!valid(a) || !target) continue;
      const method = a.source + ':' + lang;
      const m = perMethod.get(method) ?? new Set<string>();
      if (m.has(target)) problem('duplicate', 'medium', page, lang, target, 'Duplicate declaration in ' + a.source);
      m.add(target); perMethod.set(method, m);
      const t = byLang.get(lang) ?? new Set<string>(); t.add(target); byLang.set(lang, t);
      const r = byUrl.get(target);
      if (!r || !r.ms || r.blockedByRobots || !r.status || (r.error && r.status < 400)) {
        out.unverified++; problem('target-unverified', 'advice', page, lang, target, 'Target not successfully observed in this crawl (may be outside scope)'); continue;
      }
      const why = targetReason(r);
      if (why) { problem('invalid-target', 'high', page, lang, target, why); continue; }
      const reverse = declarations.get(target) ?? [];
      const reciprocal = reverse.some(b => valid(b) && identity(b.href) === page);
      if (!reciprocal) {
        if ((r.hreflangs === undefined && !reverse.length) || r.hreflangsTruncated || r.renderIncomplete || sitemapIncomplete) {
          out.unverified++; problem('return-unverified', 'advice', page, lang, target, 'Return link cannot be verified with incomplete annotation coverage');
        } else problem('missing-return', 'high', page, lang, target, 'Target does not declare a return hreflang to this URL');
      } else if (unknownSource || r.renderIncomplete || r.hreflangsTruncated) {
        out.unverified++; problem('coverage-incomplete', 'advice', page, lang, target, 'Annotation observed, but page coverage is incomplete');
      } else {
        out.verified++;
        const local = new Set(validList.filter(b => identity(b.href) === page).map(b => b.lang.trim().toLowerCase()).filter(l => l !== 'x-default'));
        const targetLocal = new Set(reverse.filter(b => valid(b) && identity(b.href) === target).map(b => b.lang.trim().toLowerCase()));
        if (lang !== 'x-default' && !targetLocal.has(lang)) problem('target-language-mismatch', 'medium', page, lang, target, 'Target does not declare itself for this language');
        if (local.size && !reverse.some(b => valid(b) && identity(b.href) === page && local.has(b.lang.trim().toLowerCase()))) problem('return-language-mismatch', 'medium', page, lang, target, 'Return link uses a different language than the source self-reference');
        const reversePairs = new Set(reverse.filter(valid).map(b => b.lang.trim().toLowerCase() + '|' + identity(b.href)));
        if (!sitemapIncomplete && !validList.every(b => reversePairs.has(b.lang.trim().toLowerCase() + '|' + identity(b.href)))) problem('inconsistent-cluster', 'medium', page, lang, target, 'Alternative set differs between cluster members');
      }
    }
    for (const [lang, targets] of byLang) if (targets.size > 1) problem('conflicting-language', 'high', page, lang, [...targets].join(' | '), 'One language points to multiple URLs');
    if (!validList.some(a => identity(a.href) === page)) problem('missing-self', unknownSource || sitemapIncomplete ? 'advice' : 'high', page, '', page, 'No self-referencing declaration observed');
    if (validList.length && !byLang.has('x-default')) problem('no-x-default', 'advice', page, 'x-default', '', 'Optional fallback is not declared');
  }
  return out;
}
