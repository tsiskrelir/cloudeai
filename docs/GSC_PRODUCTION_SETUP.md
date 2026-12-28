# Search Console in production: runbook for tools.web-seo.pro

Turns on Google sign-in and per-user Search Console connections on the
production deployment. The code is complete: this runbook is configuration
only. Each person connects **their own** Google account and sees only the
Search Console properties that account can access. No shared service account
is used.

| Item | Value |
|---|---|
| Production origin | `https://tools.web-seo.pro` |
| Vercel project / team | `cloudeai` / `ruskas-projects-54bd2a2b` |
| Google Cloud project | `speedtest-518510` |
| Sign-in redirect URI | `https://tools.web-seo.pro/api/auth/callback` |
| Connection redirect URI | `https://tools.web-seo.pro/api/integrations/google/callback` |
| Sign-in scopes | `openid`, `email`, `profile` |
| Search Console scope (asked when connecting) | `https://www.googleapis.com/auth/webmasters.readonly` |
| Analytics scope (asked separately, when connecting GA4) | `https://www.googleapis.com/auth/analytics.readonly` |

The redirect URIs are built from `APP_URL` (`lib/auth/config.ts`,
`app/api/auth/login`, `app/api/integrations/google/connect`); once deployed,
`/api/health` shows them under `googleOAuth.redirectUris`. They must match
the OAuth client **exactly** (scheme, host, path, no trailing slash).

Never paste a secret into a chat, an issue, a commit or a document. Secrets
go only into Vercel's environment variable settings.

## Step 1: Google Cloud (project `speedtest-518510`)

1. **APIs & Services → Library**: open **Google Search Console API** and press
   *Enable* if it is not enabled. (For GA4 later: **Google Analytics Data
   API** and **Google Analytics Admin API**.) If it is off, imports show
   "API not enabled (tool setup)" instead of a property error.
2. **Google Auth Platform → Branding** (older consoles: *OAuth consent screen*):
   - App name, user support e-mail, developer contact e-mail.
   - App home page: `https://tools.web-seo.pro`
   - Privacy policy: `https://tools.web-seo.pro/privacy`
   - Authorised domain: `web-seo.pro`
3. **Audience**: user type *External*. Publishing status *Testing* for now.
   Add every Google account that will test as a **test user**.
4. **Data access**: add the scopes `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile`, `.../auth/webmasters.readonly` (and
   `.../auth/analytics.readonly` if GA4 will be used). Nothing with write access.
5. **Clients → Create client → Web application** (or edit the existing web client):
   - Authorised JavaScript origins: `https://tools.web-seo.pro`
   - Authorised redirect URIs, both:
     `https://tools.web-seo.pro/api/auth/callback`
     `https://tools.web-seo.pro/api/integrations/google/callback`
   - Copy the client ID and client secret **straight into Vercel** (step 2).
     Google shows the secret once; store it nowhere else.

## Step 2: Database (Neon through the Vercel Marketplace)

1. Vercel → project `cloudeai` → **Storage → Create Database → Neon**.
   Choose the **Free** plan (no paid plan is needed to start), the region of
   the functions (this project's functions run in `iad1`, Washington, so
   **US East / AWS us-east-1**; Settings → Functions shows the region), and
   connect it to the **Production** environment.
2. The integration adds `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED`
   (direct) and `POSTGRES_*` variables, or the same names with a custom
   prefix (e.g. `DBPRO_DATABASE_URL`). The app reads `DATABASE_URL`, else
   `POSTGRES_URL`, else the prefixed pair if exactly one prefix exists (2.3.1);
   migrations use the matching `…_UNPOOLED` variable. `/api/health` shows the
   name it chose (`databaseVariable`). The client
   already turns prepared statements off for the pooler and keeps at most
   `DATABASE_POOL_MAX` (default 5) connections per function instance.
3. If Preview deployments should also use a database, give them a separate
   Neon branch, never the production database.

## Step 3: Vercel environment variables (Production)

Vercel → `cloudeai` → **Settings → Environment Variables**, environment
**Production**. Mark each secret as *Sensitive*.

| Name | Value |
|---|---|
| `APP_URL` | `https://tools.web-seo.pro` |
| `GOOGLE_CLIENT_ID` | from step 1.5 |
| `GOOGLE_CLIENT_SECRET` | from step 1.5 |
| `SESSION_SECRET` | output of `openssl rand -base64 48` (64 characters) |
| `INTEGRATION_ENCRYPTION_KEY` | output of `openssl rand -base64 32` (32 bytes, base64) |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | set by the Neon integration (step 2) |
| `CONTACT_EMAIL` | optional: the privacy contact shown on `/privacy` |

Run the two `openssl` commands in your own terminal and paste the output
directly into Vercel. Rules:

- **If `INTEGRATION_ENCRYPTION_KEY` already exists, keep it.** A new key makes
  every stored connection unreadable (users must connect again). Rotate only
  with `INTEGRATION_ENCRYPTION_KEY_ID` and `INTEGRATION_ENCRYPTION_OLD_KEYS`
  (docs/ACCOUNTS.md).
