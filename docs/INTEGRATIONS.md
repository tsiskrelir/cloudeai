# Search engine integrations

The audit tool works without any account or API key. This page describes
what it checks without them, and the optional integrations.

## 1. Technical indexability (built in, always on)

For every crawled URL the tool works out, separately for **Google** and
**Bing**, whether anything technical stops the engine from indexing it:

| Status | Meaning |
|---|---|
| Technically indexable | Nothing found that stops indexing. **Not proof that the URL is indexed.** |
| Non-indexable | Redirect, 4xx, or noindex for that engine (generic `robots`, `googlebot`/`bingbot` meta, `X-Robots-Tag` including `googlebot:`/`bingbot:` prefixes). |
| Crawl blocked | robots.txt of the URL's own host disallows `Googlebot` or `bingbot`. |
| Canonicalised | The canonical points to another URL. |
| Suspected soft 404 | The page answers 200 but looks like an error page (heuristic). |
| Inconclusive | 429, 5xx, a fetch error or incomplete JavaScript rendering. |
| Not tested | Not fetched (robots.txt blocked the crawler's own user agent, or the crawl stopped first). |

The Bingbot user agents (desktop and mobile) are available as crawl presets.

## 2. Public search visibility (built in, manual)

The report section **Search visibility** prepares search links for Google
and Bing (`site:` for the domain and each URL, the exact URL, the exact
title). You open them yourself and record what you saw: *exact URL found*,
*different URL or canonical found*, *not observed*, *request failed*. Each
record keeps the engine, query, returned URL, time and your note, is stored
only in your browser, and is exported as CSV and JSON.

Absence from a `site:` query is **not** confirmation that a URL is not
indexed: `site:` results are sampled and incomplete.

Since v1.7.0, single-page audits have a section **Indexed in Google and
Bing** (`site:` this URL, and `site:` the domain), and site crawls show the
`site:` result estimate for the whole domain next to the number of indexable
pages the crawl found. Without a provider you type in the count the search
page shows. The count is the engine's rough estimate, not an index count;
Search Console's Pages report and Bing Webmaster Tools give real numbers.

The tool does not scrape Google or Bing, and does not use the retired Bing
Search API.

## 3. Optional search results provider (server operator)

A compliant SERP API can answer the same queries automatically, including
the result estimate for `site:` searches (`search_information.total_results`),
which single-page audits request on their own when a provider is configured
(four searches per audited host and page, cached for a day). Only
SerpApi is supported. It is **off** unless the operator sets:

| Variable | Purpose |
|---|---|
| `SERP_PROVIDER` | `serpapi` to turn it on. |
| `SERPAPI_API_KEY` | The provider key. Server only; never sent to the browser, reports, logs or exports. |
| `SERP_DAILY_BUDGET` | Calls per day across all instances (default 100, at most 10,000). Shared through Redis when configured. |

Answers are cached for 24 hours (Redis, else memory per instance) and the
`/api/visibility` route is rate limited per client. The operator is
responsible for the provider's terms and costs. This integration was **not
verified against the live service** in v1.6.1, because no credentials were
available; `/api/health` shows whether it is configured.

## 4. Operator credentials for Search Console and Bing (private installations)

> **Off on multi-user installations.** As soon as accounts are enabled
> (see docs/ACCOUNTS.md), this shared-credential mode is switched off and
> every user connects their own accounts per project (section 5). An
> operator who really wants both sets `WEBMASTER_OPERATOR_MODE=1`; anyone with
> the access key then sees the operator's private data, so do not do this on
> a public deployment.

Exact index status of your own sites, from the site owner's accounts. Off
unless the operator sets the variables below in Vercel (Project → Settings →
Environment Variables). Nothing is scraped; both services are used read-only.

| Variable | Purpose |
|---|---|
| `GSC_SERVICE_ACCOUNT_JSON` | Google Cloud service account key file (JSON, or the JSON base64 encoded). |
| `GSC_PROPERTY` | Optional. Search Console properties to use, comma separated (`sc-domain:example.com`, `https://www.example.com/`). Without it, every property the service account can see is used. |
| `GSC_DAILY_BUDGET` | Optional. Inspections per property per day (default 2,000, Google's limit). |
| `BING_WEBMASTER_API_KEY` | Bing Webmaster Tools API key (Settings → API access). One key covers all your verified sites. |
| `BING_WEBMASTER_SITE` | Optional. Bing sites to use, comma separated. Without it, all verified sites of the key's user. |
| `BING_DAILY_BUDGET` | Optional. Bing inspections per day (default 1,000). |
| `WEBMASTER_ACCESS_KEY` | Required to open the feature: a password of 16+ characters that users type into the report. Search Console data is private, and the tool is public. |
| `WEBMASTER_PUBLIC` | `1` lets anyone inspect without the key. Not recommended on a public deployment. |

### Google setup

1. In Google Cloud Console, create a project (or use one), enable the
   **Google Search Console API**, and create a **service account**. Create a
   JSON key for it and paste the file content into `GSC_SERVICE_ACCOUNT_JSON`.
2. In Search Console, for each property: Settings → Users and permissions →
   Add user → the service account's e-mail (`…@….iam.gserviceaccount.com`),
   permission *Restricted* is enough. The report shows this e-mail once the
   access key is entered.

The URL Inspection API allows 2,000 inspections a day and 600 a minute per
property. Only the verdict PASS counts as indexed; FAIL (error) and NEUTRAL
(excluded) count as not indexed. PARTIAL is reserved by Google and no longer
used, and VERDICT_UNSPECIFIED says nothing: both are shown as unknown, never
as indexed. The raw verdict is kept with each result. The report also shows the coverage state, last
crawl, Google-selected and declared canonical, robots.txt, fetch state,
sitemaps and a link to the inspection in Search Console.

### Bing setup

Bing Webmaster Tools → Settings → API access → generate the key, and set
`BING_WEBMASTER_API_KEY`. The JSON API (`ssl.bing.com/webmaster/api.svc/json/`)
is used; the SOAP and POX APIs were retired on 31 August 2026.

Bing's API has **no "indexed" flag**. The tool reads `GetUrlInfo` (HTTP
status, discovery and last crawl dates) and `GetUrlTrafficInfo`
(impressions, clicks). A URL counts as indexed only when Bing reports search
impressions for it; otherwise the report says *Not confirmed* and shows the
crawl data. It never claims "not indexed" for Bing.

### Where it shows

- Single-page audit, section **Indexed in Google and Bing**: both services
  for the audited URL, inspected automatically once the key is entered.
- Site crawl, section **Search visibility**: inspect the crawled pages in
  batches of 50 (indexable first), with counts of indexed, not indexed,
  Google-chosen other canonical, the coverage states, filters, and CSV.

Answers are cached on the server for 12 hours (Redis when configured, else
memory) and kept in the browser. Cache keys (`lib/integrations/privateCache.ts`)
are hashes of provider, workspace, connection (the credential identity, never
the secret), property, URL and every request parameter, so one connection's
data can never be served to another; the property is resolved and checked
before the cache is read. Per-user connections (Phase 3) use the same cache
with their workspace and connection ids, and disconnecting clears all of a
connection's entries. The shared access key is the private-installation mode
only (see the note at the top of this section). Credentials never reach the browser,
reports, logs or exports; `/api/health` only says whether each service is
configured. The access key is kept in the browser tab only (session storage;
since 2.0 it is never stored on the device, and older stored copies are removed). Verified against the live endpoints with invalid
credentials only (both services answered with the expected refusals); not yet
verified with a real property.

## 5. Per-user connections: Search Console, Analytics 4, Bing (since 2.0)

With accounts enabled, each user connects **their own** accounts in a
project (Projects → a project → *Connections*). Nothing is shared between
users unless they work in the same workspace, and even then only the person
who made a connection can choose which property it serves, list the
properties it reaches, or disconnect it. Members of the workspace see the
imported data of properties linked to their projects.

A missing, unauthorised or failing connection is **never** counted against
the site: the health score does not change, and the interface says why data
is missing with one of these states: `success`, `not_connected`,
`not_authorised`, `unsupported`, `quota_exhausted`,
`temporarily_unavailable`, `partial`, `stale`, `error`
(`lib/integrations/providerTypes.ts`). When the connected Google account has
no verified Search Console property for the site, the exact message is:

> Google Search Console data is unavailable. Your connected Google account
> does not have access to a verified Search Console property covering this
> website. Public technical SEO analysis remains available.

For Google, results also carry a `reason` that the interface names on its own
(since 2.3): `property_inaccessible` (the message above), `permission_denied`
(the read-only box was not ticked), `grant_revoked` (revoked, or expired: in
Testing mode Google expires grants after 7 days), `api_disabled` (the API is
off in the tool's Google Cloud project: an operator setting, not the user's),
and `no_data` (a successful import of a property without clicks or
impressions). After switching a project to another property, the next import
removes the old property's rows, so totals never mix two properties.
Production setup for tools.web-seo.pro: docs/GSC_PRODUCTION_SETUP.md.

### Server settings

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | The same OAuth client as sign-in (docs/ACCOUNTS.md). |
| `INTEGRATION_ENCRYPTION_KEY` | **Required for connections.** 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts refresh tokens, cached access tokens and API keys (AES-256-GCM, bound to the connection id). Without it, connecting is refused. |
| `INTEGRATION_ENCRYPTION_KEY_ID`, `INTEGRATION_ENCRYPTION_OLD_KEYS` | Key rotation, see docs/ACCOUNTS.md. |
| `QUOTA_GOOGLE_SEARCH_CONSOLE_DAILY` | Optional. Requests per connection per day (default 1,500). |
| `QUOTA_GOOGLE_ANALYTICS_DAILY` | Optional. Default 1,000. |
| `QUOTA_BING_WEBMASTER_DAILY` | Optional. Default 1,000. |
| `QUOTA_DATAFORSEO_DAILY`, `QUOTA_SERPAPI_DAILY` | Optional. Paid requests per connection per day (defaults 300 and 100). See section 6. |
| `WEBMASTER_OPERATOR_MODE` | Optional, `1` keeps section 4 on next to accounts (not recommended). |

Run `npm run db:migrate` after updating: migration `0003_integrations`
allows Search Console CSV imports and adds two indexes; `0004_offpage`
adds snapshot and ranking details for section 6.

### Google Cloud setup (one OAuth client for sign-in and connections)

1. Google Cloud Console → *APIs & Services* → *Library*: enable
   **Google Search Console API**, **Google Analytics Admin API** and
   **Google Analytics Data API**.
2. *Credentials* → the OAuth client used for sign-in → *Authorized redirect
   URIs*: add `https://<your domain>/api/integrations/google/callback` next to
   `/api/auth/callback`.
3. *OAuth consent screen* → *Data access*: add the scopes
   `https://www.googleapis.com/auth/webmasters.readonly` and
   `https://www.googleapis.com/auth/analytics.readonly`.
4. Both are **sensitive scopes**. While the app is in *Testing*, only listed
   test users can connect, and Google expires their grants after 7 days (the
   project then shows *needs to be connected again*). For public use, submit
   the app for verification (privacy policy, homepage, domain verification,
   a short video of the consent flow). Verification is done by the operator
   with Google; this repository cannot do it.

Each product is a separate grant (incremental authorisation, offline access,
PKCE, state and nonce, `prompt=consent`). If the user unticks the product's
box on the consent screen, nothing is stored. Disconnecting revokes the grant
at Google, deletes the encrypted secrets, unlinks the properties and clears
the private cache.

### What is imported (only when a user presses *Import* or *Refresh*)

- **Search Console**: daily totals, date × page and date × query rows for up
  to 480 days of final data (the last 3 days are not final and are skipped),
  25,000 rows per request. Query rows leave out anonymised queries, so they
  add up to less than the totals. Also: the sitemaps report, and URL
  Inspection for up to 50 URLs a call (2,000 per property per day at Google;
  PASS = indexed, FAIL/NEUTRAL = not indexed, PARTIAL and unspecified =
  unknown). Without an API connection, the Performance report's CSV export
  (Pages.csv or Queries.csv) can be imported as totals for a stated period.
- **Analytics 4**: properties are matched to the site by the host of their
  web data stream. Imported per day: sessions, engaged sessions, key events
  and revenue by landing page, and sessions by default channel group.
  Sampled or "(other)" rows are reported as such.
- **Bing Webmaster Tools** (user's own API key, checked with `GetUserSites`
  before it is stored): `GetRankAndTrafficStats` (daily, all Bing verticals
  since March 2023), `GetQueryStats` and `GetPageStats` (weekly buckets),
  `GetCrawlStats` and `GetCrawlIssues`. Methods, fields and the
  `/Date(ms±zone)/` format were checked against Microsoft's API reference.
  **Impressions in Bing do not prove that a page is in Bing's index**, and
  the interface says so. Bing's OAuth 2.0 flow is documented by Microsoft but
  not used yet: the docs do not mention PKCE and contradict themselves on the
  refresh request, so it is left for when it can be tested with a real app.
- **IndexNow** (no account needed): checks the key format and the key file
  (`/{key}.txt` or `keyLocation`, HTTP 200, exact content, no redirect,
  text/plain, scope). Nothing is ever submitted.

### Analytics implementation audit (no account needed)

Reads the public HTML of the start page, priority pages and the most linked
crawled pages (at most 12): GA4 measurement IDs, Tag Manager containers,
left-over Universal Analytics (stopped processing in July 2024), gtag.js
loaded twice, GA4 next to Tag Manager, several or inconsistent measurement
IDs, and a missing `gtag('consent','default',…)`. A tag fired only by Tag
Manager is not visible in HTML, so these cases are *inconclusive*, never
failures. With a linked GA4 property, the IDs are compared with its web
stream's measurement ID.

### Unified URL model and issue priority

`/api/projects/:id/urls` joins, per normalised URL (fragment, default port,
`index.html` and tracking parameters removed): the latest saved crawl, its
issues, Search Console and Bing clicks/impressions/position, Analytics
sessions and key events, the latest URL Inspection, and whether it is a
priority page. A missing source is *no data*, never zero.

Every issue gets a priority from 0 to 100:

    priority = 100 × severity × √reach × (1 + 0.5 × share of priority pages affected)
    reach    = 0.5 × share of clicks + sessions on affected pages
             + 0.3 × share of impressions + 0.2 × share of crawled pages affected
    severity: critical 1, high 0.7, medium 0.4, low 0.15, advice 0

Without traffic data, reach is the share of pages affected, and the row says
that traffic data is missing. The priority orders the work; it does not
change the site health score.

### Verification status

Tested with fake Google and Bing HTTP responses (unit and database tests),
and against the live services only up to the point that needs real
credentials: the Google consent redirect (scopes, PKCE, state) and Bing's
refusal of an invalid key. **No import from a real Search Console, Analytics
or Bing account has been run**, because no authorised account was available.

## 6. Backlinks, keyword rankings and competitors (since 2.0)

In a project, under **Backlinks**, **Keywords and rankings** and
**Competitors**. All three work with nothing connected (CSV import, keyword
and competitor lists); the paid providers add live data. Like every
integration, missing off-page data never lowers the site health score.

### Providers (each user's own account, billed to that account)

| Provider | Used for | What to enter under Connections |
|---|---|---|
| DataForSEO | Backlink summary and list (Backlinks API), Google rankings (SERP API, top 100), public backlink totals of competitors | API login and API password from *dataforseo.com → API Access* (not the website password). Checked with the free `appendix/user_data` call. |
| SerpApi | Google rankings (Google Search API, pages of 10) | API key from the SerpApi dashboard. Checked with the free Account API. |

After adding a login or key, press **Choose property** on its row and link it
to the project: DataForSEO to the project's domain, SerpApi to "Google
rankings". Only the person who added a connection can link it; requests are
charged to their account. Secrets are stored encrypted (as for Bing) and
never sent to the browser.

No call runs on a schedule. Each request counts against a daily budget per
connection (`QUOTA_DATAFORSEO_DAILY`, default 300; `QUOTA_SERPAPI_DAILY`,
default 100), shared through Redis when configured. Provider answers map to
the usual states: wrong credentials → *no access*; balance, plan or cost
limit used up → *quota used up*; rate limits and provider errors →
*temporarily unavailable*. A SerpApi page without results ("Google hasn't
returned any results") is read as *not found*, not as an error.

### Backlinks

- **Fetch backlinks** (DataForSEO): the domain summary plus up to 1,000,
  2,000 or 5,000 backlinks (live and lost, newest first), one request per
  1,000. The cost DataForSEO reports is stored with the snapshot.
- **Import CSV**: exports from Ahrefs (UTF-16, tab separated), Semrush,
  Majestic, Moz, the Search Console *Links → Latest links* export,
  DataForSEO or any file with a column of linking page URLs; comma,
  semicolon or tab separated, up to 100,000 rows and 19 MB. Columns are
  found by name. The tool's own metric (Domain Rating, Page Authority
  Score, Trust Flow …) is kept under its own name and never converted.
- Each import is a **snapshot**. The report compares it with the previous
  snapshot **from the same source**: new and lost links and referring
  domains. Linked pages are checked against the latest saved crawl, so links
  to broken pages (reclaim by restoring or redirecting) and to redirected
  pages are listed.
- Anchors are grouped as brand (branded terms and the domain name), URL,
  exact or partial tracked keyword, generic, empty/image or other.
- **Patterns to review**: many links from one domain, a high share of
  exact-keyword anchors, sudden growth of new referring domains, almost only
  nofollow links, links to failing pages. These are observations for a
  person to check. **No link is classified as toxic, no spam score is
  shown as a verdict, and no disavow file is created or submitted.**
- Export: all rows of a snapshot as CSV (cells starting with `=`, `+`, `-`
  or `@` are prefixed so spreadsheets do not run them).

### Keywords and rankings

- Up to 500 keywords per project, each with country, language, optional
  location (e.g. `Berlin,Germany`) and device. Keywords containing a
  branded term are marked as branded.
- **Check** runs up to 10 keywords per press. SerpApi fetches pages of 10
  until the site is found (up to the top 30 by default, one search per
  page); DataForSEO fetches the top 100 in one request. The organic results
  are stored with each check, so competitors added later can be read from
  past checks without new requests.
- The table shows the position, the change since the previous successful
  check, the ranking URL (and whether it is the target page), SERP features
  seen (featured snippet, AI overview, people also ask, local pack …), the
  positions of competitors, and the **Search Console average position**
  (impression-weighted, last 28 days of imported data) labelled as such.
  Live positions vary with location and personalisation; each check is one
  result page.

### Competitors

- Up to 20 competitor domains per project (subdomains count as the domain).
- Visibility table from the latest check of each keyword: keywords ranked,
  top 3, top 10, average position, and an **estimated** visibility (share of
  clicks with a typical click-through curve; not traffic).
- Suggestions: domains that appear in the top 10 for at least a fifth of
  the tracked keywords.
- **Compare backlink totals** (DataForSEO): the public backlink summary of
  the site and each competitor, cached for a day.
- **Competitor backlink gap** (DataForSEO `backlinks/domain_intersection`,
  on request and confirmed): referring domains that link to at least one
  competitor and not to the site, with the competitors each links to, rank and
  first seen date; cached for a day per competitor set. Shown under *Link
  opportunities* with lost and broken backlinks next to it.
- Only public result pages and public link indexes are used. The tool never
  tries to read a competitor's Search Console, Analytics or Bing data.

### Verification status

Tested with fake DataForSEO and SerpApi HTTP answers (status codes, paging,
empty results, cost) and against PostgreSQL (snapshots, comparisons, rank
checks, quota limits, viewer permissions), and in the browser with CSV
imports. **No request to a real DataForSEO or SerpApi account has been
made**, because no authorised credentials were available; the request and
answer formats follow the providers' public documentation (December 2026).
This includes the competitor backlink gap (domain intersection), whose
answer shape is taken from the documentation only.

## 7. Server logs, AI search visibility and ranking signals (since 2.0)

Methods and limits: `docs/CONTENT_AND_AI.md`.

### Server logs

No account is needed. Logs are read in the browser; the server only
verifies crawler IP addresses and stores daily aggregates without IP
addresses, user agents or query values. Verification needs outbound access
from the server to:

| Host | Used for |
|---|---|
| `developers.google.com` | Google crawler IP ranges (`/static/crawling/ipranges/*.json`) |
| `www.bing.com` | bingbot IP ranges (`/toolbox/bingbot.json`) |
| DNS resolver | Reverse and forward lookups for addresses outside the ranges |

When a range list cannot be loaded, the DNS check still runs; when DNS does
not answer, addresses stay "not verified" (never "verified"). Database
migration `0005_content_logs_ai`.

### AI search visibility

Google AI Overviews are read through the **SerpApi** or **DataForSEO**
connection already linked for rankings (section 6): SerpApi uses the Google
Search API (`ai_overview`) and, when Google loads the overview later, one
more search with `engine=google_ai_overview` and the page token; DataForSEO
uses the SERP API (`ai_overview` items with references). Each prompt costs
one or two SerpApi searches or one DataForSEO SERP request and counts
against the same daily budgets. Up to 10 prompts per press; nothing runs on
a schedule.

Other answer engines (ChatGPT Search, Perplexity, Microsoft Copilot,
Gemini, Google AI Mode) have no authorised API for what their users see;
observations are entered by hand. No general language-model API is called
or presented as a search product.

### Verification status

Log parsing, IP-range matching and DNS verification are tested with fixed
data; in the browser a 1,120-line gzip log was verified against the live
Google and Bing range lists (Google and Bing addresses verified, a fake
"Googlebot" address failed). AI Overview checks are tested with fake
SerpApi answers only: **no request to a real SerpApi or DataForSEO account
has been made**, because no authorised credentials were available.
