-- 0004: off-page data. Backlink snapshots record who fetched them, with which
-- connection, what the provider charged and which tool metric the source
-- column holds; keyword checks keep the organic results they saw (top 100),
-- so competitor positions can be read for competitors added later.
ALTER TABLE backlink_snapshots ADD COLUMN IF NOT EXISTS label text;
ALTER TABLE backlink_snapshots ADD COLUMN IF NOT EXISTS connection_id uuid REFERENCES integration_connections(id) ON DELETE SET NULL;
ALTER TABLE backlink_snapshots ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE backlink_snapshots ADD COLUMN IF NOT EXISTS cost real;
ALTER TABLE backlink_snapshots ADD COLUMN IF NOT EXISTS metric_name text;
CREATE INDEX IF NOT EXISTS backlink_snapshots_project_idx ON backlink_snapshots (project_id, fetched_at DESC);

ALTER TABLE keyword_rankings ADD COLUMN IF NOT EXISTS cost real;
ALTER TABLE keyword_rankings ADD COLUMN IF NOT EXISTS error text;
ALTER TABLE keyword_rankings ADD COLUMN IF NOT EXISTS results jsonb;
ALTER TABLE keyword_rankings ADD COLUMN IF NOT EXISTS checked_by uuid REFERENCES users(id) ON DELETE SET NULL;
