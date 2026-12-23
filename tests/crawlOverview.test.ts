import { describe, it, expect } from 'vitest';
import { fileTypeCounts, fileTypeOf, siteTree, treeDepth, metaOverview } from '../lib/crawl/overview';

const page = (key: string, extra: Record<string, unknown> = {}) => ({
  key, url: key, finalUrl: key, status: 200, contentType: 'text/html; charset=utf-8', bytes: 1000, isHtml: true, noindex: false,
  title: 'A good descriptive title for this page here', metaDescription: 'A description that is long enough to be useful for searchers and sums up the page well.',
  resources: [] as { url: string; kind: 'image' | 'css' | 'js' | 'pdf' | 'media' | 'other' | 'page' }[], redirects: [], canonical: null, ...extra,
});

describe('file types', () => {
  it('reads types from content type, then extension', () => {
    expect(fileTypeOf('https://x.example/a', 'image/webp')).toBe('image');
    expect(fileTypeOf('https://x.example/font.woff2')).toBe('font');
    expect(fileTypeOf('https://x.example/doc', 'application/pdf')).toBe('pdf');
    expect(fileTypeOf('https://x.example/app.js?v=3')).toBe('js');
    expect(fileTypeOf('https://x.example/x', undefined, 'css')).toBe('css');
  });
  it('counts unique URLs of crawled pages and the files they use', () => {
    const recs = [
      page('https://x.example/', { resources: [{ url: 'https://x.example/a.jpg', kind: 'image' }, { url: 'https://x.example/s.css', kind: 'css' }] }),
      page('https://x.example/b/', { resources: [{ url: 'https://x.example/a.jpg', kind: 'image' }, { url: 'https://x.example/f.pdf', kind: 'pdf' }] }),
      page('https://x.example/old', { status: 301 }),
      page('https://x.example/f.pdf', { isHtml: false, contentType: 'application/pdf', bytes: 5000 }),
    ];
    const counts = fileTypeCounts(recs, [{ url: 'https://x.example/a.jpg', kind: 'image', bytes: 2048, contentType: 'image/jpeg' }]);
    const by = Object.fromEntries(counts.map((c) => [c.type, c]));
    expect(by.html.count).toBe(2);
    expect(by.image).toMatchObject({ count: 1, bytes: 2048, sized: 1 });
    expect(by.pdf).toMatchObject({ count: 1, bytes: 5000 });
    expect(by.css.count).toBe(1);
    expect(counts[0].type).toBe('html');
  });
});

describe('site tree', () => {
  it('builds folders per host with status counts', () => {
    const tree = siteTree([
      page('https://x.example/'),
      page('https://x.example/en/'),
      page('https://x.example/en/services/a/'),
      page('https://x.example/en/services/b/', { noindex: true }),
      page('https://x.example/en/old', { status: 301 }),
      page('https://x.example/de/missing', { status: 404 }),
      page('https://x.example/logo.png', { isHtml: false, contentType: 'image/png' }),
      page('https://x.example/later/', { status: 0, ms: 0, isHtml: false, contentType: '' }),
    ]);
    expect(tree).toHaveLength(1);
    const root = tree[0];
    expect(root).toMatchObject({ name: 'x.example', total: 6, ok: 3, noindex: 1, redirects: 1, errors: 1 });
    const en = root.children.find((c) => c.name === 'en')!;
    expect(en).toMatchObject({ total: 4, path: '/en/', url: 'https://x.example/en/' });
    expect(en.children[0]).toMatchObject({ name: 'services', total: 2 });
    expect(treeDepth(tree)).toBe(3);
  });
});

describe('titles and meta descriptions', () => {
  it('counts missing, long, short, duplicate and same-as-title', () => {
    const recs = [
      page('https://x.example/1', { title: 'Short' }),
      page('https://x.example/2', { title: 'A'.repeat(70), metaDescription: null }),
      page('https://x.example/3', { title: 'Same title used on two pages of the site', metaDescription: 'Too short' }),
      page('https://x.example/4', { title: 'Same title used on two pages of the site', metaDescription: 'x'.repeat(200) }),
      page('https://x.example/5', { title: null, metaDescription: 'Same as the title text, really nothing more to read here at all, okay then.' }),
      page('https://x.example/6', { title: 'Same as the title text, really nothing more to read here at all, okay then.', metaDescription: 'Same as the title text, really nothing more to read here at all, okay then.' }),
      page('https://x.example/7', { noindex: true, title: null }),
    ];
    const m = metaOverview(recs);
    expect(m.pages).toBe(6);
    expect(m.titles).toMatchObject({ missing: 1, 'too-long': 2, 'too-short': 1, duplicate: 2, duplicateGroups: 1 });
    expect(m.descriptions).toMatchObject({ missing: 1, 'too-short': 1, 'too-long': 1, duplicate: 2, 'same-as-title': 1 });
    expect(m.rows.find((r) => r.url.endsWith('/3'))!.titleShared).toBe(2);
  });
});
