-- Campaign egress routes (plan clipboard:1XhFY2UzckV2 step 4): campaign-only sending IPs the sender job rotates over, each with its own
-- warm-up stage and auto-pause. Durable (class A): only an explicit RETIRED status takes one out of use; nothing deletes rows.
CREATE TABLE IF NOT EXISTS mail_campaign_egress_routes (
  id text PRIMARY KEY,
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL,
  ip text NOT NULL,
  helo_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('ACTIVE', 'PAUSED', 'RETIRED')),
  warmup jsonb NOT NULL,
  caps jsonb NOT NULL,
  pause_reason text,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_user_id, ip)
);
ALTER TABLE mail_campaign_egress_routes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_campaign_egress_routes;
CREATE POLICY tenant_isolation ON mail_campaign_egress_routes USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

ALTER TABLE mail_campaign_sends ADD COLUMN IF NOT EXISTS egress_route_id text REFERENCES mail_campaign_egress_routes(id);
CREATE INDEX IF NOT EXISTS mail_campaign_sends_route ON mail_campaign_sends (egress_route_id, sent_at) WHERE egress_route_id IS NOT NULL;
