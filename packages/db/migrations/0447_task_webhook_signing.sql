-- Plan clipboard:coWUp-NOwDb6 step 1: a webhook task may check an HMAC signature (Standard Webhooks, GitHub, Stripe) instead of its Bearer token.
-- HMAC needs the secret itself, so it is sealed (ConnectorCrypto, context task-webhook|<owner>|<task>), never hashed. BEARER keeps today's tasks as they are.
ALTER TABLE task_items
  ADD COLUMN IF NOT EXISTS webhook_signing text NOT NULL DEFAULT 'BEARER',
  ADD COLUMN IF NOT EXISTS webhook_secret_sealed text;

-- Class B: the delivery ids a task took, so a resent delivery runs once; pruned with the owner's history period (as task_runs).
CREATE TABLE IF NOT EXISTS task_webhook_deliveries (
  task_id text NOT NULL REFERENCES task_items(id) ON DELETE CASCADE,
  delivery_id text NOT NULL CHECK (char_length(delivery_id) BETWEEN 1 AND 200),
  received_at timestamptz NOT NULL,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (task_id, delivery_id)
);
CREATE INDEX IF NOT EXISTS task_webhook_deliveries_received ON task_webhook_deliveries (received_at);
ALTER TABLE task_webhook_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON task_webhook_deliveries;
CREATE POLICY tenant_isolation ON task_webhook_deliveries USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
