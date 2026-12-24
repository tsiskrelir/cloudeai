// lib/crawl/scoring.ts
// The full-site health score: one engine for the report, the history, and
// every export. Deterministic: the same crawl data and configuration always
// give the same result. Method: SCORING_METHOD in ./scoringRules.
import type { Finding } from './findings';
import { CHECKS, CHECK_BY_ID, ruleFor, type IssueRule, type ScoringContext } from './issueRegistry';
export type { ScoringContext } from './issueRegistry';
import { CAPS, CATEGORY_LABEL, CATEGORY_ORDER, DEFAULT_CONFIG, SCORING_VERSION, type ScoringConfig } from './scoringRules';
import type { CategoryScore, CheckResult, CheckStatus, CriticalCap, Population, ScoreDeduction, Severity, SiteCategory, SiteScore } from './scoringTypes';

/** The parts of a crawl record the score needs. */
export interface ScoredRecord {
  key: string;
  status: number;
  isHtml: boolean;
  redirects: unknown[];
  error?: string;
  blockedByRobots?: boolean;
}
/** The parts of a URL row the score needs. */
export interface ScoredRow {
  url: string;
  status: number;
  indexable: boolean;
  reason: string | null;
  depth: number | null;
  linkScore: number;
  redirectTo: string | null;
}

export interface ScoringInput {
  rows: ScoredRow[];
  records: Iterable<ScoredRecord>;
  findings: Finding[];
  context: ScoringContext;
  crawl: { state: string; discovered: number; startUrl: string | null };
  config?: ScoringConfig;
  /** URLs measured by the sampled checks (Core Web Vitals, rendering, accessibility). */
  sampled?: string[];
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, advice: 0 };
const round1 = (n: number) => Math.round(n * 10) / 10;
const isUrl = (s: string) => /^https?:\/\//i.test(s);

/** Affected URLs named in a finding's table, in the columns its rule points to (or the first URL-like column). */
export function affectedUrls(f: Finding, rule: IssueRule): string[] {
  let cols = rule.urlColumns.map((name) => f.columns.indexOf(name)).filter((i) => i >= 0);
  if (!cols.length && !rule.siteWide) {
    const first = f.columns.findIndex((_, i) => f.rows.some((r) => (r[i] ?? '').split('\n').some(isUrl)));
    cols = first >= 0 ? [first] : [];
  }
  const out = new Set<string>();
  for (const r of f.rows) for (const i of cols) for (const part of (r[i] ?? '').split('\n')) { const v = part.trim(); if (isUrl(v)) out.add(v); }
  return [...out];
}

function populations(input: ScoringInput) {
  const observed = new Set<string>(), html = new Set<string>();
  for (const r of input.records) {
    if (r.blockedByRobots) continue;
    if (r.status > 0 || r.error) observed.add(r.key);
    if (r.isHtml && r.status >= 200 && r.status < 300 && !r.redirects.length) html.add(r.key);
  }
  const indexable = new Set(input.rows.filter((r) => r.indexable && observed.has(r.url)).map((r) => r.url));
  const sampled = new Set(input.sampled ?? []);
  return { observed, html, indexable, sampled } satisfies Record<Population, Set<string>>;
}

