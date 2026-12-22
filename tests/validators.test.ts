import { describe, it, expect } from 'vitest';
import { parseRobotsTxt, isAllowed, blocksEverything, otherDirectiveNotes } from '../lib/checks/robots';
import { inspectSitemapXml, indexabilityOf, type SitemapFindings } from '../lib/fetch/sitemap';
import { validateLlmsTxt } from '../lib/checks/llmsTxt';
import { parseRdap, edgeFromHeaders } from '../lib/fetch/hosting';

describe('robots.txt as Google reads it', () => {
  it('accepts common typos and lines without a colon, and warns about them', () => {
    const r = parseRobotsTxt('useragent: *\ndissallow: /private\nUser-agent Googlebot\nDisallow /tmp');
    expect(isAllowed(r, '/private/x', 'Bingbot')).toBe(false);
    expect(isAllowed(r, '/tmp/x')).toBe(false);
    expect(r.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it('matches the product token exactly, not by prefix', () => {
    const r = parseRobotsTxt('User-agent: Google\nDisallow: /\n\nUser-agent: *\nAllow: /');
    expect(blocksEverything(r)).toBe(false);
  });

  it('lets Googlebot-Image fall back to the Googlebot group, then to *', () => {
    const r = parseRobotsTxt('User-agent: Googlebot\nDisallow: /photos\n\nUser-agent: *\nDisallow: /');
    expect(isAllowed(r, '/photos/a.jpg', 'Googlebot-Image')).toBe(false);
    expect(isAllowed(r, '/page', 'Googlebot-Image')).toBe(true);
    expect(isAllowed(r, '/page', 'Bingbot')).toBe(false);
  });

  it('always allows /robots.txt itself', () => {
    expect(isAllowed(parseRobotsTxt('User-agent: *\nDisallow: /'), '/robots.txt')).toBe(true);
  });

  it('notes non-Google directives without calling them errors', () => {
    const content = 'User-agent: *\nContent-Signal: search=yes, ai-train=no\nCrawl-delay: 5\nAllow: /';
    const r = parseRobotsTxt(content);
    expect(r.errors).toEqual([]);
    expect(otherDirectiveNotes(content).join(' ')).toMatch(/Content-Signal/i);
  });
});

describe('sitemap file checks', () => {
  const findings = (): SitemapFindings => ({
    invalidUrls: { count: 0, examples: [] }, otherHost: { count: 0, examples: [] }, insecure: { count: 0, examples: [] },
    duplicates: { count: 0, examples: [] }, badLastmod: { count: 0, examples: [] }, oversized: { count: 0, examples: [] },
    malformed: { count: 0, examples: [] }, wrongNamespace: { count: 0, examples: [] }, empty: { count: 0, examples: [] },
  });
  const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

  it('passes a clean file, image locs on a CDN included', () => {
    const f = findings();
    inspectSitemapXml(`<urlset ${NS} xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"><url><loc>https://a.example/x</loc><lastmod>2026-01-02</lastmod><image:image><image:loc>https://cdn.example/i.jpg</image:loc></image:image></url></urlset>`, 'https://a.example/sitemap.xml', f, Date.parse('2026-06-01'));
    expect(Object.values(f).every((x) => x.count === 0)).toBe(true);
  });

  it('finds other hosts, http, relative URLs, unescaped &, bad and future lastmod', () => {
    const f = findings();
    inspectSitemapXml(`<urlset ${NS}><url><loc>https://other.example/a</loc></url><url><loc>http://a.example/b</loc></url><url><loc>/c</loc></url><url><loc>https://a.example/d?x=1&y=2</loc><lastmod>01.02.2026</lastmod></url><url><loc>https://a.example/e</loc><lastmod>2030-01-01</lastmod></url></urlset>`, 'https://a.example/sitemap.xml', f, Date.parse('2026-06-01'));
    expect(f.otherHost.count).toBe(1);
    expect(f.insecure.count).toBe(1);
    expect(f.invalidUrls.count).toBe(1);
    expect(f.malformed.count).toBe(1);
    expect(f.badLastmod.count).toBe(2);
  });

  it('flags a missing namespace and an empty file', () => {
    const f = findings();
    inspectSitemapXml('<urlset></urlset>', 'https://a.example/s.xml', f);
    expect(f.wrongNamespace.count).toBe(1);
    expect(f.empty.count).toBe(1);
  });

  it('reads noindex and canonical from a sampled page', () => {
    expect(indexabilityOf('<head><meta name="robots" content="noindex, follow"></head>', {}, 'https://a.example/x').noindex).toMatch(/noindex/);
    expect(indexabilityOf('<head></head>', { 'x-robots-tag': 'noindex' }, 'https://a.example/x').noindex).toMatch(/X-Robots-Tag/);
    expect(indexabilityOf('<head></head>', { 'x-robots-tag': 'bingbot: noindex' }, 'https://a.example/x').noindex).toBeNull();
    expect(indexabilityOf('<head><link rel="canonical" href="/y"></head>', {}, 'https://a.example/x').canonical).toBe('https://a.example/y');
  });
});

describe('llms.txt format', () => {
  it('accepts the llmstxt.org structure', () => {
    const v = validateLlmsTxt('# Site\n\n> What it is.\n\n## Docs\n- [Start](https://a.example/start.md): first steps\n- [API](/api): reference\n\n## Optional\n- [Blog](https://a.example/blog): news', 'https://a.example/');
    expect(v.title).toBe('Site');
    expect(v.summary).toBe('What it is.');
    expect(v.sections.map((s) => s.links)).toEqual([2, 1]);
    expect(v.markdownLinks).toBe(1);
    expect(v.errors).toEqual([]);
    expect(v.warnings.join(' ')).toMatch(/relative/);
  });

  it('reports a missing title and broken link items, but not prose bullets', () => {
    const v = validateLlmsTxt('Intro\n\n## Pages\n- Plain remark about the site\n- [Broken(https://a.example/x)\n- [Ok](https://a.example/ok): fine', 'https://a.example/');
    expect(v.errors.join(' ')).toMatch(/H1/);
    expect(v.warnings.join(' ')).toMatch(/1 list item/);
    expect(v.linkCount).toBe(1);
  });

  it('keeps a remark between link and colon as part of the notes', () => {
    const v = validateLlmsTxt('# S\n## A\n- [eve](https://a.example/eve.md) (beta): agents', 'https://a.example/');
    expect(v.links[0].notes).toBe('(beta) agents');
    expect(v.warnings.join(' ')).not.toMatch(/list item/);
  });
});

describe('hosting', () => {
  it('reads network, registrant organisation and registry from RDAP', () => {
    const n = parseRdap({
      name: 'NMM-NET-1', country: 'DE', startAddress: '85.13.128.0', endAddress: '85.13.159.255', port43: 'whois.ripe.net',
      entities: [
        { roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'nmm-mnt'], ['kind', {}, 'text', 'individual']]] },
        { roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'Neue Medien Muennich GmbH'], ['kind', {}, 'text', 'org']]] },
      ],
    });
    expect(n).toEqual({ name: 'NMM-NET-1', organization: 'Neue Medien Muennich GmbH', country: 'DE', range: '85.13.128.0 – 85.13.159.255', registry: 'RIPE NCC' });
  });

  it('recognises CDNs and platforms from headers', () => {
    expect(edgeFromHeaders({ 'cf-ray': 'abc', server: 'cloudflare' })).toMatchObject({ behindProxy: true, edge: [{ name: 'Cloudflare' }] });
    expect(edgeFromHeaders({ 'x-vercel-id': 'fra1::x', server: 'Vercel' })).toMatchObject({ behindProxy: false, edge: [{ name: 'Vercel' }] });
    expect(edgeFromHeaders({ server: 'hcdn', platform: 'hostinger' })).toMatchObject({ behindProxy: true, platform: 'Hostinger' });
    expect(edgeFromHeaders({ server: 'Apache' })).toMatchObject({ behindProxy: false, edge: [], platform: null });
  });
});
