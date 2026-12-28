# Changelog

All notable changes to the SEO Audit Tool. Versions follow the `version` in
`package.json`, which the interface, `/api/health` and exported reports show.

## 2.3.1 — 2026-12-28

- **Database variables with a prefix are found.** When a Vercel storage integration is connected with a custom prefix, it names the variables `DBPRO_DATABASE_URL`, `DBPRO_DATABASE_URL_UNPOOLED` and so on. The app and the migration script now use that pair when `DATABASE_URL` and `POSTGRES_URL` are absent and exactly one prefix exists. With several prefixes they do not guess: `/api/health` and the migration script name the variables (never their values).
- `TEST_DATABASE_URL` is reserved for the test suite and is never taken as a storage prefix. A lone `DATABASE_URL_UNPOOLED` still serves the migration script, as before.
- `/api/health` shows which variable holds the database URL (`databaseVariable`).
- Runbook: the database region should match the functions (`iad1` for this project); the earlier Frankfurt hint was wrong.

## 2.3.0 — 2026-12-28

Prepares Google sign-in and per-user Search Console connections for production. The OAuth, PKCE, encryption and import code already existed; this release fixes what was wrong or missing. It does not turn anything on: the production configuration (Google Cloud client, Neon database, Vercel variables, migrations) is in docs/GSC_PRODUCTION_SETUP.md.

### Search Console
- **Bug fixed, property switching:** after a project switched to another property (e.g. from `sc-domain:example.com` to `https://www.example.com/`), the old property's days outside the new import's range stayed. Longer views mixed both properties, and the dashboard could name the old property. An import now removes other properties' rows. The same applies to Analytics.
- **Clearer states.** Results carry a reason, and the interface names each case on its own:
  - property not accessible (the exact required message);
  - permission not granted (the read-only box unticked);
  - access expired or revoked;
  - API not enabled in the tool's Google Cloud project (an operator setting, previously shown as "no access");
  - no performance data (previously "Imported 0 rows").
- The unavailable message now reads "Your connected **Google** account…", as specified.

### Privacy and account deletion (Google OAuth verification)
- **Privacy policy** at `/privacy`, linked from every page footer. It covers what is stored, Search Console and Analytics use, the Limited Use statement, retention, disconnecting and deletion. `CONTACT_EMAIL` optionally adds a privacy contact.
- **Delete my account** on the Projects page (`DELETE /api/me`, same origin, e-mail confirmation). It deletes the user and every workspace only they belong to, and revokes their Google grants at Google.
  - In shared workspaces, their connections are revoked and wiped. Before, a deleted user's connections would have stayed stored without an owner.
  - A sole owner's shared workspace passes to another member.

### Operations
- `/api/health` lists missing account variables by name (`accountsMissing`) and shows the exact OAuth redirect URIs the app sends (`googleOAuth`). It warns when sign-in works but `INTEGRATION_ENCRYPTION_KEY` is missing. Values are never shown.
- New docs:
  - docs/GSC_PRODUCTION_SETUP.md: runbook for tools.web-seo.pro.
  - docs/GSC_GENERATIVE_AI_PLAN.md: plan for Google's `scope: "generativeAi"` data. Clicks, impressions and CTR by date, page, country and device; no position, no queries.

## 2.2.0 — 2026-12-28

### Link check fixed on the live site
- **Bug fixed:** on Vercel the full link check of 2.1.0 refused every batch ("Invalid link list: run the audit again"), so no links were checked.
  - **Cause:** without `SHARE_SECRET` or Redis, every serverless function signs with its own random key, so `/api/audit/links` could never verify the link list signed by `/api/audit`. The tests had passed because they ran in one process.
  - **Fix:** when the signature cannot be verified, the endpoint loads the page again (cached for 10 minutes per instance) and checks only links that are really on it. Anything else is reported as not verified and is never requested.
