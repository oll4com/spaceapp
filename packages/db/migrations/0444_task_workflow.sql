-- Workflows (plan clipboard:ProxdWUf5jYV step 3): a task runs on its schedule or on a POST to its webhook, and may ask the operator
-- to approve its action first. Tasks stay durable (explicit delete only); task_runs stay a class-B log.
ALTER TABLE task_items
  ADD COLUMN IF NOT EXISTS trigger text NOT NULL DEFAULT 'SCHEDULE' CHECK (trigger IN ('SCHEDULE', 'WEBHOOK')),
  ADD COLUMN IF NOT EXISTS approval text NOT NULL DEFAULT 'NONE' CHECK (approval IN ('NONE', 'BEFORE_ACTION')),
  -- Only the sha256 of the task's webhook token is kept (as user_api_tokens).
  ADD COLUMN IF NOT EXISTS webhook_token_hash text CHECK (webhook_token_hash IS NULL OR webhook_token_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS trigger_payload text CHECK (trigger_payload IS NULL OR octet_length(trigger_payload) <= 16384);

ALTER TABLE task_runs ADD COLUMN IF NOT EXISTS decision_id text;
ALTER TABLE task_runs DROP CONSTRAINT IF EXISTS task_runs_status_check;
ALTER TABLE task_runs ADD CONSTRAINT task_runs_status_check
  CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'WAITING', 'NO_REPORT', 'SKIPPED', 'REMINDER', 'AWAITING_APPROVAL'));
CREATE INDEX IF NOT EXISTS task_runs_awaiting ON task_runs (id) WHERE status = 'AWAITING_APPROVAL';
