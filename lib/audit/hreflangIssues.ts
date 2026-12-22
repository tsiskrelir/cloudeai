// lib/audit/hreflangIssues.ts
//
// Report text for the hreflang return-link check (lib/fetch/hreflangCluster.ts).
import type { AuditIssue, HreflangClusterData } from './types';
import { clusterFindings } from '../fetch/hreflangCluster';

const issue = (id: string, severity: AuditIssue['severity'], category: string, text: string, location: string, fix: string, details: string): AuditIssue => ({
  id, severity, category, issue: text, location, fix, details,
});

/** Issues and passed checks from the fetched hreflang alternates. */
export function hreflangClusterIssues(cluster: HreflangClusterData, ownCodes: string[]): { issues: AuditIssue[]; passed: string[] } {
  const f = clusterFindings(cluster, ownCodes);
  const issues: AuditIssue[] = [];
  const passed: string[] = [];
  const list = (items: string[]) => items.slice(0, 5).map((x) => `• ${x}`).join('\n');
  const codes = (a: { codes: string[] }) => a.codes.join('/');
  const scope = `Checked ${cluster.checked} of ${cluster.total} alternate URL(s).${f.unverified.length ? ` ${f.unverified.length} could not be verified (blocked or timed out).` : ''}`;

  if (f.broken.length > 0) {
    issues.push(issue('hreflang-alternate-broken', 'high', 'International', `${f.broken.length} hreflang alternate(s) do not load`, '<link rel="alternate" hreflang>',
      'Point hreflang only at live pages, or restore the missing pages',
      `High priority. Google drops annotations to pages that return errors, so these language versions are not connected. ${scope}\n${list(f.broken.map((a) => `${codes(a)}: ${a.href} → ${a.status || a.error || 'no response'}`))}`));
  }
  if (f.redirects.length > 0) {
    issues.push(issue('hreflang-alternate-redirects', 'medium', 'International', `${f.redirects.length} hreflang alternate(s) redirect`, '<link rel="alternate" hreflang>',
      'Use the final URL of each language version in hreflang',
      `Medium priority. Hreflang must name the indexable URL itself; Google may ignore annotations that point at a redirect. ${scope}\n${list(f.redirects.map((a) => `${codes(a)}: ${a.href} → ${a.status} → ${a.location || '?'}`))}`));
  }
  if (f.noReturn.length > 0) {
    issues.push(issue('hreflang-no-return-link', 'high', 'International', `${f.noReturn.length} alternate page(s) do not link back to this page`, '<link rel="alternate" hreflang>',
      'Add the same hreflang set, including this page, to every language version',
      `High priority. Hreflang must be confirmed by both pages: when an alternate does not list this page, Google ignores the pair. ${scope}\n${list(f.noReturn.map((a) => `${codes(a)}: ${a.href} ${a.setSize ? `has ${a.setSize} hreflang tag(s), none to this page` : 'has no hreflang tags'}`))}`));
  }
  if (f.noindex.length > 0) {
    issues.push(issue('hreflang-alternate-noindex', 'medium', 'International', `${f.noindex.length} hreflang alternate(s) are noindex`, '<link rel="alternate" hreflang>',
      'Make the language versions indexable, or remove them from hreflang',
      `Medium priority. A noindex page cannot be shown in search, so its hreflang link has no effect. ${scope}\n${list(f.noindex.map((a) => `${codes(a)}: ${a.href}`))}`));
  }
  if (f.canonicalOther.length > 0) {
    issues.push(issue('hreflang-alternate-canonical', 'medium', 'International', `${f.canonicalOther.length} hreflang alternate(s) are canonicalised to another URL`, '<link rel="alternate" hreflang>',
      'Give each language version a self-referencing canonical, and list that URL in hreflang',
      `Medium priority. When an alternate's canonical points elsewhere (often to another language), Google indexes the canonical and ignores the hreflang link. ${scope}\n${list(f.canonicalOther.map((a) => `${codes(a)}: ${a.href} → canonical ${a.canonical}`))}`));
  }
  if (f.codeMismatches.length > 0) {
    issues.push(issue('hreflang-code-mismatch', 'medium', 'International', `Language codes disagree between ${f.codeMismatches.length} pair(s) of pages`, '<link rel="alternate" hreflang>',
      'Use one identical hreflang set on every language version',
      `Medium priority. The pages describe each other with different language codes, so Google cannot tell which version to show for which language.\n${list(f.codeMismatches)}`));
  }

  const verified = cluster.alternates.filter((a) => a.state === 'ok');
  if (verified.length > 0 && verified.length === cluster.total && issues.length === 0 && f.unverified.length === 0) {
    passed.push(`Hreflang return links (${verified.length}/${cluster.total}) ✓`);
  }
  return { issues, passed };
}

