# Background crawls

Users with an account can start a crawl that runs on the server: it continues
when the browser is closed and is saved to the project when it finishes.
**Crawls start only when a user starts them.** There is no schedule and no
recurring crawl.

## How it works

- A crawl is a row in `background_jobs` (kind `site-crawl`). Its settings are
  checked on the server (`backgroundSettings`): public pages only (no
  credentials, which are never stored), `*` wildcards but no raw regular
  expressions (they could stall the shared worker), at most
  `BACKGROUND_MAX_URLS` URLs (default and maximum 2000).
- A worker **claims** a job with `FOR UPDATE SKIP LOCKED` and a **lease**
  (90 s), renewed every 10 s while it works. It runs the same crawl engine as
  the browser, calling the crawl steps in process
  (`lib/crawl/serverApi.ts`, with the same SSRF protection).
- Every 30 s and at the end of each **slice** (`WORKER_SLICE_SECONDS`, default
  45) the engine state is saved as a gzip **checkpoint**. The next slice
  continues from it; robots.txt and the sitemaps are not read again.
- **Pause / cancel** while a worker holds the job are requests (`control`) the
  worker sees at its next heartbeat; it saves and stops. Queued or paused jobs
  change at once. Cancel discards the pages crawled so far.
- **Failures**: a failed slice is retried after 30 s, then 60 s; after 3
  attempts the job fails and keeps its checkpoint, so **Retry** continues where
  it stopped. A worker that dies (lease expired) is replaced by the next one,
  which counts as an attempt.
- **Idempotency**: starting twice with the same key returns the same job; the
  result is saved with the key `job:<id>`, so a repeated save updates the same
  crawl. At most 3 unfinished background crawls per workspace.
- When the crawl is done, it is analysed exactly like a browser crawl (one
  shared function, `summariseCrawl`), including the duplicate-content
  analysis, scored, saved to the project's history, and its full data is kept
  (`artifacts`, gzip) so **Open the report** shows the complete crawl report.
  Deleting the crawl or the project deletes it too.

## Where the worker runs

### On Vercel (default, `BACKGROUND_WORKER` unset)

Work runs after responses (`after()` from `next/server`), in slices that fit
the function limit (`maxDuration` 60 s):

1. Starting a crawl runs the first slice.
2. With `APP_URL` and `WORKER_SECRET` set, a slice that did not finish calls
   `POST /api/jobs/run` with the secret, which runs the next slice in a new
   invocation. The crawl finishes with the browser closed.
3. A browser watching the job also gives it time (fallback when the chain is
   interrupted).

Set in the Vercel project: `WORKER_SECRET` (`openssl rand -hex 32`) and
`APP_URL`. On plans with longer functions, `WORKER_SLICE_SECONDS` can stay at
45: each invocation runs as many slices as fit in its budget.

### Separate worker process (`BACKGROUND_WORKER=external`)

For large or many crawls, run one or more drivers anywhere with network access
to the app:

```bash
APP_URL=https://tools.example WORKER_SECRET=… node scripts/worker.mjs
```

Each call to `/api/jobs/run?wait=1` runs one slice and returns its outcome;
the driver waits `WORKER_IDLE_SECONDS` (default 10) when there is nothing to
do. Several drivers can run in parallel: leases keep them apart. On a
self-hosted Node server (`next start`) set `WORKER_SLICE_SECONDS` higher (for
example 240) to checkpoint less often.

## Variables

| Variable | Default | |
|---|---|---|
| `WORKER_SECRET` | – | 32+ characters; protects `/api/jobs/run` |
| `APP_URL` | – | needed for chaining slices on Vercel |
| `BACKGROUND_WORKER` | `inline` | `external` = only worker processes run crawls |
| `WORKER_SLICE_SECONDS` | `45` | length of one slice (10–800) |
| `BACKGROUND_MAX_URLS` | `2000` | per background crawl (at most 2000) |
| `WORKER_IDLE_SECONDS` | `10` | `scripts/worker.mjs` only |

## Not supported in background crawls

Credentials for protected sites and custom extraction rules (CSS, XPath, regex,
JavaScript) stay browser-only: credentials are never stored, and extraction
code must not run in the shared worker.
