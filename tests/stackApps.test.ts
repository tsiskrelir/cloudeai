import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { analyzeStack } from '../lib/audit/analyzers/stack';
import { securityHeadersFrom, SECURITY_HEADER_INFO } from '../lib/fetch/fetchHtml';

const stack = (html: string, headers = {}) => analyzeStack(new JSDOM(html).window.document, html, headers, { cms: [], frameworks: [] }, 'https://shop.example/');

describe('Shopify apps and Next.js features', () => {
  it('lists Shopify apps from their scripts and theme app extensions', () => {
    const html = `<html><head><script>Shopify.theme = {"name":"Dawn","id":1};</script>
      <script src="https://cdn.shopify.com/s/files/1/theme.js"></script>
      <script async src="https://static.klaviyo.com/onsite/js/klaviyo.js?company_id=X"></script>
      <script src="https://cdn.shopify.com/extensions/0193ab12-cdef/judgeme-reviews-185/assets/judgeme.js"></script>
      <script src="https://cdn.shopify.com/extensions/01aa-bb/bundle-builder-pro-12/assets/app.js"></script>
      <link rel="stylesheet" href="https://cdn.pagefly.io/pagefly.css">
      <script>var urls = ["https:\\/\\/loox.io\\/widget\\/loox.js?shop=x.myshopify.com"];</script></head><body></body></html>`;
    const apps = stack(html).plugins.filter((p) => p.platform === 'Shopify' && p.kind === 'app').map((p) => p.name);
    expect(apps).toEqual(expect.arrayContaining(['Klaviyo', 'Judge.me Reviews', 'PageFly', 'Bundle Builder Pro', 'Loox Reviews']));
    expect(apps.filter((a) => /judge/i.test(a))).toHaveLength(1);
    expect(stack(html).plugins.find((p) => p.kind === 'theme')?.name).toBe('Dawn');
  });
  it('does not look for Shopify apps on other sites', () => {
    const html = '<html><head><script src="https://static.klaviyo.com/onsite/js/klaviyo.js"></script></head><body></body></html>';
    expect(stack(html).plugins.filter((p) => p.kind === 'app')).toEqual([]);
  });
  it('lists Next.js router, features and services', () => {
    const html = `<html><head><link rel="preload" href="/_next/static/media/abc123-s.p.woff2" as="font">
      <script src="/_next/static/chunks/app/layout-1.js"></script><script src="/_vercel/insights/script.js"></script></head>
      <body class="__className_a1b2c3"><img src="/_next/image?url=%2Fhero.jpg&w=1080&q=75"><img src="https://cdn.sanity.io/images/x.jpg">
      <script>self.__next_f.push([1,"x"])</script></body></html>`;
    const names = stack(html, { 'x-powered-by': 'Next.js' }).plugins.filter((p) => p.platform === 'Next.js').map((p) => p.slug);
    expect(names).toEqual(expect.arrayContaining(['app-router', 'next-font', 'next-image', 'vercel-analytics', 'sanity']));
    expect(names).not.toContain('pages-router');
  });
});

describe('security headers', () => {
  it('reports each missing header with guidance', () => {
    const sec = securityHeadersFrom({ 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'self'" }, true);
    expect(sec.issues).toEqual(['Missing Strict-Transport-Security', 'Missing Referrer-Policy', 'Missing Permissions-Policy']);
    for (const m of sec.issues) expect(SECURITY_HEADER_INFO[m.replace('Missing ', '')]?.example).toBeTruthy();
  });
});
