# SEO diagnostic platform: review, plan and status

Working document for the platform upgrade after v1.9.0. It records what
existed, the architecture decisions, the phases, and what is done. Status
marks: **done** (implemented and tested), **partial** (usable, gaps listed),
**planned** (not started), **needs setup** (code done; works only after
external accounts or credentials are configured, not verified live).

## 1. Baseline (v1.9.0, commit a475a11)

- `tsc --noEmit`: clean. `vitest run`: 32 files, 326 tests passing.
  `next build`: 14 routes. CI: `.github/workflows/ci.yml` (Node 22 and 24
  builds, tests), `smoke.yml`.
- Runtime: Next.js 16 App Router on Vercel, Node runtime for all API
  routes. No database, no accounts. Redis (Upstash REST) optional for
  shares, rate limits and caches; files or memory otherwise.

## 2. Inventory of the existing application

| Area | State before the upgrade | Where |
|---|---|---|
| Single-page audit, page score, categories, page types, site profiles | Exists | `lib/audit/*` |
| Crawler: spider, sitemap, list modes; robots per host; JS rendering; soft-404 probes; resources | Exists, browser-driven queue, 2,000 URL limit | `lib/crawl/engine.ts`, `app/api/crawl/*` |
| Crawl transport | Pluggable `post` function: the engine can run server-side with another transport | `CrawlEngine` constructor |
| Checkpoints | `CrawlSnapshot` in IndexedDB (one slot), resume after reload | `app/components/crawl/persist.ts` |
| Site analysis: indexability per engine, conflicts, internal PageRank (`linkScore`), depth, orphans, anchors, sections | Exists | `lib/crawl/analyze.ts` |
| Findings (≈50 ids) with affected-URL tables | Exists; no site-level score | `lib/crawl/findings.ts` |
| Duplicates: exact, near (MinHash + verified Jaccard), passages, boilerplate | Exists | `lib/crawl/duplicates.ts` |
| Site-wide hreflang validation (HTML, HTTP, sitemap) | Exists, same-scope targets only | `lib/crawl/hreflang.ts` |
| Crawl history and comparison | Partial: browser-local, 20 runs, issue counts per finding id, no issue states | `lib/crawl/history.ts` |
| Custom extraction (CSS, XPath, regex, sandboxed JS) | Exists; no saved search rules or conditions | `lib/crawl/extraction.ts` |
| PageSpeed Insights | Single page only | `lib/fetch/pagespeed.ts` |
| Structured data validation | Single page only | `lib/audit/analyzers`, `lib/checks/schemaRules.ts` |
| Mobile vs desktop, rendered checks | Single page only | `lib/render/*`, `lib/audit/renderIssues.ts` |
| Public `site:` visibility, SerpApi provider | Exists | `lib/visibility/*` |
| GSC URL Inspection, Bing URL info | Partial: operator service account / API key, shared access key, URL-only cache keys | `lib/integrations/webmaster.ts` |
| Reports: HTML, PDF, CSV, JSON | Single-page reports; crawl exports are CSV/JSON/GraphML | `lib/report/*` |
| Security: SSRF guard with DNS pinning, redirect validation, size limits, rate limits, body limits, signed render snapshots | Exists | `lib/security/*`, `lib/fetch/request.ts` |
| Accounts, projects, database, background jobs, GA4, backlinks, rank tracking, competitors, logs, AI visibility | Missing | — |

## 3. Architecture decisions

1. **Anonymous mode stays.** Without `DATABASE_URL` the app works exactly as
   before (public audits and browser crawls). Accounts, projects and private
   integrations appear only when the database is configured.
2. **Database: PostgreSQL through `DATABASE_URL`.** Neon (Vercel
   Marketplace) is recommended: native Vercel integration, a pooled
   connection string, branches for preview deployments. Supabase works the
   same way through its pooled connection string; no Supabase-specific API
   is used. Driver: `postgres` (postgres.js). Migrations are plain SQL in
   `db/migrations`, applied by `scripts/migrate.mjs` under an advisory lock
   and recorded in `schema_migrations`.
3. **Object storage** for large artifacts (full crawl records, HTML
   snapshots, exports): Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set,
   otherwise a size-limited `artifacts` table (development only).
4. **Authentication:** Google sign-in (OpenID Connect, authorisation code
   with PKCE, `state` and `nonce`), implemented in the app so the same code
   handles the separate read-only integration grants. Sessions are random
   256-bit tokens; only their SHA-256 is stored. Cookie `__Host-seo_session`,
   HttpOnly, Secure, SameSite=Lax. Mutating API routes check `Origin`
   (CSRF) and workspace membership.
