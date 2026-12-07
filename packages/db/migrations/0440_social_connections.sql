-- Nous Cloud Connections (plan clipboard:pYBMqb_11b-v): social accounts a box connects; tokens arrive sealed by the API.
-- Disconnecting deletes the row; nothing else removes it (durable record).
CREATE TABLE IF NOT EXISTS social_connections (
  connection_id text PRIMARY KEY CHECK (connection_id ~ '^social:[a-f0-9]{32}$'),
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network text NOT NULL CHECK (network IN ('X','LINKEDIN','META','THREADS','YOUTUBE','TIKTOK','REDDIT','BLUESKY','MASTODON')),
  external_id text NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 300),
  handle text NOT NULL CHECK (char_length(handle) BETWEEN 1 AND 300),
  instance text CHECK (instance IS NULL OR char_length(instance) <= 253),
  scopes text[] NOT NULL DEFAULT '{}',
  refresh_secret_encrypted text CHECK (refresh_secret_encrypted IS NULL OR char_length(refresh_secret_encrypted) <= 8000),
  access_token_encrypted text NOT NULL CHECK (char_length(access_token_encrypted) BETWEEN 20 AND 16000),
  access_expires_at timestamptz,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_user_id, network, external_id)
);
CREATE INDEX IF NOT EXISTS social_connections_owner_idx ON social_connections(owner_user_id, network);
ALTER TABLE social_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON social_connections;
CREATE POLICY tenant_isolation ON social_connections USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