export function computeSiteScore(input: ScoringInput): SiteScore {
  const config = input.config ?? DEFAULT_CONFIG;
  const pop = populations(input);
  const rowOf = new Map(input.rows.map((r) => [r.url, r]));
  const startKey = input.crawl.startUrl;
  const importanceOf = (u: string) => {
    const r = rowOf.get(u);
    if (!r) return 1;
    return (0.5 + Math.max(0, Math.min(100, r.linkScore)) / 100) * (r.depth === 0 || u === startKey ? 2 : 1);
  };
  const meanImportance = new Map<Population, number>();
  for (const p of ['observed', 'html', 'indexable', 'sampled'] as Population[]) {
    const s = pop[p];
    meanImportance.set(p, s.size ? [...s].reduce((n, u) => n + importanceOf(u), 0) / s.size : 1);
  }

  // Findings in a fixed order: most severe first, then most reliable, then id.
  const ordered = input.findings
    .map((f) => ({ f, rule: ruleFor(f.id, f.group) }))
    .sort((a, b) => SEVERITY_RANK[b.f.severity] - SEVERITY_RANK[a.f.severity] || b.rule.confidence - a.rule.confidence || a.f.id.localeCompare(b.f.id));

  const claimed = new Map<string, Set<string>>();
  const deductions: ScoreDeduction[] = [];
  /** Every affected URL per deduction (the deduction itself keeps a sample). */
  const urlsOf = new Map<ScoreDeduction, string[]>();
  const findingsByCheck = new Map<string, Finding[]>();
  const inconclusiveChecks = new Set<string>();
  for (const { f, rule } of ordered) {
    const check = CHECK_BY_ID.get(rule.check);
    if (!check) continue;
    findingsByCheck.set(check.id, [...(findingsByCheck.get(check.id) ?? []), f]);
    if (rule.inconclusive) { inconclusiveChecks.add(check.id); continue; }
    const sevW = config.severityWeight[f.severity] ?? 0;
    if (sevW <= 0 || rule.confidence <= 0) continue;
    let affected: string[], eligible: number, ratio: number, importance: number, suppressed = 0;
    if (rule.siteWide) {
      affected = []; eligible = 1; ratio = 1; importance = 1;
    } else {
      const eligibleSet = pop[rule.population];
      eligible = eligibleSet.size;
      if (!eligible) continue;
      let urls = affectedUrls(f, rule).filter((u) => eligibleSet.has(u));
      if (rule.rootCause) {
        const seen = claimed.get(rule.rootCause) ?? new Set<string>();
        const fresh = urls.filter((u) => !seen.has(u));
        suppressed = urls.length - fresh.length;
        for (const u of fresh) seen.add(u);
        claimed.set(rule.rootCause, seen);
        urls = fresh;
      }
      if (!urls.length) continue;
      affected = urls.sort((a, b) => importanceOf(b) - importanceOf(a) || a.localeCompare(b));
      ratio = affected.length / eligible;
      const mean = affected.reduce((n, u) => n + importanceOf(u), 0) / affected.length;
      const [lo, hi] = config.importanceRange;
      importance = Math.max(lo, Math.min(hi, mean / (meanImportance.get(rule.population) || 1)));
    }
    const impact = Math.min(1, sevW * Math.pow(ratio, config.ratioExponent) * importance * rule.confidence);
    const d: ScoreDeduction = {
      issueId: f.id, title: f.title, category: check.category, check: check.id, severity: f.severity,
      affected: rule.siteWide ? 1 : affected.length, eligible, ratio: round1(ratio * 1000) / 1000, importance: Math.round(importance * 100) / 100,
      confidence: rule.confidence, impact: Math.round(impact * 10000) / 10000, points: 0, suppressed,
      rootCause: rule.rootCause ?? null, siteWide: !!rule.siteWide, sample: affected.slice(0, 10),
    };
    deductions.push(d);
    urlsOf.set(d, affected);
  }

  // Caps for verified critical failures.
  const caps: CriticalCap[] = [];
  const startRow = startKey ? rowOf.get(startKey) : undefined;
  const finalStart = startRow?.redirectTo ? rowOf.get(startRow.redirectTo) ?? startRow : startRow;
  if (finalStart && pop.observed.has(finalStart.url) && (finalStart.status >= 400 || (finalStart.status >= 200 && finalStart.status < 300 && !finalStart.indexable && /noindex|robots/i.test(finalStart.reason ?? '')))) {
    caps.push({ id: 'start-page-not-indexable', ...CAPS.startPageNotIndexable, reason: `The start page ${finalStart.url} ${finalStart.status >= 400 ? `answers HTTP ${finalStart.status}` : `is not indexable (${finalStart.reason})`}.`, issueId: null });
  }
  const errorUrls = new Set(deductions.filter((d) => d.check === 'http-status').flatMap((d) => urlsOf.get(d) ?? []));
  if (pop.observed.size >= 5 && errorUrls.size / pop.observed.size > CAPS.majorityErrors.share) {
    caps.push({ id: 'majority-errors', scope: CAPS.majorityErrors.scope, cap: CAPS.majorityErrors.cap, reason: `${errorUrls.size} of ${pop.observed.size} answered URLs return server errors or no answer.`, issueId: 'server-errors' });
  }
  const siteSoft = input.findings.find((f) => f.id === 'soft-404-site' && f.severity === 'critical');
  if (siteSoft) caps.push({ id: 'site-soft-404', ...CAPS.siteSoft404, reason: 'URLs that cannot exist answer 200 (verified with test URLs).', issueId: 'soft-404-site' });
  const exact = deductions.find((d) => d.issueId === 'exact-duplicates');
  if (exact && pop.indexable.size >= 5 && exact.affected / pop.indexable.size > CAPS.majorityDuplicates.share) {
    caps.push({ id: 'majority-duplicates', scope: CAPS.majorityDuplicates.scope, cap: CAPS.majorityDuplicates.cap, reason: `${exact.affected} of ${pop.indexable.size} indexable pages are exact duplicates.`, issueId: 'exact-duplicates' });
  }

  // Categories.
  const ctx = input.context;
  const categories: CategoryScore[] = CATEGORY_ORDER.map((category) => {
    const defs = CHECKS.filter((c) => c.category === category);
    const applies = defs.some((d) => (d.applies ? d.applies(ctx) : true));
    const checks: CheckResult[] = defs.map((d) => {
      const fs = findingsByCheck.get(d.id) ?? [];
      const scored = deductions.filter((x) => x.check === d.id);
      let status: CheckStatus;
      let note: string | undefined;
      const tested = d.tested(ctx);
      if (d.applies && !d.applies(ctx)) status = 'not_applicable';
      else if (tested !== true && !fs.length) { status = 'untested'; note = tested; }
      else if (scored.some((x) => SEVERITY_RANK[x.severity] >= 2)) status = 'failed';
      else if (scored.length) status = 'warning';
      else if (inconclusiveChecks.has(d.id)) status = 'inconclusive';
      else status = 'passed';
      return { id: d.id, label: d.label, status, weight: d.weight, findings: fs.map((f) => f.id), ...(note ? { note } : {}) };
    });
    const label = CATEGORY_LABEL[category];
    const weight = config.weights[category];
    if (!applies) {
      return { category, label, weight, effectiveWeight: 0, status: 'not_applicable', score: null, coverage: 0, checks, deductions: [], affectedPages: 0, cap: null, explanation: 'Does not apply to this site.' } satisfies CategoryScore;
    }
    const coverage = checks.filter((c) => c.status !== 'untested' && c.status !== 'not_applicable' && c.status !== 'inconclusive').reduce((n, c) => n + c.weight, 0);
    const own = deductions.filter((d) => d.category === category).sort((a, b) => b.impact - a.impact || a.issueId.localeCompare(b.issueId));
    if (coverage <= 0) {
      return { category, label, weight, effectiveWeight: 0, status: 'untested', score: null, coverage: 0, checks, deductions: own, affectedPages: 0, cap: null, explanation: `Not tested in this crawl: ${checks.map((c) => c.note).filter(Boolean).join('; ') || 'no check ran'}.` } satisfies CategoryScore;
    }
    let remaining = 1;
    for (const d of own) { d.points = round1(100 * remaining * d.impact); remaining *= 1 - d.impact; }
    let score = 100 * remaining;
    const cap = caps.find((c) => c.scope === category) ?? null;
    if (cap) score = Math.min(score, cap.cap);
    score = Math.round(score);
    const affectedPages = new Set(own.flatMap((d) => urlsOf.get(d) ?? [])).size;
    const ran = checks.filter((c) => c.status !== 'untested' && c.status !== 'not_applicable').length;
    const explanation = `${own.length ? `${own.length} scored finding${own.length === 1 ? '' : 's'} took off ${100 - Math.round(100 * remaining)} points` : 'No scored problems found'}${cap ? `; capped at ${cap.cap}: ${cap.reason}` : ''}. ${ran} of ${checks.length} checks ran (${Math.round(coverage * 100)}% of this category).`;
    return { category, label, weight, effectiveWeight: 0, status: 'scored', score, coverage: Math.round(coverage * 1000) / 1000, checks, deductions: own, affectedPages, cap, explanation } satisfies CategoryScore;
  });

  // Overall: weights scaled by coverage, non-applicable and untested left out, the rest redistributed.
  const scored = categories.filter((c) => c.status === 'scored');
  const rawWeight = (c: CategoryScore) => c.weight * c.coverage;
  const total = scored.reduce((n, c) => n + rawWeight(c), 0);
  for (const c of scored) c.effectiveWeight = round1(total ? (rawWeight(c) / total) * 100 : 0);
  let overall: number | null = total ? scored.reduce((n, c) => n + (c.score ?? 0) * rawWeight(c), 0) / total : null;
  for (const cap of caps.filter((c) => c.scope === 'overall')) if (overall !== null) overall = Math.min(overall, cap.cap);
  if (overall !== null) overall = Math.round(overall);

  const applicable = categories.filter((c) => c.status !== 'not_applicable');
  const applicableWeight = applicable.reduce((n, c) => n + c.weight, 0);
  const provisionalReasons: string[] = [];
  if (input.crawl.state !== 'complete') provisionalReasons.push(`The crawl is ${input.crawl.state}: URLs may be missing.`);
  if (!ctx.duplicatesAnalysed) provisionalReasons.push('The near-duplicate analysis has not finished.');
  const observedCount = pop.observed.size;

  const issueCounts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, advice: 0 };
  for (const f of input.findings) if (!ruleFor(f.id, f.group).inconclusive) issueCounts[f.severity]++;

  return {
    scoringVersion: SCORING_VERSION,
    weightsVersion: config.version,
    overallScore: overall,
    provisional: provisionalReasons.length > 0,
    provisionalReasons,
    categoryScores: categories,
    verificationCoverage: {
      score: applicableWeight ? Math.round((applicable.reduce((n, c) => n + c.weight * c.coverage, 0) / applicableWeight) * 1000) / 1000 : 0,
      urls: input.crawl.discovered ? Math.round((observedCount / input.crawl.discovered) * 1000) / 1000 : 0,
      crawlState: input.crawl.state,
      testedCategories: scored.length,
      applicableCategories: applicable.length,
      untested: applicable.flatMap((c) => c.checks.filter((k) => k.status === 'untested').map((k) => ({ category: c.category, check: k.id, label: k.label, why: k.note ?? 'Not tested' }))),
    },
    eligiblePageCounts: { observed: pop.observed.size, html: pop.html.size, indexable: pop.indexable.size, sampled: pop.sampled.size },
    affectedPageCounts: Object.fromEntries(categories.filter((c) => c.status === 'scored').map((c) => [c.category, c.affectedPages])) as Partial<Record<SiteCategory, number>>,
    scoreDeductions: categories.flatMap((c) => c.deductions).sort((a, b) => b.points - a.points || a.issueId.localeCompare(b.issueId)),
    criticalCaps: caps,
    issueCounts,
  };
}