- Verified with two different signing keys against wikipedia.org: all 370 links checked in 10 batches.
- A page without links now says so.

### Redirect paths and canonical clusters as diagrams
- **Crawl report, Redirects section:** every redirect path is drawn as boxes and arrows, grouped by where it ends. Each arrow shows the status code with its meaning (`301 permanent`, `302 temporary`); the destination shows its own answer.
  - Problem tags: redirect loop, ends in an error, HTTPS → HTTP, chain of 2+ redirects, temporary redirect, leaves the host.
  - Problems come first. "Only paths with a problem" is on by default.
- **Canonical clusters:** a diagram view, with the table one click away. The pages that name a canonical point to the target, which shows its state. A target that redirects or names yet another canonical shows where it sends search engines next.
- **Project reports:** the executive report shows the problem paths and clusters; the technical report shows all of them (up to 40 each).
- **Saved crawls** now keep each URL's redirect hops and final URL, so reports can draw the paths. Crawls saved before 2.2 say so instead of showing an empty diagram.

### Project reports as PDF
- **Download PDF** in the project reports panel. The server prints the printable report in headless Chromium, as an A4 PDF with page numbers and the report name in the footer. Print-to-PDF from the browser is no longer needed.
- While printing, no script runs and every network request is refused, so nothing is fetched.
- Uses the same Chromium as the rendered-page checks: `@sparticuz/chromium` on Vercel, `CHROMIUM_EXECUTABLE_PATH` locally.

## 2.1.0 — 2026-12-28

### Every link of a single-page audit is checked
- **Bug fixed:** a URL audit checked only the first 20 internal and 15 external links of a page and did not say so, so a 404 further down the page went unreported. A redirect that ended in a 404 counted as a redirect, not as broken.
- After the audit, the report checks **every unique link target** (up to 1,000 internal and 1,000 external) in batches of 40, with a progress bar. A new **Link status** section lists each link: state, the whole status chain (for example `301 → 404`), final URL, anchor texts, internal or external. It has filters, search and a CSV export.
- Each link is followed through up to 5 redirects. HEAD first, then GET when HEAD fails, so servers that refuse HEAD are not reported as broken. Server errors are retried once.
- States:
  - **broken**: 404 or 410, also at the end of a redirect chain, a redirect loop, or a redirect to a domain that does not exist.
  - **domain not found**: no DNS answer.
  - **server error**: 5xx twice in a row.
  - **redirect**: redirects, then loads.
  - **not verified**: 401, 403, 429, 503, timeouts and bot walls. These are neither broken nor working.
- The results replace the sample in the issue list, the score, the verification checks, the overview counts, shares and exports. Issues list every affected URL (60 inline, all in the table and CSV). New issues: internal links with server errors (high) and external links with server errors (low).
- The audit itself uses the same checker on its sample, and its issues say when they come from a sample.
- **Security.**
  - Links are requested only from a list the server signed during the audit (valid for 30 minutes), so the endpoint cannot be used to fetch other URLs.
  - Every request passes the same private-address guard as the audit.
  - At most 2 requests at a time go to one host.
  - Batches have their own rate limit.
  - Shared reports keep only batches this server signed for the audited URL.

## 2.0.0 — 2026-12-24

The single-page audit and the browser crawler of 1.x stay unchanged and keep
working without an account. Everything below that stores data needs the
optional accounts setup (docs/DEPLOYMENT.md).

### Site health score
- One score for the whole crawl, from 0 to 100, over ten weighted categories (crawlability, canonicals, on-page, content, internal linking, performance, structured data, international, mobile and accessibility, security). Each deduction is explained: issue, share of affected pages, page importance, confidence and points lost. Incomplete crawls get a provisional score; untested checks are listed and never count against the site. Method: docs/SITE_HEALTH_SCORE.md.
- Dashboard with change since the last comparable crawl, issue states (new, resolved, unchanged, worsened, improved, reappeared, not re-checked, accepted exception), top recommendations, most affected sections and pages. Category scores and a sortable list of all deductions.

