-- Plan clipboard:coWUp-NOwDb6 step 9: Discord and Telegram join the Dot channel providers (both now, so step 9β needs no migration).
ALTER TABLE channel_identities DROP CONSTRAINT IF EXISTS channel_identities_provider_check,
  ADD CONSTRAINT channel_identities_provider_check CHECK (provider IN ('SLACK','TEAMS','WHATSAPP','DISCORD','TELEGRAM'));
ALTER TABLE channel_threads DROP CONSTRAINT IF EXISTS channel_threads_provider_check,
  ADD CONSTRAINT channel_threads_provider_check CHECK (provider IN ('SLACK','TEAMS','WHATSAPP','DISCORD','TELEGRAM'));
ALTER TABLE channel_events DROP CONSTRAINT IF EXISTS channel_events_provider_check,
  ADD CONSTRAINT channel_events_provider_check CHECK (provider IN ('SLACK','TEAMS','WHATSAPP','DISCORD','TELEGRAM'));
-- Each user's own bot (Nous decision 4, engproj:orC3ijy8EjqZ): its token sealed with ConnectorCrypto, never in files or logs.
-- Class A: a bot goes only when its owner disconnects it.
CREATE TABLE IF NOT EXISTS channel_bots (
  bot_id text PRIMARY KEY CHECK (bot_id ~ '^channel_bot:[a-f0-9]{32}$'),
  owner_user_id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('DISCORD','TELEGRAM')),
  external_bot_id text NOT NULL CHECK (char_length(external_bot_id) BETWEEN 1 AND 200),
  username text CHECK (username IS NULL OR char_length(username) <= 200),
  sealed_token text NOT NULL CHECK (char_length(sealed_token) BETWEEN 1 AND 4000),
  sender_mode text NOT NULL DEFAULT 'OWNER' CHECK (sender_mode IN ('OWNER','LINKED')),
  polling_offset bigint NOT NULL DEFAULT 0,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  UNIQUE (owner_user_id, provider),
  UNIQUE (provider, external_bot_id)
);
ALTER TABLE channel_bots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON channel_bots;
CREATE POLICY tenant_isolation ON channel_bots USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
