# Security review (version 2.0.0)

A review of the platform against the security requirements of the 2.0
assignment (section 20), done at the end of phase 7. Each line says how the
requirement is met, where, and how it is tested. "Fixed in this review" marks
gaps found and closed during the review.

## Method

- Every route under `app/api` was listed with its methods, authentication,
  same-origin check for changes, rate limit and body limit.
- Outbound requests, browser storage, logging, cookies, caches, uploads and
  exports were searched for credentials and missing limits.
- Findings were fixed and covered by tests; the full suite, the type check,
  the production build and `scripts/audit.mjs` ran afterwards.

## Accounts, tenancy and requests

| Requirement | How | Where | Tests |
|---|---|---|---|
| Authentication | Google sign-in; opaque session tokens stored hashed in the database, revocable | `lib/auth/session.ts`, `app/api/auth/*` | `tests/auth.test.ts` |
| Membership and ownership | Every project, crawl, job, connection and report call goes through `requireProject` / `requireCrawl` / `requireWorkspace` with a role (viewer, editor, admin, owner) | `lib/db/authz.ts` | `tests/db.test.ts`, `tests/integrationsDb.test.ts`, `tests/projectReport.test.ts` |
| Cross-tenant protection | Ids from the URL are checked against membership; other tenants get *Not found* (no existence oracle) | `lib/auth/request.ts` (`AccessError` → 404) | outsider cases in the DB tests, report and snapshot included |
| HTTP-only cookies | Session and OAuth flow cookies: `HttpOnly`, `SameSite=Lax`, `Secure` and `__Host-` prefix on HTTPS | `app/api/auth/*`, `app/api/integrations/google/connect` | `tests/auth.test.ts` |
| CSRF | Every changing route (`POST`, `PUT`, `PATCH`, `DELETE`) needs a same-origin `Origin` / `Sec-Fetch-Site`; logout too | `lib/auth/route.ts` (`mutating`), `lib/auth/request.ts` | `tests/auth.test.ts` |
| Rate limits | Per client IP and route (Redis when configured, fail-closed with `REQUIRE_SHARED_SECURITY=1`) | `lib/security/rateLimit.ts` | `tests/storage.test.ts` |
| Request size | JSON bodies 1 KB to 4 MB by route; log aggregates 24 MB; backlink CSV 20 MB; crawl snapshot 4 MB compressed / 64 MB expanded | `lib/security/body.ts`, routes | route tests; snapshot zip-bomb test |

## OAuth and provider credentials

| Requirement | How | Where |
|---|---|---|
| OAuth state, PKCE, nonce | Per-flow random state, S256 verifier and nonce in a sealed, 10-minute cookie bound to the signed-in user | `app/api/integrations/google/*`, `lib/auth/google.ts` |
| Minimal read-only scopes | `webmasters.readonly`, `analytics.readonly`; one grant per product, incremental | `lib/integrations/oauth/google.ts` |
| Encrypted tokens at rest | AES-256-GCM with the connection id as associated data, key id per blob, rotation through `INTEGRATION_ENCRYPTION_OLD_KEYS` | `lib/security/crypto.ts`, `lib/integrations/connections.ts` |
| Never to the browser, reports or logs | Connection lists return labels and status only; API keys are write-only; reports are built from imported data and hold no credential; error messages are redacted (**fixed in this review**: `redactSecrets` removes keys from URLs, Bearer / Basic headers and Google tokens in provider errors and stored `last_error`) | `lib/integrations/providerTypes.ts` | `tests/projectReport.test.ts` (redaction), `tests/integrationsDb.test.ts` |
| No localStorage for credentials | localStorage holds only the anonymous audit history and public visibility checks; crawl credentials stay in memory and are never saved, exported or uploaded (the snapshot upload refuses crawls that had credentials) | `app/components/historyStore.ts`, `lib/db/crawls.ts` | snapshot test |
| Expiry, refresh, revoke | Access tokens refreshed from the encrypted refresh token; `invalid_grant` marks the connection *needs to be connected again*; disconnect revokes at Google, deletes secrets, unlinks properties and clears the cache | `lib/integrations/connections.ts`, `app/api/connections/[id]` | `tests/integrationsDb.test.ts` |
| Account deletion (2.3) | `DELETE /api/me`: same origin, rate-limited, the user's own e-mail as confirmation. Workspaces only they belong to are deleted; their connections elsewhere are revoked with secrets wiped and properties unlinked (before, `user_id SET NULL` would have left their encrypted grants ownerless); Google grants are revoked at Google; a sole owner's shared workspace passes to another member | `lib/auth/account.ts`, `app/api/me/route.ts` | `tests/integrationsDb.test.ts` |
| Private cache keys | Hash of provider, workspace, connection, property, resource and parameters; never shared between workspaces or connections | `lib/integrations/privateCache.ts` | `tests/privateCache.test.ts` |
| Paid requests | Only on a user action, confirmed in the UI, counted against daily per-connection quotas, cached | `lib/integrations/quotas.ts` | provider tests |

