-- 0003: Search Console CSV imports are kept apart from API data (they hold
-- totals for a period, not daily values), and lookups by page are indexed.
ALTER TABLE search_performance_daily DROP CONSTRAINT IF EXISTS search_performance_daily_source_check;
ALTER TABLE search_performance_daily ADD CONSTRAINT search_performance_daily_source_check
  CHECK (source IN ('google-search-console', 'google-search-console-csv', 'bing-webmaster-tools'));
CREATE INDEX IF NOT EXISTS search_performance_page_idx ON search_performance_daily (project_id, source, page) WHERE page <> '';
CREATE INDEX IF NOT EXISTS analytics_daily_page_idx ON analytics_daily (project_id, page_path) WHERE page_path <> '';
