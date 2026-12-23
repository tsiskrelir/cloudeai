// lib/report/model.ts
//
// One description of a finished audit for the exported reports. The PDF and
// the HTML file both render this, so they always say the same thing. Pure
// data and no browser APIs, so it is unit-tested and runs anywhere.
import type { AuditIssue, AuditResult, CategoryScore, CheckStatus, RenderDifference, Severity, VerificationCheck } from '../audit/types';
import { categoryOf, computeCategoryScores, profileScore, CATEGORY_LABELS } from '../audit/categories';
import { effectiveChecks, effectiveSummary, effectiveScore, auditCoverage, EFFECTIVE_SCORE_RULES } from '../audit/attachments';
import { effectiveIssues } from '../audit/renderIssues';

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];
const SEVERITY_POINTS: Record<Severity, number> = { critical: 15, high: 8, medium: 4, low: 1 };

export interface ReportIssue {
  id: string;
  severity: Severity;
  area: string;
  title: string;
  location: string;
  fix: string;
  current?: string;
  details?: string;
}

export interface ReportMetric {
  label: string;
  value: string;
  /** good / needs-improvement / poor, when the value has a threshold. */
  rating?: 'good' | 'needs-improvement' | 'poor';
}

export interface ReportModel {
  url: string;
  date: string;
  version: string;
  source: string;
  score: number;
  scoreLabel: string;
  scoreRules: string;
  profileScore: number;
  pageType: { label: string; confidence: string; focus: string; evidence: string[]; expectations: { label: string; met: boolean | null; detail?: string }[] } | null;
  /** Kinds of site detected or chosen, with considerations (never scored). */
  siteProfiles: { label: string; reason: string; considerations: string[] }[];
  severityCounts: Record<Severity, number>;
  categories: CategoryScore[];
  /** The issues to fix first: worst severity, then the areas that matter most for this page type. */
  priorities: ReportIssue[];
  /** All scored issues, by area. */
  issuesByArea: { area: string; score: number | null; issues: ReportIssue[] }[];
  /** Warnings and unscored page-type recommendations. */
  recommendations: ReportIssue[];
  coverage: { assessment: ReturnType<typeof auditCoverage>; counts: Record<CheckStatus, number>; notTested: VerificationCheck[]; failed: VerificationCheck[]; warnings: VerificationCheck[] };
  keyFacts: ReportMetric[];
  canonical: ReportMetric[];
  pageSpeed: { strategy: string; testedAt: string; verdict: string; field: ReportMetric[]; lab: ReportMetric[]; categories: ReportMetric[]; opportunities: string[]; lcpElement?: string | null } | { error: string } | null;
  rendered: { testedAt: string; summary: string; differences: RenderDifference[]; mobile: ReportMetric[]; jsErrors: number; screenshot?: string } | { error: string } | null;
  aiStyle: { score: number; level: string; confidence: string; language: string; signals: { label: string; measured: string; strength: number }[]; phrases: string[] } | { reason: string } | null;
}

const THRESHOLDS = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800], tbt: [200, 600], si: [3400, 5800] } as const;
type MetricKey = keyof typeof THRESHOLDS;
const rate = (k: MetricKey, v: number): ReportMetric['rating'] => (v <= THRESHOLDS[k][0] ? 'good' : v <= THRESHOLDS[k][1] ? 'needs-improvement' : 'poor');
const fmt = (k: MetricKey, v: number) => (k === 'cls' ? v.toFixed(2) : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);

export const scoreLabel = (s: number) => (s >= 90 ? 'Excellent' : s >= 70 ? 'Good' : s >= 50 ? 'Average' : 'Needs improvement');

const toReportIssue = (i: AuditIssue): ReportIssue => ({
  id: i.id, severity: i.severity, area: CATEGORY_LABELS[categoryOf(i)], title: i.issue, location: i.location, fix: i.fix,
  ...(i.current ? { current: i.current } : {}), ...(i.details ? { details: i.details } : {}),
});

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
};