- If `SESSION_SECRET` already exists, keep it (a new one only signs everyone out).
- PageSpeed: keep `PAGESPEED_API_KEY`. The app also accepts other spellings,
  but reads `PAGESPEED_API_KEY` first; `/api/health` shows which name it used
  (`pagespeedKeyVariable`). Remove another spelling only after health shows
  `PAGESPEED_API_KEY`.
- Recommended in the same pass: `SHARE_SECRET` (`openssl rand -base64 48`) so
  share links and link-check signatures work across function instances.

## Step 4: Migrations

From a checkout of `main` on your computer, with the Vercel CLI logged in:

```bash
vercel env pull .env.production.local --environment=production --scope ruskas-projects-54bd2a2b
```

```bash
node --env-file=.env.production.local db/migrate.mjs --status
```

```bash
node --env-file=.env.production.local db/migrate.mjs
```

```bash
rm .env.production.local
```

Migrations `0001`–`0005` only create or widen; they never drop data, and a
second run does nothing. The build never migrates.

## Step 5: Redeploy and check

1. Redeploy production (Vercel → Deployments → latest production → *Redeploy*);
   environment changes apply only to new deployments.
2. `https://tools.web-seo.pro/api/health` must show `"accounts": true`,
   `"accountsMissing": []`, `"integrationEncryption": true`, and
   `googleOAuth.redirectUris` equal to the two URIs in the table above.
   It never shows values.
3. The public audit at `https://tools.web-seo.pro/` must still work without
   signing in.

## Step 6: First sign-in and first Search Console property

1. Open `https://tools.web-seo.pro/` → **Sign in** (top right) → choose a test
   user's Google account → you return to the tool, signed in.
2. **Projects** → *New project*: the site's start URL, e.g. `https://www.example.com/`.
3. In the project: **Connections → Connect Search Console** → Google
   asks for read-only Search Console access → allow → back in the project.
4. *Choose property*: the tool lists the properties the account can access
   and suggests the one covering the start URL. Matching rules: a URL-prefix
   property (`https://www.example.com/`) covers only that scheme, host and
   path; a domain property (`sc-domain:example.com`) covers every scheme and
   subdomain. The most specific property wins.
5. **Import**: the last 16 months (Google's maximum) of totals by date, pages,
   queries and query-page pairs; the period shown is chosen above the charts.
   The last 3 days are left out because Google has not finalised them.
   Importing again refreshes the data; nothing is imported on a schedule.
6. **Disconnect** at any time in Connections: the grant is revoked at Google
   and the stored token deleted.

What each outcome means (none of them lowers the site's score):

| Shown | Meaning |
|---|---|
| Not connected | no Search Console connection for this workspace |
| Property not accessible | the account cannot read a property covering this site (required wording: "Google Search Console data is unavailable. Your connected Google account does not have access to a verified Search Console property covering this website. Public technical SEO analysis remains available.") |
| No performance data | the property has no clicks or impressions in the period |
| Permission not granted | the read-only box was not ticked on Google's consent screen |
| Access expired or revoked | the grant was removed or expired; connect again |
| Quota used up | Google's or the tool's daily request cap; try later |
| Temporarily unavailable | Google did not answer or answered 5xx |
| API not enabled (tool setup) | step 1.1 is missing |

## Testing mode and verification

- In **Testing**, only listed test users (up to 100) can sign in or connect,
  and Google lets the refresh tokens of an External app in Testing expire
  after **7 days**: connections then show "Access expired or revoked" and
  must be made again. Fine for a first test, not for real use.
- For public use, **Publish app** and submit for verification. Search Console
  and Analytics read-only scopes are *sensitive*, which needs Google's review
  (no security assessment, which is only for *restricted* scopes). Google
  checks: a working homepage on the verified domain, the privacy policy at
  `/privacy` (it includes the Limited Use statement), that `web-seo.pro` is
  verified in Google Search Console by an owner of the Cloud project, a
  demo video of the consent flow showing the OAuth client ID, and a
  justification for each scope (suggested text below).
- Do not describe the app as verified until Google's console says so.

Scope justification (suggested): *"webmasters.readonly: the user links a
website project to one of their own Search Console properties; the tool reads
search performance (clicks, impressions, CTR, position by date, page and
query), sitemaps and URL Inspection results for that property, on the user's
request, to show them next to a technical SEO audit. Read-only; no data is
shared outside the user's workspace."*

## What was verified, and how

- Automated tests use **fake Google responses**: OAuth state, PKCE, nonce,
  scope checks, token refresh, revocation, property matching, imports,
  workspace isolation, encryption, error states and account deletion.
- Steps 1–6 need the operator's Google Cloud, Vercel and Neon access and a
  real Google account with a verified property. Until a real import has
  succeeded on production, the integration is configured but **not proven**.
