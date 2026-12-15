-- Pane Watch (operator 15/12, plan clipboard:JDehxybeEgwv): what Space last saw of each pane, part by part, so Nous checks only a pane
-- that changed since its last check (nous_pane_checks.checked_at). Each change is also an audit event pane.watch.change.
CREATE TABLE IF NOT EXISTS nous_pane_watch (
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pane_id text NOT NULL,
  room_id text NOT NULL,
  parts jsonb NOT NULL CHECK (jsonb_typeof(parts) = 'object'),
  version integer NOT NULL CHECK (version >= 1),
  changed_at timestamptz NOT NULL,
  changed text[] NOT NULL DEFAULT '{}',
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, pane_id)
);
ALTER TABLE nous_pane_watch ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_pane_watch;
CREATE POLICY tenant_isolation ON nous_pane_watch USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
