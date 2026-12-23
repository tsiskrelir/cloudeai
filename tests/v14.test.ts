import { describe, it, expect } from 'vitest';
import { runAudit } from '../lib/audit/runAudit';
import { siteOf } from '../lib/audit/analyzers/links';
import { validateStylesheets } from '../lib/checks/css';
import { stylesheetUrls } from '../lib/fetch/stylesheets';

const page = (body: string, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test page title for links</title>${head}</head><body>${body}</body></html>`;

describe('links: same site and attributes', () => {
  it('treats www and subdomains of the same domain as internal', () => {
    expect(siteOf('www.example.co.uk')).toBe('example.co.uk');
    expect(siteOf('shop.example.com')).toBe('example.com');
    expect(siteOf('example.com.ge')).toBe('example.com.ge');
  });

  it('keeps same-site links out of the external list, with anchors and rel', async () => {
    const r = await runAudit(page(`
      <a href="https://www.example.com/a">A</a>
      <a href="https://blog.example.com/post">Blog</a>
      <a href="https://other.org/x" rel="nofollow sponsored" target="_blank">Partner</a>
      <a href="https://other.org/x" rel="noopener">Partner again</a>
      <a href="https://other.org/y"><img src="/logo.png" alt="Other logo"></a>
      <a href="#top">Top</a>`), 'https://example.com/');
    expect(r.links.external).toBe(3);
    expect(r.links.externalUrls!.map((l) => l.href)).toEqual(['https://other.org/x', 'https://other.org/y']);
    const x = r.links.externalUrls![0];
    expect(x.count).toBe(2);
    expect(x.anchors).toEqual(['Partner', 'Partner again']);
    expect(x.rel).toBe('nofollow sponsored noopener');
    expect(x.target).toBe('_blank');
    expect(r.links.externalUrls![1].text).toBe('[image] Other logo');
    expect(r.links.internalUrls!.find((l) => l.href.includes('blog.'))?.otherHost).toBe(true);
  });
});

describe('CSS validation', () => {
  it('reports unknown properties, invalid values and syntax errors, not hacks or var()', () => {
    const v = validateStylesheets([{ source: 'a.css', css: `
a { colr: red; color: redd; width: var(--w); -webkit-foo: 1; *zoom: 1; _height: 1px; aspect-ratio: 16/9; }
b { margin: 0 auto; display: grid; inset: 0 }
c { color: red !important; width: 10pxx }` }]);
    expect(v.totals.unknownProperties).toBe(1);
    expect(v.totals.invalidValues).toBe(2);
    expect(v.totals.important).toBe(1);
    expect(v.problems.map((p) => p.property)).toEqual(['colr', 'color', 'width']);
    expect(v.problems[0].line).toBe(2);
  });

  it('accepts descriptors, feature queries and draft at-rules browsers skip', () => {
    const v = validateStylesheets([{ source: 'm.css', css: 'x{width:100%}@custom-media --sm (width < 576px);@font-face{font-family:X;src:url(a.woff2) format("woff2");font-display:swap;unicode-range:U+0460-052F}@supports (grid-template-rows:subgrid){a{grid-template-rows:subgrid}}@supports (not (-webkit-backdrop-filter:blur(1px))) and (not (backdrop-filter:blur(1px))){a{color:red}}@keyframes k{from{opacity:0}}@page{size:A4;margin:1cm}@font-face{font-displya:swap}b{vertical-align:center}' }]);
    expect(v.problems.map((p) => p.message)).toEqual(['Unknown property "font-displya"', 'Invalid value for "vertical-align"']);
  });

  it('still finds errors in minified CSS that contains a hack', () => {
    const v = validateStylesheets([{ source: 'min.css', css: 'a{*zoom:1;filter:progid:DXImageTransform.Microsoft.gradient(startColorstr=#000)}b{colr:red}c{width:10pxx}' }]);
    expect(v.problems.map((p) => p.property)).toEqual(['colr', 'width']);
  });
});

describe('technology and social signals', () => {
  it('finds WordPress plugins with versions, the theme, libraries and PHP', async () => {
    const r = await runAudit(page(`<p>Hello</p>
      <script src="/wp-includes/js/jquery/jquery.min.js?ver=3.7.1"></script>
      <script src="/wp-content/plugins/elementor/assets/js/frontend.min.js?ver=3.21.4"></script>
      <link rel="stylesheet" href="/wp-content/plugins/contact-form-7/includes/css/styles.css?ver=5.9.3">
      <link rel="stylesheet" href="/wp-content/themes/hello-elementor/style.min.css?ver=3.0.1">`,
      '<meta name="generator" content="WordPress 6.5.2"><!-- This site is optimized with the Yoast SEO plugin v22.6 - https://yoast.com/wordpress/plugins/seo/ -->'),
      'https://example.com/', { headers: { 'x-powered-by': 'PHP/8.1.27', server: 'LiteSpeed' } });
    const t = r.techStack!;
    expect(t.languages[0]).toEqual({ name: 'PHP 8.1.27', evidence: 'X-Powered-By: PHP/8.1.27' });
    expect(t.plugins.filter((p) => p.kind === 'plugin').map((p) => `${p.name} ${p.version ?? ''}`.trim())).toEqual(['Contact Form 7 5.9.3', 'Elementor 3.21.4', 'Yoast SEO 22.6']);
    expect(t.plugins.find((p) => p.kind === 'theme')?.slug).toBe('hello-elementor');
    expect(t.libraries).toContainEqual({ name: 'jQuery', version: '3.7.1' });
    expect(t.generator).toBe('WordPress 6.5.2');
  });

  it('infers the language from cookies or the CMS when headers hide it', async () => {
    const r = await runAudit(page('<p>x</p>'), 'https://example.com/', { headers: { 'set-cookie': ['JSESSIONID=abc; Path=/'] } });
    expect(r.techStack!.languages.map((l) => l.name)).toEqual(['Java']);
  });

  it('lists social profiles, share buttons and profiles missing from sameAs', async () => {
    const r = await runAudit(page(`
      <a href="https://www.facebook.com/GeorgiaTours/">fb</a>
      <a href="https://x.com/georgiatours">x</a>
      <a href="https://www.facebook.com/sharer/sharer.php?u=https://example.com/">Share</a>
      <a href="https://t.me/share/url?url=x">Telegram</a>
      <iframe src="https://www.youtube.com/embed/abc"></iframe>`,
      '<meta property="og:title" content="T"><meta property="og:description" content="D"><meta property="og:image" content="https://example.com/i.jpg"><script type="application/ld+json">{"@type":"Organization","name":"GT","sameAs":["https://facebook.com/GeorgiaTours"]}</script>'),
      'https://example.com/');
    const s = r.socialSignals!;
    expect(s.profiles.map((p) => `${p.platform}:${p.handle}`)).toEqual(['Facebook:GeorgiaTours', 'X/Twitter:georgiatours']);
    expect(s.shareButtons).toEqual(['Facebook', 'Telegram']);
    expect(s.embeds).toEqual(['YouTube video']);
    expect(s.notInSameAs).toEqual(['https://x.com/georgiatours']);
    expect(s.ogReady).toBe(true);
  });
});

describe('review fixes', () => {
  it('a malformed escape in a social link does not abort the audit', async () => {
    const r = await runAudit(page('<a href="https://instagram.com/bad%/">ig</a>'), 'https://example.com/');
    expect(r.socialSignals!.profiles[0]).toMatchObject({ platform: 'Instagram', handle: 'bad%' });
  });

  it('sites under a shared hosting suffix are different sites', async () => {
    expect(siteOf('bob.github.io')).not.toBe(siteOf('alice.github.io'));
    const r = await runAudit(page('<a href="https://alice.github.io/a">Alice</a><a href="https://bob.github.io/b">Own</a>'), 'https://bob.github.io/');
    expect(r.links.externalUrls!.map((l) => l.href)).toEqual(['https://alice.github.io/a']);
  });

  it('resolves stylesheet URLs with decoded entities against <base href>', () => {
    const html = '<head><base href="/assets/"><link rel="stylesheet" href="style.php?id=1&amp;ver=2"><link rel="stylesheet" href="https://cdn.example.com/a.css"></head>';
    expect(stylesheetUrls(html, 'https://example.com/page/')).toEqual(['https://example.com/assets/style.php?id=1&ver=2', 'https://cdn.example.com/a.css']);
  });
});
