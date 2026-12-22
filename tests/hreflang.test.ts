// Hreflang parsing and the reciprocal (return link) check across alternates.
import { describe, it, expect } from 'vitest';
import { headSignalsFromHtml, hreflangsFromLinkHeader, xRobotsTagNoindex } from '../lib/checks/hreflang';
import { checkHreflangCluster, clusterFindings, codesForPage, type Fetcher } from '../lib/fetch/hreflangCluster';
import { runAudit } from '../lib/audit/runAudit';
import { hreflangClusterIssues } from '../lib/audit/hreflangIssues';

const set = (entries: [string, string][]) => entries.map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`).join('');
const html = (head: string, lang = 'en') => `<!doctype html><html lang="${lang}"><head><title>t</title>${head}</head><body><p>x</p></body></html>`;

/** A fake site: URL → response. Unknown URLs are 404. */
function site(pages: Record<string, { status?: number; body?: string; headers?: Record<string, string> }>): Fetcher {
  return async ({ url }) => {
    const p = pages[url];
    if (!p) return { status: 404, headers: {}, body: 'not found', finalUrl: url };
    return { status: p.status ?? 200, headers: { 'content-type': 'text/html; charset=utf-8', ...p.headers }, body: p.body ?? '', finalUrl: url };
  };
}

const EN = 'https://example.org/en/page/';
const DE = 'https://example.org/de/seite/';
const FR = 'https://example.org/fr/page/';
const full: [string, string][] = [['en', EN], ['de', DE], ['fr', FR], ['x-default', EN]];

describe('hreflang parsing', () => {
  it('reads hreflang, canonical, robots and lang from raw <head>, not from comments or <body>', () => {
    const doc = `<html lang='de-DE'><head><!-- <link rel="alternate" hreflang="xx" href="/old/"> -->
      <link href='https://example.org/de/?a=1&amp;b=2' hreflang='de' rel='alternate'>
      <LINK REL="Alternate" HREFLANG="en-GB" HREF="https://example.org/en/">
      <link rel="canonical" href="https://example.org/de/">
      <meta name="robots" content="NOINDEX, follow">
      </head><body><link rel="alternate" hreflang="fr" href="/fr/"></body></html>`;
    const s = headSignalsFromHtml(doc);
    expect(s.hreflangs).toEqual([{ hreflang: 'de', href: 'https://example.org/de/?a=1&b=2' }, { hreflang: 'en-GB', href: 'https://example.org/en/' }]);
    expect(s.canonical).toBe('https://example.org/de/');
    expect(s.robotsMeta).toMatch(/noindex/);
    expect(s.lang).toBe('de-DE');
  });

  it('reads hreflang from an HTTP Link header', () => {
    const header = '<https://example.org/de/>; rel="alternate"; hreflang="de", <https://example.org/en/>; rel=alternate; hreflang=en, <https://example.org/style.css>; rel=preload; as=style';
    expect(hreflangsFromLinkHeader(header)).toEqual([{ hreflang: 'de', href: 'https://example.org/de/' }, { hreflang: 'en', href: 'https://example.org/en/' }]);
  });

  it('applies X-Robots-Tag noindex only for Google', () => {
    expect(xRobotsTagNoindex('noindex')).toBe(true);
    expect(xRobotsTagNoindex('googlebot: noindex')).toBe(true);
    expect(xRobotsTagNoindex('otherbot: noindex')).toBe(false);
    expect(xRobotsTagNoindex('max-snippet: 50, noarchive')).toBe(false);
  });

  it('counts Link-header hreflang in the on-page checks', async () => {
    const r = await runAudit(html(''), EN, { headers: { link: `<${EN}>; rel="alternate"; hreflang="en", <${DE}>; rel="alternate"; hreflang="de"` } });
    expect(r.international.hreflangs.map((h) => [h.hreflang, h.source])).toEqual([['en', 'header'], ['de', 'header']]);
    expect(r.international.hasSelfReference).toBe(true);
  });
});

describe('hreflang return links', () => {
  it('passes a complete, reciprocal set', async () => {
    const fetcher = site({
      [DE]: { body: html(set(full) + `<link rel="canonical" href="${DE}">`, 'de') },
      [FR]: { body: html(set(full), 'fr') },
    });
    const cluster = await checkHreflangCluster(full.map(([hreflang, href]) => ({ hreflang, href })), [EN, EN], { fetcher });
    // en and x-default point at this page: only de and fr are fetched.
    expect(cluster.alternates.map((a) => a.href)).toEqual([DE, FR]);
    const f = clusterFindings(cluster, codesForPage(full.map(([hreflang, href]) => ({ hreflang, href })), [EN]));
    expect([f.broken, f.redirects, f.noReturn, f.noindex, f.canonicalOther, f.codeMismatches]).toEqual([[], [], [], [], [], []]);
    expect(cluster.alternates.every((a) => a.returnLink)).toBe(true);
  });

  it('finds missing return links, errors, redirects, noindex and foreign canonicals', async () => {
    const IT = 'https://example.org/it/pagina/', ES = 'https://example.org/es/pagina/', PT = 'https://example.org/pt/pagina/';
    const ours: [string, string][] = [['en', EN], ['de', DE], ['fr', FR], ['it', IT], ['es', ES], ['pt', PT]];
    const fetcher = site({
      [DE]: { body: html(set([['de', DE], ['fr', FR]]), 'de') },                                     // no link back to EN
      [FR]: { status: 301, headers: { location: '/fr/page-new/' } },                                   // redirect
      // IT is missing (404)
      [ES]: { body: html(set(ours), 'es'), headers: { 'x-robots-tag': 'noindex' } },                   // noindex
      [PT]: { body: html(set(ours) + `<link rel="canonical" href="${EN}">`, 'pt') },                   // canonical to EN
    });
    const cluster = await checkHreflangCluster(ours.map(([hreflang, href]) => ({ hreflang, href })), [EN], { fetcher });
    const f = clusterFindings(cluster, ['en']);
    expect(f.noReturn.map((a) => a.href)).toEqual([DE]);
    expect(f.redirects.map((a) => [a.href, a.location])).toEqual([[FR, 'https://example.org/fr/page-new/']]);
    expect(f.broken.map((a) => [a.href, a.status])).toEqual([[IT, 404]]);
    expect(f.noindex.map((a) => a.href)).toEqual([ES]);
    expect(f.canonicalOther.map((a) => a.href)).toEqual([PT]);
  });

  it('turns findings into issues, and passes a clean set', async () => {
    const fetcher = site({ [DE]: { body: html(set([['de', DE]]), 'de') }, [FR]: { body: html(set(full), 'fr') } });
    const tags = full.map(([hreflang, href]) => ({ hreflang, href }));
    const bad = hreflangClusterIssues(await checkHreflangCluster(tags, [EN], { fetcher }), ['en', 'x-default']);
    expect(bad.issues.map((i) => [i.id, i.severity])).toEqual([['hreflang-no-return-link', 'high']]);
    expect(bad.issues[0].details).toMatch(/de: https:\/\/example.org\/de\/seite\/ has 1 hreflang tag\(s\), none to this page/);
    expect(bad.passed).toEqual([]);

    const good = hreflangClusterIssues(await checkHreflangCluster(tags, [EN], { fetcher: site({ [DE]: { body: html(set(full), 'de') }, [FR]: { body: html(set(full), 'fr') } }) }), ['en', 'x-default']);
    expect(good).toEqual({ issues: [], passed: ['Hreflang return links (2/2) ✓'] });
  });

  it('finds language codes that disagree between pages', async () => {
    const fetcher = site({ [DE]: { body: html(set([['fr', EN], ['de-AT', DE]]), 'de') } });
    const cluster = await checkHreflangCluster([{ hreflang: 'en', href: EN }, { hreflang: 'de', href: DE }], [EN], { fetcher });
    const f = clusterFindings(cluster, ['en']);
    expect(f.codeMismatches).toHaveLength(2);
    expect(f.codeMismatches[0]).toMatch(/calls this page "fr"/);
    expect(f.codeMismatches[1]).toMatch(/calls itself "de-at"/);
  });

  it('treats bot walls as unverified, not broken', async () => {
    const fetcher = site({ [DE]: { status: 403 } });
    const cluster = await checkHreflangCluster([{ hreflang: 'en', href: EN }, { hreflang: 'de', href: DE }], [EN], { fetcher });
    const f = clusterFindings(cluster, ['en']);
    expect(f.unverified).toHaveLength(1);
    expect([...f.broken, ...f.noReturn]).toEqual([]);
  });

  it('keeps ?lang= versions apart and does not assume tracking variants are canonical', async () => {
    const base = 'https://example.org/';
    const ours: [string, string][] = [['en', `${base}?lang=en`], ['de', `${base}?lang=de`]];
    const fetcher = site({ [`${base}?lang=de`]: { body: html(set(ours), 'de') } });
    const cluster = await checkHreflangCluster(ours.map(([hreflang, href]) => ({ hreflang, href })), [`${base}?lang=en`], { fetcher });
    expect(cluster.alternates.map((a) => [a.href, a.returnLink])).toEqual([[`${base}?lang=de`, true]]);

    const plain = await checkHreflangCluster([{ hreflang: 'en', href: EN }, { hreflang: 'de', href: DE }], [`${EN}?utm_source=x`], { fetcher: site({ [DE]: { body: html(set([['en', EN], ['de', DE]])) } }) });
    expect(plain.alternates.find((a) => a.href === DE)?.returnLink).toBe(false);
  });

  it('judges a tracking variant by its canonical, as Google does', async () => {
    const head = set([['en', EN], ['de', DE], ['x-default', EN]]) + `<link rel="canonical" href="${EN}">`;
    const r = await runAudit(html(head), `${EN}?utm_source=newsletter`);
    expect([r.international.hasSelfReference, r.international.langMatchesHreflang]).toEqual([true, true]);
    expect(r.issues.map((i) => i.id)).not.toEqual(expect.arrayContaining(['no-self-hreflang']));
    expect(r.issues.map((i) => i.id)).not.toContain('lang-mismatch');

    const fetcher = site({ [DE]: { body: html(set([['en', EN], ['de', DE]]), 'de') } });
    const cluster = await checkHreflangCluster([{ hreflang: 'en', href: EN }, { hreflang: 'de', href: DE }, { hreflang: 'x-default', href: EN }], [`${EN}?utm_source=newsletter`, EN], { fetcher });
    // The canonical (this page) is not fetched as an alternate, and DE's link to it counts as a return link.
    expect(cluster.alternates.map((a) => [a.href, a.returnLink])).toEqual([[DE, true]]);
  });

  it('does not take the canonical of pasted HTML as the page identity', async () => {
    const head = set([['en', EN], ['de', DE]]) + `<link rel="canonical" href="${EN}">`;
    const r = await runAudit(html(head), 'pasted-html');
    expect(r.international.hasSelfReference).toBe(false);
  });

  it('caps the number of fetched alternates', async () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ hreflang: `x${i}`, href: `https://example.org/l${i}/` }));
    let calls = 0;
    const cluster = await checkHreflangCluster(many, [EN], { max: 5, fetcher: async ({ url }) => { calls++; return { status: 404, headers: {}, finalUrl: url }; } });
    expect([cluster.total, cluster.checked, calls]).toEqual([20, 5, 5]);
  });
});

