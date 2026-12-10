-- Plan clipboard:ProxdWUf5jYV step 5: an agent made from one prompt (apps/api/src/custom-agents). Class A: goes only by an explicit delete.
-- status QUESTIONS (the generator asks first), DRAFT (spec ready for review), APPROVED (may open panes); pane_ids are the panes it opened.
CREATE TABLE IF NOT EXISTS custom_agents (
  owner_user_id text NOT NULL,
  id text NOT NULL,
  prompt text NOT NULL,
  status text NOT NULL CHECK (status IN ('QUESTIONS', 'DRAFT', 'APPROVED')),
  questions text[] NOT NULL DEFAULT '{}',
  name text NOT NULL DEFAULT '',
  persona_markdown text NOT NULL DEFAULT '',
  runtime text NOT NULL DEFAULT '',
  model text,
  skills text[] NOT NULL DEFAULT '{}',
  tools text[] NOT NULL DEFAULT '{}',
  autonomy text NOT NULL DEFAULT 'ASSIST' CHECK (autonomy IN ('ASSIST', 'RULES')),
  workflow_ref text,
  pane_ids text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, id)
);
CREATE INDEX IF NOT EXISTS custom_agents_pane_ids ON custom_agents USING gin (pane_ids);
ALTER TABLE custom_agents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON custom_agents;
CREATE POLICY tenant_isolation ON custom_agents USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