export function buildReportModel(result: AuditResult): ReportModel {
  const categories = computeCategoryScores(result);
  const weightOf = new Map(categories.map((c) => [c.label, c.weight]));
  const issues = effectiveIssues(result);
  const scored = issues.filter((i) => i.status !== 'warning');
  const rank = (i: ReportIssue) => SEVERITY_POINTS[i.severity] * 10 + (weightOf.get(i.area) ?? 2);
  const all = scored.map(toReportIssue).sort((a, b) => rank(b) - rank(a));

  const issuesByArea = categories
    .map((c) => ({ area: c.label, score: c.applicable ? c.score : null, issues: all.filter((i) => i.area === c.label) }))
    .filter((g) => g.issues.length);

  const checks = effectiveChecks(result);
  const summary = effectiveSummary(result);
  const counts: Record<CheckStatus, number> = { passed: 0, failed: 0, warning: 0, 'not-tested': 0, 'not-applicable': 0, inconclusive: 0 };
  checks.forEach((c) => { counts[c.status] += 1; });

  const t = result.technical;
  const c = t?.canonical;
  const canonical: ReportMetric[] = c ? [
    { label: 'Canonical', value: c.href ?? 'Not set' },
    { label: 'Points to', value: c.isSelf === true ? 'This page' : c.isSelf === false ? 'Another URL' : c.href ? 'Not compared (pasted HTML)' : '–' },
    ...(c.source === 'header' ? [{ label: 'Declared in', value: 'HTTP Link header' }] : []),
    ...(c.target ? [{ label: 'Target check', value: c.target.state === 'ok' ? `HTTP ${c.target.status}${c.target.noindex ? ', noindex' : ''}${c.target.canonicalIsOther ? ', canonicalises elsewhere' : ''}` : `${c.target.state} (HTTP ${c.target.status}${c.target.location ? ` to ${c.target.location}` : ''})`, rating: c.target.state === 'ok' && !c.target.noindex && !c.target.canonicalIsOther ? 'good' as const : 'poor' as const }] : []),
  ] : [];

  const keyFacts: ReportMetric[] = [
    { label: 'Title', value: t?.title?.value ? `${t.title.value} (${t.title.length} chars)` : 'Missing' },
    { label: 'Meta description', value: t?.metaDesc?.value ? `${t.metaDesc.length} chars` : 'Missing' },
    { label: 'Robots meta', value: t?.robots?.meta || 'Not set (indexable)' },
    { label: 'Language', value: t?.language || '–' },
    { label: 'Words', value: String(result.content?.wordCount ?? 0) },
    { label: 'Internal / external links', value: `${result.links?.internal ?? 0} / ${result.links?.external ?? 0}` },
    { label: 'Images without alt', value: `${result.images?.withoutAlt ?? 0} of ${result.images?.total ?? 0}` },
    { label: 'Structured data', value: result.schema?.types?.join(', ') || 'None' },
    { label: 'Hreflang tags', value: String(result.international?.hreflangs?.length ?? 0) },
    { label: 'HTTPS', value: result.security?.isHttps ? 'Yes' : 'No', rating: result.security?.isHttps ? 'good' : 'poor' },
    ...robotsFacts(t),
    ...(t?.sitemap?.found ? [{ label: 'Sitemap', value: `${t.sitemap.urlCount ?? 0} URLs in ${t.sitemap.sitemapCount ?? 0} file(s)${t.sitemap.truncated ? ' (partly read)' : ''}`, rating: t.sitemap.blockedByRobots?.count ? 'poor' as const : undefined }] : t?.sitemap ? [{ label: 'Sitemap', value: 'Not found' }] : []),
    ...(t?.llmsTxt ? [{ label: 'llms.txt', value: t.llmsTxt.found ? `Found${t.llmsTxt.validation ? `: ${t.llmsTxt.validation.linkCount} links${t.llmsTxt.validation.errors.length ? `, ${t.llmsTxt.validation.errors.length} format error(s)` : ''}` : ''}` : t.llmsTxt.softMissing ? 'HTML page instead of text' : 'Not published' }] : []),
    ...hostingFacts(t?.hosting),
  ];

  const run = result.pageSpeed?.mobile ?? result.pageSpeed?.desktop;
  let pageSpeed: ReportModel['pageSpeed'] = null;
  if (run?.result.error) pageSpeed = { error: run.result.error };
  else if (run) {
    const r = run.result;
    const f = r.fieldData;
    const field: ReportMetric[] = f ? (['lcp', 'inp', 'cls'] as const).filter((k) => f[k]).map((k) => ({ label: `${k.toUpperCase()} (p75, real users)`, value: fmt(k, f[k]!.p75), rating: f[k]!.category })) : [];
    pageSpeed = {
      strategy: run.strategy,
      testedAt: when(run.fetchedAt),
      verdict: f?.overall ? `Core Web Vitals ${f.overall === 'good' ? 'passed' : 'not passed'} (${f.scope === 'page' ? 'this URL' : 'whole site'}, Chrome UX Report, 28 days)` : 'Not enough real-user traffic for Core Web Vitals; lab results only.',
      field,
      lab: [
        { label: 'Lighthouse performance', value: String(r.score), rating: r.score >= 90 ? 'good' : r.score >= 50 ? 'needs-improvement' : 'poor' },
        ...(['fcp', 'lcp', 'tbt', 'cls', 'si'] as const).map((k) => ({ label: { fcp: 'First Contentful Paint', lcp: 'Largest Contentful Paint', tbt: 'Total Blocking Time', cls: 'Cumulative Layout Shift', si: 'Speed Index' }[k], value: fmt(k, r.metrics[k]), rating: rate(k, r.metrics[k]) })),
        ...(r.metrics.ttfb != null ? [{ label: 'Server response', value: fmt('ttfb', r.metrics.ttfb), rating: rate('ttfb', r.metrics.ttfb) }] : []),
      ],
      categories: Object.entries(r.categories ?? {}).filter(([k]) => k !== 'performance').map(([k, v]) => ({ label: k === 'bestPractices' ? 'Best practices' : k === 'seo' ? 'Lighthouse SEO' : 'Accessibility', value: String(v) })),
      opportunities: r.opportunities.slice(0, 6).map((o) => (o.savings ? `${o.title}: ${o.savings}` : o.title)),
      lcpElement: r.lcpElement,
    };
  }

  const rd = result.rendered;
  let rendered: ReportModel['rendered'] = null;
  if (rd?.error || (rd && !rd.rendered)) rendered = { error: rd.error || 'The page could not be rendered.' };
  else if (rd?.rendered) {
    const m = rd.mobile;
    rendered = {
      testedAt: when(rd.fetchedAt),
      summary: rd.check?.evidence ?? '',
      differences: rd.differences ?? [],
      mobile: m ? [
        { label: 'Width', value: m.horizontalOverflow ? `${m.documentWidth}px on a ${m.viewportWidth}px screen` : `Fits ${m.viewportWidth}px`, rating: m.horizontalOverflow ? 'poor' : 'good' },
        { label: 'Viewport meta', value: m.viewportMeta || 'Missing', rating: m.viewportMeta ? 'good' : 'poor' },
        { label: 'Crowded tap targets', value: String(m.smallTapTargets), rating: m.smallTapTargets > 3 ? 'needs-improvement' : 'good' },
        { label: 'Text under 12px', value: `${m.smallTextShare}%`, rating: m.smallTextShare > 25 ? 'needs-improvement' : 'good' },
        ...(m.narrow ? [{ label: 'At 360px', value: m.narrow.horizontalOverflow ? `${m.narrow.documentWidth}px wide` : 'Fits', rating: m.narrow.horizontalOverflow ? 'needs-improvement' as const : 'good' as const }] : []),
        { label: 'Pop-ups on arrival', value: m.interstitial ? `${m.interstitial.kind === 'cookie' ? 'Cookie banner' : m.interstitial.kind === 'app' ? 'App prompt' : m.interstitial.kind === 'legal' ? 'Legal notice' : 'Pop-up'}, ${m.interstitial.coverage}% of the screen` : 'None seen', rating: !m.interstitial ? 'good' : m.interstitial.coverage >= 50 && (m.interstitial.kind === 'popup' || m.interstitial.kind === 'app') ? 'poor' : 'needs-improvement' },
        ...(rd.parity ? [{ label: 'Mobile vs desktop', value: rd.parity.differences.length ? `${rd.parity.differences.length} difference(s)` : 'Same content', rating: rd.parity.differences.some((d) => d.impact === 'high') ? 'poor' as const : rd.parity.differences.length ? 'needs-improvement' as const : 'good' as const }] : []),
      ] : [],
      jsErrors: rd.jsErrors?.length ?? 0,
      ...(rd.screenshot ? { screenshot: rd.screenshot } : {}),
    };
  }

  const ai = result.content?.aiStyle;
  const aiStyle: ReportModel['aiStyle'] = !ai ? null : ai.score == null ? { reason: ai.reason || 'Not measured.' } : {
    score: ai.score, level: ai.level ?? '', confidence: ai.confidence ?? '', language: ai.language ?? '',
    signals: ai.signals.map((s) => ({ label: s.label, measured: s.measured, strength: s.strength })), phrases: ai.phrases,
  };

  if (result.fetchMethod === 'html') {
    pageSpeed ??= { error: 'Not available: PageSpeed tests a live URL, and this report was made from pasted HTML.' };
    rendered ??= { error: 'Not available: rendering loads a live URL, and this report was made from pasted HTML.' };
  }

  const pt = result.pageType;
  return {
    url: result.url,
    date: when(result.timestamp),
    version: result.version || 'legacy',
    source: result.fetchMethod === 'html' ? 'Pasted HTML (network checks not run)' : 'Fetched from the live URL',
    score: effectiveScore(result),
    scoreLabel: scoreLabel(effectiveScore(result)),
    scoreRules: EFFECTIVE_SCORE_RULES,
    profileScore: profileScore(categories),
    pageType: pt ? { label: pt.label, confidence: pt.confidence, focus: pt.focus, evidence: pt.evidence, expectations: pt.expectations.map((e) => ({ label: e.label, met: e.met, ...(e.detail ? { detail: e.detail } : {}) })) } : null,
    siteProfiles: (result.siteProfile?.profiles ?? []).map((p) => ({ label: p.label, reason: p.reason, considerations: p.considerations })),
    severityCounts: { critical: summary.criticalIssues, high: summary.highIssues, medium: summary.mediumIssues, low: summary.lowIssues },
    categories,
    priorities: all.slice(0, 8),
    issuesByArea,
    recommendations: issues.filter((i) => i.status === 'warning').map(toReportIssue),
    coverage: {
      assessment: auditCoverage(result),
      counts,
      notTested: checks.filter((x) => x.status === 'not-tested'),
      failed: checks.filter((x) => x.status === 'failed' && !x.id.startsWith('finding-')),
      warnings: checks.filter((x) => x.status === 'warning' && !x.id.startsWith('finding-')),
    },
    keyFacts,
    canonical,
    pageSpeed,
    rendered,
    aiStyle,
  };
}

