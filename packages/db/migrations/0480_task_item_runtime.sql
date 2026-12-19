-- Operator 18/12 (task:H4t9RntzLrq7 run 3481, "only Codex" typed into a Claude pane): runtime_id binds a task to one CLI (cli:codex); the dispatcher never sends it elsewhere.
ALTER TABLE task_items ADD COLUMN IF NOT EXISTS runtime_id text;
-- An INFRA_QUOTA run Space retries (its chain's first run, the retry's parent_run_id) and the regular next run the retry gives back.
ALTER TABLE task_items ADD COLUMN IF NOT EXISTS retry_run_id bigint;
ALTER TABLE task_items ADD COLUMN IF NOT EXISTS retry_next_at timestamptz;
