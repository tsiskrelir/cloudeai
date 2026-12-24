// lib/crawl/scoringRules.ts
// Configuration of the full-site health score. Versioned: a change to any
// value here changes SCORING_VERSION, so history never presents a new formula
// as an SEO improvement.
import type { Severity, SiteCategory } from './scoringTypes';

/** Bump when the method or any rule below changes. */
export const SCORING_VERSION = 'site-health-1.0';

export interface ScoringConfig {
  version: string;
  /** Percent; they add up to 100. */
  weights: Record<SiteCategory, number>;
  severityWeight: Record<Severity, number>;
  /** Exponent applied to the affected share: below 1 so problems on a few pages still count. */
  ratioExponent: number;
  /** Page importance is clamped to this range relative to the average eligible page. */
  importanceRange: [number, number];
}

export const DEFAULT_WEIGHTS_VERSION = 'weights-2026-12';

export const DEFAULT_CONFIG: ScoringConfig = {
  version: DEFAULT_WEIGHTS_VERSION,
  weights: {
    crawlability: 22,
    canonical: 12,
    onpage: 12,
    content: 12,
    links: 12,
    performance: 10,
    structured: 6,
    international: 5,
    mobile: 5,
    security: 4,
  },
  // A problem on every eligible page costs a category this share of its points.
  severityWeight: { critical: 1, high: 0.6, medium: 0.3, low: 0.12, advice: 0 },
  ratioExponent: 0.5,
  importanceRange: [0.5, 2],
};

export const CATEGORY_LABEL: Record<SiteCategory, string> = {
  crawlability: 'Crawlability and indexability',
  canonical: 'Canonicalisation and URL integrity',
  onpage: 'On-page SEO and metadata',
  content: 'Content quality and duplication',
  links: 'Internal linking and architecture',
  performance: 'Performance and Core Web Vitals',
  structured: 'Structured data',
  international: 'International SEO',
  mobile: 'Mobile usability and accessibility',
  security: 'Security and technical infrastructure',
};

export const CATEGORY_ORDER: SiteCategory[] = ['crawlability', 'canonical', 'onpage', 'content', 'links', 'performance', 'structured', 'international', 'mobile', 'security'];

/** Validates a custom configuration; returns problems (empty when valid). */
export function validateConfig(c: ScoringConfig): string[] {
  const out: string[] = [];
  const sum = CATEGORY_ORDER.reduce((n, k) => n + (c.weights[k] ?? 0), 0);
  if (Math.abs(sum - 100) > 0.001) out.push(`Weights add up to ${sum}, not 100`);
  for (const k of CATEGORY_ORDER) if (!(c.weights[k] >= 0)) out.push(`Weight for ${k} is missing or negative`);
  if (!(c.ratioExponent > 0 && c.ratioExponent <= 1)) out.push('ratioExponent must be in (0, 1]');
  if (!(c.importanceRange[0] > 0 && c.importanceRange[1] >= c.importanceRange[0])) out.push('importanceRange is invalid');
  return out;
}

/**
 * Score caps for verified critical failures. Applied only when the evidence
 * was observed in this crawl (never on untested or inconclusive results).
 */
export const CAPS = {
  /** The start page answers an error, or is noindex / blocked: nothing else matters much. */
  startPageNotIndexable: { scope: 'overall' as const, cap: 40 },
  /** Most HTML pages answer errors. */
  majorityErrors: { scope: 'overall' as const, cap: 40, share: 0.5 },
  /** URLs that cannot exist answer 200 (site-wide soft 404). */
  siteSoft404: { scope: 'crawlability' as const, cap: 50 },
  /** Exact duplicates of most indexable pages. */
  majorityDuplicates: { scope: 'content' as const, cap: 40, share: 0.5 },
};

export const SCORING_METHOD = [
  'Each finding is mapped to one check of one category. A check that did not run is "untested", never "passed".',
  'Impact of a finding = severity weight × (affected eligible URLs ÷ eligible URLs)^0.5 × page importance × detection confidence. The square root makes a problem on 1% of pages cost about a tenth of the same problem on every page.',
  'Eligible URLs depend on the finding: all answered URLs, HTML pages, or technically indexable pages. Intentionally noindex, canonicalised or redirected URLs are not eligible for content and metadata findings, so they are not penalised.',
  'Page importance uses the internal PageRank of the affected pages relative to the average (the start page counts double), between 0.5 and 2.',
  'A URL affected by several findings with the same root cause counts once, under the most severe one.',
  'A category score is 100 × the product of (1 − impact) over its findings, so it stays between 0 and 100 and does not depend on order.',
  'A category\'s weight in the overall score is scaled by the share of its checks that ran; categories that do not apply are left out, and the remaining weights are redistributed.',
  'Verified critical site-wide failures cap the score (see criticalCaps). Advice is listed but never scored.',
  'A crawl that is not complete gives a provisional score.',
];
