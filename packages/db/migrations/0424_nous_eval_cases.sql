-- Nous RSI (plan clipboard:CCIzkVBIbPpG step 2): the evaluation set, cut from what really happened: a decision or card with the
-- operator's own answer (PREDICT), an operator correction (CORRECTION), a failed call with the call that then worked (TOOL).
-- The label is `sealed_expected`: space_db_query's reader role gets no column named like a secret (apps/api/src/nous/db.ts), so Nous
-- reads a case's input and never its answer. Durable record (class A): a case stays when its source row is cleared.
CREATE TABLE IF NOT EXISTS nous_eval_cases (
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('PREDICT', 'TOOL', 'CORRECTION')),
  source text NOT NULL,
  occurred_at timestamptz NOT NULL,
  input jsonb NOT NULL,
  sealed_expected jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, kind, source)
);
CREATE INDEX IF NOT EXISTS nous_eval_cases_owner_time_idx ON nous_eval_cases (owner_user_id, kind, occurred_at);
ALTER TABLE nous_eval_cases ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_eval_cases;
CREATE POLICY tenant_isolation ON nous_eval_cases USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
