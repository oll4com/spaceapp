-- The Design quality gate (plan clipboard:eomyn4R-tqpn, stage 1): a template render keeps its measures (contrast, text size,
-- overflow, safe area, pass and reasons); agent deliveries of a failing asset are refused. Images without a template text layer stay NULL.
ALTER TABLE design_assets ADD COLUMN IF NOT EXISTS checks jsonb CHECK (checks IS NULL OR jsonb_typeof(checks) = 'object');
