-- The Design pane's Whiteboard and Page builder kept in Space (plan clipboard:eomyn4R-tqpn, stage 9): one document per pane and
-- kind, the browser's copy stays as a local backup. A durable record: it goes only by an explicit delete.
CREATE TABLE IF NOT EXISTS design_documents (
  id text PRIMARY KEY CHECK (id ~ '^ddoc:[A-Za-z0-9_-]{6,80}$'),
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pane_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('WHITEBOARD','PAGE')),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  UNIQUE (pane_id, kind)
);
ALTER TABLE design_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON design_documents;
CREATE POLICY tenant_isolation ON design_documents USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