## Crawler and fetching

| Requirement | How | Where |
|---|---|---|
| SSRF, DNS rebinding, private IPs | The resolved address is checked at connect time (IPv4 and IPv6, metadata, loopback, link-local, reserved); IP literal spellings normalised; ports 80, 443, 1024+ | `lib/security/netguard.ts`, `lib/fetch/request.ts` |
| Redirect validation | Every hop re-checked, at most 5 per request | `lib/fetch/request.ts` |
| Timeouts, size limits, budgets | Per-request deadline and body limit; per-audit hop and time budgets; crawl ≤ 2,000 URLs and 3,000 files | `lib/fetch/request.ts`, README *Security* |
| Safe rendering | Headless Chromium per batch behind a local proxy with the same address checks; closed afterwards | `lib/render/*` |
| Per-domain load | Crawl batches of at most 8 pages, global and per-client limits | `app/api/crawl/pages` |
| Controlled extraction | CSS / XPath / regex on an inert document; regexes that can backtrack catastrophically are refused; JavaScript rules in a Web Worker without network or storage, 4 s limit | `lib/crawl/extraction.ts`, `lib/crawl/safeRegex.ts` |
| Secure XML | Sitemaps are read with bounded regular expressions, never with an XML parser that expands entities (no XXE, no entity expansion) | `lib/fetch/sitemap.ts` |
| Upload validation | Backlink CSV ≤ 100,000 rows; log files parsed in the browser, only aggregates uploaded, IP addresses never stored; snapshot uploads checked for run id, credentials, shape and expanded size (**new in this review**) | `lib/integrations/backlinks/csv.ts`, `lib/logs/*`, `lib/db/crawls.ts` |
| CSV formula protection | Cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading apostrophe; used by every CSV export, server-side ones included | `app/components/utils.ts` (`toCsv`) | `tests/code-health.test.ts` |

## Reports and sharing

| Requirement | How |
|---|---|
| Private reports need authorisation | `/api/projects/[id]/report` needs a signed-in member (viewer or above); outsiders get *Not found* |
| No public sharing of private data | Project reports cannot be shared publicly at all. Public share links exist only for single-page audits, which never contain integration data |
| Report output | Every value HTML-escaped; the report page runs no script and has `Content-Security-Policy: default-src 'none'`, `Cache-Control: private, no-store`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` |
| File names | `domain – SEO Report – YYYY-MM-DD.ext` with an ASCII fallback and `filename*=UTF-8''…` (RFC 6266 / 5987); control characters and quotes removed |

## Findings of this review

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | Provider network errors could quote a request URL with an API key (SerpApi sends its key as a query parameter) into a response or `last_error` | Medium | Fixed: central redaction in `ProviderError`, `toResult` and `markConnection`; tested |
| 2 | Saving a browser crawl kept only the history record, so project navigation could not open its report; the new upload path had to be safe against oversized, foreign or credentialed snapshots | — (new feature) | Implemented with editor role, same-origin check, run-id match, credential refusal and a decompression limit; tested |
| 3 | Issue lists in CSV and HTML used a quadratic lookup for newly affected URLs (slow with thousands of URLs) | Low (availability) | Fixed with a set; performance test at 10,000 URLs |
| 4 | `/api/health` did not show whether the encryption key and worker secret are set | Low (operations) | Fixed: presence booleans, never values |

## Accepted limitations

- No HSTS header is set by the application; Vercel sends it for its domains.
  Other hosts should add it at the proxy.
- The JavaScript extraction sandbox relies on the browser's Web Worker
  isolation and a Content-Security-Policy; it runs in the user's own browser,
  never on the server.
- Rate limits are per instance without Redis. Production should configure
  Redis and `REQUIRE_SHARED_SECURITY=1` (docs/DEPLOYMENT.md).
- No real provider account was available during development: OAuth with
  Google, the Bing API, DataForSEO and SerpApi are tested with recorded
  answers, not against live accounts (docs/DEPLOYMENT.md section 9 lists the
  checks to run).
