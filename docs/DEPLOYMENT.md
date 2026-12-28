# Deployment (version 2.0)

One page for putting the platform into production. Details are in the linked
documents; this page lists every step and every setting in order.

The application still runs **without any of this**: with no database it is
the anonymous audit and crawl tool of 1.x (results stay in the browser). Each
block below adds features; nothing is required for the ones before it.

## 1. Hosting

- Vercel (as deployed today) or any Node.js 20+ host that runs `next start`.
- Functions need the Node.js runtime and up to 60 s (`maxDuration` is set per
  route). Browser-rendered audits need Chromium: on Vercel the bundled
  `@sparticuz/chromium`, elsewhere `CHROMIUM_EXECUTABLE_PATH`.
- Set `APP_URL` to the public origin (for example `https://tools.web-seo.pro`).
  It is required for accounts: the request's Host header is never trusted for
  redirects or cookies.

## 2. Database and migrations

PostgreSQL 14+ through `DATABASE_URL` (docs/DATABASE.md). Apply the
migrations **before** deploying code that needs them; the build never migrates.

```bash
DATABASE_URL=postgres://… npm run db:migrate
```

```bash
DATABASE_URL=postgres://… npm run db:status
```

| Migration | Adds |
|---|---|
| `0001_platform` | users, sessions, workspaces, projects, crawl history, findings, scores, issue states, artifacts |
| `0002_background_crawls` | job queue, leases, checkpoints |
| `0003_integrations` | encrypted connections, linked properties, Search Console / Analytics / Bing imports, quotas |
| `0004_offpage` | backlink snapshots, tracked keywords and results, competitors |
| `0005_content_logs_ai` | server log uploads and hits, AI visibility prompts and observations |

Version 2.0.0 adds no migration after `0005`. Migrations only add or widen,
run in one transaction under an advisory lock and refuse edited files.

## 3. Environment variables

Secrets are set in the host's environment settings, never in the repository.
Generate random values with `openssl rand -base64 48` (session) and
`openssl rand -base64 32` (encryption key).

| Variable | Needed for | Notes |
|---|---|---|
| `APP_URL` | accounts, background worker | public origin, no trailing slash |
| `DATABASE_URL` (or `POSTGRES_URL`, or one prefixed pair such as `DBPRO_DATABASE_URL`), `DATABASE_URL_UNPOOLED`, `DATABASE_POOL_MAX` | accounts and everything stored | docs/DATABASE.md |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | sign-in, Search Console, Analytics | one OAuth client (section 4) |
| `SESSION_SECRET` | accounts | 32+ random characters |
| `INTEGRATION_ENCRYPTION_KEY` | any connection | 32 random bytes, base64; AES-256-GCM for refresh tokens and API keys |
| `INTEGRATION_ENCRYPTION_KEY_ID`, `INTEGRATION_ENCRYPTION_OLD_KEYS` | key rotation | docs/ACCOUNTS.md |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | shared rate limits, caches, share links | strongly recommended in production; without it limits are per instance |
| `REQUIRE_SHARED_SECURITY` | production hardening | `1`: rate limits and shares fail closed without Redis and a 32+ character `SHARE_SECRET` |
| `SHARE_SECRET` | shared single-page audit links | 32+ characters |
| `TRUST_PROXY_HOPS` | client IP for rate limits behind proxies | default suits Vercel |
| `PAGESPEED_API_KEY` | Core Web Vitals in audits and crawls | optional; the anonymous quota is small |
| `WORKER_SECRET` | background crawls | 32+ characters (section 6) |
| `BACKGROUND_WORKER`, `WORKER_SLICE_SECONDS`, `BACKGROUND_MAX_URLS`, `WORKER_IDLE_SECONDS` | background crawls | docs/WORKER.md |
| `QUOTA_GOOGLE_SEARCH_CONSOLE_DAILY`, `QUOTA_GOOGLE_ANALYTICS_DAILY`, `QUOTA_BING_WEBMASTER_DAILY`, `QUOTA_DATAFORSEO_DAILY`, `QUOTA_SERPAPI_DAILY` | per-connection daily request caps | optional; defaults in docs/INTEGRATIONS.md |
| `CHROMIUM_EXECUTABLE_PATH`, `RENDERING_DISABLED` | rendered audits off Vercel | optional |
| `WEBMASTER_OPERATOR_MODE`, `GSC_SERVICE_ACCOUNT_JSON`, `GSC_PROPERTY`, `BING_WEBMASTER_API_KEY`, `BING_WEBMASTER_SITE`, `WEBMASTER_ACCESS_KEY`, `WEBMASTER_PUBLIC`, `GSC_DAILY_BUDGET`, `BING_DAILY_BUDGET` | 1.x operator-owned index checks | only for private installations without accounts (docs/INTEGRATIONS.md section 4) |
| `SERP_PROVIDER`, `SERPAPI_API_KEY`, `SERP_DAILY_BUDGET` | 1.x operator-paid visibility checks | optional; with accounts every user brings their own key instead |
| `CONTACT_EMAIL` | privacy policy | optional: privacy contact shown on `/privacy` |
| `SEO_AUDIT_ALLOW_PRIVATE_HOSTS` | local testing only | **never in production**: lets the crawler reach private addresses |

