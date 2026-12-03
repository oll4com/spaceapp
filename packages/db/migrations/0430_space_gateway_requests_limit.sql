-- Nous Cloud admin Phase 2 (decision 0e903381): a key may cap its number of requests per window, and a new
-- Nous Cloud account key starts with the limits kept here (default US$5 a day, as before) instead of a constant.
ALTER TABLE space_gateway_api_key_limits DROP CONSTRAINT IF EXISTS space_gateway_api_key_limits_limit_type_check;
ALTER TABLE space_gateway_api_key_limits ADD CONSTRAINT space_gateway_api_key_limits_limit_type_check
  CHECK (limit_type IN ('TOTAL_TOKENS','INPUT_TOKENS','OUTPUT_TOKENS','COST_USD','REQUESTS'));
ALTER TABLE space_gateway_settings
  ADD COLUMN IF NOT EXISTS nous_cloud_new_key_limits jsonb NOT NULL
    DEFAULT '[{"limitType":"COST_USD","limitWindow":"DAILY","maxValue":5000000,"modelFilter":null}]'::jsonb;
