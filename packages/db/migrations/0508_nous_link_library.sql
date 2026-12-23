-- Nous app «Σύνδεσμοι» (operator 23/12, nous_msg:f357dc15d8624ad89053afec, plan clipboard:JcCA0tqzFUvL): saved links, what was read of
-- each, its analysis and its own discussion. Class A, only in the owner's library: never in nous_messages or Space Memory.
-- due_at: when the row next has work (an analysis or an answer); a worker that takes it moves it on as its lease. NULL: nothing to do.
CREATE TABLE IF NOT EXISTS nous_link_library (
  owner_user_id text NOT NULL,
  id text NOT NULL,
  url text NOT NULL,
  link_key text NOT NULL,
  platform text NOT NULL,
  title text,
  note text,
  notify boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'PENDING',
  error text,
  material_id text,
  source text,
  source_text text,
  source_chars integer NOT NULL DEFAULT 0,
  summary text,
  points jsonb NOT NULL DEFAULT '[]'::jsonb,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  due_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, id),
  UNIQUE (owner_user_id, link_key)
);
CREATE INDEX IF NOT EXISTS nous_link_library_due ON nous_link_library (due_at) WHERE due_at IS NOT NULL;
ALTER TABLE nous_link_library ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_link_library;
CREATE POLICY tenant_isolation ON nous_link_library USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