5. **Integrations are per user and per connection.** Refresh tokens and API
   keys are encrypted with AES-256-GCM (`INTEGRATION_ENCRYPTION_KEY`, key
   id stored with each ciphertext for rotation), never sent to the browser.
   Private caches are keyed by workspace, connection, provider, property,
   URL and request parameters, and every read re-checks authorisation.
   The operator service-account mode stays only as an isolated,
   explicitly enabled private-installation option.
6. **Background crawls:** `background_jobs` table with leases
   (`locked_by`, `lease_until`), attempt counts and idempotency keys. The
   existing `CrawlEngine` runs server-side with an in-process transport that
   calls the same guarded fetch code as `/api/crawl/*`, checkpoints its
   snapshot after every batch, and persists URL results incrementally.
   Two runners share one function `runCrawlSlice(jobId, budgetMs)`:
   a long-running worker (`npm run worker`, any Node host) and a Vercel
   runner that processes a slice inside a function and hands over to the
   next invocation. No schedule creates or starts crawls.
7. **One scoring engine** (`lib/crawl/scoring.ts`) for the interface, the
   history, and every export; versioned (`SCORING_VERSION`) and
   deterministic.
8. **Providers** return a common result type (`success`, `not_connected`,
   `not_authorised`, `unsupported`, `quota_exhausted`,
   `temporarily_unavailable`, `partial`, `stale`, `error`) with source,
   fetch time and freshness. Missing data is never shown as zero.

## 4. Phases

| Phase | Content | Status |
|---|---|---|
| 0 | Review, baseline, this plan | done |
| 1a | Site health score engine, dashboard, score in history and exports, issue states | done |
| 1b | Private cache isolation, URL Inspection verdict enum | done |
| 1c | PostgreSQL schema, migrations, data layer, artifact storage | done (object store not connected; see DATABASE.md) |
| 1d | Accounts (Google sign-in, DB sessions), workspaces, projects, saved crawl history, comparison, accepted exceptions | done |
| 2 | Background crawl worker (leases, checkpoints, pause/resume/cancel/retry), started by users only | done |
| 3 | GSC, GA4, Bing per-user OAuth; performance and analytics reports; unified URL model; priority score | done (not run against real accounts) |
| 4 | Section 15 P1 and P2 diagnostics: per-page structured data and alt text, sections, canonical clusters, redirects, XML sitemap generator, cross-domain hreflang, sampled Core Web Vitals / rendering / mobile parity / axe-core, ReDoS-safe custom search | done (Core Web Vitals verified only for the no-key path) |
| 5 | Backlinks (DataForSEO adapter, CSV import from Ahrefs / Semrush / Majestic / Moz / Search Console), keyword tracking (SerpApi or DataForSEO, on request), competitors | done (not run against real provider accounts) |
| 6 | Content intelligence (page kinds, thin and template content, freshness, topic clusters, intent), internal link suggestions and distribution, broken fragments, joined opportunities (cannibalisation, gaps, decay, orphans), server log analysis with verified Googlebot and bingbot, trust signals per site profile, AI search readiness, AI Overview and manual AI visibility tracking, ranking signals overview | done (AI Overviews not run against real provider accounts) |
| 7 | Navigation, issues and tasks, executive and technical reports, saved browser crawl reports, lost/broken backlinks and link opportunities, security review, performance tests, deployment guide, release 2.0.0 | done (competitor backlink gap not run against a real DataForSEO account) |

Each phase ends with type checking, the full test suite, the production
build, documentation, and a commit.

## 5. Infrastructure the operator has to provide

| Need | For | Without it |
|---|---|---|
| PostgreSQL (`DATABASE_URL`) | Accounts, projects, history, jobs, integrations | Anonymous mode only |
| Google OAuth client (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) | Sign-in, GSC, GA4 | No sign-in |
| `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY` | Sessions, token encryption | Accounts disabled |
| Object store (Vercel Blob, S3) | Very large crawl artifacts | Not connected yet: artifacts are stored in PostgreSQL, 32 MB compressed each (docs/DATABASE.md) |
| Redis (existing) | Rate limits, caches, job wake-ups | Per-instance limits |
| Worker host or Vercel runner | Background crawls | Browser crawls only |
| Bing Webmaster API key per user | Bing data | Bing not available |
| DataForSEO / SerpApi credentials per user | Backlinks, rankings, competitor totals, AI Overviews | CSV import and lists work; live data shows "not connected" |
| Outbound access to `developers.google.com`, `www.bing.com` and DNS | Verifying Googlebot and bingbot in server logs | Requests stay "not verified" |

Exact variables, Google Cloud and Bing setup: `docs/INTEGRATIONS.md` and
`docs/DEPLOYMENT.md`.