### Site-wide diagnostics
- **Structured data across the site**: every crawled page's JSON-LD is validated with the single-page rules; types per page, invalid markup, warnings, deprecated types, and pages that lack a type most of their section has. Microdata and RDFa are detected (not validated).
- **Sampled checks** started from the report, on up to 10 pages (start page and the most-linked page of each section): Core Web Vitals from PageSpeed Insights (CrUX field data, Lighthouse as a hint), server HTML versus rendered page, mobile versus desktop rendering, mobile usability, and automated accessibility with axe-core (WCAG 2.0/2.1 A and AA). Results are kept with the crawl and feed the score; without a PageSpeed key or quota, Core Web Vitals stay "not tested".
- **Sections of the site** (by first folder) with indexability, errors, issues, median words and response time, schema and alt-text coverage.
- **Canonical clusters** by target, with the state of each target; **redirects** report (chains, loops, temporary redirects, HTTPS to HTTP, other hosts); images without alt attributes.
- **XML sitemap generator**: verified indexable, self-canonical pages only, no invented `<lastmod>`, split at 50,000 URLs with an index. Nothing is submitted.
- **Cross-domain hreflang**: targets on other domains can be checked on request (answer, indexability, canonical, return link).
- **Custom search** (text contains / count) and **ReDoS-safe regular expressions**: patterns that can backtrack catastrophically ((a+)+, (a|ab)*, back-references) are refused, and patterns run over at most 1 MB of source.
- Scoring version `site-health-1.1`: structured data, alt text, rendering, mobile, accessibility and Core Web Vitals are scored when measured; nothing that was not measured costs points.

### Accounts and projects (optional)
- Sign in with Google, projects per website with a site profile, priority pages and branded terms, crawls saved to the server, score history chart, comparison of any two saved crawls with CSV export, accepted exceptions. Off unless the operator sets it up (docs/ACCOUNTS.md, docs/DATABASE.md); the tool works without it as before.

### Background crawls
- Start a crawl from a project that runs on the server and continues when the browser is closed: progress, pause, resume, cancel, automatic retries and a manual retry from the last checkpoint. The result is analysed like a browser crawl, saved to the project and can be opened as a full report. Crawls start only when a user starts them; there are no scheduled crawls. Setup: docs/WORKER.md.
- Crawl comparison: pages the earlier crawl never reached (for example because of its URL limit) no longer make issues "new" or "worse"; they are listed as "not crawled before" (state "first checked").

### Search Console, Analytics 4 and Bing, per user
- In a project, each user connects their own Google Search Console and Google Analytics 4 (read-only OAuth, one grant per product) and Bing Webmaster Tools (own API key), and links the property for the site. Only the person who made a connection can link or remove it; workspace members see the imported data.
- Imports on request: Search Console clicks, impressions and position per day, page and query (up to 480 days), sitemaps report and URL Inspection (50 per call); Analytics sessions, engaged sessions, key events and revenue per landing page and channel; Bing daily traffic, weekly page and query statistics, crawl statistics and crawl issues. Search Console Performance CSV exports can be imported instead of the API.
- Missing or unauthorised data never lowers the score; each result says why data is missing (not connected, no access, quota used up, temporarily unavailable, partial, …), with the required wording when the account has no Search Console property for the site.
- **Priorities and URL data**: one table per URL joining the crawl, its issues, Search Console, Bing, Analytics and URL Inspection, with filters and CSV. Every issue gets a priority (0–100) from its severity, the share of clicks, sessions and impressions on the affected pages and the priority pages it touches.
- **Analytics implementation audit** from public HTML (no account needed): GA4 and Tag Manager IDs, left-over Universal Analytics, double tagging, inconsistent IDs, consent default; compared with the linked GA4 stream when there is one.
- **IndexNow key check**: key format and key file as search engines read them; nothing is submitted.
- Database migration `0003_integrations` (run `npm run db:migrate`). Setup: docs/INTEGRATIONS.md section 5.

