-- Nous Cloud admin Phase 4 (decision 0e903381): the boxes' central policy (Gateway step order per turn kind, models a box may name),
-- set in the nouscloud.example admin; '{}' keeps every box on its built-in order and the key's own lists.
ALTER TABLE space_gateway_settings ADD COLUMN IF NOT EXISTS nous_cloud_policy jsonb NOT NULL DEFAULT '{}'::jsonb;
