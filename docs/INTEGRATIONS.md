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

## 4. Google Search Console and Bing Webmaster Tools (since 1.9.0)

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
only: it will be replaced by per-user sign-in and OAuth for public
multi-user use. Credentials never reach the browser,
reports, logs or exports; `/api/health` only says whether each service is
configured. The access key is kept in the browser tab (or on the device when
the user ticks *Remember*). Verified against the live endpoints with invalid
credentials only (both services answered with the expected refusals); not yet
verified with a real property.
