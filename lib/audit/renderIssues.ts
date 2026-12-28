// lib/audit/renderIssues.ts
//
// Issues measured in the browser: the rendered phone layout, pop-ups, and
// what the mobile version (the one Google indexes) lacks against desktop.
// Pure functions, so the browser can add them when the render arrives.
import { withLinkCheck } from './linkCheck';
import type { AuditIssue, RenderedAudit } from './types';

// HTML guesses that a measurement in the browser replaces.
const SUPERSEDED = ['horizontal-scroll', 'small-tap-targets'];

export function renderedIssues(r: RenderedAudit | undefined): AuditIssue[] {
  if (!r || r.error || !r.rendered || (r.status && r.status >= 400)) return [];
  const issues: AuditIssue[] = [];
  const m = r.mobile;
  if (m?.horizontalOverflow && m.viewportMeta) {
    issues.push({
      id: 'rendered-overflow', severity: 'medium', category: 'Mobile',
      issue: `Page is wider than a phone screen (${m.documentWidth}px on ${m.viewportWidth}px)`,
      location: m.overflowElements?.join(', ') || 'page layout',
      fix: 'Give the widest elements max-width: 100% (images, tables, embeds) or let tables scroll inside their own box',
      details: 'Measured in Chromium at 412px. Visitors have to scroll sideways, and text runs off the screen.',
    });
  } else if (m?.narrow?.horizontalOverflow && !m.horizontalOverflow) {
    issues.push({
      id: 'rendered-overflow-360', severity: 'low', status: 'warning', category: 'Mobile',
      issue: `Page overflows a 360px screen (${m.narrow.documentWidth}px wide)`,
      location: m.narrow.overflowElements?.join(', ') || 'page layout',
      fix: 'Test at 360px and remove fixed widths above it',
      details: 'Fits 412px but not 360px, the width of many small Android phones.',
    });
  }
  if (m && m.smallTapTargets > 3) {
    issues.push({
      id: 'rendered-tap-targets', severity: 'low', status: 'warning', category: 'Mobile',
      issue: `${m.smallTapTargets} tap targets under 24px and too close together`,
      location: m.tapTargetExamples.join('; ') || 'links and buttons',
      fix: 'Make links and buttons at least 24×24px, or leave space around them (44×44px is comfortable)',
      details: 'Measured in Chromium at 412px against WCAG 2.2 (2.5.8). A usability issue, not a ranking factor.',
    });
  }
  if (m && m.smallTextShare > 25) {
    issues.push({
      id: 'rendered-small-text', severity: 'low', status: 'warning', category: 'Mobile',
      issue: `${m.smallTextShare}% of the text is smaller than 12px on a phone`,
      location: 'font sizes', fix: 'Use at least 16px for body text on phones',
      details: 'Measured in Chromium at 412px.',
    });
  }
  const it = m?.interstitial;
  if (it) {
    const what = `${it.coverage}% of the screen${it.scrollLocked ? ', and the page cannot scroll while it shows' : ''}`;
    const where = `${it.elements.join(', ')}${it.text ? ` — "${it.text.slice(0, 80)}"` : ''}`;
    if ((it.kind === 'popup' || it.kind === 'app') && (it.coverage >= 50 || (it.scrollLocked && it.coverage >= 30))) {
      issues.push({
        id: 'mobile-interstitial', severity: 'medium', category: 'Mobile',
        issue: `${it.kind === 'app' ? 'App install' : 'Pop-up'} covers ${what}`,
        location: where,
        fix: it.kind === 'app' ? 'Use a slim banner (or the browser\'s smart app banner) instead of a full-screen prompt' : 'Show it later, after scrolling, or as a slim banner; do not cover the content on arrival',
        details: 'Google demotes pages whose content is hard to reach on mobile right after a visitor arrives from search (intrusive interstitials). Checked 2.5 seconds after load; pop-ups that open later or on exit are not seen.',
      });
    } else if (it.kind === 'popup' || it.kind === 'app') {
      issues.push({
        id: 'mobile-interstitial', severity: 'low', status: 'warning', category: 'Mobile',
        issue: `${it.kind === 'app' ? 'App install prompt' : 'Overlay'} covers ${what}`,
        location: where, fix: 'Keep overlays slim on phones, or show them later',
        details: 'Smaller than a full-screen interstitial, but it still hides part of the content on arrival.',
      });
    } else if (it.coverage >= 50) {
      issues.push({
        id: 'mobile-consent-banner', severity: 'low', status: 'warning', category: 'Mobile',
        issue: `${it.kind === 'cookie' ? 'Cookie or consent' : 'Legal'} banner covers ${what}`,
        location: where, fix: 'A bottom bar or small box is enough; keep the content visible',
        details: 'Google exempts legal interstitials (cookie consent, age checks) that use a reasonable amount of space. This one covers half the screen or more.',
      });
    }
  }
  for (const d of r.parity?.differences ?? []) {
    const indexing = ['content', 'h1', 'schema', 'robots', 'canonical', 'separate-canonical', 'separate-alternate', 'hreflang'].includes(d.id);
    issues.push({
      id: `mobile-parity-${d.id}`, severity: d.impact, category: 'Mobile', group: indexing ? 'indexing' : 'mobile',
      ...(d.impact === 'low' ? { status: 'warning' as const } : {}),
      issue: d.id === 'vary' ? 'Different HTML for phones without "Vary: User-Agent"'
        : d.id === 'separate-canonical' ? 'The mobile URL\'s canonical does not point to the desktop page'
        : d.id === 'separate-alternate' ? 'The desktop page does not name its mobile URL (rel="alternate" media)'
        : `${d.label} differs between mobile and desktop`,
      location: `Mobile: ${d.mobile} · Desktop: ${d.desktop}`,
      fix: d.id === 'vary' ? 'Send the header "Vary: User-Agent"' : d.id.startsWith('separate-') ? 'Link the two versions: canonical on the mobile page, rel="alternate" media on the desktop page' : 'Serve the same content, links, structured data and meta tags to phones as to desktops',
      details: d.note,
    });
  }
  return issues;
}

/** The audit's issues plus those measured in the browser, without the HTML guesses the browser replaced. */
export function effectiveIssues(result: { issues: AuditIssue[]; rendered?: RenderedAudit } & Partial<Parameters<typeof withLinkCheck>[1]>): AuditIssue[] {
  // The full link check replaces the audit's sampled link findings.
  const base = result.url ? withLinkCheck(result.issues, result as Parameters<typeof withLinkCheck>[1]) : result.issues;
  const extra = renderedIssues(result.rendered);
  const measured = !!result.rendered?.rendered && !result.rendered.error && !!result.rendered.mobile && !(result.rendered.status && result.rendered.status >= 400);
  if (!extra.length && !measured) return base;
  const kept = measured ? base.filter((i) => !SUPERSEDED.includes(i.id)) : base;
  return [...kept, ...extra];
}
