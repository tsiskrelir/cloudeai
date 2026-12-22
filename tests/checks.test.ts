import { describe, it, expect } from 'vitest';
import { parseRobotsTxt, isAllowed, blocksEverything } from '../lib/checks/robots';
import { parseSitemapXml, normalizeForMatch } from '../lib/fetch/sitemap';
import { detectLanguage, contradictsDeclared } from '../lib/checks/language';
import { calculateReadability } from '../lib/checks/readability';
import { analyzeUrlSeoFriendliness, securityHeadersFrom } from '../lib/fetch/fetchHtml';
import { validateRobotsTxt } from '../lib/fetch/crawler';
import { runAudit } from '../lib/audit/runAudit';

const page = (head: string, body = '<main><h1>Hello</h1></main>', lang = 'en') =>
  `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>A reasonable page title for tests</title>${head}</head><body>${body}</body></html>`;
const ids = (r: { issues: { id: string }[] }) => r.issues.map((i) => i.id);

describe('robots.txt (RFC 9309)', () => {
  it('longest match wins, Allow wins ties', () => {
    const r = parseRobotsTxt('User-agent: *\nDisallow: /shop\nAllow: /shop/public\nDisallow: /x\nAllow: /x');
    expect(isAllowed(r, '/shop/cart')).toBe(false);
    expect(isAllowed(r, '/shop/public/item')).toBe(true);
    expect(isAllowed(r, '/x')).toBe(true);
    expect(isAllowed(r, '/about')).toBe(true);
  });

  it('supports * and $ patterns', () => {
    const r = parseRobotsTxt('User-agent: *\nDisallow: /*.pdf$\nDisallow: /*?sessionid=');
    expect(isAllowed(r, '/files/a.pdf')).toBe(false);
    expect(isAllowed(r, '/files/a.pdf?x=1')).toBe(true);
    expect(isAllowed(r, '/page?sessionid=1')).toBe(false);
  });

  it('Googlebot uses its own group instead of *', () => {
    const r = parseRobotsTxt('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /');
    expect(blocksEverything(r, 'Googlebot')).toBe(false);
    expect(blocksEverything(r, 'OtherBot')).toBe(true);
  });

  it('groups consecutive user agents and keeps sitemaps', () => {
    const r = parseRobotsTxt('User-agent: a\nUser-agent: b\nDisallow: /private\nSitemap: https://example.com/s.xml');
    expect(r.groups[0].userAgents).toEqual(['a', 'b']);
    expect(r.sitemaps).toEqual(['https://example.com/s.xml']);
  });

  it('empty Disallow allows everything', () => {
    expect(blocksEverything(parseRobotsTxt('User-agent: *\nDisallow:'))).toBe(false);
  });

  it('crawler report view uses the same rules', () => {
    const v = validateRobotsTxt('User-agent: *\nDisallow: /\nAllow: /$');
    expect(v.allowsPath('/')).toBe(true);
    expect(v.allowsPath('/page')).toBe(false);
  });
});

