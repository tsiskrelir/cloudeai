// lib/integrations/ga4/tagAudit.ts
//
// Public analytics implementation audit: what the page's raw HTML shows about
// Google tags. Works without any connection. A tag loaded only by Google Tag
// Manager is not visible in the HTML, so "no GA4 tag" next to a GTM container
// is inconclusive, never a failure.

export interface TagFindings {
  url: string;
  ga4: string[];          // G-XXXX measurement IDs
  universal: string[];    // UA-… (Universal Analytics stopped processing data in July 2024)
  gtm: string[];          // GTM-… containers
  ads: string[];          // AW-… conversion IDs
  gtagLoads: number;      // <script src=…gtag/js…>
  gtmLoads: number;       // gtm.js loads
  consentDefault: boolean; // gtag('consent','default',…) present
  consentUpdate: boolean;
  serverSide: string[];   // first-party tagging servers (non-Google hosts serving gtm.js / gtag/js)
}

export interface TagIssue { id: string; severity: 'high' | 'medium' | 'low' | 'advice'; status: 'failed' | 'warning' | 'inconclusive'; title: string; detail: string; urls: string[] }

const uniq = (a: string[]) => [...new Set(a)];

export function scanTags(html: string, url: string): TagFindings {
  // Script bodies and src attributes only; visible text is ignored.
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const srcs = scripts.map((m) => /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1] ?? '').filter(Boolean);
  const code = scripts.map((m) => m[2]).join('\n');
  const noscript = [...html.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript>/gi)].map((m) => m[1]).join('\n');
  const all = `${srcs.join('\n')}\n${code}\n${noscript}`;
  const ids = (re: RegExp) => uniq([...all.matchAll(re)].map((m) => m[1].toUpperCase()));
  const gtagSrc = srcs.filter((s) => /\/gtag\/js\b/i.test(s));
  const gtmSrc = srcs.filter((s) => /\/gtm\.js\b/i.test(s)).length + (/['"]\/\/?(?:[a-z0-9.-]+)?\/gtm\.js\?id=/i.test(code) || /googletagmanager\.com\/gtm\.js/i.test(code) ? 1 : 0);
  const host = (s: string) => { try { return new URL(s, url).hostname.toLowerCase(); } catch { return ''; } };
  return {
    url,
    ga4: ids(/\b(G-[A-Z0-9]{6,12})\b/gi),
    universal: ids(/\b(UA-\d{4,10}-\d{1,4})\b/gi),
    gtm: ids(/\b(GTM-[A-Z0-9]{4,10})\b/gi),
    ads: ids(/\b(AW-\d{6,12})\b/gi),
    gtagLoads: gtagSrc.length,
    gtmLoads: gtmSrc,
    consentDefault: /gtag\(\s*['"]consent['"]\s*,\s*['"]default['"]/i.test(code),
    consentUpdate: /gtag\(\s*['"]consent['"]\s*,\s*['"]update['"]/i.test(code),
    serverSide: uniq([...gtagSrc, ...srcs.filter((s) => /\/gtm\.js\b/i.test(s))].map(host).filter((h) => h && !/(^|\.)googletagmanager\.com$|(^|\.)google-analytics\.com$/.test(h))),
  };
}

/** Site-level issues from several pages; `expected` is the linked GA4 stream's measurement ID, if any. */
export function tagIssues(pages: TagFindings[], expected: string | null = null): TagIssue[] {
  const out: TagIssue[] = [];
  const urls = (f: (p: TagFindings) => boolean) => pages.filter(f).map((p) => p.url);
  const add = (i: Omit<TagIssue, 'urls'>, u: string[]) => { if (u.length) out.push({ ...i, urls: u }); };
  const anyGtm = (p: TagFindings) => p.gtm.length > 0;

  add({ id: 'ga-universal-only', severity: 'high', status: 'failed', title: 'Only Universal Analytics', detail: 'These pages load a UA- property but no GA4 tag. Universal Analytics stopped processing data in July 2024, so these visits are not measured.' },
    urls((p) => p.universal.length > 0 && p.ga4.length === 0 && !anyGtm(p)));
  add({ id: 'ga-universal-leftover', severity: 'low', status: 'warning', title: 'Universal Analytics code left over', detail: 'UA- IDs still appear next to GA4. They no longer collect data and can be removed.' },
    urls((p) => p.universal.length > 0 && (p.ga4.length > 0 || anyGtm(p))));
  add({ id: 'ga-none', severity: 'medium', status: 'warning', title: 'No Google tag found', detail: 'Neither a GA4 tag nor a Tag Manager container was found in the HTML. If analytics is loaded another way (consent tool, server-side, other vendor), this can be ignored.' },
    urls((p) => p.ga4.length === 0 && p.universal.length === 0 && !anyGtm(p) && p.serverSide.length === 0));
  add({ id: 'ga-gtm-only', severity: 'advice', status: 'inconclusive', title: 'GA4 may be loaded by Tag Manager', detail: 'Only a Tag Manager container is visible. Whether it fires a GA4 tag cannot be seen in the HTML; check the container or use Tag Assistant.' },
    urls((p) => p.ga4.length === 0 && anyGtm(p)));
  add({ id: 'ga-double-gtag', severity: 'medium', status: 'warning', title: 'gtag.js loaded more than once', detail: 'The Google tag script is included several times. Page views can be counted twice.' },
    urls((p) => p.gtagLoads > 1));
  add({ id: 'ga-gtag-and-gtm-same-id', severity: 'low', status: 'warning', title: 'GA4 tag and Tag Manager on the same page', detail: 'A hard-coded GA4 tag next to a Tag Manager container often means the same property is sent twice (once by each). Check that the container does not fire the same measurement ID.' },
    urls((p) => p.ga4.length > 0 && p.gtm.length > 0));
  add({ id: 'ga-multiple-properties', severity: 'low', status: 'warning', title: 'Several GA4 measurement IDs', detail: 'More than one G- ID on a page is fine for deliberate double tagging, otherwise it splits or doubles the data.' },
    urls((p) => p.ga4.length > 1));
  if (expected) {
    add({ id: 'ga-wrong-property', severity: 'high', status: 'failed', title: `Linked GA4 stream (${expected}) not found`, detail: `The project is linked to the stream ${expected}, but these pages send to other measurement IDs only. Data may be going to another property.` },
      urls((p) => p.ga4.length > 0 && !p.ga4.includes(expected.toUpperCase()) && !anyGtm(p)));
  }
  const ids = uniq(pages.flatMap((p) => p.ga4));
  if (ids.length > 1 && pages.length > 1) {
    const counts = ids.map((id) => `${id} on ${pages.filter((p) => p.ga4.includes(id)).length}`).join(', ');
    out.push({ id: 'ga-inconsistent', severity: 'medium', status: 'warning', title: 'Different measurement IDs across pages', detail: `Pages use different GA4 IDs (${counts} of ${pages.length} pages). Reports for one property will miss the others.`, urls: pages.filter((p) => p.ga4.length).map((p) => p.url) });
  }
  add({ id: 'ga-no-consent-default', severity: 'advice', status: 'inconclusive', title: 'No consent default in the HTML', detail: 'No gtag("consent","default",…) call was found. For visitors in the EEA, Google requires consent mode; a consent tool or Tag Manager may set it instead, which the HTML does not show.' },
    urls((p) => (p.ga4.length > 0 || p.gtm.length > 0) && !p.consentDefault));
  return out;
}
