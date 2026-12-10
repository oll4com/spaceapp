-- Nous Cloud (operator 8/12): an account key's Auto ends on the daily-ranked free pools (space-pool.ts); keys on the exact default get their
-- slugs, keys an admin changed stay as set.
UPDATE space_gateway_api_keys
SET allowed_providers = ARRAY['claude', 'antigravity', 'codex', 'adaption', 'zai', 'nvidia', 'ovh', 'gemini', 'groq']::text[]
WHERE name LIKE 'Nous Cloud %' AND allowed_providers = ARRAY['claude', 'antigravity', 'codex']::text[];
