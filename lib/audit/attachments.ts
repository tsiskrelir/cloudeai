// lib/audit/attachments.ts
//
// PageSpeed runs and the rendered-page check arrive after the audit and are
// attached to it in the browser. The audit's own `checks` and `summary` are
// signed and stay as they are; these helpers give the view that includes the
// attached results, for the report, exports and counts.
import type { AuditResult, VerificationCheck } from './types';
import { effectiveIssues } from './renderIssues';
import { calculateScore, SCORE_RULES } from './score';
import { pageSpeedScore, computeCategoryScores, profileScore } from './categories';
import { linkCheckView, linkCheckChecks } from './linkCheck';

export const EFFECTIVE_SCORE_RULES = SCORE_RULES + ' Rendered findings replace HTML guesses when measured. Measured performance deducts up to 15 additional points (15% of the gap from a perfect performance score); mobile first, desktop fallback. Coverage is reported separately and an incomplete score is provisional.';

/** The signed original remains untouched; views and exports derive identical results. */
export function effectiveScore(result: AuditResult): number {
  if (!result.checks && !result.rendered && !result.pageSpeed && !result.linkCheck) return result.score;
  const performance = pageSpeedScore(result);
  return Math.max(0, calculateScore(effectiveIssues(result)) - (performance ? Math.round((100 - performance.score) * 0.15) : 0));
}

export function auditCoverage(result: AuditResult) {
  const checks = effectiveChecks(result).filter(c => !c.id.startsWith('finding-') && c.status !== 'not-applicable');
  const measured = checks.filter(c => ['passed', 'failed', 'warning'].includes(c.status)).length;
  return { measured, applicable: checks.length, percent: checks.length ? Math.round(100 * measured / checks.length) : null, provisional: !checks.length || measured < checks.length };
}

export function auditMetrics(result: AuditResult) {
  return { score: effectiveScore(result), summary: effectiveSummary(result), coverage: auditCoverage(result), profileScore: profileScore(computeCategoryScores(result)), rules: EFFECTIVE_SCORE_RULES };
}


function pageSpeedCheck(result: AuditResult): VerificationCheck | null {
  const run = [result.pageSpeed?.mobile, result.pageSpeed?.desktop].find(r => r && !r.result.error) ?? result.pageSpeed?.mobile ?? result.pageSpeed?.desktop;
  if (!run) return null;
  const r = run.result;
  if (r.error) return { id: 'field-performance', label: 'Core Web Vitals / PageSpeed', status: 'not-tested', evidence: r.error };
  const f = r.fieldData;
  if (f?.overall) {
    return {
      id: 'field-performance', label: 'Core Web Vitals / PageSpeed',
      status: f.overall === 'good' ? 'passed' : f.overall === 'poor' ? 'failed' : 'warning',
      evidence: `Real users (${f.scope === 'page' ? 'this URL' : 'whole site'}, ${run.strategy}): ${f.overall === 'good' ? 'passed' : 'not passed'}. Lighthouse lab score ${r.score}.`,
    };
  }
  return {
    id: 'field-performance', label: 'Core Web Vitals / PageSpeed',
    status: r.score >= 90 ? 'passed' : r.score >= 50 ? 'warning' : 'failed',
    evidence: `No real-user data for this URL or site; Lighthouse lab score ${r.score} (${run.strategy}).`,
  };
}

/** Verification checks with attached results applied. */
export function effectiveChecks(result: AuditResult): VerificationCheck[] {
  const links = linkCheckView(result);
  const replacements = [pageSpeedCheck(result), ...(result.rendered?.check ? [result.rendered.check] : []), ...(links ? linkCheckChecks(links) : [])].filter((c): c is VerificationCheck => !!c);
  const base = (result.checks ?? []).filter(c => !c.id.startsWith('finding-'));
  const findings = (Array.isArray(result.issues) ? effectiveIssues(result) : []).map((i, n): VerificationCheck => ({ id: 'finding-' + n + '-' + i.id, label: i.issue, status: i.status || 'failed', evidence: i.details || i.fix }));
  const checks = base.map(c => replacements.find(r => r.id === c.id) ?? c);
  return [...findings, ...checks, ...replacements.filter(r => !base.some(c => c.id === r.id))];
}

/** Summary counts matching effectiveChecks. */
export function effectiveSummary(result: AuditResult): AuditResult['summary'] {
  if (!result.checks) return result.summary;
  const checks = effectiveChecks(result);
  const n = (s: VerificationCheck['status']) => checks.filter((c) => c.status === s).length;
  const issues = (Array.isArray(result.issues) ? effectiveIssues(result) : []).filter(i => i.status !== 'warning');
  const count = (severity: string) => issues.filter(i => i.severity === severity).length;
  return { ...result.summary, criticalIssues: count('critical'), highIssues: count('high'), mediumIssues: count('medium'), lowIssues: count('low'), totalChecks: checks.length, passedChecks: n('passed'), warnings: n('warning'), failedChecks: n('failed'), notTestedChecks: n('not-tested'), notApplicableChecks: n('not-applicable'), inconclusiveChecks: n('inconclusive') };
}
