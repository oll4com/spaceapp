-- SpaceApp Engineer Copilot (plan clipboard:Gi_zzOto4H1X S2, design docs/plans/2026-12-05-engineer-copilot.md): pane metadata (the lead's
-- settings, or a worker pane's project); the projects Nous hands it, many running at once (operator 5/12 nous_msg:b777c810), with a
-- duplicate guard that survives restarts (one open project per dedupe key) and a lease per project; the copilot's own memory; and
-- the project feed. All durable (class A). Metadata shape is checked in code (no new CHECK on panes: N-1 rule).
ALTER TABLE panes ADD COLUMN IF NOT EXISTS engineer_copilot_metadata jsonb;

CREATE TABLE IF NOT EXISTS engineer_copilot_projects (
  id text PRIMARY KEY CHECK (id ~ '^engproj:[A-Za-z0-9_-]{6,80}$'),
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('UPGRADE','AUTOMATION','IMPROVEMENT','FIX','CHECK')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  brief text NOT NULL CHECK (char_length(brief) BETWEEN 1 AND 20000),
  source text NOT NULL CHECK (source IN ('NOUS','GOAL','REVIEW','MONITORING','SECURITY','QUEUE','GITHUB','OPERATOR','LEAD')),
  source_ref text CHECK (source_ref IS NULL OR char_length(source_ref) <= 500),
  dedupe_key text NOT NULL CHECK (char_length(dedupe_key) BETWEEN 1 AND 500),
  priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 0 AND 3),
  status text NOT NULL CHECK (status IN ('QUEUED','READY','LEASED','RUNNING','WAITING_QUEUE','BLOCKED','NEEDS_DECISION','DONE','FAILED','CANCELLED')),
  plan_id text CHECK (plan_id IS NULL OR char_length(plan_id) <= 80),
  areas text[] NOT NULL DEFAULT '{}'::text[],
  pane_id text CHECK (pane_id IS NULL OR pane_id ~ '^pane:[A-Za-z0-9_-]{6,80}$'),
  worktree text CHECK (worktree IS NULL OR char_length(worktree) <= 500),
  branch text CHECK (branch IS NULL OR char_length(branch) <= 200),
  tickets text[] NOT NULL DEFAULT '{}'::text[],
  model text CHECK (model IS NULL OR char_length(model) <= 120),
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  blocked_reason text CHECK (blocked_reason IS NULL OR char_length(blocked_reason) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local')
);
-- The persistent duplicate-dispatch guard (lesson lessons-duplicate-dispatch): one open project per key.
CREATE UNIQUE INDEX IF NOT EXISTS engineer_copilot_projects_open_key_idx ON engineer_copilot_projects(owner_user_id, dedupe_key)
  WHERE status NOT IN ('DONE','FAILED','CANCELLED');
CREATE INDEX IF NOT EXISTS engineer_copilot_projects_owner_idx ON engineer_copilot_projects(owner_user_id, status, priority, created_at);
CREATE INDEX IF NOT EXISTS engineer_copilot_projects_pane_idx ON engineer_copilot_projects(pane_id) WHERE pane_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS engineer_copilot_memory (
  id text PRIMARY KEY CHECK (id ~ '^engmem:[A-Za-z0-9_-]{6,80}$'),
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('LESSON','RULE','AREA_OWNER','PLAYBOOK','FACT')),
  key text CHECK (key IS NULL OR char_length(key) BETWEEN 1 AND 300),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 4000),
  area text CHECK (area IS NULL OR char_length(area) BETWEEN 1 AND 300),
  tags text[] NOT NULL DEFAULT '{}'::text[] CHECK (cardinality(tags) <= 20),
  source text NOT NULL CHECK (source IN ('USER','AGENT')),
  project_id text CHECK (project_id IS NULL OR project_id ~ '^engproj:[A-Za-z0-9_-]{6,80}$'),
  uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  pinned boolean NOT NULL DEFAULT false,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  scope text GENERATED ALWAYS AS (coalesce(area, '')) STORED,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(key, '') || ' ' || text || ' ' || coalesce(area, ''))) STORED,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local')
);
CREATE UNIQUE INDEX IF NOT EXISTS engineer_copilot_memory_owner_key_idx ON engineer_copilot_memory(owner_user_id, kind, key, scope) WHERE key IS NOT NULL;
CREATE INDEX IF NOT EXISTS engineer_copilot_memory_owner_idx ON engineer_copilot_memory(owner_user_id, kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS engineer_copilot_memory_search_idx ON engineer_copilot_memory USING GIN (search);

CREATE TABLE IF NOT EXISTS engineer_copilot_events (
  id text PRIMARY KEY CHECK (id ~ '^engevt:[A-Za-z0-9_-]{6,80}$'),
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id text REFERENCES engineer_copilot_projects(id) ON DELETE CASCADE,
  pane_id text CHECK (pane_id IS NULL OR pane_id ~ '^pane:[A-Za-z0-9_-]{6,80}$'),
  type text NOT NULL CHECK (type IN ('SUBMITTED','DUPLICATE','TRIAGED','LEASED','STARTED','HEARTBEAT','REPORT','QUESTION','ANSWER','TICKET',
    'STATUS','LEASE_EXPIRED','NOTE','SETTINGS_CHANGED')),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local')
);
CREATE INDEX IF NOT EXISTS engineer_copilot_events_owner_idx ON engineer_copilot_events(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS engineer_copilot_events_project_idx ON engineer_copilot_events(project_id, created_at DESC) WHERE project_id IS NOT NULL;

ALTER TABLE engineer_copilot_projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON engineer_copilot_projects;
CREATE POLICY tenant_isolation ON engineer_copilot_projects USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
ALTER TABLE engineer_copilot_memory ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON engineer_copilot_memory;
CREATE POLICY tenant_isolation ON engineer_copilot_memory USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
ALTER TABLE engineer_copilot_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON engineer_copilot_events;
CREATE POLICY tenant_isolation ON engineer_copilot_events USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

ALTER TABLE space_notifications DROP CONSTRAINT IF EXISTS space_notifications_source_check;
ALTER TABLE space_notifications ADD CONSTRAINT space_notifications_source_check
  CHECK (source IN ('MAIL_COPILOT', 'JOB_COPILOT', 'MARKETING_COPILOT', 'FREELANCE_COPILOT', 'DESIGN', 'APP_STUDIO', 'VIDEO', 'SECURITY_COPILOT', 'MONITORING_COPILOT', 'ENGINEER_COPILOT', 'ROOM_AGENT', 'COUNCIL', 'NOUS', 'BROWSER_HANDOFF', 'ROOM_WATCHDOG', 'SYSTEM', 'AGENT'));
