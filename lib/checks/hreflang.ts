// lib/checks/hreflang.ts
//
// Hreflang annotations from the two places Google reads them on a page:
// <link rel="alternate" hreflang> in <head>, and the HTTP Link header.
// The head parser works on raw HTML (no DOM), so alternate pages can be
// checked without loading jsdom for each one.

export interface HreflangAnnotation {
  hreflang: string;
  href: string;
}

/** True when an X-Robots-Tag value tells Google not to index ("noindex", "none", "googlebot: noindex"). */
export function xRobotsTagNoindex(value: string | null | undefined): boolean {
  if (!value) return false;
  let agent: string | null = null;
  for (const token of value.toLowerCase().split(/\s*,\s*/)) {
    const m = token.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
    let directive = token;
    if (m && !/^(unavailable_after|max-snippet|max-image-preview|max-video-preview)$/.test(m[1])) {
      agent = m[1];
      directive = m[2];
    }
    if ((agent === null || agent === 'googlebot') && /^(noindex|none)$/.test(directive.trim())) return true;
  }
  return false;
}

/**
 * rel="alternate" entries with hreflang from an HTTP Link header, e.g.
 * `<https://example.org/de/>; rel="alternate"; hreflang="de"`.
 */
export function hreflangsFromLinkHeader(value: string | string[] | null | undefined): HreflangAnnotation[] {
  if (!value) return [];
  const text = Array.isArray(value) ? value.join(', ') : value;
  const out: HreflangAnnotation[] = [];
  // Each entry is <url> followed by its parameters, up to the next <url>.
  for (const m of text.matchAll(/<([^>]*)>([^<]*)/g)) {
    const params = new Map<string, string>();
    for (const p of m[2].matchAll(/;\s*([^=;,\s]+)\s*(?:=\s*(?:"([^"]*)"|([^;,\s]*)))?/g)) {
      params.set(p[1].toLowerCase(), (p[2] ?? p[3] ?? '').trim());
    }
    const rel = (params.get('rel') || '').toLowerCase().split(/\s+/);
    const hreflang = params.get('hreflang');
    if (rel.includes('alternate') && hreflang) out.push({ hreflang, href: m[1].trim() });
  }
  return out;
}

const decodeEntities = (s: string) => s
  .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'")
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));

function attributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const m of tag.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const name = m[1].toLowerCase();
    if (!attrs.has(name)) attrs.set(name, decodeEntities((m[2] ?? m[3] ?? m[4] ?? '').trim()));
  }
  return attrs;
}

export interface HeadSignals {
  hreflangs: HreflangAnnotation[];
  canonical: string | null;
  /** meta robots + meta googlebot, lower case. */
  robotsMeta: string;
  lang: string | null;
}

/** Hreflang, canonical, robots and lang from the <head> of raw HTML. */
export function headSignalsFromHtml(html: string): HeadSignals {
  const end = html.search(/<\/head\s*>|<body[\s>]/i);
  const head = (end > 0 ? html.slice(0, end) : html.slice(0, 512 * 1024)).replace(/<!--[\s\S]*?-->/g, '');
  const hreflangs: HreflangAnnotation[] = [];
  let canonical: string | null = null;
  const robots: string[] = [];
  let lang: string | null = null;
  for (const m of head.matchAll(/<(link|meta|html)\b([^>]*)>/gi)) {
    const kind = m[1].toLowerCase();
    const a = attributes(m[2]);
    if (kind === 'html') { lang = lang ?? (a.get('lang') || null); continue; }
    if (kind === 'meta') {
      if (/^(robots|googlebot)$/i.test(a.get('name') || '')) robots.push((a.get('content') || '').toLowerCase());
      continue;
    }
    const rel = (a.get('rel') || '').toLowerCase().split(/\s+/);
    if (rel.includes('alternate') && a.has('hreflang')) hreflangs.push({ hreflang: a.get('hreflang') || '', href: a.get('href') || '' });
    if (rel.includes('canonical') && canonical === null) canonical = a.get('href') || null;
  }
  return { hreflangs, canonical, robotsMeta: robots.join(', '), lang };
}
