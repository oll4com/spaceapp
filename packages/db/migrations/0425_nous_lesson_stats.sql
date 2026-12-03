-- Nous RSI (plan clipboard:CCIzkVBIbPpG step 5): how often each lesson was recalled into a turn and when last, so the daily review
-- can name the lessons nothing ever recalls. Durable record (class A): counts stay when the API restarts; a deleted lesson's row is small.
CREATE TABLE IF NOT EXISTS nous_lesson_stats (
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  shown integer NOT NULL DEFAULT 0,
  last_shown_at timestamptz NOT NULL,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, key)
);
ALTER TABLE nous_lesson_stats ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_lesson_stats;
CREATE POLICY tenant_isolation ON nous_lesson_stats USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
