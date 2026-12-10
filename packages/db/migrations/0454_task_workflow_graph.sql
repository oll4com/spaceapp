-- Task workflows as graphs (plan clipboard:coWUp-NOwDb6 step 6): a task may carry a workflow (NULL: a one-step task as before), and each
-- of its steps runs as a task_runs row under the workflow's run. Tasks stay durable; task_runs stay a class-B log (pruneTaskRuns by `at`;
-- no foreign key on parent_run_id: N-1 compatible, and a step is never older than its workflow run, so the run goes first).
ALTER TABLE task_items ADD COLUMN IF NOT EXISTS workflow jsonb;
ALTER TABLE task_runs
  ADD COLUMN IF NOT EXISTS step_id text,
  ADD COLUMN IF NOT EXISTS parent_run_id bigint,
  ADD COLUMN IF NOT EXISTS input text,
  ADD COLUMN IF NOT EXISTS output text;
CREATE INDEX IF NOT EXISTS task_runs_parent ON task_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;
-- A workflow run is the one RUNNING row nothing was typed for (every other RUNNING run was typed into its pane).
CREATE INDEX IF NOT EXISTS task_runs_workflow_running ON task_runs (id) WHERE status = 'RUNNING' AND NOT typed AND parent_run_id IS NULL;