function robotsFacts(t: AuditResult['technical'] | undefined): ReportMetric[] {
  const r = t?.robotsTxt;
  if (!r) return [];
  const label = { found: 'Found', missing: 'Not published (404)', invalid: 'HTML page instead of text', 'server-error': 'Server error: Google stops crawling', unverified: 'Not verified' }[r.state ?? 'unverified'];
  const findings = (r.errors?.length ?? 0) + (r.warnings?.length ?? 0);
  return [{ label: 'robots.txt', value: `${label}${r.status ? ` (HTTP ${r.status})` : ''}${r.blocksPage ? ', blocks this page' : ''}${findings ? `, ${findings} syntax finding(s)` : ''}`, rating: r.state === 'server-error' || r.blocksPage ? 'poor' : undefined }];
}

function hostingFacts(h: AuditResult['technical']['hosting']): ReportMetric[] {
  if (!h) return [];
  const facts: ReportMetric[] = [];
  facts.push({ label: 'Hosting', value: h.provider ?? (h.behindProxy ? 'Behind a CDN (origin hidden)' : 'Not recognised') });
  if (h.edge.length) facts.push({ label: 'CDN / platform', value: h.edge.map((e) => e.name).join(', ') });
  if (h.network) facts.push({ label: 'Network owner', value: [h.network.organization ?? h.network.name, h.network.country].filter(Boolean).join(', ') });
  if (h.ipv4.length || h.ipv6.length) facts.push({ label: 'IP addresses', value: [...h.ipv4.slice(0, 2), ...h.ipv6.slice(0, 1)].join(', ') });
  if (h.nameServers.length) facts.push({ label: 'Name servers', value: h.nameServers.slice(0, 2).join(', ') + (h.dnsProvider ? ` (${h.dnsProvider})` : '') });
  return facts;
}
