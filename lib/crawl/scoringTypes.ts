// lib/crawl/scoringTypes.ts
// Types of the full-site health score. The single-page SEO score
// (lib/audit/score.ts) and the internal PageRank link score are separate
// metrics and are not derived from this.

export type SiteCategory =
  | 'crawlability' | 'canonical' | 'onpage' | 'content' | 'links'
  | 'performance' | 'structured' | 'international' | 'mobile' | 'security';

/** failed: a scored problem; warning: only low-severity problems; inconclusive: the test ran but could not decide. */
export type CheckStatus = 'failed' | 'warning' | 'passed' | 'inconclusive' | 'untested' | 'not_applicable';

/** The pages an issue is measured against. */
export type Population =
  /** Every URL the crawl fetched and got an answer for. */
  | 'observed'
  /** HTML pages that answered 2xx. */
  | 'html'
  /** Pages the crawl found technically indexable (not noindex, canonicalised, redirected or failing). */
  | 'indexable' | 'sampled';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'advice';

/** One deduction: why a category lost points. */
export interface ScoreDeduction {
  issueId: string;
  title: string;
  category: SiteCategory;
  check: string;
  severity: Severity;
  /** Unique eligible URLs affected, after root-cause de-duplication. */
  affected: number;
  /** Eligible URLs the issue is measured against (1 for a site-wide issue). */
  eligible: number;
  /** affected / eligible. */
  ratio: number;
  /** Mean importance of the affected pages relative to all eligible pages (0.5-2). */
  importance: number;
  /** How reliable the detection is (0-1); heuristics count less. */
  confidence: number;
  /** SeverityWeight × scaled ratio × importance × confidence, 0-1. */
  impact: number;
  /** Points this deduction takes off its category (after combining). */
  points: number;
  /** URLs already counted under the same root cause and left out here. */
  suppressed: number;
  rootCause: string | null;
  siteWide: boolean;
  /** The first affected URLs, most important first (all are in the finding). */
  sample: string[];
}

export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  /** Share of the category's coverage this check carries. */
  weight: number;
  /** Finding ids that belong to this check and were reported. */
  findings: string[];
  note?: string;
}

export interface CategoryScore {
  category: SiteCategory;
  label: string;
  /** Configured weight, percent. */
  weight: number;
  /** Weight used in the overall score after coverage scaling and redistribution, percent. */
  effectiveWeight: number;
  status: 'scored' | 'untested' | 'not_applicable';
  /** 0-100, null when untested or not applicable. */
  score: number | null;
  /** Share of the category's checks that ran (0-1). */
  coverage: number;
  checks: CheckResult[];
  deductions: ScoreDeduction[];
  /** Unique eligible URLs with at least one scored issue in this category. */
  affectedPages: number;
  cap: CriticalCap | null;
  explanation: string;
}

export interface CriticalCap {
  id: string;
  /** Applies to the overall score, or to one category. */
  scope: 'overall' | SiteCategory;
  cap: number;
  reason: string;
  issueId: string | null;
}

export interface VerificationCoverage {
  /** Share of the applicable score weight whose checks ran (0-1). */
  score: number;
  /** Share of discovered URLs that were fetched and answered (0-1). */
  urls: number;
  crawlState: string;
  testedCategories: number;
  applicableCategories: number;
  untested: { category: SiteCategory; check: string; label: string; why: string }[];
}

export interface SiteScore {
  scoringVersion: string;
  weightsVersion: string;
  /** 0-100; null when nothing could be scored. */
  overallScore: number | null;
  /** The crawl was not complete (stopped, truncated, failed URLs) or an analysis is missing. */
  provisional: boolean;
  provisionalReasons: string[];
  categoryScores: CategoryScore[];
  verificationCoverage: VerificationCoverage;
  eligiblePageCounts: Record<Population, number>;
  affectedPageCounts: Partial<Record<SiteCategory, number>>;
  scoreDeductions: ScoreDeduction[];
  criticalCaps: CriticalCap[];
  /** Findings per severity (advice included), by unique issue id. */
  issueCounts: Record<Severity, number>;
}
