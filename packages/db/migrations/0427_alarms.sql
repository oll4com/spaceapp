-- Alarms that ring on the operator's phone (operator 29/11 12:29 BKK, plan clipboard:oqnxOPjB5ppG). Class A: only an explicit delete removes one.
CREATE TABLE IF NOT EXISTS alarms (
  id text PRIMARY KEY,
  owner_user_id text NOT NULL,
  label text NOT NULL DEFAULT '',
  clock text NOT NULL,
  days integer[] NOT NULL DEFAULT '{}',
  on_date date,
  time_zone text NOT NULL,
  sound text NOT NULL DEFAULT 'alarm',
  snooze_minutes integer NOT NULL DEFAULT 10,
  enabled boolean NOT NULL DEFAULT true,
  next_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local')
);
CREATE INDEX IF NOT EXISTS alarms_owner ON alarms (owner_user_id);
-- The ring tick reads the due ones.
CREATE INDEX IF NOT EXISTS alarms_next_at ON alarms (next_at) WHERE next_at IS NOT NULL;
ALTER TABLE alarms ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON alarms;
CREATE POLICY tenant_isolation ON alarms USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
