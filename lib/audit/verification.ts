import type { AuditResult, VerificationCheck } from './types';
import { APP_VERSION } from './version';
import { calculateScore } from './score';
import { computeCategoryScores, profileScore } from './categories';

export function verificationCheck(id: string, label: string, status: VerificationCheck['status'], evidence: string): VerificationCheck {
  return { id, label, status, evidence };
}

/** Explicitly distinguish observations from checks that require network/browser evidence. */
export function finalizeAudit(result: AuditResult, verified: VerificationCheck[] = []): AuditResult {
  const c = verificationCheck;
  const live = result.fetchMethod === 'url';
  const defaults = [
    c('source', 'Source URL and HTTP response', live ? 'passed' : 'not-tested', live ? 'HTML fetched from final response.' : 'Pasted HTML is not a live HTTP response; supplied URL is context only.'),
    c('robots-network', 'robots.txt availability and directives', 'not-tested', 'No verified robots.txt response.'),
    c('sitemap-network', 'XML sitemap discovery and coverage', 'not-tested', 'No verified sitemap result.'),
    c('sitemap-sample', 'Sitemap target responses', 'not-tested', 'No target responses verified.'),
    c('internal-http', 'Internal link HTTP responses', 'not-tested', 'No target responses verified.'),
    c('external-http', 'External link HTTP responses', 'not-tested', 'No target responses verified.'),
    c('tls', 'TLS certificate', 'not-tested', 'No verified certificate.'),
    c('headers', 'HTTP security headers', 'not-tested', 'No live response headers.'),
    c('image-http', 'Image response size and format', 'not-tested', 'No image HTTP responses verified.'),
    c('hreflang-http', 'Hreflang reciprocal targets', result.international.hreflangs.length ? 'not-tested' : 'not-applicable', 'No alternate responses verified.'),
    c('canonical-http', 'Canonical target HTTP/indexability verification', result.technical.canonical.href && result.technical.canonical.isSelf !== true ? 'not-tested' : 'not-applicable', result.technical.canonical.isSelf ? 'The canonical is this page.' : 'The canonical URL was not fetched.'),
    c('mobile-render', 'Rendered mobile layout and visual accessibility', 'not-tested', 'HTML and inline CSS heuristics only; no browser rendering.'),
    c('field-performance', 'Core Web Vitals / PageSpeed', 'not-tested', 'Run the separate PageSpeed test.'),
    c('index-status', 'Actual search index status', 'not-tested', 'Requires search engine data; directives alone cannot determine index status.'),
    c('llms-network', 'llms.txt availability', 'not-tested', 'No verified llms.txt response.'),
    c('host-redirect', 'WWW and HTTPS redirect behavior', 'not-tested', 'No conclusive redirect test.'),
  ];
  const byId = new Map(defaults.map(x => [x.id, x]));
  verified.forEach(x => byId.set(x.id, x));
  result.version = APP_VERSION;
  result.checks = [
    ...result.passed.map((label, i) => c('html-pass-' + i, label, 'passed', 'Observed in the analyzed HTML or response.')),
    ...result.issues.map((i, n) => c('finding-' + n + '-' + i.id, i.issue, i.status || 'failed', i.details || i.fix)),
    ...byId.values(),
  ];
  result.score = calculateScore(result.issues);
  result.categoryScores = computeCategoryScores(result);
  result.profileScore = profileScore(result.categoryScores);
  const count = (s: string) => result.issues.filter(i => i.severity === s && i.status !== 'warning').length;
  result.summary = {
    criticalIssues: count('critical'), highIssues: count('high'), mediumIssues: count('medium'), lowIssues: count('low'),
    totalChecks: result.checks.length, passedChecks: result.checks.filter(c => c.status === 'passed').length,
    warnings: result.checks.filter(c => c.status === 'warning').length,
    failedChecks: result.checks.filter(c => c.status === 'failed').length,
    notTestedChecks: result.checks.filter(c => c.status === 'not-tested').length,
    notApplicableChecks: result.checks.filter(c => c.status === 'not-applicable').length,
    inconclusiveChecks: result.checks.filter(c => c.status === 'inconclusive').length,
  };
  return result;
}
