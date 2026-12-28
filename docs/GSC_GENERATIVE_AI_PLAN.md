# Plan: Search Console generative AI performance

Status: **plan only, nothing implemented.** Start after a real Search Console
import has succeeded on production (docs/GSC_PRODUCTION_SETUP.md).

## What Google offers (checked 28 December 2026)

Sources: Search Central blog, 9 December 2026,
<https://developers.google.com/search/blog/2026/12/search-console-api-ai-platforms>,
and the `searchanalytics.query` reference.

- Request: the existing `searchAnalytics/query` endpoint with
  `"scope": "generativeAi"` (default `"overall"`, which already includes AI
  features). Only with `type` `web`, `webMultimodal` or `discover`.
- Covers AI Overviews and AI Mode in Search, and generative AI features in
  Discover. There is **no parameter that splits** AI Overviews from AI Mode.
- Metrics: clicks, impressions, CTR. **No position**: Google does not return it
  for this scope.
- Dimensions named by Google: date, page, country, device. **No query
  dimension.** Whether `searchAppearance` or `brandedClassification` work with
  this scope is not documented; test before use, do not assume.
- Data from **18 May 2026** onwards. Same paging (`rowLimit` up to 25,000,
  `startRow`) and `dataState` as standard data; no rows when a site has no AI
  impressions.
- Scope: the existing `webmasters.readonly` grant is enough. **No new consent.**

## Proposed implementation

1. **Client** (`lib/integrations/gsc/client.ts`): add an optional
   `scope?: 'overall' | 'generativeAi'` to `AnalyticsQuery`, sent only when
   set. For `generativeAi`, refuse the `query` dimension in code and ignore
   `position` in responses.
2. **Storage**: a separate table `search_ai_performance_daily` (migration
   `0006`): project, property, day, page, country, device, clicks,
   impressions, imported_at. No position column and no query column, so
   neither can be invented later. Standard rows stay in
   `search_performance_daily` untouched (the `search_type` column there is
   kept for standard search types only).
3. **Import**: a separate user-started action "Import AI performance" in the
   Search Console panel. It requests date (totals), date + page, date +
   country and date + device, from max(18 May 2026, 16 months ago) to 3
   days ago. It uses the same per-connection quota, cache isolation, property
   switching rule (rows of other properties are removed) and states. If the
   property has no AI rows: "No generative AI performance data", not an error.
4. **Dashboard** "AI features in Google Search" (Search performance group,
   separate from standard Search Console):
   - totals: AI clicks, AI impressions, AI CTR, with share of the property's
     overall clicks and impressions for the same days;
   - by date (bars), by page (table, paged, CSV), by country, by device;
   - a fixed note: "Google reports AI Overviews, AI Mode and Discover AI
     features together and gives no position or query for them."
5. **Reports**: an optional section in the technical project report, clearly
   titled as generative AI data, never mixed into standard search totals.
6. **Tests**: fake Google responses for each dimension set, no-rows,
   `position` absent, a request with `query` refused, storage isolation per
   property and per workspace.

Effort: about 1–2 days including tests. Risks: Google may extend the
supported dimensions or split products later; the table keeps one row per
dimension set so new ones can be added without changing old data.

## What not to do

- No average AI position, no AI query lists, no "AI ranking" score.
- Do not present this as data from Gemini or any other product Google does
  not name for this scope.
- Do not import it on a schedule; imports stay user-initiated.
