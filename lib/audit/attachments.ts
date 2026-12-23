// lib/audit/attachments.ts
//
// PageSpeed runs and the rendered-page check arrive after the audit and are
// attached to it in the browser. The audit's own `checks` and `summary` are
// signed and stay as they are; these helpers give the view that includes the
// attached results, for the report, exports and counts.
import type { AuditResult, VerificationCheck } from './types';

function pageSpeedCheck(result: AuditResult): VerificationCheck | null {
  const run = result.pageSpeed?.mobile ?? result.pageSpeed?.desktop;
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
  const replacements = [pageSpeedCheck(result), ...(result.rendered?.check ? [result.rendered.check] : [])].filter((c): c is VerificationCheck => !!c);
  return (result.checks ?? []).map((c) => replacements.find((r) => r.id === c.id) ?? c);
}

/** Summary counts matching effectiveChecks. */
export function effectiveSummary(result: AuditResult): AuditResult['summary'] {
  if (!result.checks) return result.summary;
  const checks = effectiveChecks(result);
  const n = (s: VerificationCheck['status']) => checks.filter((c) => c.status === s).length;
  return { ...result.summary, totalChecks: checks.length, passedChecks: n('passed'), warnings: n('warning'), failedChecks: n('failed'), notTestedChecks: n('not-tested'), notApplicableChecks: n('not-applicable'), inconclusiveChecks: n('inconclusive') };
}
