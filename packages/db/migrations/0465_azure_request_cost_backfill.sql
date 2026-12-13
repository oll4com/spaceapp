-- Step log 12/12: Azure OpenAI requests were logged with no cost, so its $200 credit stop counted $0 against about $195 spent (operator 12/12:
-- keep $200 and stop now). Price the past once at OpenAI's standard list price from pricing-snapshot.json (Azure bills the same; a "-eu" Data Zone
-- deployment 10% more); a model with no price stays unpriced. Later requests are priced as they are logged (key-pools.ts azureCostUsd).
-- shortcut: daily rows hold no per-request size, so the long-context rate (over 272K input) is not applied; the retained logs had no such Azure request.
CREATE TEMP TABLE azure_list_price(model text PRIMARY KEY, input double precision, cached double precision, output double precision) ON COMMIT DROP;
INSERT INTO azure_list_price VALUES
  ('gpt-6.2-sol', 2, 0.1, 10),
  ('gpt-6.2-astra', 8, 0.4, 40),
  ('gpt-6-astra', 10, 1, 50),
  ('gpt-5-mini', 0.25, 0.025, 2),
  ('gpt-6.1-sol', 2, 0.1, 10),
  ('gpt-5-nano', 0.05, 0.005, 0.4),
  ('gpt-4.1-nano', 0.1, 0.025, 0.4),
  ('gpt-4o', 2.5, 1.25, 10),
  ('gpt-6-luna', 0.1, 0.01, 0.5),
  ('gpt-5.4-mini', 0.75, 0.075, 4.5),
  ('gpt-4.1-mini', 0.4, 0.1, 1.6),
  ('gpt-4.1', 2, 0.5, 8),
  ('gpt-5.4-nano', 0.2, 0.02, 1.25),
  ('gpt-5.6-sol', 4, 0.4, 20),
  ('gpt-5.4-pro', 30, 30, 180),
  ('gpt-6-sol', 2, 0.2, 10),
  ('gpt-5.6-terra', 2, 0.2, 12),
  ('gpt-5.3-codex', 1.75, 0.175, 14),
  ('gpt-5.1', 1.25, 0.125, 10),
  ('gpt-5.2', 1.75, 0.175, 14),
  ('gpt-5.4', 2.5, 0.25, 15),
  ('gpt-5', 1.25, 0.125, 10),
  ('gpt-5.6-luna', 0.2, 0.02, 1.2),
  ('gpt-5.5', 5, 0.5, 30);

UPDATE space_gateway_usage_daily d
SET cost_usd = ((d.input_tokens - LEAST(d.cached_input_tokens, d.input_tokens)) * p.input + LEAST(d.cached_input_tokens, d.input_tokens) * p.cached
  + d.output_tokens * p.output) / 1e6 * (CASE WHEN d.model LIKE '%-eu' THEN 1.1 ELSE 1 END)
FROM azure_list_price p
WHERE d.provider = 'AZURE_OPENAI' AND d.cost_usd = 0 AND p.model = regexp_replace(d.model, '-eu$', '');

UPDATE space_gateway_request_logs r
SET cost_usd = ((COALESCE(r.input_tokens, 0) - LEAST(COALESCE(r.cached_input_tokens, 0), COALESCE(r.input_tokens, 0))) * p.input
  + LEAST(COALESCE(r.cached_input_tokens, 0), COALESCE(r.input_tokens, 0)) * p.cached + COALESCE(r.output_tokens, 0) * p.output) / 1e6
  * (CASE WHEN r.model LIKE '%-eu' THEN 1.1 ELSE 1 END)
FROM azure_list_price p
WHERE r.provider = 'AZURE_OPENAI' AND r.cost_usd IS NULL AND r.input_tokens IS NOT NULL AND r.output_tokens IS NOT NULL
  AND p.model = regexp_replace(r.model, '-eu$', '');
