-- Operator 19/12: a pane another copilot opens is red, not Nous's blue. The open Engineer Copilot workers turn red (blue only came from the
-- 19/12 dev build that colored Nous projects' workers), and their first title line (the kickoff) shows the Engineer Copilot's icon, not Nous's.
UPDATE panes SET category_color = 'red', updated_at = now()
WHERE is_closed = false
  AND engineer_copilot_metadata->>'role' = 'WORKER'
  AND (category_color IS NULL OR category_color = 'blue');
UPDATE panes
SET task_metadata = jsonb_set(task_metadata, '{topics,0}', ((task_metadata->'topics'->0) - 'fromNous') || '{"fromCopilot": "ENGINEER_COPILOT"}'::jsonb),
    updated_at = now()
WHERE is_closed = false
  AND engineer_copilot_metadata->>'role' = 'WORKER'
  AND jsonb_typeof(task_metadata->'topics') = 'array'
  AND jsonb_array_length(task_metadata->'topics') > 0;
