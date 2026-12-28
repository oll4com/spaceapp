-- Migrate the operator's existing exclusions once. An explicitly cleared list stays empty.
ALTER TABLE space_gateway_settings ADD COLUMN IF NOT EXISTS disabled_models text[];
INSERT INTO space_gateway_settings (settings_id, disabled_models)
VALUES (1, ARRAY['gpt-4o','gpt-4.1','gpt-4.1-mini','gpt-4.1-nano'])
ON CONFLICT (settings_id) DO UPDATE SET disabled_models = EXCLUDED.disabled_models
WHERE space_gateway_settings.disabled_models IS NULL;
ALTER TABLE space_gateway_settings ALTER COLUMN disabled_models SET DEFAULT '{}', ALTER COLUMN disabled_models SET NOT NULL;
