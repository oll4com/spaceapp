-- Plan clipboard:coWUp-NOwDb6 step 5α: which pane, custom agent or room may use a third-party MCP app (a registry server marked "app").
-- Class A: a grant goes only when the operator revokes it. The dispatcher reads a pane's grants through its bridge token (apps/api/src/mcp-app-grants.ts).
CREATE TABLE IF NOT EXISTS mcp_app_grants (
  owner_user_id text NOT NULL,
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 80),
  subject_kind text NOT NULL CHECK (subject_kind IN ('PANE', 'CUSTOM_AGENT', 'ROOM')),
  subject_id text NOT NULL CHECK (char_length(subject_id) BETWEEN 1 AND 160),
  granted_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, app_id, subject_kind, subject_id)
);
CREATE INDEX IF NOT EXISTS mcp_app_grants_subject ON mcp_app_grants (owner_user_id, subject_kind, subject_id);
ALTER TABLE mcp_app_grants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mcp_app_grants;
CREATE POLICY tenant_isolation ON mcp_app_grants USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