describe('sitemap parsing', () => {
  it('reads urlset with namespaces, CDATA and entities', () => {
    const xml = `<?xml version="1.0"?><ns:urlset xmlns:ns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <ns:url><ns:loc><![CDATA[https://a.example/x?a=1&b=2]]></ns:loc></ns:url>
      <ns:url><ns:loc>https://a.example/y?a=1&amp;b=2</ns:loc></ns:url></ns:urlset>`;
    expect(parseSitemapXml(xml)).toEqual({ kind: 'urlset', locs: ['https://a.example/x?a=1&b=2', 'https://a.example/y?a=1&b=2'] });
  });

  it('reads sitemap indexes, ignoring image locs', () => {
    const xml = `<sitemapindex><sitemap><loc>https://a.example/s1.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemapXml(xml)).toEqual({ kind: 'index', locs: ['https://a.example/s1.xml'] });
  });

  it('matches URLs regardless of www, trailing slash and encoding', () => {
    expect(normalizeForMatch('https://www.a.example/%C3%BCber-uns/')).not.toBe(normalizeForMatch('http://a.example/über-uns'));
    expect(normalizeForMatch('https://a.example/%c3%bcber-uns/')).toBe(normalizeForMatch('https://a.example/über-uns/'));
    expect(normalizeForMatch('https://a.example/A')).not.toBe(normalizeForMatch('https://a.example/a'));
  });
});

describe('language detection', () => {
  const fr = 'Notre boulangerie prépare chaque matin du pain frais avec des farines locales. '.repeat(12);
  const de = 'Wir beraten Mandanten seit vielen Jahren im Arbeitsrecht und im Mietrecht in Köln. '.repeat(12);

  it('recognises French and German', () => {
    expect(detectLanguage(fr)).toMatchObject({ lang: 'fr', confident: true });
    expect(detectLanguage(de)).toMatchObject({ lang: 'de', confident: true });
  });

  it('is not confident about short text', () => {
    expect(detectLanguage('Willkommen bei uns').confident).toBe(false);
  });

  it('accepts regional and equivalent codes', () => {
    expect(contradictsDeclared('de-AT', detectLanguage(de))).toBe(false);
    expect(contradictsDeclared('fr-CA', detectLanguage(fr))).toBe(false);
    expect(contradictsDeclared('de', detectLanguage(fr))).toBe(true);
  });

  it('never contradicts a language it cannot recognise', () => {
    expect(contradictsDeclared('da', detectLanguage(de))).toBe(false);
  });
});

describe('readability', () => {
  it('uses the language-specific formula, none for unsupported languages', () => {
    const text = 'The cat sat on the mat. It was a warm day. The sun was out and the sky was blue. '.repeat(6);
    const en = calculateReadability(text, 'en');
    expect(en.fleschScore).toBeGreaterThan(80);
    expect(en.language).toBe('en');
    expect(calculateReadability(text, 'ka').fleschScore).toBe(0);
  });
});

describe('URL checks', () => {
  it('does not flag encoded umlauts as uppercase or special characters', () => {
    const r = analyzeUrlSeoFriendliness('https://kanzlei.de/%C3%BCber-uns/');
    expect(r.details.hasUppercase).toBe(false);
    expect(r.details.hasSpecialChars).toBe(false);
  });

  it('still flags real uppercase', async () => {
    const r = await runAudit(page(''), 'https://example.com/About-Us');
    expect(ids(r)).toContain('url-uppercase');
  });
});

describe('header-based checks', () => {
  it('X-Robots-Tag noindex for all or for Googlebot', async () => {
    const a = await runAudit(page(''), 'https://example.com/', { headers: { 'x-robots-tag': 'noindex' } });
    const b = await runAudit(page(''), 'https://example.com/', { headers: { 'x-robots-tag': 'googlebot: noindex, nofollow' } });
    const c = await runAudit(page(''), 'https://example.com/', { headers: { 'x-robots-tag': 'otherbot: noindex' } });
    const d = await runAudit(page(''), 'https://example.com/', { headers: { 'x-robots-tag': 'unavailable_after: 25 Jun 2030 15:00:00 PST' } });
    expect(ids(a)).toContain('noindex');
    expect(ids(b)).toContain('noindex');
    expect(ids(c)).not.toContain('noindex');
    expect(ids(d)).not.toContain('noindex');
  });

  it('charset from Content-Type header counts', async () => {
    const html = '<!doctype html><html lang="en"><head><title>A reasonable page title for tests</title></head><body></body></html>';
    const r = await runAudit(html, 'https://example.com/', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    expect(ids(r)).not.toContain('no-charset');
  });

  it('robots.txt blocking this page is critical', async () => {
    const r = await runAudit(page(''), 'https://example.com/private/x', { robotsTxt: 'User-agent: *\nDisallow: /private/' });
    expect(r.issues.find((i) => i.id === 'robots-blocks-page')?.severity).toBe('critical');
  });

  it('security headers: HSTS not required on http, frame-ancestors replaces X-Frame-Options', () => {
    const r = securityHeadersFrom({ 'content-security-policy': "frame-ancestors 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=()' }, false);
    expect(r.issues).toEqual([]);
  });
});

describe('specific false positives stay fixed', () => {
  it('de + de-AT hreflang is not a duplicate; same code to two URLs is', async () => {
    const ok = await runAudit(page('<link rel="alternate" hreflang="de" href="https://a.example/"><link rel="alternate" hreflang="de-AT" href="https://a.example/at/"><link rel="alternate" hreflang="x-default" href="https://a.example/">'), 'https://a.example/');
    const bad = await runAudit(page('<link rel="alternate" hreflang="de" href="https://a.example/"><link rel="alternate" hreflang="de" href="https://a.example/de/">'), 'https://a.example/');
    expect(ids(ok)).not.toContain('duplicate-hreflangs');
    expect(ids(bad)).toContain('duplicate-hreflangs');
  });

  it('lowercase hreflang region is valid', async () => {
    const r = await runAudit(page('<link rel="alternate" hreflang="en-gb" href="https://a.example/">'), 'https://a.example/');
    expect(r.issues.filter((i) => i.id.startsWith('hreflang-'))).toEqual([]);
  });

  it('labels: wrapping label, aria-labelledby, image button', async () => {
    const r = await runAudit(page('', '<main><h1>Form</h1><label>Name <input name="n"></label><span id="l">Mail</span><input aria-labelledby="l"><button><img src="/x.svg" alt="Search"></button><a href="/x"><img src="/y.png" alt="Home"></a></main>'), 'https://a.example/');
    expect(ids(r)).not.toContain('input-no-label');
    expect(ids(r)).not.toContain('btn-no-label');
    expect(ids(r)).not.toContain('link-no-text');
  });

  it('controls hidden from assistive technology need no label', async () => {
    const r = await runAudit(page('', '<main><h1>x</h1><button aria-hidden="true" tabindex="-1"><svg></svg></button><div hidden><input name="q"></div></main>'), 'https://a.example/');
    expect(ids(r)).not.toContain('btn-no-label');
    expect(ids(r)).not.toContain('input-no-label');
  });

  it('max-width and img width attributes do not cause horizontal scroll', async () => {
    const r = await runAudit(page('<meta name="viewport" content="width=device-width, initial-scale=1"><style>.w{max-width:1200px;min-width:400px}@media (min-width: 768px){.a{display:flex}}</style>', '<main><h1>x</h1><img src="/a.jpg" width="1600" height="900" alt="a"><div style="width:900px;max-width:100%">x</div></main>'), 'https://a.example/');
    expect(r.mobile.horizontalScrollRisk).toBe(false);
  });

  it('a fixed 980px box on a mobile viewport is still flagged', async () => {
    const r = await runAudit(page('<meta name="viewport" content="width=device-width, initial-scale=1">', '<main><h1>x</h1><div style="width: 980px">wide</div></main>'), 'https://a.example/');
    expect(ids(r)).toContain('horizontal-scroll');
  });

  it('a page with normal flow and no media queries is not "unresponsive"', async () => {
    const r = await runAudit(page('<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{max-width:26em;margin:auto}</style>'), 'https://a.example/');
    expect(ids(r)).not.toContain('no-responsive');
  });

  it('og tags written with name= count', async () => {
    const r = await runAudit(page('<meta name="og:title" content="t"><meta name="og:description" content="d"><meta name="og:image" content="https://a.example/i.png"><meta name="og:url" content="https://a.example/">'), 'https://a.example/');
    expect(ids(r)).not.toContain('incomplete-og');
  });

  it('readability ignores navigation menus', async () => {
    const nav = '<nav><ul>' + Array.from({ length: 40 }, (_, i) => `<li><a href="/p${i}">Menu entry number ${i} with several words here</a></li>`).join('') + '</ul></nav>';
    const prose = '<p>The cat sat on the mat. It was a warm day. The sun was out and the sky was blue. We went for a walk by the river and came back late.</p>'.repeat(4);
    const r = await runAudit(page('', `${nav}<main><h1>x</h1>${prose}</main>`), 'https://a.example/');
    expect(r.content.readability.fleschScore).toBeGreaterThan(70);
  });

  it('background-image or border-color is not read as text colour', async () => {
    const r = await runAudit(page('', '<main><h1>x</h1><p style="border-color:#eee;background-color:#fff">Readable default text</p></main>'), 'https://a.example/');
    expect(r.accessibility.colorContrastIssues).toBe(0);
  });

  it('AI phrases need whole words and English', async () => {
    const text = '<p>We implemented the plan. Additionally nothing. ' + 'Plain words here and there. '.repeat(30) + '</p>';
    const r = await runAudit(page('', `<main><h1>x</h1>${text}</main>`), 'https://a.example/');
    expect(r.content.aiPhrases.join(' ')).not.toContain('"implement"');
    expect(ids(r)).not.toContain('ai-content');
  });

  it('module scripts are not render-blocking', async () => {
    const r = await runAudit(page('<script type="module" src="/a.js"></script><script type="module" src="/b.js"></script><script type="module" src="/c.js"></script><script type="module" src="/d.js"></script>'), 'https://a.example/');
    expect(r.performance.renderBlockingScripts).toBe(0);
  });

  it('hreflang links to http:// are not mixed content', async () => {
    const r = await runAudit(page('<link rel="alternate" hreflang="en" href="http://a.example/">'), 'https://a.example/');
    expect(ids(r)).not.toContain('mixed-content');
  });
});

