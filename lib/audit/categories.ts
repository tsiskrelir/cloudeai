// lib/audit/categories.ts
//
// Category scores: the same rules as the overall score (lib/audit/score.ts),
// applied to the issues of one area. Pure functions with no DOM access, so
// the browser can recompute them when PageSpeed results arrive.
import { calculateScore } from './score';
import { effectiveIssues } from './renderIssues';
import type { AuditIssue, AuditResult, CategoryId, CategoryScore, PageTypeData } from './types';

export const CATEGORY_LABELS: Record<CategoryId, string> = {
  indexing: 'Indexing & crawling',
  onpage: 'Titles, snippets & headings',
  content: 'Content',
  structured: 'Structured data',
  links: 'Links & media',
  performance: 'Performance',
  mobile: 'Mobile & accessibility',
  international: 'International',
  security: 'Security',
  ai: 'AI search & trust',
};
export const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS) as CategoryId[];

const BY_ID: [RegExp, CategoryId][] = [
  [/^(no-title|title-|no-meta-desc|meta-desc-|no-h1|multi-h1|incomplete-og|no-twitter-card|og-url-mismatch)/, 'onpage'],
  [/^(skipped-headings)$/, 'onpage'],
  [/^(canonical-not-in-hreflang|hreflang-)/, 'international'],
  [/canonical|noindex|^csr$|^www-non-www|^url-|^no-charset|^deprecated|^no-favicon/, 'indexing'],
  [/^(no-schema|schema-|invalid-schema)/, 'structured'],
];
const BY_CATEGORY: Record<string, CategoryId> = {
  Technical: 'indexing', Sitemap: 'indexing', SEO: 'indexing', Content: 'content', Schema: 'structured',
  International: 'international', Performance: 'performance', Mobile: 'mobile', Accessibility: 'mobile',
  Images: 'links', Links: 'links', Security: 'security', GEO: 'ai', 'E-E-A-T': 'ai', Social: 'onpage',
};

export function categoryOf(issue: AuditIssue): CategoryId {
  if (issue.group) return issue.group;
  for (const [re, id] of BY_ID) if (re.test(issue.id)) return id;
  return BY_CATEGORY[issue.category] ?? 'indexing';
}

/** Default importance of each area, 1 (minor) to 3 (major); page-type profiles adjust it. */
export const DEFAULT_WEIGHTS: Record<CategoryId, number> = {
  indexing: 3, onpage: 2, content: 2, structured: 1, links: 1, performance: 2, mobile: 2, international: 1, security: 1, ai: 1,
};

const FIELD_SCORE = { good: 100, 'needs-improvement': 65, poor: 35 } as const;

/** Performance from PageSpeed (mobile, as Google indexes mobile-first): real users if known, else the lab score. */
export function pageSpeedScore(result: Pick<AuditResult, 'pageSpeed'>): { score: number; basis: string } | null {
  const run = [result.pageSpeed?.mobile, result.pageSpeed?.desktop].find(r => r && !r.result.error);
  if (!run) return null;
  const field = run.result.fieldData;
  if (field?.overall) return { score: FIELD_SCORE[field.overall], basis: `real-user Core Web Vitals ${field.overall === 'good' ? 'passed' : 'not passed'} (${run.strategy})` };
  return { score: run.result.score, basis: `Lighthouse lab score ${run.result.score} (${run.strategy})` };
}

export function computeCategoryScores(result: Pick<AuditResult, 'issues' | 'international' | 'pageSpeed' | 'rendered'> & { pageType?: PageTypeData }): CategoryScore[] {
  const weights = { ...DEFAULT_WEIGHTS, ...(result.pageType?.weights ?? {}) };
  // Includes what the browser measured, once the render is attached.
  const all = effectiveIssues(result);
  return CATEGORY_ORDER.map((id) => {
    const issues = all.filter((i) => categoryOf(i) === id);
    const scored = issues.filter((i) => i.status !== 'warning');
    let score = calculateScore(issues);
    const warned = issues.length - scored.length;
    let basis = (scored.length ? `${scored.length} issue${scored.length > 1 ? 's' : ''} found by the audit` : 'No issues found by the audit') + (warned ? `, ${warned} warning${warned > 1 ? 's' : ''} (half points)` : '');
    if (id === 'performance') {
      const psi = pageSpeedScore(result);
      if (psi) {
        score = Math.round((score + psi.score) / 2);
        basis += `; averaged with ${psi.basis}`;
      } else basis += '; no PageSpeed test, so speed itself is not measured';
    }
    // A page without hreflang only gets the 'no-hreflang' note: that alone does not make the area apply.
    const applicable = id !== 'international' || result.international.hreflangs.length > 0 || issues.some((i) => i.id !== 'no-hreflang');
    return { id, label: CATEGORY_LABELS[id], score, weight: weights[id], applicable, issues: scored.length, warnings: issues.length - scored.length, basis };
  });
}

/** Weighted average of the applicable areas, by the page type's weights. */
export function profileScore(categories: CategoryScore[]): number {
  const used = categories.filter((c) => c.applicable && c.weight > 0);
  const total = used.reduce((a, c) => a + c.weight, 0);
  return total ? Math.round(used.reduce((a, c) => a + c.score * c.weight, 0) / total) : 0;
}