### Backlinks, keyword rankings and competitors
- **Backlinks** per project: fetch from DataForSEO with the user's own login (summary and up to 5,000 links, cost shown), or import exports from Ahrefs, Semrush, Majestic, Moz, Search Console or any CSV with linking URLs. Snapshots are compared with the previous one from the same source (new and lost links and domains); linked pages are checked against the latest crawl (broken and redirected targets); anchors are grouped (brand, URL, keyword, generic). Patterns are shown for manual review; no link is called toxic and no disavow file is made.
- **Keyword tracking**: up to 500 keywords with country, language, location and device; positions checked on request (never scheduled) with SerpApi or DataForSEO, with change, ranking URL, SERP features, competitor positions and the Search Console average position side by side. CSV export.
- **Competitors**: visibility from the same result pages (ranked, top 3, top 10, average position, estimated click share), suggestions from frequent top-10 domains, and public backlink totals from DataForSEO.
- Daily request budgets per connection (`QUOTA_DATAFORSEO_DAILY`, `QUOTA_SERPAPI_DAILY`). Database migration `0004_offpage`. Setup: docs/INTEGRATIONS.md section 6.

### Content, links, logs, trust and AI search
- **Content and AI** in the crawl report: page kinds and thin content per kind, main content versus template text, freshness and stale articles, topic clusters with hubs, search intent as a hypothesis, internal link suggestions between related pages, link distribution by page kind, navigation-only pages, buried important pages, excessive links, anchor distribution and broken fragment links. Translations and hreflang alternates are never compared.
- **Trust signals** per site profile (general, legal, healthcare, travel, professional services, shop): trust pages, organisation consistency, authors, reviewers, credentials, sources, dates, experience. Not Google's E-E-A-T and no score.
- **AI search readiness** in three separate groups: established requirements, quotable content signals, and experimental items that never count. Optional check of the answers to nine crawler user agents and llms.txt.
- **Joined opportunities** in projects: query cannibalisation by language, content gaps, content decay, weak internal links for pages with impressions, sessions or backlinks, and orphans from Search Console, Analytics and backlinks. Search Console query × page pairs are imported for this.
- **Server log analysis**: Apache, Nginx, Cloudflare and IIS logs (plain or gzip) read in the browser; Googlebot and bingbot verified by published IP ranges and reverse plus forward DNS; fake crawlers reported separately. Only daily aggregates without IPs, user agents or query values are stored, with retention per upload and deletion. Crawlers, daily activity, status codes, top URLs and folders, errors, parameters, slow responses, crawl waste and important pages never requested.
- **AI search visibility**: prompts checked for Google AI Overviews through SerpApi or DataForSEO, and observations of ChatGPT Search, Perplexity, Copilot, Gemini and AI Mode entered by hand, each with evidence and limitations; changes between observations and competitor mentions.
- **Ranking signals and search opportunities**: every input with its evidence kind, source, date, confidence and coverage, and what would provide missing data. No combined ranking score.
- Saved crawls keep page facts (depth, link score, words, kind, topic terms, dates) and a compact summary of trust, readiness, content and Core Web Vitals results. Database migration `0005_content_logs_ai`. Methods: docs/CONTENT_AND_AI.md; setup: docs/INTEGRATIONS.md section 7.

