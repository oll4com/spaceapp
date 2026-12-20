-- Operator 20/12: a task may open a clipboard plan when due, with no pane of its own; deleting the plan keeps the task (durable) unlinked.
ALTER TABLE task_items ADD COLUMN IF NOT EXISTS plan_id text REFERENCES clipboard_items(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS task_items_plan ON task_items (plan_id) WHERE plan_id IS NOT NULL;
