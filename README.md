# SEO Audit - Next.js

A comprehensive SEO auditing tool for web pages with 50+ automated checks, built on Next.js.

## Features

- ✅ Title, meta description, and H1–H6 validation
- ✅ Image `alt` text and accessibility checks
- ✅ Internal/external/broken link analysis. Every unique link target of a URL audit (up to 1,000 internal and 1,000 external) is checked after the audit, in batches with progress, through every redirect: broken (404/410, also after redirects, loops), domain not found, server errors, redirects, and not verified (401/403/429/503, timeouts). The Link status section shows the status chain per link, with filters and CSV. Only URLs from a list the server signed during the audit are requested (`lib/audit/linkCheck.ts`, `lib/fetch/linkStatus.ts`, `POST /api/audit/links`)
- ✅ Schema.org validation: errors (invalid JSON, invalid values, properties Google requires) vs. warnings (recommended), retired rich results and deprecated types, duplicate entities. Rules are dated in `lib/checks/schemaRules.ts`
- ✅ AI search (GEO): AI crawler access per agent in robots.txt, snippet controls (nosnippet, max-snippet, X-Robots-Tag), business name consistency across schema, Open Graph and llms.txt
- ✅ Cross-checks: robots.txt vs. author/about pages, structured data vs. the page it is on
- ✅ Canonical: `<head>` and HTTP `Link` header, conflicting or duplicate tags, canonicals pushed into `<body>` by invalid head markup, tracking parameters, fragments, relative URLs, http on an https page, www variants, cross-domain, pagination to page 1, noindex conflicts, og:url mismatch. URL audits also fetch the canonical target: redirects, 404, noindex, robots.txt block, non-HTML, and canonical chains
- ✅ Hreflang: on-page checks (x-default, self-reference, codes, conflicts; `<head>` and HTTP `Link` header), and for URL audits a return-link check that fetches up to 12 alternates and verifies each one loads without a redirect, is indexable and its own canonical, links back to this page, and uses the same language codes
- ✅ AI-style signals (informational, not scored) in English, German, Spanish, Portuguese, Russian, Ukrainian and Georgian: sentence and paragraph rhythm, stock phrases, model-typical constructions and connector openings, each shown with what it measured. An estimate of style, not proof of authorship (`lib/checks/aiStyle.ts`)
- ✅ Core Web Vitals via PageSpeed Insights: real-user LCP, INP and CLS (Chrome UX Report, page or whole site), Lighthouse lab metrics and category scores, the LCP element and the top improvements, for mobile and desktop. Runs after a URL audit and is stored with it (signed separately, so shared reports keep it)
- ✅ Browser-rendered check: after a URL audit the page is loaded in headless Chromium at Google's smartphone width (412px) and compared with the HTML the server sent: title, meta description, canonical, robots, H1, word count, internal links, hreflang and schema types, each difference explained (Google renders JavaScript late and not always; AI crawlers do not run it at all). Also checks the rendered mobile layout (wider than the screen, viewport tag, crowded tap targets under 24px by WCAG 2.5.8, text under 12px), script errors and failed requests, and shows the first screen. Every browser connection goes through a local proxy that refuses private addresses, so DNS rebinding cannot reach internal hosts (`lib/render/`)
- ✅ Mobile-first checks in the browser: the page is also rendered as a desktop browser, in parallel, and compared with the mobile version Google indexes: text, H1, internal links, structured data, hreflang, canonical, robots, title, description and images that exist only on desktop. Detects separate mobile URLs (m.example.com) and checks the canonical and `rel="alternate" media` pair, and dynamic serving without `Vary: User-Agent`. Finds pop-ups covering the screen 2.5 s after load (newsletter, app install, cookie and legal banners told apart, scroll lock noted) and re-measures the layout at 360px. These measurements replace the HTML guesses in the issue list and the Mobile and Indexing scores
- ✅ Sitemap crawler lists every URL from the sitemap (index files included, up to 5,000) and audits them in batches of 50: scan the first 50, then the next 50, with score or error per URL, filters and a link to each page's report. Long batches wait out the rate limit instead of failing
- ✅ Links list one row per target with every anchor text (image links show the alt text), rel attributes (nofollow, sponsored, ugc, noopener) and target. Links to the www variant or another subdomain of the same site count as internal, not external
- ✅ Image file sizes for up to 40 images per page (HEAD, with a one-byte range request when HEAD gives no length; lazy-loaded images read from data-src and similar), shown in the image inventory; files over 500 KB are flagged
- ✅ Technology: server-side language with its evidence (X-Powered-By, Server, session cookies, file extensions, CMS), CMS generator, WordPress plugins and themes, Shopify apps and themes, Next.js features and packages, Joomla extensions and Drupal modules with versions where the asset URLs carry them, and front-end libraries (jQuery, Bootstrap, Swiper, GSAP, …)
- ✅ Index status in Google and Bing from `site:` searches: this page and the whole domain (result estimate), in single-page audits and next to the crawl's indexable pages; automatic with the optional SerpApi provider, otherwise opened and recorded by you. Never scraped.
- ✅ Security headers: each header with its value, and a warning per missing header with a typical value
- ✅ Social signals: the site's own profiles linked from the page, share buttons and share widgets, embedded social content, link-preview readiness, and profiles missing from the schema `sameAs`
- ✅ CSS validation of up to 10 linked stylesheets and all `<style>` blocks against the CSS specifications' grammar (css-tree): syntax errors, unknown properties and invalid values, with file and line. Vendor prefixes, old IE hacks, `var()` values, `@supports` feature tests and `@font-face` descriptors are handled, so only declarations browsers really drop are reported
- ✅ Open Graph & Twitter Cards
- ✅ Accessibility checks (ARIA, landmarks, contrast)
- ✅ CMS & framework detection
- ✅ Reports: PDF and a self-contained HTML file built from the audit data (`lib/report/`), both with the same content: score and page-type score, what to fix first, scores by area, page-type expectations, all issues by area, unscored recommendations, Core Web Vitals, the rendered-page comparison with a phone screenshot, key facts, canonical, AI-style signals, and what was not verified. The PDF embeds Noto Sans (Latin, Cyrillic, Georgian; `public/fonts`, SIL Open Font License), so Russian, Ukrainian and Georgian text prints. JSON and CSV export
- ✅ robots.txt read the way Google reads it (RFC 9309): exact user-agent token match with the Googlebot fallback for Googlebot-Image and the like, typos and missing colons accepted but reported, the 500 KiB limit, and every server answer told apart: 404 (no rules), 5xx (Google stops crawling the site), an HTML page instead of a text file, or a bot challenge (not verified). Syntax findings and non-Google directives (Content-Signal, Crawl-delay, Clean-param) are listed
- ✅ Sitemap validation: index files followed within a 25-second budget; files checked for invalid XML (unescaped `&`), the 50,000-URL / 50 MB limit, the sitemaps.org namespace, empty files, relative or other-host or http URLs, duplicates and invalid or future `<lastmod>`; listed URLs blocked by robots.txt; a sitemap missing from robots.txt; and a sample of 20 listed pages fetched for 404, redirects, noindex and canonicals to another URL
- ✅ llms.txt validated against llmstxt.org (H1 title, summary, `## Section` link lists, link syntax, relative links, missing notes, size), a sample of its links fetched, HTML soft-404s told apart from a real file, llms-full.txt noticed. Informational: it does not affect the score
- ✅ Hosting: IP addresses, the network owner from RDAP (the registries' lookup service, through rdap.org), CDN or platform from response headers (Cloudflare, Vercel, Netlify, CloudFront, Fastly, Akamai, Hostinger and others), server software and name servers (system DNS, then Google Public DNS over HTTPS if NS queries are refused). Behind a CDN the origin host is not visible and the report says so

### Site crawl (v1.6.1)

The **Site crawl** tab crawls a whole site from the browser: the queue lives in the page, and the server fetches small batches (`/api/crawl/start`, `/api/crawl/pages`), so no request runs into the hosting time limit. Up to 2,000 URLs and 3,000 files per crawl.

- **Crawl configuration:** follow links from a start page, the XML sitemap only, or an uploaded URL list (.txt/.csv); phone or desktop Chrome, Googlebot smartphone or desktop, Bingbot desktop or mobile, or a custom user agent (robots.txt rules are read for the matching token); HTML only or rendered with JavaScript in headless Chrome; max URLs and click depth; gentle, normal or fast speed; one host (www and bare domain together) or all subdomains; include and exclude patterns (`*` wildcards, or `re:` for a regular expression); URL parameters kept, tracking parameters removed, all removed or such URLs skipped, plus a list of extra parameters to remove; robots.txt respected or not (read separately for every host and subdomain); nofollow links followed or not; which linked files to check (images, PDFs, CSS, JavaScript, media, others). Stop and continue at any time. The crawl is saved in the browser (IndexedDB, never with credentials), so a reload does not lose it: the crawl tab offers to show it again, and Continue picks up the queue.
- **Staging sites behind a login**, only after confirming authorisation: HTTP Basic, a request header or a cookie. Credentials are sent only over HTTPS and only to the exact host entered; they are not saved in the browser or in exports.
- **Internal linking per URL:** incoming internal links, unique linking pages, outgoing links (internal and external), anchor texts, follow and nofollow, links in content versus menus and footers, click depth from the start page (a redirect is not a click), and a link score (PageRank over followed links, 1–100). Site-wide: links to redirects, to canonicalised URLs, to broken pages and to noindex pages, orphan pages (sitemap URLs that no link reached are fetched at the end to verify them; only those that answer 200 after a complete crawl are confirmed orphans, the rest are orphan candidates), pages more than 3 clicks deep, pages linked from only one page, nofollow on internal links, empty or generic anchors (in all seven supported languages).
- **Indexability:** every URL is sorted into indexable, noindex, canonicalised, redirect, client or server error, blocked by robots.txt or not crawled. **Soft 404s:** the crawl asks for made-up URLs in up to five places (the root, language folders and the main sections; robots.txt respected), at the start and again at the end. Each answer is classed as a correct 404/410, a soft 404 (200), a redirect to the home page, another redirect, or inconclusive (401, 403, 429, 5xx and timeouts never count as success). Pages are then scored on several signals: an error title or H1, a "no results" message, similarity to the site's own answer for a missing page, error wording in the text, and thin content. A strong signal is always required, so a short page or an article about 404 errors is not flagged by itself. Results are *probable* or *suspected* soft 404s with the evidence per URL, never search-engine confirmed. Error wording is recognised in English, German, Spanish, Portuguese, Russian, Ukrainian and Georgian. The single-page audit runs the same check on the page's own folder and the root. **Conflicting signals:** meta robots against the X-Robots-Tag header, index and noindex in the same tags, noindex together with a canonical to another URL, several different canonicals (tags and the HTTP Link header), a canonical in `<body>`, canonicals to redirects, errors, noindex pages, robots.txt-blocked URLs or further canonicals (chains), paginated pages canonicalised to page 1, meta refresh redirects, and sitemap URLs that are blocked, redirect, fail, are noindex or canonicalised. **Google and Bing:** each URL gets a technical status per engine (indexable, non-indexable, crawl blocked, canonicalised, suspected soft 404, inconclusive, not tested) from robots.txt groups, `googlebot`/`bingbot` meta tags and `X-Robots-Tag` prefixes; differences between the engines are listed. Technical indexability is not index inclusion: see [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) for manual search checks, the optional search results provider, and the planned Search Console and Bing Webmaster integrations.
- **Link graph:** every link in a filterable table (internal or external, followed or not, in content, menus, header, footer or sidebar, and whether the target is indexable, redirects or is broken); links between site sections as a matrix, with pages, indexable pages, average click depth and links from other sections per section; the full graph as GraphML for Gephi, yEd or Cytoscape (nodes with status, indexability, click depth, link score and title; edges with link count, follow, anchor and position). **Orphan candidates** beyond true orphans: indexable pages reached only through redirects or canonicals, only with nofollow, only from pages that are not indexable, or only from page 2 and later of a listing. **Anchor texts:** the descriptive anchors used site-wide with their targets, the same anchor text pointing to different pages (a cannibalisation hint), and pages that only ever get generic or empty anchors.
- **Site health score (2.0):** one explained 0–100 score for the whole crawl over ten weighted categories, with provisional scores for incomplete crawls, verification coverage, issue states between crawls and every deduction listed. See [docs/SITE_HEALTH_SCORE.md](docs/SITE_HEALTH_SCORE.md).
- **Background crawls (2.0, with accounts):** crawls that run on the server, continue with the browser closed, can be paused, resumed, cancelled and retried, and are saved to the project with their full report. Started by users only, never on a schedule. See [docs/WORKER.md](docs/WORKER.md).
- **Accounts and projects (2.0, optional):** Google sign-in, projects per website, crawls saved to PostgreSQL, score history and comparison of any two saved crawls. See [docs/ACCOUNTS.md](docs/ACCOUNTS.md) and [docs/DATABASE.md](docs/DATABASE.md).
- **Search Console, Analytics 4 and Bing Webmaster Tools (2.0):** each user connects their own accounts in a project: search performance by day, page and query, URL Inspection, landing-page sessions and key events, Bing traffic and crawl statistics, a per-URL table joining all sources with the crawl, and issue priorities weighted by traffic. Also without an account: an analytics implementation audit and an IndexNow key check. See docs/INTEGRATIONS.md.
- **Backlinks, keyword rankings and competitors (2.0):** backlink snapshots from DataForSEO (each user's own login) or CSV exports of Ahrefs, Semrush, Majestic, Moz and Search Console, compared over time and against the crawl, with neutral patterns to review (no toxic verdicts, no disavow files); keyword positions checked on request with SerpApi or DataForSEO next to Search Console averages; competitor visibility from the same result pages. Nothing runs on a schedule. See docs/INTEGRATIONS.md section 6.
- **Content and AI (2.0):** page kinds and thin content per kind, main content versus template text, freshness, topic clusters, intent hypotheses, internal link suggestions, link distribution, buried pages and broken fragment links; trust signals per site profile (not Google's E-E-A-T, no score); AI search readiness with established, content and experimental signals kept apart. In projects: joined opportunities (cannibalisation, gaps, decay, orphans), server log analysis with verified Googlebot and bingbot (aggregates only, retention per upload), AI search visibility (Google AI Overviews through SerpApi or DataForSEO, other answer engines recorded by hand) and a ranking signals overview that labels every input and calculates no ranking score. See [docs/CONTENT_AND_AI.md](docs/CONTENT_AND_AI.md).
- **Search Console in production (2.3):** per-user Google sign-in and read-only Search Console connections, with a privacy policy at `/privacy`, account deletion, and a step-by-step runbook (docs/GSC_PRODUCTION_SETUP.md).
- **Diagrams (2.2):** redirect paths (every hop with its status code, grouped by destination, problems tagged) and canonical clusters (pages → canonical target → where a bad target leads), in the crawl report and in project reports (`lib/crawl/flows.ts`).
- **Project reports as PDF (2.2):** printed on the server by headless Chromium (A4, page numbers, no script and no network while printing; `lib/report/pdf.ts`).
- **Navigation, issues and reports (2.0, with accounts):** project navigation in six groups whose entries open real data, an issues and tasks list with exact affected and fixed URLs and accepted exceptions, executive and technical project reports (printable HTML, HTML, JSON, issues CSV), lost and broken backlinks and link opportunities including the competitor backlink gap. Deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); security review: [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).
- **File types and site structure (1.9.0):** a bar chart of unique URLs by file type with known sizes, and a folder tree of crawled URLs with counts and state (indexable, noindex, redirect, error) per folder.
- **Titles and meta descriptions (1.9.0):** missing, duplicate, too long (over 60 / 160 characters), too short (under 30 / 70) and description-equals-title counts on indexable pages, a filterable list and CSV export.
- **Duplicate content compared site-wide:** duplicate titles, meta descriptions and H1s; exact duplicates of the main content; near duplicates from shingled text (MinHash with locality-sensitive hashing, every bucket compared, so large groups are never skipped; exact duplicates are compared too, and each candidate pair is verified by exact Jaccard similarity); passages copied across pages, with menus, footers and repeated template text left out. The analysis runs in a Web Worker. A dedicated section lists every pair and cluster with both full URLs, similarity, titles, word counts, canonical and indexability, a side-by-side passage comparison, an adjustable threshold (60–100 %, default 85 %), search, filters, sorting and paging, and its own CSV and JSON exports with every match. Near duplicates are not keyword cannibalisation; cannibalisation (pages whose titles and H1s target the same terms) is a separate hypothesis to confirm with Search Console data.
- **Site-wide diagnostics:** structured data on every page (validity, deprecated types, pages that lack what their section has), sections by folder, canonical clusters, redirects (chains, loops, temporary, HTTPS→HTTP), images without alt, an XML sitemap generator (verified indexable pages, no invented lastmod, never submitted), cross-domain hreflang targets on request, and sampled checks on up to 10 pages: Core Web Vitals (PageSpeed Insights), server HTML versus rendered page, mobile versus desktop, mobile usability and axe-core accessibility.
- **Custom extraction and search without code changes:** text search (count of occurrences), rules with CSS selectors, XPath, regular expressions (patterns that could backtrack catastrophically are refused) or JavaScript, each with text, HTML or attribute output and first or all matches. Presets: author name and bio, published and modified date, call to action, price, Elementor widgets, duration, legal disclaimer, any JSON-LD property, schema types, H2 headings. Rules can be tried on one page, exported and imported as JSON. CSS, XPath and regex rules run on an inert parsed document. JavaScript rules run in a Web Worker on a parsed copy of the page: network, storage and worker APIs are removed before a rule runs, the worker script has a Content-Security-Policy that blocks all connections, and a rule that does not answer within 4 seconds has its worker terminated.
- **Report:** issues by priority with the affected URLs, a sortable and searchable URL table with a detail panel per URL (anchors, linking pages, extracted values, a button for the full single-page audit), click-depth chart, strongest and weakest pages, duplicate summary, extraction table and file checks. **Crawl coverage** shows whether the crawl is complete, interrupted, truncated by limits or partially failed, with discovered, fetched, failed, blocked, skipped and pending counts, robots.txt per host, sitemap errors, every URL left out by a limit with the reason, and a button to retry failed URLs. Every finding lists all affected URLs (paged, never cut off), and counts match the tables and exports. Exports: URLs (with Google and Bing status, soft 404 signals and conflicts), all links, issues (lossless), duplicate content (CSV and JSON), search visibility records, extraction and files as CSV, the link graph as GraphML, everything as JSON.

**Page types and area scores:** each audit detects the kind of page (home, article, product, category, local business, service, event or bookable offer, contact, about, legal) from structured data, the URL and the page, says how sure it is, and checks what that kind of page should have (an article's author and date, a product's price and availability in the markup, ...); unmet expectations are recommendations and never cost points. Issues are scored per area (indexing, titles and snippets, content, structured data, links and media, performance, mobile and accessibility, international, security, AI search and trust) by the same rules as the overall score; Performance also takes in PageSpeed results. A second figure weights the areas by what matters for the page type (`lib/audit/pageType.ts`, `lib/audit/categories.ts`).

**Site profiles:** the audit also detects the kind of site (general, WordPress, online shop, local business, professional services, publisher, multilingual, travel) from markup, CMS and hreflang, or uses the one chosen on the form, and adds considerations for it. Profiles never change checks or scores, and general advice is the default (`lib/audit/siteProfile.ts`).

**Score:** starts at 100; each issue takes off points (critical 15, high 8, medium 4, low 1); each warning takes off half of that, at most 20 points for all warnings together. A critical issue caps the score at 49, a high one at 79; warnings never cap it. Passed checks add nothing. The rules are in `lib/audit/score.ts` and shown in the report.

---

## Requirements

Node.js 22.22.2+ (22.x) or 24.15.0+ (24.x). Version 1.6.1 uses patched jsdom 31 and parse5 8.

## Configuration

Set these environment variables in production (in the Vercel project settings, or in the PM2 ecosystem file):

| Variable | Default | Purpose |
|---|---|---|
| `SHARE_SECRET` | derived from the Redis token, else random per process | Long random string used to sign audit results. Share links only accept results signed by this server, so every server instance needs the same key. Generate one with `openssl rand -hex 32`. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | – | Upstash Redis REST endpoint (set automatically when you connect *Upstash for Redis* to the Vercel project; `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` work too). Stores share links and rate-limit counters for all instances. **Required on Vercel**: without it share links break and rate limits only count per instance. |
| `TRUST_PROXY_HOPS` | `1` | Number of reverse proxies (Apache/nginx) in front of the app. Used to read the real client IP for rate limiting. Set to `0` if the app is exposed directly. |
| `RENDERING_DISABLED` | – | Set to `1` to turn off the browser-rendered check (`/api/render`). |
| `CHROMIUM_EXECUTABLE_PATH` | – | Chrome or Chromium binary for the rendered check outside Vercel (on Vercel, `@sparticuz/chromium` provides it). E.g. `/usr/bin/google-chrome`. On a server without it, rendering answers 502 and the rest of the audit works. |
| `PAGESPEED_API_KEY` | – | **Needed for Core Web Vitals.** Google PageSpeed Insights API key (free in Google Cloud: enable the PageSpeed Insights API, create an API key; 25,000 tests a day). Without it Google answers 429 because the shared anonymous quota is used up. Names are case-sensitive; `pagespeed_api_key` and `PSI_API_KEY` are accepted too, and `/api/health` names the variable it read (never the value). |
| `SERP_PROVIDER`, `SERPAPI_API_KEY`, `SERP_DAILY_BUDGET` | off, –, `100` | Optional search results provider for visibility checks (SerpApi only). Off unless both of the first two are set; the key stays on the server. Calls are budgeted per day, cached 24 h and rate limited. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DATABASE_POOL_MAX` | off | PostgreSQL for projects and saved history. See [docs/DATABASE.md](docs/DATABASE.md). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `APP_URL` | off | Accounts (Google sign-in). All four plus `DATABASE_URL` needed. See [docs/ACCOUNTS.md](docs/ACCOUNTS.md). |
| `WORKER_SECRET`, `BACKGROUND_WORKER`, `WORKER_SLICE_SECONDS`, `BACKGROUND_MAX_URLS` | off, `inline`, `45`, `2000` | Background crawls started by users (never scheduled). See [docs/WORKER.md](docs/WORKER.md). |
| `INTEGRATION_ENCRYPTION_KEY`, `INTEGRATION_ENCRYPTION_KEY_ID`, `INTEGRATION_ENCRYPTION_OLD_KEYS` | off | AES-256-GCM key (32 bytes, base64) for stored provider credentials, with rotation. Required for per-user Search Console, Analytics and Bing connections ([docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) section 5). |
| `QUOTA_<PROVIDER>_DAILY`, `WEBMASTER_OPERATOR_MODE` | defaults per provider, off | Daily request budget per connection (e.g. `QUOTA_GOOGLE_SEARCH_CONSOLE_DAILY`); `1` keeps the shared operator credentials on next to accounts (not recommended). |
| `GSC_SERVICE_ACCOUNT_JSON`, `GSC_PROPERTY`, `BING_WEBMASTER_API_KEY`, `BING_WEBMASTER_SITE`, `WEBMASTER_ACCESS_KEY` | off | Operator credentials for private installations without accounts (docs/INTEGRATIONS.md section 4). Switched off when accounts are enabled. |
| `SHARE_STORE_DIR` | `./.shared-audits` | Where shared audits are stored when no Redis is configured (single-server setups). |
| `SEO_AUDIT_ALLOW_PRIVATE_HOSTS` | – | **Development only.** `1` allows auditing localhost/private addresses. Never set this on a public server. |

## Security

The tool fetches URLs chosen by its users, so every outbound request goes through `lib/fetch/request.ts`, which:

- allows only `http`/`https`, ports 80, 443 and 1024+, and no credentials in URLs;
- checks the **resolved** IP address at connect time and refuses private, loopback, link-local, cloud-metadata and other reserved ranges (IPv4 and IPv6);
- re-checks every redirect hop;
- enforces an overall deadline and a body size limit.

Provider error messages are redacted before they are shown or stored (keys in URLs, Authorization headers, Google tokens). The full review against the 2.0 requirements is in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).

API routes are rate limited per client IP; Redis shares limits across instances when configured. Audit, crawl, sitemap and PageSpeed additionally share a global 60 calls/minute limit; the site crawler's page batches (`/api/crawl/pages`, up to 8 pages each) have their own global ceiling of 150 calls/minute. Outbound HTTP/TLS budgets per request: audit 195 hops / 90s, crawl 100 hops / 90s, sitemap 45 hops / 60s. Redirects and fallbacks consume budget. Limits leave checks unverified, not passed.

Per-job limits: a crawl has at most 2,000 URLs and 3,000 files; missing-page probes (`/api/crawl/probe`) take at most 5 URLs per call and 6 calls a minute; robots.txt of each further host is read once per crawl through `/api/crawl/start`; visibility checks (`/api/visibility`) are limited to 20 calls a minute per client plus the provider's daily budget. Crawl credentials go only to the host they were entered for, over HTTPS, and are never stored, saved with a crawl, logged or exported. `/api/health` reports configuration as names and booleans, never values. Rendering starts its own headless Chromium for each batch and closes it afterwards; all of its requests go through a local proxy that applies the same address checks.

CI runs `node scripts/audit.mjs`: `npm audit` on production dependencies that fails on high or critical advisories. An advisory can be accepted only through `.github/audit-allowlist.json`, with a reason and an expiry date; once the date passes, CI fails again until someone re-checks it.

## Local Development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to use the UI.

---

## Tests

```bash
npm test
```

`tests/fixtures/` holds well-built pages (German, French, English with only external CSS) that must
produce no issues except the ones listed as true, plus a deliberately broken page whose problems
must all be found. When a check reports something wrong about a real site, add a fixture that
reproduces it before changing the check.

## Production Build

```bash
npm run build
npm start
```

---

## Audit semantics (v1.7.0)

- The interface, API health and newly exported reports use the package version.
- Reports distinguish passed, failed, warning, not tested, not applicable and inconclusive (403, 429, 5xx and timeouts are inconclusive, never passed). Warnings take off half the points of their severity, at most 20 points together, and never cap the score; expectations for the detected page type stay unscored. The score is not a Google ranking metric and cannot measure an incomplete audit's quality.
- Pasted HTML does not trigger live network requests. An explicitly supplied source URL is context; the canonical does not establish source identity. Without one, the report uses `pasted-html`.
- URLs are compared by HTTP identity (scheme, host, port, case-sensitive path, trailing slash, query); only fragments are ignored. Redirect equivalence needs separate evidence.
- Link and sitemap checks report sampled or unverified coverage; 429/403, transport failures and temporary server errors do not prove a dead URL. Sitemap and crawl limits suppress conclusive orphan claims; a crawl that is not complete says so, with the URLs it left out.
- Page languages are measured per text chunk; a language under 10 % of the text is ignored, so English terms do not make a page English. hreflang codes must be ISO 639-1 with an optional ISO 3166-1 alpha-2 country.
- Mobile, readability and performance observations from HTML are heuristics. Rendered browser checks, actual index status and PageSpeed are separately measured or not tested.

## Hosting on Vercel

Vercel runs the API as many short-lived instances that share no memory and no disk, so:

1. **Connect Redis.** Project → Storage → Create Database → *Upstash for Redis* (the free plan is enough), connected to Production and Preview. This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Then redeploy.
2. **Set `SHARE_SECRET`** under Project → Settings → Environment Variables (optional once Redis is connected, but then rotating the Redis token invalidates unshared results).
3. **Check `/api/health`.** It reports `redis`, `shares`, `signing` and `rateLimit`, plus warnings for anything still per instance. It never shows secret values.
4. **Smoke test.** `.github/workflows/smoke.yml` runs `scripts/smoke.mjs` after every successful production deployment, daily, and on demand: it waits for the new commit to be live, then checks the health endpoint, the home page, a real audit and a share link round trip. A failure makes GitHub notify you. It tests `https://cloudeai.vercel.app` by default; set the repository variable `SMOKE_BASE_URL` to change it. Run it by hand with `node scripts/smoke.mjs <url>`.

For Vercel, select Node.js 24.x (or a supported 22.x patch). No `NODE_OPTIONS` are needed: Vercel runs functions with Node's require(esm) disabled, so `next.config.js` bundles jsdom (whose dependencies include ES-module-only packages) instead of loading it from `node_modules`. CI starts the production build with require(esm) disabled and audits a page (`scripts/check-build.mjs`), and the post-deploy smoke test checks the live site.

The rendered check runs headless Chromium in the `/api/render` function (`@sparticuz/chromium`, about 75 MB, shipped only with that function through `outputFileTracingIncludes`). It takes 3-10 s for a page plus 2-5 s for a cold start, within its 60 s limit; Chromium wants about 1 GB of memory, which the default function size covers. CI renders a page through the production build with the runner's Chrome.

## Server Installation (Example)

### 1. Upload files

```bash
sudo mkdir -p /var/www/seo-audit
scp -r ./* user@server:/var/www/seo-audit/
```

### 2. Install dependencies

```bash
cd /var/www/seo-audit
npm install
```

### 3. Build

```bash
npm run build
```

### 4. Run with PM2

```bash
sudo npm install -g pm2
pm2 start npm --name "seo-audit" -- start
pm2 save
pm2 startup
```

### 5. Apache proxy example

Create `/etc/apache2/sites-available/seo-audit.conf`:

```apache
<VirtualHost *:80>
    ServerName seo.yourdomain.com

    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:3000/
    ProxyPassReverse / http://127.0.0.1:3000/

    ErrorLog ${APACHE_LOG_DIR}/seo-audit-error.log
    CustomLog ${APACHE_LOG_DIR}/seo-audit-access.log combined
</VirtualHost>
```

Enable Apache modules and the site:

```bash
sudo a2enmod proxy proxy_http
sudo a2ensite seo-audit
sudo systemctl restart apache2
```

---

## HTTPS (Let's Encrypt)

```bash
sudo apt install certbot python3-certbot-apache
sudo certbot --apache -d seo.yourdomain.com
```

---

## Project Structure

```
app/
├── page.tsx                  # Start page, single-page report and site crawl views (client component)
├── layout.tsx, globals.css
├── components/               # Report sections, PDF report, history, comparison
│   ├── shell/                # Brand, report header, sidebar navigation, overview, fix-first list, scores by area
│   └── crawl/                # Site crawl: settings, extraction rule editor, report, useSiteCrawl hook
│   ├── types.ts              # Re-exports the result types from lib/audit/types.ts
│   ├── utils.ts              # CSV export, URL list parsing
│   └── historyStore.ts       # Audit history in IndexedDB
└── api/
    ├── audit/route.ts        # POST: audit one URL or pasted HTML (used by the UI)
    ├── sitemap/route.ts      # POST: list the URLs of a sitemap (used by the UI)
    ├── share/route.ts        # POST/GET: signed share links
    ├── crawl/route.ts        # POST: crawl up to 50 pages of a site (API only)
    ├── crawl/start/route.ts  # POST: site crawl setup: robots.txt, sitemaps and a missing-page (soft 404) test
    ├── crawl/pages/route.ts  # POST: site crawl: fetch (or render) a batch of pages and check files
    └── pagespeed/route.ts    # POST: Lighthouse lab data + real-user Core Web Vitals (API only)
lib/
├── audit/
│   ├── runAudit.ts           # Entry point: parses the HTML and runs the analyzers
│   ├── analyzers/            # One file per area: technical, content, links, images, ...
│   ├── issues.ts             # Turns analyzer output into issues with severity and fix
│   ├── passed.ts             # Checks that passed
│   ├── score.ts              # Score from issues (rules shown in the report)
│   ├── shared.ts             # Helpers shared by the analyzers
│   └── types.ts              # Result types, used by the API and the UI
├── checks/                   # robots.txt parser, language detection, readability, technology fingerprints, schema rules
├── crawl/                    # Site crawl: engine (queue, scope, limits), page extraction, link, indexability and duplicate analysis, findings, GraphML, MinHash, custom extraction and its worker
├── fetch/                    # Safe HTTP client, sitemap loader, link/SSL/redirect checks, hreflang return links, crawler
└── security/                 # SSRF guard, rate limit, body limits, result signatures
tests/                        # Vitest: fixture pages and unit tests
```

### Adding a check

1. Collect the data in the matching file in `lib/audit/analyzers/` and add the field to its type in `lib/audit/types.ts`.
2. Raise the issue in `lib/audit/issues.ts`. Give it a fixed `id`: the ignore list stores it.
3. Add a "passed" line in `lib/audit/passed.ts` if the check can pass.
4. Add a test page or case under `tests/`.

---

## API Usage

### POST /api/audit

```bash
# Audit by URL
curl -X POST http://localhost:3000/api/audit \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com"}'

# Audit by raw HTML
curl -X POST http://localhost:3000/api/audit \
  -H "Content-Type: application/json" \
  -d '{"html": "<!DOCTYPE html>..."}'
```

---

## Useful Commands

```bash
pm2 status
pm2 logs seo-audit
pm2 restart seo-audit
pm2 stop seo-audit
```

---

## Troubleshooting

### "Cannot find module 'jsdom'"
```bash
npm ci
```

### Port 3000 is in use
```bash
# Change port in package.json
"start": "next start -p 3001"
```

### PageSpeed says the key is missing
Open `/api/health`. `"pagespeedKey": false` means the running deployment has no key: in Vercel, open the project, Settings, Environment Variables, add `PAGESPEED_API_KEY` with the key as its value, tick Production (and Preview for preview links), save, then redeploy: a new variable only reaches deployments built after it was saved. The `warnings` list says when the variable has another name or is empty.

### Apache proxy not working
```bash
sudo a2enmod proxy proxy_http
sudo systemctl restart apache2
```

---

## License

MIT


### v1.8 distributed production security and crawl comparisons

1. Connect the Vercel project to a shared HTTPS Redis REST database (Production and Preview should use separate databases). Use the existing KV or UPSTASH variables.
2. Generate a dedicated random signing secret (at least 32 characters; e.g. `openssl rand -hex 32`) and set `SHARE_SECRET` in the relevant deployment environment. Keep it out of source and client variables.
3. Confirm `/api/health` reports `security.ready: true`, then set `REQUIRE_SHARED_SECURITY=1` and redeploy. Under this policy missing/unavailable Redis or a missing strong signing secret prevents API work and share storage; routes return 503 rather than silently using per-instance counters. Verify `security.enforced: true`. Single-server development can leave the flag unset. Configure the proxy to overwrite forwarded client headers and set `TRUST_PROXY_HOPS` to the actual trusted chain length. Restrict direct access to the origin.
4. Verify a real shared audit across instances and check health and rate-limit responses. Rotating a key invalidates older unshared signatures. Render attachments from pre-1.8 must be regenerated: their rendered snapshot was not fully covered by the old HMAC.

Crawls now check HTML, HTTP Link and sitemap alternate annotations against URLs actually observed in scope. Spider mode discovers internal alternates subject to existing crawl limits. Cross-domain or uncrawled URLs are explicitly unverified; sitemap parsing is bounded to 20,000 annotations, HTML/HTTP extraction to 250 per page, and truncated/incomplete inputs are identified. Historical comparison keeps the latest 20 terminal public crawl snapshots in IndexedDB on this browser, not on a server. Authenticated crawls are excluded. It stores URL/metadata/status/link counts, content hashes and observed findings, not full page bodies. Snapshots from different settings, versions, or incomplete runs are not treated as proof of removal; clear the history through the comparison panel. Do not enter secret-bearing URLs into a public crawl.

The headline score uses the same derived result in the UI, history, PDF, HTML and CSV; JSON retains the signed original and includes a separate derived `reportMetrics` view. Render evidence replaces superseded HTML heuristics, warnings deduct bounded points, and measured mobile-first performance deducts up to 15 points. The verification coverage is reported separately and scores with incomplete evidence are provisional. Scores are diagnostic, not a ranking prediction.