### Navigation, issues and reports
- **Project navigation** in six groups (Project, Technical SEO, Search Performance, Off-page SEO, Content and AI Search, Management). Every entry opens real data: project panels scroll into view, Technical SEO entries open the latest saved crawl report at that section. Entries that need a saved report are shown disabled until one exists. There is no scheduling section.
- **Issues and tasks**: all issues of the latest crawl with severity, state against the last comparable crawl (same configuration, complete), affected count, exact affected, fixed and not re-checked URLs, search, severity and state filters, accepted exceptions with a note, and a CSV with one row per URL.
- **Project reports**, executive (client) and detailed technical, as a printable HTML page (print to PDF), HTML download and JSON: summary, site health and coverage, category scores, history, priority recommendations, issues with exact URLs, Search Console / Analytics / Bing, backlinks, keywords, competitors, structured data, international, content, AI visibility, server logs, ranking signals, data sources and unavailable checks. Built only from saved data; the same issue ids, severities, counts and score as the interface. File names follow `domain – SEO Report – YYYY-MM-DD`. Private: members only, no public sharing.
- **Saved browser crawls keep their full report**: saving a crawl to a project now also uploads its compressed snapshot (never for crawls that used credentials), so the project navigation can reopen it.

### Off-page
- **Lost and broken backlinks**: lost and new referring domains between imports, lost links, and linked pages that answer with an error or a redirect, with the action for each.
- **Link opportunities**: unlinked pages with backlinks to reclaim, internal links from strong pages, and (DataForSEO, on request) the competitor backlink gap: domains that link to competitors but not to the site, filterable by how many competitors they link to, with CSV export.

### Security
- Security review against the requirements (docs/SECURITY_REVIEW.md). Provider error messages and stored connection errors are redacted (API keys in URLs, Authorization headers, Google tokens). `/api/health` also reports whether the encryption key and the worker secret are set (presence only).
- Performance tests at five times the crawl limit (content, duplicates, 300,000 log lines, issue table and report with 10,000 URLs); quadratic lookups in issue lists removed.
- Deployment guide with every variable, Google Cloud, Bing, providers, worker, migrations and production verification steps (docs/DEPLOYMENT.md).
- With accounts enabled, the shared `WEBMASTER_ACCESS_KEY` mode is switched off: users connect their own accounts instead (an operator can keep it with `WEBMASTER_OPERATOR_MODE=1`). The access key is no longer stored on the device (session only).
- Refresh tokens, access tokens and API keys are stored encrypted (AES-256-GCM, bound to the connection); connecting is refused without `INTEGRATION_ENCRYPTION_KEY`. Disconnecting revokes the Google grant and deletes the secrets and cached data.
- Search Console and Bing results are cached per provider, workspace and connection, never by URL alone.
- URL Inspection: only `PASS` counts as indexed; `PARTIAL` (no longer used by Google) and unspecified verdicts are reported as unknown.

## 1.9.0 — 2026-12-23

### Single-page report
- "Scores by area" is now a full-width table. The page-type checklist and site profiles moved into a new section, **About this page**, with three cards: what is expected on this kind of page (Found, Missing or Unclear), page facts (words, images, schema, links, readability) and points to check for the detected kind of site.
- Fixed the phone layout of the single-page and crawl reports: below 900 px the section picker sits above the report instead of squeezing it to a few pixels.

### Index status from Google Search Console and Bing Webmaster Tools
- Exact index status of your own sites. Google: URL Inspection API through a service account added to the Search Console property (verdict, coverage state, last crawl, Google-selected canonical, robots.txt, sitemaps, link to the inspection). Bing: Webmaster Tools JSON API (crawl data, impressions); a URL counts as indexed only when Bing reports impressions.
- Single-page audits inspect the URL automatically; site crawls inspect pages in batches of 50 and compare with the crawl (indexable but not indexed, other canonical), with filters and CSV.
- Off until the operator sets `GSC_SERVICE_ACCOUNT_JSON` and/or `BING_WEBMASTER_API_KEY`, plus `WEBMASTER_ACCESS_KEY`, which users enter in the report because Search Console data is private. Cached 12 hours, daily budgets, credentials never leave the server. See docs/INTEGRATIONS.md.

