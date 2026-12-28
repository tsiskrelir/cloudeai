# Accounts, projects and saved history

Accounts are optional. Without them the tool works as before: anyone can run
audits and crawls, and crawl history stays in the browser (IndexedDB). With
accounts, users sign in with Google, keep projects per website, save finished
crawls to the server, compare any two saved crawls and mark issues as accepted
exceptions.

## Enable accounts

All of these must be set; `/api/health` reports `"accounts": true` once they are.

| Variable | Value |
|---|---|
| `DATABASE_URL` | PostgreSQL (see docs/DATABASE.md; run `npm run db:migrate` first) |
| `GOOGLE_CLIENT_ID` | OAuth client of type *Web application* |
| `GOOGLE_CLIENT_SECRET` | its secret |
| `SESSION_SECRET` | at least 32 random characters, e.g. `openssl rand -base64 48` |
| `APP_URL` | the public origin, e.g. `https://tools.web-seo.pro` (required in production; the request's Host header is never trusted) |
| `INTEGRATION_ENCRYPTION_KEY` | 32 random bytes in base64 (`openssl rand -base64 32`); encrypts provider tokens from phase 3 on |
| `INTEGRATION_ENCRYPTION_KEY_ID` | optional key id, default `k1` |
| `INTEGRATION_ENCRYPTION_OLD_KEYS` | optional `id:base64,…` of retired keys, still used for decryption |

### Google OAuth client (done by the operator)

1. Google Cloud console → APIs & Services → OAuth consent screen: app name,
   support e-mail, authorised domain (`web-seo.pro`), privacy policy URL.
   Sign-in needs only the non-sensitive scopes `openid`, `email`, `profile`,
   so no Google verification is required for sign-in. (Search Console and
   Analytics scopes, added in phase 3, are sensitive and need verification
   before the app is opened to the public.)
2. Credentials → Create OAuth client ID → *Web application*.
   Authorised redirect URI: `${APP_URL}/api/auth/callback`
   (for local development also `http://localhost:3000/api/auth/callback`).
3. Put the client id and secret into the Vercel project's environment
   variables (Production and Preview as needed) and redeploy.

## How it is secured

- **Sign-in**: OpenID Connect authorisation code flow with PKCE (S256), a
  random `state` and `nonce`. They travel in a short-lived (10 min) HttpOnly
  cookie signed with HMAC-SHA256 (`SESSION_SECRET`), compared in constant
  time. The ID token comes directly from Google's token endpoint over TLS in
  exchange for the client secret, so its signature check is replaced by TLS
  (OpenID Connect Core 3.1.3.7); issuer, audience, expiry, nonce and verified
  e-mail are still checked. After sign-in only same-site relative paths are
  accepted as the destination (no open redirect).
- **Sessions**: a random 256-bit token in a `__Host-seo_session` cookie
  (HttpOnly, Secure, SameSite=Lax, path `/`). The database stores only its
  SHA-256. Sessions end after 30 days, after 7 days without use, or on sign-out
  (revoked server side).
- **CSRF**: every request that changes data must carry an `Origin` equal to
  `APP_URL` (or `Sec-Fetch-Site: same-origin`); other requests get 403.
- **Authorisation**: every query is scoped by workspace membership
  (`lib/db/authz.ts`). Roles: owner > admin > editor > viewer. Viewers read,
  editors save crawls and change projects, admins delete projects. A project or
  crawl of another workspace answers 404, never 403, so ids cannot be probed.
- **Inputs**: JSON bodies have size limits (saved crawls 4 MB) and saved crawls
  are validated (`validateHistoricCrawl`). Crawls made with credentials are
  never sent to the server (they are excluded from history already).
- **Rate limits** on every route; responses are `Cache-Control: no-store`.
- **Secrets at rest**: provider credentials (phase 3) are encrypted with
  AES-256-GCM, bound to their record by associated data, with key rotation.
  Nothing secret is ever put in localStorage or sent to the browser.

## The shared access key

`WEBMASTER_ACCESS_KEY` (one password for the operator's own Search Console and
Bing data) stays only for single-operator installations. Public multi-user use
must not rely on it: phase 3 replaces it with per-user OAuth connections whose
cache entries are scoped to the user's workspace and connection
(`lib/integrations/privateCache.ts`).

## API

| Route | Methods | Notes |
|---|---|---|
| `/api/auth/login` | GET | starts Google sign-in; `?returnTo=/path` |
| `/api/auth/callback` | GET | Google redirects here |
| `/api/auth/logout` | POST | same origin only |
| `/api/me` | GET, DELETE | `{accounts, user, workspaces}`; DELETE deletes the account (body `{confirm: <e-mail>}`, same origin; see docs/DATABASE.md) |
| `/api/projects` | GET, POST | list (`?workspace=`, `?archived=1`), create |
| `/api/projects/{id}` | GET, PATCH, DELETE | settings: name, profile, priority pages, branded terms, archive |
| `/api/projects/{id}/crawls` | GET, POST | saved crawls; POST is idempotent per crawl run |
| `/api/projects/{id}/issues` | GET, POST | accepted exceptions |
| `/api/crawls/{id}` | GET, PATCH, DELETE | read, rename, delete a saved crawl |

## Deleting data

Deleting a crawl removes its URLs, links, findings and score (cascade).
Deleting a project removes all its crawls, settings and decisions. Users
delete their own account on the Projects page (*Account → Delete my
account*); what that removes is in docs/DATABASE.md. What is stored and why is
public at `/privacy`.
