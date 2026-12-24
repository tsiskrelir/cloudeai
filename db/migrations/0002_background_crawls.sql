-- 0002: background crawls started by a user (never on a schedule).
-- control:         a pause or cancel asked for while a worker holds the job
-- run_after:       earliest start of the next slice (retry back-off)
-- checkpoint_blob: gzip of the crawl engine snapshot (no credentials)
-- result_id:       the saved crawl once the job has succeeded
ALTER TABLE background_jobs
  ADD COLUMN control text CHECK (control IN ('pause', 'cancel')),
  ADD COLUMN run_after timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN heartbeat_at timestamptz,
  ADD COLUMN checkpoint_blob bytea,
  ADD COLUMN result_id uuid REFERENCES crawl_runs(id) ON DELETE SET NULL;

DROP INDEX IF EXISTS background_jobs_ready_idx;
CREATE INDEX background_jobs_ready_idx ON background_jobs (run_after, created_at) WHERE state IN ('queued', 'running');
CREATE INDEX background_jobs_project_idx ON background_jobs (project_id, created_at DESC);
