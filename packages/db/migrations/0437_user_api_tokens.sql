-- Personal API tokens (plan clipboard:DoAIw4vesYt7 step 2, operator decision 71936): an MCP client or script acts for its owner on a
-- few routes. Only the sha256 of the token is kept; scopes are read and the opt-in send_prompt. Class A (only an explicit revoke deletes).
CREATE TABLE IF NOT EXISTS user_api_tokens (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL CHECK ('read' = ANY(scopes) AND scopes <@ ARRAY['read', 'send_prompt']::text[]),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local')
);
CREATE INDEX IF NOT EXISTS user_api_tokens_user_idx ON user_api_tokens (user_id);
ALTER TABLE user_api_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_api_tokens;
CREATE POLICY tenant_isolation ON user_api_tokens USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
