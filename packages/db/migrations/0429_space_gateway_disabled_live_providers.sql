-- Live voice providers turned off in Space Gateway › Settings (operator 2026-12-01): the Live pane shows them disabled and
-- the API refuses their sessions; their keys and settings stay. Empty: every provider Space has keys for is on.
ALTER TABLE space_gateway_settings
  ADD COLUMN IF NOT EXISTS disabled_live_providers text[] NOT NULL DEFAULT '{}';