/** Score difference that is comparable only under the same scoring and weights version. */
export function scoreChange(before: Pick<SiteScore, 'overallScore' | 'scoringVersion' | 'weightsVersion'> | null, after: Pick<SiteScore, 'overallScore' | 'scoringVersion' | 'weightsVersion'>): { delta: number | null; comparable: boolean; note: string | null } {
  if (!before || before.overallScore === null || after.overallScore === null) return { delta: null, comparable: false, note: null };
  if (before.scoringVersion !== after.scoringVersion || before.weightsVersion !== after.weightsVersion) {
    return { delta: null, comparable: false, note: `The scoring method changed (${before.scoringVersion} → ${after.scoringVersion}); the difference is not an SEO change.` };
  }
  return { delta: after.overallScore - before.overallScore, comparable: true, note: null };
}

/** Builds the scoring context from what a crawl recorded. */
export function scoringContext(d: {
  mode: ScoringContext['mode'];
  records: { status: number; isHtml: boolean; redirects: unknown[]; error?: string; lang?: string | null; structured?: unknown; images?: unknown }[];
  indexable: number;
  robotsHosts: { host: string; state: string }[];
  startUrl: string | null;
  sitemapUrls: number;
  probeVerdict: string;
  duplicatesAnalysed: boolean;
  resources: number;
  hreflangDeclarations: number;
  measured?: ScoringContext['measured'];
}): ScoringContext {
  let startHost = '';
  try { startHost = d.startUrl ? new URL(d.startUrl).host : ''; } catch { /* keep empty */ }
  const robots = d.robotsHosts.find((h) => h.host === startHost);
  const ok = d.records.filter((r) => r.status > 0 || r.error);
  const html = d.records.filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.redirects.length);
  const langs = new Set(html.map((r) => (r.lang || '').toLowerCase().split('-')[0]).filter(Boolean));
  return {
    mode: d.mode,
    observed: ok.length,
    html: html.length,
    indexable: d.indexable,
    robotsRead: !!robots && robots.state !== 'unverified' && robots.state !== 'server-error',
    sitemapRead: d.sitemapUrls > 0,
    probeVerdict: d.probeVerdict === 'untested' ? 'untested' : d.probeVerdict === 'inconclusive' ? 'inconclusive' : 'decided',
    duplicatesAnalysed: d.duplicatesAnalysed || html.length < 2,
    resourcesChecked: d.resources > 0,
    hasHreflang: d.hreflangDeclarations > 0,
    multipleLanguages: langs.size > 1,
    measured: { structuredData: html.some((r) => !!r.structured), imageAlt: html.some((r) => !!r.images), ...(d.measured ?? {}) },
  };
}

