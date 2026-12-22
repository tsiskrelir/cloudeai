// Regression tests for the problems found in the December 2026 review of a
// real report (a WordPress law-firm page scored 91 "Excellent").
import { describe, it, expect } from 'vitest';
import { runAudit, calculateScore } from '../lib/audit/runAudit';
import type { AuditIssue } from '../lib/audit/types';

const ld = (json: object) => `<script type="application/ld+json">${JSON.stringify(json)}</script>`;
const page = (head: string, body: string, lang = 'en') =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>Test page title that is long enough</title><link rel="canonical" href="https://example.org/en/page/">${head}</head><body>${body}</body></html>`;
const ids = (issues: AuditIssue[]) => issues.map((i) => i.id);

describe('platform detection', () => {
  it('does not read products into ordinary words', async () => {
    const r = await runAudit(page('', '<p>Deadline: December 31. Every member state. A ghost button. The image/png type. /api/ docs. Amazing results.</p><link rel="stylesheet" href="/wp-content/themes/x/style.css">'), 'https://example.org/en/page/');
    expect(r.platform.cms).toEqual(['WordPress']);
    expect(r.platform.frameworks).toEqual([]);
    expect(r.platform.advertising).toEqual([]);
  });
});

describe('report consistency', () => {
  it('counts a sync script in <body> the same way in both panels', async () => {
    const r = await runAudit(page('<script src="/a.js" defer></script>', '<p>x</p><script src="https://chat.example.org/widget.js"></script>'), 'https://example.org/en/page/');
    expect(r.performance.renderBlockingScripts).toBe(0);
    expect(r.performance.parserBlockingBodyScripts).toBe(1);
    expect(r.externalResources.jsFiles.map((f) => f.blocking)).toEqual([null, 'body']);
  });

  it('link categories add up to the total', async () => {
    const r = await runAudit(page('', '<a href="/a">a</a><a href="https://other.org/">b</a><a href="#top">c</a><a href="mailto:x@example.org">d</a><a href="tel:+491">e</a><a href="javascript:void(0)">f</a>'), 'https://example.org/en/page/');
    const l = r.links;
    expect([l.internal, l.external, l.samePage, l.contact, l.other]).toEqual([1, 1, 1, 2, 1]);
    expect(l.internal + l.external + l.samePage + l.contact + l.other).toBe(l.total);
  });

  it('does not ask for srcset on icons, flags and SVGs', async () => {
    const icons = '<img src="/flag.png" width="18" height="12" alt="de"><img src="/star.svg" alt="*"><img src="/logo.png" width="160" height="40" alt="logo">';
    const r = await runAudit(page('', icons.repeat(4)), 'https://example.org/en/page/');
    expect(r.mobile.srcsetCandidates).toBe(0);
    expect(r.mobile.issues.join(' ')).not.toMatch(/srcset/);
  });

  it('flags a lazy hero image but not a lazy footer logo or a lazy image far down', async () => {
    const text = '<p>' + 'Words in a long paragraph. '.repeat(40) + '</p>';
    const hero = await runAudit(page('', '<h1>Title</h1><img src="/hero.jpg" width="1200" height="600" loading="lazy" alt="hero">' + text), 'https://example.org/en/page/');
    expect(hero.images.lazyAboveFold).toBe(1);
    const below = await runAudit(page('', '<h1>Title</h1>' + text + '<img src="/inline.jpg" width="800" height="400" loading="lazy" alt="x"><footer><img src="/logo.png" loading="lazy" alt="logo"></footer>'), 'https://example.org/en/page/');
    expect(below.images.lazyAboveFold).toBe(0);
  });
});

describe('structured data', () => {
  it('reports why invalid JSON fails, and counts it as an invalid entity', async () => {
    const r = await runAudit(page('<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"X",}</script>', ''), 'https://example.org/en/page/');
    expect(r.schema.parseErrors).toBe(1);
    expect(r.schema.valid + r.schema.invalid).toBe(r.schema.count);
    expect(r.schema.details[0].errors[0]).toMatch(/JSON syntax error.*line 1/);
  });

  it('treats Article datePublished as recommended, not required', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@type': 'Article', headline: 'h', author: { '@type': 'Person', name: 'A' } }), ''), 'https://example.org/en/page/');
    const article = r.schema.details[0];
    expect(article.valid).toBe(true);
    expect(article.warnings).toContain('Missing datePublished (recommended)');
    expect(ids(r.issues).filter((id) => id.startsWith('schema-fields'))).toEqual([]);
  });

  it('marks FAQ as retired and Attorney as deprecated, and checks date formats', async () => {
    const r = await runAudit(page(
      ld({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] }) +
      ld({ '@context': 'https://schema.org', '@type': 'Attorney', name: 'Firm', address: 'Street 1' }) +
      ld({ '@context': 'https://schema.org', '@type': 'Event', name: 'E', location: 'L', startDate: '31.12.2026' }), ''), 'https://example.org/en/page/');
    expect(r.schema.retiredFeatures).toEqual(['FAQ']);
    expect(r.schema.details.find((d) => d.type === 'FAQPage')?.richResult?.status).toBe('retired');
    expect(r.schema.deprecatedTypes.map((d) => d.type)).toEqual(['Attorney']);
    expect(r.schema.details.find((d) => d.type === 'Event')?.errors.join(' ')).toMatch(/startDate "31.12.2026" is not an ISO 8601 date/);
    expect(ids(r.issues)).toEqual(expect.arrayContaining(['schema-retired-faq', 'schema-deprecated-attorney', 'schema-fields-event']));
  });

  it('finds the same business described by several unlinked entities', async () => {
    const r = await runAudit(page(
      ld({ '@context': 'https://schema.org', '@type': 'Attorney', name: 'Lawyer Tieben', address: 'x' }) +
      ld({ '@context': 'https://schema.org', '@type': 'Organization', name: 'Law firm Tieben' }), ''), 'https://example.org/en/page/');
    expect(r.schema.duplicateEntities).toHaveLength(1);
    expect(ids(r.issues)).toContain('schema-duplicate-entities');
  });

  it('does not report business entities that are already linked by @id', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', '@id': 'https://example.org/#org', name: 'Tieben Group' },
      { '@type': 'LegalService', '@id': 'https://example.org/#office', name: 'Tieben Cologne', address: 'x', parentOrganization: { '@id': 'https://example.org/#org' } },
    ] }), ''), 'https://example.org/en/page/');
    expect(r.schema.duplicateEntities).toEqual([]);
    expect(ids(r.issues)).not.toContain('schema-duplicate-entities');
  });

  it('an invalid value in a required property removes rich-result eligibility', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@type': 'Event', name: 'Talk', startDate: '31.12.2026', location: { '@type': 'Place', name: 'Hall', address: 'x' } }), ''), 'https://example.org/en/page/');
    const event = r.schema.details.find((d) => d.type === 'Event');
    expect(event?.valid).toBe(false);
    expect(event?.richResult?.status).toBe('missing-required');
  });

  it('ignores nested WebPages (breadcrumbs) when looking for markup of another page', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: { '@type': 'WebPage', '@id': 'https://example.org/' } },
    ] }), ''), 'https://example.org/en/page/');
    expect(r.geo.schemaPageMismatches).toEqual([]);
  });

  it('finds markup copied from another language version', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'WebPage', '@id': 'https://example.org/de/seite/#webpage', url: 'https://example.org/de/seite/', inLanguage: 'de-DE' },
    ] }), ''), 'https://example.org/en/page/');
    expect(r.geo.schemaPageMismatches.join(' ')).toMatch(/describes https:\/\/example.org\/de\/seite\/.*inLanguage "de-DE"/s);
  });
});

describe('GEO and cross-checks', () => {
  const robotsTxt = 'User-agent: *\nDisallow: /author/\n\nUser-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n';

  it('separates blocked AI search agents from blocked training crawlers', async () => {
    const r = await runAudit(page('', '<p>x</p>'), 'https://example.org/en/page/', { robotsTxt });
    const blocked = r.geo.aiCrawlers.filter((c) => c.allowed === false).map((c) => c.agent);
    expect(blocked).toEqual(['OAI-SearchBot', 'GPTBot']);
    const issue = r.issues.find((i) => i.id === 'ai-search-blocked');
    expect(issue?.issue).toMatch(/OAI-SearchBot/);
    expect(issue?.issue).not.toMatch(/GPTBot/);
  });

  it('flags nosnippet from X-Robots-Tag, and ignores it for other bots', async () => {
    const r = await runAudit(page('', '<p>x</p>'), 'https://example.org/en/page/', { headers: { 'x-robots-tag': 'nosnippet' } });
    expect(ids(r.issues)).toContain('nosnippet');
    const other = await runAudit(page('', '<p>x</p>'), 'https://example.org/en/page/', { headers: { 'x-robots-tag': 'otherbot: nosnippet' } });
    expect(ids(other.issues)).not.toContain('nosnippet');
  });

  it('cross-checks robots.txt against the author page the article links to', async () => {
    const r = await runAudit(page('', '<p>By <a rel="author" href="/author/jane/">Jane</a></p>'), 'https://example.org/en/page/', { robotsTxt });
    expect(r.geo.blockedTrustPages).toEqual([{ href: 'https://example.org/author/jane/', kind: 'author' }]);
    expect(ids(r.issues)).toContain('trust-pages-blocked');
  });

  it('checks an author embedded in an Article, not only one in @graph', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@type': 'Article', headline: 'x', author: { '@type': 'Person', name: 'Jane', url: 'https://example.org/author/jane/' } }), '<p>x</p>'), 'https://example.org/en/page/', { robotsTxt });
    expect(r.geo.blockedTrustPages).toEqual([{ href: 'https://example.org/author/jane/', kind: 'author' }]);
  });

  it('reads the name of an embedded publisher, but not of a reviewed business', async () => {
    const r = await runAudit(page(ld({ '@context': 'https://schema.org', '@type': 'Article', headline: 'x',
      publisher: { '@type': 'Organization', name: 'Tieben Law' },
      about: { '@type': 'Review', itemReviewed: { '@type': 'LocalBusiness', name: 'Other Bakery' } } }), '<p>x</p>'), 'https://example.org/en/page/');
    expect(r.geo.businessNames.map((n) => n.name)).toEqual(['Tieben Law']);
  });

  it('finds a second business name and copied descriptions in llms.txt', async () => {
    const llmsTxt = '# Kanzlei Tieben: Anwalt Köln\n\n## Pages\n- [Gesellschaftsrecht](https://mth-partner.de/a/): Der beste Anwalt für Arbeitsrecht in Köln bei MTH Partner.\n- [Arbeitsrecht](https://mth-partner.de/b/): Der beste Anwalt für Arbeitsrecht in Köln bei MTH Partner.\n';
    const r = await runAudit(page('<meta property="og:site_name" content="Law firm Tieben">', '<p>x</p>'), 'https://www.mth-partner.de/en/page/', { llmsTxt });
    expect(r.geo.nameConflicts.join(' ')).toMatch(/"MTH Partner"/);
    expect(r.geo.llmsDuplicateDescriptions).toEqual(['Gesellschaftsrecht / Arbeitsrecht']);
  });
});

describe('parser robustness', () => {
  it('audits HTML with unpaired surrogates instead of crashing (GHSA-wp8c-jm64-5g84)', async () => {
    const r = await runAudit(page('', '<p>broken \uDC00\uDC00 text and a lone \uD800 high surrogate</p>'), 'https://example.org/en/page/');
    expect(r.content.wordCount).toBeGreaterThan(0);
  });
});

describe('score', () => {
  const issue = (severity: AuditIssue['severity']): AuditIssue => ({ id: severity, severity, category: 'x', issue: 'x', location: 'x', fix: 'x', details: 'x' });
  it('passed checks no longer lift the score, and serious issues cap it', () => {
    expect(calculateScore([issue('medium')], Array(40).fill('ok'))).toBe(96);
    expect(calculateScore([issue('high')], [])).toBe(79);
    expect(calculateScore([issue('critical')], [])).toBe(49);
  });
});
