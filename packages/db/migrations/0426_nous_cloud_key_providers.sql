-- REV1128-014: Nous Cloud keys made before the Claude -> Gemini turn order (14563fdf1a) list only the old default codex, so both new steps
-- are refused (provider_not_allowed). Keys still on that exact old default move once to the new default; any other admin choice stays.
UPDATE space_gateway_api_keys
SET allowed_providers = ARRAY['claude', 'antigravity', 'codex']
WHERE name LIKE 'Nous Cloud %' AND allowed_providers = ARRAY['codex'];
