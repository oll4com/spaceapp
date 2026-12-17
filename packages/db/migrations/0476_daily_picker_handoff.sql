-- The installed ranking timer now owns this sweep. Leave the task, its history and any user-edited schedule alone.
UPDATE task_items SET recurrence = NULL, time_zone = NULL, next_run_at = NULL
WHERE source = 'AGENT' AND status = 'OPEN' AND title = 'Refresh Azure Codex models and reasoning levels'
  AND md5(objective) = '87ec94244cfdaa6ac6b37d209d0320d8'
  AND recurrence = '{"days":[1],"kind":"WEEKLY","time":"06:00"}'::jsonb;
