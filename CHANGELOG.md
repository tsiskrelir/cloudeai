# Changelog

All notable changes to the SEO Audit Tool. Versions follow the `version` in
`package.json`, which the interface, `/api/health` and exported reports show.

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