### Site crawl
- **File types found**: a bar chart of unique URLs by type (HTML pages, images, CSS, JavaScript, PDF, fonts, media, documents, other), with known total size per type and a table view.
- **Site structure**: a folder tree of the crawled URLs. Each folder shows how many URLs it holds and their state (indexable, noindex, redirect, error); folders open and close, with Expand all and Collapse all.
- **Titles and meta descriptions**: counts of missing, duplicate, too long and too short titles and descriptions, and descriptions that repeat the title, on indexable pages. Pick a count to list those pages; search and CSV export.
- New issues: titles over 60 or under 30 characters, descriptions over 160 or under 70 characters, and descriptions identical to the title. Limits match the single-page audit.

## 1.8.0 — 2026-12-23

- Conservative structurally evidenced boilerplate exclusion; repeated substantive passages remain comparable.
- Site-wide hreflang annotations, reciprocal/target/cluster validation and URL-level exports.
- Local bounded historical crawl comparisons, explicit coverage and settings comparability.
- Consistent attachment-aware scores, coverage, severity totals and reports; measured performance contributes to headline score.
- Production readiness and opt-in fail-closed shared rate limits, exact attachment identity and signed rendered snapshot, additional response headers.

## 1.7.0 — 2026-12-23

### Score
- Warnings now count: each takes off half the points of its severity, at most 20 points together. They never cap the score. Expectations for the detected page type stay unscored, because the type is a guess.

### Google and Bing index status (site:)
- Single-page audits have a new section, **Indexed in Google and Bing**: whether `site:` shows this page, and the engine's estimate of results for `site:` the whole domain.
- Site crawls show the same `site:` estimate for Google and Bing next to the number of indexable pages the crawl found.
- With the optional provider (`SERP_PROVIDER=serpapi`, `SERPAPI_API_KEY`) the searches run automatically, cached for a day and within the daily budget. Without it, each search opens in a new tab and you record what you saw (indexed, not found, or the result count). Google and Bing are never scraped.
- `site:` counts are estimates, shown as "about N", not as index counts.

### hreflang and language
- New warning when a page has no hreflang (only relevant for sites with other language or country versions).
- New warning for codes that are well formed but not ISO 639-1 / ISO 3166-1 alpha-2, with a suggestion: `en-UK` → `GB`, `jp` → `ja`, `es-419` (not supported by Google), underscores.
- New warning when the language that hreflang declares is under half of the page text, with the share of each language found.
- Languages are measured per text chunk. A language under 10 % of the text does not count, so English terms in German or Georgian text no longer make a page "English". Run-together menu labels that fit several languages are ignored.

### Security headers
- Back in the report: a table with each security header, its value, or what it does when missing.
- One warning per missing header with a typical value to add (Content-Security-Policy and Strict-Transport-Security medium, the rest low), instead of one combined note.

### Technology
- Shopify apps from the scripts and theme app extensions a store loads (Klaviyo, Judge.me, Yotpo, Loox, Stamped, Okendo, Recharge, PageFly, GemPages, Shogun, Rebuy, Omnisend, Smile.io, Gorgias, SEO apps and more), including the JSON-escaped app list in Shopify's loader.
- Next.js features and packages: App Router or Pages Router, `next/image`, `next/font`, Vercel Analytics and Speed Insights, Partytown, NextAuth, Clerk, Sentry, next-intl, and headless CMSs (Sanity, Contentful, Storyblok, Prismic, DatoCMS, Builder.io, headless WordPress or Shopify).

## 1.6.1 — 2026-12-23

Accuracy and completeness release. No features were removed.