/** Per-issue snapshot for history and issue states: unique affected URLs from each finding's table. */
export function issueSnapshots(findings: Finding[]): Record<string, { severity: Severity; check: string; title: string; urls: string[]; siteWide?: boolean }> {
  const out: Record<string, { severity: Severity; check: string; title: string; urls: string[]; siteWide?: boolean }> = {};
  for (const f of findings) {
    const rule = ruleFor(f.id, f.group);
    if (rule.inconclusive || f.severity === 'advice') continue;
    out[f.id] = { severity: f.severity, check: rule.check, title: f.title, urls: rule.siteWide ? [] : affectedUrls(f, rule).sort(), ...(rule.siteWide ? { siteWide: true } : {}) };
  }
  return out;
}

/** Check statuses by check id. */
export function checkStatuses(score: SiteScore): Record<string, CheckResult['status']> {
  return Object.fromEntries(score.categoryScores.flatMap((c) => c.checks.map((k) => [k.id, k.status])));
}

/** Rows of the site health CSV: one engine for the report and the export. */
export function siteHealthCsv(s: SiteScore): string[][] {
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const out: string[][] = [
    ['Section', 'Item', 'Category', 'Score / status', 'Weight', 'Effective weight', 'Coverage', 'Severity', 'Affected URLs', 'Eligible URLs', 'Importance', 'Confidence', 'Points lost', 'Explanation'],
    ['Overall', 'Site health score', '', s.overallScore === null ? 'not scored' : String(s.overallScore), '100', '', pct(s.verificationCoverage.score), '', '', '', '', '', '', `${s.scoringVersion} / ${s.weightsVersion}${s.provisional ? ` · provisional: ${s.provisionalReasons.join(' ')}` : ''}`],
  ];
  for (const c of s.criticalCaps) out.push(['Cap', c.id, c.scope, `max ${c.cap}`, '', '', '', '', '', '', '', '', '', c.reason]);
  for (const c of s.categoryScores) {
    out.push(['Category', c.label, c.category, c.score === null ? c.status : String(c.score), String(c.weight), String(c.effectiveWeight), pct(c.coverage), '', String(c.affectedPages), '', '', '', '', c.explanation]);
    for (const k of c.checks) out.push(['Check', k.label, c.category, k.status, '', '', '', '', '', '', '', '', '', k.note ?? (k.findings.join(' | ') || '')]);
  }
  for (const d of s.scoreDeductions) out.push(['Deduction', d.title, d.category, d.issueId, '', '', '', d.severity, String(d.affected), String(d.eligible), String(d.importance), String(d.confidence), String(d.points), `${d.suppressed ? `${d.suppressed} URLs counted under ${d.rootCause} already. ` : ''}${d.sample.join(' | ')}`]);
  return out;
}
