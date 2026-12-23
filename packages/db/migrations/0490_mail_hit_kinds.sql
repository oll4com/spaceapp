-- Plan clipboard:eGnPLOrIPPAU Φ3 (6): the classifier's typed verdict on each distinct ISP and user agent of tracked mail hits, so mail-hit-verdict.ts
-- decides from a kind, not from words in the network's name. One row per value, asked once; UNSURE is kept too, so the same value is not asked again.
CREATE TABLE IF NOT EXISTS mail_hit_kinds (
  field text NOT NULL CHECK (field IN ('isp','user_agent')),
  value text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('DATACENTRE','ACCESS','AUTOMATED','PERSON','UNSURE')),
  judged_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (tenant_id, field, value)
);
ALTER TABLE mail_hit_kinds ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_hit_kinds;
CREATE POLICY tenant_isolation ON mail_hit_kinds USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
