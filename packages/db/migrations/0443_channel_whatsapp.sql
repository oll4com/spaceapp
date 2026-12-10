-- Plan ProxdWUf5jYV step 4β: WhatsApp joins Slack and Teams as a Dot channel provider.
ALTER TABLE channel_identities DROP CONSTRAINT IF EXISTS channel_identities_provider_check,
  ADD CONSTRAINT channel_identities_provider_check CHECK (provider IN ('SLACK','TEAMS','WHATSAPP'));
ALTER TABLE channel_threads DROP CONSTRAINT IF EXISTS channel_threads_provider_check,
  ADD CONSTRAINT channel_threads_provider_check CHECK (provider IN ('SLACK','TEAMS','WHATSAPP'));
ALTER TABLE channel_events DROP CONSTRAINT IF EXISTS channel_events_provider_check,
  ADD CONSTRAINT channel_events_provider_check CHECK (provider IN ('SLACK','TEAMS','WHATSAPP'));
