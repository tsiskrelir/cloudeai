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

## 4. Google Search Console and Bing Webmaster Tools (not implemented)

Real index status for a URL needs the site owner's own account: the Search
Console URL Inspection API or Bing Webmaster Tools. v1.6.1 contains only
the interface (`lib/integrations/webmaster.ts`): a normalised
`IndexInspection` result and a `WebmasterProvider` contract. Nothing calls
either service, and the report never claims index status.

Variables reserved for a future implementation (names only; `/api/health`
reports whether they are set, never their values):

| Service | Variables |
|---|---|
| Google Search Console | `GSC_SERVICE_ACCOUNT_JSON`, `GSC_PROPERTY` |
| Bing Webmaster Tools | `BING_WEBMASTER_API_KEY`, `BING_WEBMASTER_SITE` |

Requirements for an implementation:

- read-only scopes (`webmasters.readonly` for Google);
- credentials only on the server, never in the browser, reports, logs or exports;
- per-property quotas respected (URL Inspection: 2,000 calls a day, 600 a minute per property), results cached;
- the inspected URL must belong to the configured, verified property;
- a failed or skipped inspection shows as *not checked*, never as *not indexed*.
