-- 0001_platform: accounts, workspaces, projects, crawl history, scores,
-- issue states, integrations, search data, backlinks, keywords, exports,
-- notifications and background jobs. PostgreSQL 14+ (Neon, Supabase, RDS).
-- No extension is required: gen_random_uuid() is built in since PostgreSQL 13.

-- ------------------------------------------------------------ accounts

CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL,
  name            text,
  google_sub      text UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_login_at   timestamptz,
  deleted_at      timestamptz
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

-- Only the SHA-256 of a session token is stored.
CREATE TABLE sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      bytea NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at      timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE workspaces (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);

CREATE TABLE workspace_members (
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_idx ON workspace_members (user_id);

-- ------------------------------------------------------------ projects

CREATE TABLE projects (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  domain          text NOT NULL CHECK (length(domain) BETWEEN 1 AND 253),
  start_url       text NOT NULL,
  profile         text NOT NULL DEFAULT 'general' CHECK (profile IN ('general', 'wordpress', 'ecommerce', 'legal', 'professional-services', 'healthcare', 'travel', 'publisher', 'local-business', 'b2b', 'multilingual')),
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz
);
CREATE INDEX projects_workspace_idx ON projects (workspace_id);

CREATE TABLE project_settings (
  project_id      uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  crawl_settings  jsonb NOT NULL DEFAULT '{}'::jsonb,
  scoring_config  jsonb,
  priority_pages  text[] NOT NULL DEFAULT '{}',
  branded_terms   text[] NOT NULL DEFAULT '{}',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE competitors (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  domain          text NOT NULL,
  label           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, domain)
);

-- ------------------------------------------------------------ crawls

CREATE TABLE crawl_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  label               text,
  state               text NOT NULL CHECK (state IN ('queued', 'running', 'paused', 'complete', 'interrupted', 'truncated', 'partially-failed', 'cancelled', 'failed')),
  crawler_version     text NOT NULL,
  scoring_version     text,
  weights_version     text,
  configuration_hash  text NOT NULL,
  crawl_scope         text NOT NULL,
  coverage            jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary             jsonb NOT NULL DEFAULT '{}'::jsonb,
  artifact_key        text,
  idempotency_key     text,
  started_at          timestamptz,
  completed_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, idempotency_key)
);
CREATE INDEX crawl_runs_project_idx ON crawl_runs (project_id, created_at DESC);

CREATE TABLE crawl_urls (
  crawl_id        uuid NOT NULL REFERENCES crawl_runs(id) ON DELETE CASCADE,
  url_hash        bytea NOT NULL,
  url             text NOT NULL,
  status          integer NOT NULL DEFAULT 0,
  observed        boolean NOT NULL,
  not_observed_reason text CHECK (not_observed_reason IN ('blocked', 'failed', 'not-fetched', 'skipped', 'out-of-scope')),
  final_url       text,
  redirect_hops   integer,
  indexable       boolean,
  indexability_reason text,
  canonical       text,
  meta_robots     text,
  x_robots_tag    text,
  in_sitemap      boolean,
  title           text,
  description     text,
  h1              text,
  content_hash    text,
  word_count      integer,
  hreflang        jsonb,
  schema_types    text[],
  inlinks         integer,
  outlinks        integer,
  link_score      real,
  depth           integer,
  orphan          boolean,
  soft404         text,
  response_ms     integer,
  data            jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (crawl_id, url_hash)
);

CREATE TABLE crawl_links (
  crawl_id        uuid NOT NULL REFERENCES crawl_runs(id) ON DELETE CASCADE,
  from_hash       bytea NOT NULL,
  to_url          text NOT NULL,
  anchor          text NOT NULL DEFAULT '',
  rel             text NOT NULL DEFAULT '',
  follow          boolean NOT NULL DEFAULT true,
  internal        boolean NOT NULL
);
CREATE INDEX crawl_links_crawl_idx ON crawl_links (crawl_id, from_hash);

