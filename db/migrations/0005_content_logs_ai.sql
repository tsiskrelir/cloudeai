-- 0005: content intelligence, server logs and AI search visibility.

-- Search Console clicks and impressions per query and page, summed over the
-- imported range (the daily tables hold date x page and date x query only).
-- Used for query-based cannibalisation and content gaps.
CREATE TABLE IF NOT EXISTS search_query_pages (
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source              text NOT NULL,
  property            text NOT NULL,
  start_date          date NOT NULL,
  end_date            date NOT NULL,
  query               text NOT NULL,
  page                text NOT NULL,
  clicks              integer NOT NULL,
  impressions         integer NOT NULL,
  position            real,
  imported_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, source, query, page)
);
CREATE INDEX IF NOT EXISTS search_query_pages_page_idx ON search_query_pages (project_id, page);

-- Server logs. The raw file never reaches the server: the browser parses it
-- and sends daily aggregates per crawler, verification result, path and
-- status. No IP address, user agent string or query value is stored.
CREATE TABLE IF NOT EXISTS log_uploads (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  file_name           text NOT NULL,
  format              text NOT NULL,
  lines               integer NOT NULL,
  parsed              integer NOT NULL,
  skipped             integer NOT NULL,
  first_at            timestamptz,
  last_at             timestamptz,
  summary             jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS log_uploads_project_idx ON log_uploads (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS log_uploads_expiry_idx ON log_uploads (expires_at);

CREATE TABLE IF NOT EXISTS log_hits (
  upload_id           uuid NOT NULL REFERENCES log_uploads(id) ON DELETE CASCADE,
  day                 date NOT NULL,
  bot                 text NOT NULL,
  verified            text NOT NULL CHECK (verified IN ('verified', 'failed', 'unverified')),
  path                text NOT NULL,
  status              integer NOT NULL,
  hits                integer NOT NULL,
  bytes               bigint NOT NULL DEFAULT 0,
  ms_total            bigint NOT NULL DEFAULT 0,
  ms_count            integer NOT NULL DEFAULT 0,
  PRIMARY KEY (upload_id, day, bot, verified, path, status)
);

-- AI search visibility: prompts to monitor, and one row per observation
-- (from an authorised API or entered by hand), each with its method and
-- limitations.
CREATE TABLE IF NOT EXISTS ai_prompts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  prompt              text NOT NULL,
  language            text NOT NULL DEFAULT '',
  location            text NOT NULL DEFAULT '',
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, prompt, language, location)
);

CREATE TABLE IF NOT EXISTS ai_observations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  prompt_id           uuid NOT NULL REFERENCES ai_prompts(id) ON DELETE CASCADE,
  provider            text NOT NULL,
  search_surface      text NOT NULL,
  method              text NOT NULL CHECK (method IN ('api', 'manual')),
  language            text NOT NULL DEFAULT '',
  location            text NOT NULL DEFAULT '',
  observed_at         timestamptz NOT NULL,
  answer_present      boolean,
  website_mentioned   boolean,
  citation_present    boolean,
  cited_urls          text[] NOT NULL DEFAULT '{}',
  competitor_mentions jsonb NOT NULL DEFAULT '[]'::jsonb,
  response_evidence   text,
  limitations         text NOT NULL,
  cost                real,
  error               text,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_observations_prompt_idx ON ai_observations (prompt_id, observed_at DESC);
