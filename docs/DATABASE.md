# Database

Accounts, projects, persistent crawl history, issue decisions, integrations
and background jobs need PostgreSQL. Without a database the app runs in
anonymous mode exactly as before: public audits and browser crawls with
history kept in the browser.

## Choice: PostgreSQL through `DATABASE_URL`

The code uses plain PostgreSQL (driver: `postgres`), no vendor API, and runs
on PostgreSQL 14 or later. No extension is required.

| Option | Fit |
|---|---|
| **Neon (recommended)** | Vercel Marketplace integration sets `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED`; branches per preview deployment; scales to zero. |
| Supabase | Works with its pooled connection string (transaction mode). Its auth, storage and REST features are not used. |
| Any managed PostgreSQL | Works; use a pooler (PgBouncer in transaction mode) for serverless functions. |

Prepared statements are disabled so transaction-mode poolers work.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | for accounts | Pooled connection string used by the app. `POSTGRES_URL` is accepted too, and so is one prefixed pair from a Vercel storage integration (`DBPRO_DATABASE_URL` + `DBPRO_DATABASE_URL_UNPOOLED`); with several prefixes nothing is guessed (`db/databaseEnv.mjs`). |
| `DATABASE_URL_UNPOOLED` | recommended | Direct connection for migrations (advisory locks need a session). Falls back to `DATABASE_URL`. |
| `DATABASE_POOL_MAX` | no | Connections per function instance (default 5). |
| `TEST_DATABASE_URL` | tests only | Runs `tests/db.test.ts` in a throwaway schema. |

## Migrations

Plain SQL files in `db/migrations` (`NNNN_name.sql`), applied in order by
`db/migrate.mjs`, each once, inside one transaction under an advisory lock
(several deployments starting together cannot apply a file twice). The
SHA-256 of every applied file is recorded in `schema_migrations`; editing an
applied file is refused: add a new migration instead.

```bash
npm run db:migrate
```

```bash
npm run db:status
```

Run migrations before deploying code that needs them (for Vercel: as a step in
CI or by hand against the production database; the build does not migrate).
Migrations only add or widen; a column or table is removed in a later release,
after no deployed version reads it.

## Schema (0001_platform)

Accounts: `users`, `sessions` (only token hashes), `workspaces`,
`workspace_members` (owner, admin, editor, viewer).
Projects: `projects` (website profile), `project_settings` (crawl settings
without credentials, priority pages, branded terms, scoring configuration),
`competitors`.
Crawls: `crawl_runs` (state, crawler, scoring and weights versions,
configuration hash, scope, coverage, idempotency key), `crawl_urls`,
`crawl_links`, `crawl_findings`, `finding_occurrences`, `crawl_scores`,
`issue_states` (accepted exceptions).
Integrations: `integration_connections` (encrypted tokens and keys),
`integration_properties`, `index_inspections`, `search_performance_daily`,
`analytics_daily`.
Off-page: `backlink_snapshots`, `backlinks`, `tracked_keywords`,
`keyword_rankings`.
Output and work: `report_exports`, `notifications`, `background_jobs`
(manually started work only, with leases and idempotency keys), `artifacts`.

Every repository function (`lib/db/*.ts`) takes the acting user's id and
checks the user's role in the workspace in the same query or transaction.
A missing and a forbidden record both answer "not found".

## Large artifacts

Full crawl snapshots and generated reports are stored gzip-compressed in the
`artifacts` table (32 MB compressed per artifact). An object store (Vercel
Blob, S3) can replace it behind the same interface; it is not connected yet
because these artifacts are private and must only be readable after an
authorisation check, which has to be verified for the chosen store first.

## Backup and retention

- Use the provider's point-in-time recovery (Neon: history retention; Supabase:
  PITR add-on) and test a restore before going live.
- Crawl history is kept until a user deletes the crawl, the project or the
  workspace. Expired artifacts are deleted by `deleteExpiredArtifacts`.
- Search data imports (`search_performance_daily`, `analytics_daily`) are kept
  per project; a retention limit can be set per installation (planned).

## Deletion

- Deleting a crawl removes its URLs, links, findings, occurrences and score
  (`ON DELETE CASCADE`).
- Deleting a project removes its crawls, settings, competitors, inspections,
  search and analytics data, backlinks, keywords, exports and jobs.
- Deleting a workspace removes its projects, members, connections and
  artifacts. Disconnecting an integration also clears its private cache.
- Deleting a user removes their sessions and memberships; records they created
  stay with the workspace with the author cleared. Users delete their own
  account on the Projects page (`DELETE /api/me`, `lib/auth/account.ts`):
  workspaces only they belong to are deleted with everything in them; their
  connections in shared workspaces are revoked (secrets wiped, properties
  unlinked) and their Google grants revoked at Google; a sole owner's shared
  workspace passes to the longest-standing remaining member, admins first.