### Near-duplicate content (crawl)
- Fixed: results were capped at 500 rows, and the CSV export inherited the cap. Every pair is now listed, paged, and exported.
- Fixed: LSH buckets with more than 200 pages were skipped silently. Every bucket is compared; very large result sets are stored up to 250,000 pairs, with the total counted beyond that and the limit stated.
- Fixed: exact duplicates were left out of the near-duplicate comparison, so their relation to other pages was lost.
- Fixed: the threshold was fixed at 85 %. It is now adjustable from 60 to 100 % and filters immediately.
- New: a dedicated section with metrics (affected URLs, pairs, clusters), pairs and expandable clusters, exact groups, copied passages and coverage notes; full clickable and copyable URLs for both pages; similarity, titles, word counts, canonical and indexability; search, filters, sorting and paging; side-by-side passage comparison; CSV and JSON exports with every match.
- Better template exclusion: passages repeated across many pages (menus, footers, teasers) are left out before comparison, so pages that share a template but differ in their main content are not flagged.
- Candidate pairs are verified by exact Jaccard similarity. The analysis runs in a Web Worker and does not block the page.
- Near duplicates are no longer described as keyword cannibalisation.

### Soft 404
- Fixed: HTTP 500 and 403 answers to the missing-page probe counted as correct. 401, 403, 429, 5xx and timeouts are now inconclusive.
- Fixed: when a missing URL redirected to the home page, the home page was flagged. The original URL is flagged instead.
- Fixed: articles about 404 errors, and short pages, were flagged on word count or wording alone. A strong signal (error title, no-results message, or similarity to the site's own error template) is now required.
- Up to five probes (root, language folders, main sections), robots.txt respected, at the start and the end of a crawl.
- Classes: correct, probable, suspected, unrelated redirect, inconclusive; evidence per URL; never shown as search-engine confirmed.
- Error wording in English, German, Spanish, Portuguese, Russian, Ukrainian and Georgian.
- Now also in single-page audits.

### Google and Bing
- Technical indexability per URL for each engine, with seven statuses, from robots.txt groups, `googlebot`/`bingbot` meta tags and engine-prefixed `X-Robots-Tag`. Engine differences are a separate finding.
- Bingbot desktop and mobile user agents.
- Single-page audits report Bing-only noindex and robots.txt rules that block bingbot.
- Search visibility: prepared Google and Bing queries with recorded outcomes and evidence, stored in the browser and exported. An optional, budgeted SerpApi provider (server-side key, off by default, not verified live in this release).
- Interface for Search Console and Bing Webmaster Tools; not implemented, documented in `docs/INTEGRATIONS.md`.

### Crawler
- robots.txt is read and applied for every internal host and subdomain.
- Crawls end as complete, interrupted, truncated or partially failed, with discovered, fetched, failed, blocked, skipped and pending counts.
- URLs left out by the URL or depth limit are listed with the reason.
- Failed batches are retried once automatically; failed URLs can be retried from the report.
- Sitemap URLs that no link reached are fetched to verify them: confirmed orphans versus orphan candidates.
- The crawl survives a reload (IndexedDB, without credentials) and can be continued.
- Shared files are requested once per crawl and list the pages that use them.
- Incomplete JavaScript rendering (failed scripts, network timeout) is flagged per URL and makes engine verdicts inconclusive.
- Sitemap errors and truncation are shown in the coverage section.

### Reporting
- Every finding lists all affected URLs; counts match tables and exports; the findings CSV is lossless.
- Check status model: passed, failed, warning, not applicable, not tested, inconclusive, consistent across the interface, PDF, HTML, CSV and JSON.
- Canonicals: relative URLs resolve against `<base href>`, the Link header against the response URL; trailing-slash differences are kept.
- PageSpeed results are attached only to the audit and URL they were run for, and one strategy no longer overwrites the other.

### Recommendations
- Travel-specific examples and defaults replaced with universal ones.
- Site profiles (general, WordPress, online shop, local business, professional services, publisher, multilingual, travel), detected or chosen, add considerations without changing scores.

### Documentation
- `docs/INTEGRATIONS.md`, new environment variables in the README, this changelog.

### Known limitations
- Soft 404 detection is heuristic; no screenshots are kept as evidence.
- The search results provider has not been tested against the live service.
- Search Console and Bing Webmaster Tools are not implemented.
- Without Redis, the provider cache and rate limits are per instance.