No value of these variables is ever sent to the browser, written to reports or
logged. `/api/health` reports only whether a setting is present.

## 4. Google Cloud (sign-in, Search Console, Analytics 4)

1. Create (or reuse) a Google Cloud project. *APIs & Services → Library*:
   enable **Google Search Console API**, **Google Analytics Admin API** and
   **Google Analytics Data API**. (PageSpeed Insights: enable **PageSpeed
   Insights API** and create an API key restricted to it for `PAGESPEED_API_KEY`.)
2. *OAuth consent screen*: user type *External*, app name, support e-mail,
   homepage, privacy policy (`https://<domain>/privacy`), authorised domain. Scopes: `openid`, `email`,
   `profile`, `https://www.googleapis.com/auth/webmasters.readonly`,
   `https://www.googleapis.com/auth/analytics.readonly` (read-only only).
3. *Credentials → OAuth client ID → Web application*. Authorised redirect URIs:
   `https://<domain>/api/auth/callback` and
   `https://<domain>/api/integrations/google/callback`.
4. While the consent screen is in *Testing*, only listed test users can sign
   in or connect, and Google expires their grants after 7 days. For public use
   submit the app for verification (the two Search Console / Analytics scopes
   are sensitive). This is done by the operator with Google.

Step-by-step for tools.web-seo.pro, with checks: docs/GSC_PRODUCTION_SETUP.md.
After deploying, `/api/health` lists missing account variables by name
(`accountsMissing`) and the redirect URIs the app sends (`googleOAuth`).

Grants are per user and per product (incremental, offline, PKCE, state, nonce).
Disconnecting revokes the grant at Google and deletes the encrypted tokens.

## 5. Bing Webmaster Tools

Nothing to set on the server. Each user creates an API key in Bing Webmaster
Tools (*Settings → API access → API key*) for an account that has the site
verified, and pastes it under the project's *Connections*. The key is stored
encrypted, used only from the server and never shown again. Bing data is
imported only when the user presses *Import*. The discontinued Bing Search API
is not used anywhere.

## 6. Backlink, SERP and AI Overview providers

All optional and billed to each user's own provider account; the operator pays
nothing and configures nothing.

| Provider | Used for | What the user enters |
|---|---|---|
| DataForSEO | backlinks, backlink totals of competitors, competitor backlink gap (domain intersection), rankings, AI Overviews | API login and password (*dataforseo.com → API access*) |
| SerpApi | rankings, AI Overviews | API key |
| CSV import (Ahrefs, Semrush, Majestic, Moz, Search Console links) | backlinks | nothing: an export file |

Every paid request starts from a user action, asks for confirmation where it
costs money, counts against `QUOTA_*_DAILY` and is cached privately per
workspace, connection, property and parameters (one day for backlink totals and
the link gap). Search engines are never scraped directly.

## 7. Background crawl worker

`WORKER_SECRET` and `APP_URL` enable background crawls. On Vercel nothing else
is needed: slices chain themselves through `/api/jobs/run`. Elsewhere run
`node scripts/worker.mjs` next to the app with the same variables and
`BACKGROUND_WORKER=external`. Crawls start only when a user starts them; there
is no scheduled crawling. Details: docs/WORKER.md.

## 8. Before switching traffic

```bash
npx tsc --noEmit -p .
```

```bash
TEST_DATABASE_URL=postgres://…/test npx vitest run
```

```bash
npm run build
```

```bash
node scripts/check-build.mjs
```

```bash
node scripts/audit.mjs --audit-level=high
```

## 9. Production verification (with real accounts)

Automated tests use recorded provider answers. These steps need real,
authorised accounts and are not part of the test suite:

1. `/api/health`: `accounts`, `integrationEncryption`, `backgroundWorker` and
   `pagespeedKey` are `true`, `redis` is `ok`, `warnings` is empty.
2. Sign in with Google; create a project; start a background crawl of a small
   site; open its report from the project navigation.
3. Run a browser crawl, *Save crawl* to the project, reload the project and open
   a Technical SEO entry (the report opens at that section).
4. Connect Search Console with a test user; link the property; *Import*; open
   *URL Inspection* for two URLs. Disconnect and check the grant disappears from
   `myaccount.google.com/permissions`.
5. Connect Analytics 4; link the property; *Import*.
6. Paste a Bing Webmaster API key; link the site; *Import*.
7. With a DataForSEO account (small balance): fetch 1,000 backlinks, compare
   backlink totals, find the competitor backlink gap, check one keyword and one
   AI Overview prompt; compare the costs shown with the DataForSEO dashboard.
8. With a SerpApi key: check one keyword and one AI Overview prompt.
9. Upload a real access log; confirm Googlebot and bingbot verification.
10. Download the executive and technical reports (HTML, JSON, issues CSV); print
    the HTML to PDF; check the file names (`domain – SEO Report – YYYY-MM-DD`).
11. As a second account outside the workspace, request a project, a report and
    a crawl snapshot URL: each must answer *Not found*.
