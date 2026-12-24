-- Plan clipboard:gEZg3fshzVAj step 8: the MCP servers a user added once for every CLI (apps/api/src/user-mcp-servers.ts).
-- Class A: a row goes only when its owner removes the server. The key is sealed with the connector key and never leaves the API.
CREATE TABLE IF NOT EXISTS user_mcp_servers (
  owner_user_id text NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  url text NOT NULL,
  key_sealed text,
  created_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, name)
);
ALTER TABLE user_mcp_servers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_mcp_servers;
CREATE POLICY tenant_isolation ON user_mcp_servers USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