CREATE TABLE crawl_findings (
  crawl_id        uuid NOT NULL REFERENCES crawl_runs(id) ON DELETE CASCADE,
  issue_id        text NOT NULL,
  severity        text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'advice')),
  category        text,
  check_id        text,
  title           text NOT NULL,
  affected_count  integer NOT NULL DEFAULT 0,
  site_wide       boolean NOT NULL DEFAULT false,
  evidence        jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (crawl_id, issue_id)
);

CREATE TABLE finding_occurrences (
  crawl_id        uuid NOT NULL,
  issue_id        text NOT NULL,
  url_hash        bytea NOT NULL,
  url             text NOT NULL,
  PRIMARY KEY (crawl_id, issue_id, url_hash),
  FOREIGN KEY (crawl_id, issue_id) REFERENCES crawl_findings(crawl_id, issue_id) ON DELETE CASCADE
);

CREATE TABLE crawl_scores (
  crawl_id              uuid PRIMARY KEY REFERENCES crawl_runs(id) ON DELETE CASCADE,
  overall_score         integer CHECK (overall_score BETWEEN 0 AND 100),
  scoring_version       text NOT NULL,
  weights_version       text NOT NULL,
  provisional           boolean NOT NULL,
  category_scores       jsonb NOT NULL,
  verification_coverage jsonb NOT NULL,
  eligible_page_counts  jsonb NOT NULL,
  affected_page_counts  jsonb NOT NULL,
  score_deductions      jsonb NOT NULL,
  critical_caps         jsonb NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now()
);

-- Issue decisions per project (accepted exceptions, notes). Computed states
-- (new, resolved …) come from comparing crawl_findings and are not stored.
CREATE TABLE issue_states (
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id        text NOT NULL,
  url_hash        bytea NOT NULL DEFAULT '\x'::bytea,
  url             text,
  state           text NOT NULL CHECK (state IN ('accepted_exception', 'open')),
  note            text,
  decided_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, issue_id, url_hash)
);

-- ------------------------------------------------------------ integrations

-- Tokens and keys are AES-256-GCM ciphertexts (key id in key_id); never plain text.
CREATE TABLE integration_connections (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id             uuid REFERENCES users(id) ON DELETE SET NULL,
  provider            text NOT NULL CHECK (provider IN ('google-search-console', 'google-analytics', 'bing-webmaster', 'dataforseo', 'serpapi', 'ahrefs', 'semrush', 'majestic')),
  auth_kind           text NOT NULL CHECK (auth_kind IN ('oauth', 'api-key', 'service-account')),
  account_label       text,
  scopes              text[] NOT NULL DEFAULT '{}',
  secret_ciphertext   bytea,
  access_ciphertext   bytea,
  access_expires_at   timestamptz,
  key_id              text,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs-reauth', 'revoked')),
  last_error          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  revoked_at          timestamptz
);
CREATE INDEX integration_connections_ws_idx ON integration_connections (workspace_id, provider);

CREATE TABLE integration_properties (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id       uuid NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
  project_id          uuid REFERENCES projects(id) ON DELETE CASCADE,
  property            text NOT NULL,
  property_kind       text,
  permission_level    text,
  verified_at         timestamptz,
  UNIQUE (connection_id, property, project_id)
);

CREATE TABLE index_inspections (
  id                  bigserial PRIMARY KEY,
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  connection_id       uuid REFERENCES integration_connections(id) ON DELETE SET NULL,
  source              text NOT NULL CHECK (source IN ('google-search-console', 'bing-webmaster-tools')),
  property            text NOT NULL,
  url                 text NOT NULL,
  verdict             text NOT NULL CHECK (verdict IN ('indexed', 'not-indexed', 'unknown')),
  raw_verdict         text,
  coverage_state      text,
  indexing_state      text,
  robots_txt_state    text,
  page_fetch_state    text,
  google_canonical    text,
  user_canonical      text,
  crawled_as          text,
  last_crawl          timestamptz,
  sitemaps            jsonb,
  referring_urls      jsonb,
  link                text,
  inspected_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX index_inspections_url_idx ON index_inspections (project_id, url, inspected_at DESC);

CREATE TABLE search_performance_daily (
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source              text NOT NULL CHECK (source IN ('google-search-console', 'bing-webmaster-tools')),
  property            text NOT NULL,
  day                 date NOT NULL,
  query               text NOT NULL DEFAULT '',
  page                text NOT NULL DEFAULT '',
  country             text NOT NULL DEFAULT '',
  device              text NOT NULL DEFAULT '',
  search_type         text NOT NULL DEFAULT 'web',
  clicks              integer NOT NULL,
  impressions         integer NOT NULL,
  position            real,
  imported_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, source, property, day, search_type, query, page, country, device)
);

CREATE TABLE analytics_daily (
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  property            text NOT NULL,
  day                 date NOT NULL,
  page_path           text NOT NULL DEFAULT '',
  channel             text NOT NULL DEFAULT '',
  sessions            integer,
  engaged_sessions    integer,
  key_events          real,
  revenue             numeric,
  imported_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, property, day, page_path, channel)
);

-- ------------------------------------------------------------ off-page

CREATE TABLE backlink_snapshots (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source              text NOT NULL,
  origin              text NOT NULL CHECK (origin IN ('api', 'csv')),
  totals              jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE backlinks (
  snapshot_id         uuid NOT NULL REFERENCES backlink_snapshots(id) ON DELETE CASCADE,
  source_url          text NOT NULL,
  target_url          text NOT NULL,
  anchor              text NOT NULL DEFAULT '',
  rel                 text NOT NULL DEFAULT '',
  link_type           text,
  first_seen          date,
  last_seen           date,
  lost                boolean,
  source_metric       real,
  data                jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX backlinks_snapshot_idx ON backlinks (snapshot_id);

CREATE TABLE tracked_keywords (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keyword             text NOT NULL,
  country             text NOT NULL DEFAULT '',
  language            text NOT NULL DEFAULT '',
  location            text NOT NULL DEFAULT '',
  device              text NOT NULL DEFAULT 'desktop' CHECK (device IN ('desktop', 'mobile')),
  branded             boolean NOT NULL DEFAULT false,
  target_url          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, keyword, country, language, location, device)
);

CREATE TABLE keyword_rankings (
  id                  bigserial PRIMARY KEY,
  tracked_keyword_id  uuid NOT NULL REFERENCES tracked_keywords(id) ON DELETE CASCADE,
  provider            text NOT NULL,
  checked_at          timestamptz NOT NULL DEFAULT now(),
  position            integer,
  url                 text,
  serp_features       jsonb,
  competitors         jsonb
);
CREATE INDEX keyword_rankings_kw_idx ON keyword_rankings (tracked_keyword_id, checked_at DESC);

-- ------------------------------------------------------------ outputs and jobs

CREATE TABLE report_exports (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  crawl_id            uuid REFERENCES crawl_runs(id) ON DELETE SET NULL,
  kind                text NOT NULL,
  format              text NOT NULL CHECK (format IN ('pdf', 'html', 'csv', 'json')),
  filename            text NOT NULL,
  artifact_key        text,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id        uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  kind                text NOT NULL,
  payload             jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

-- Manually started work only (no schedules). Leases make a job owned by one worker at a time.
CREATE TABLE background_jobs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id          uuid REFERENCES projects(id) ON DELETE CASCADE,
  kind                text NOT NULL,
  state               text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'paused', 'cancelled', 'failed', 'succeeded')),
  payload             jsonb NOT NULL DEFAULT '{}'::jsonb,
  checkpoint          jsonb,
  progress            jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts            integer NOT NULL DEFAULT 0,
  max_attempts        integer NOT NULL DEFAULT 3,
  locked_by           text,
  lease_until         timestamptz,
  idempotency_key     text NOT NULL,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  error               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  started_at          timestamptz,
  finished_at         timestamptz,
  UNIQUE (workspace_id, idempotency_key)
);
CREATE INDEX background_jobs_ready_idx ON background_jobs (state, lease_until) WHERE state IN ('queued', 'running');

-- Fallback store for large artifacts when no object storage is configured.
CREATE TABLE artifacts (
  key                 text PRIMARY KEY,
  workspace_id        uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  content_type        text NOT NULL,
  body                bytea NOT NULL,
  size                integer NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz
);
