-- Plan clipboard:coWUp-NOwDb6 step 10: static sites an agent publishes on <slug>.example.invalid after the operator's yes (apps/api/src/public-sites-service.ts).
-- Class A: a row stays as the record of what was public and until when; only its files go (Take down, Decline, or the expiry sweep), the status says so.
CREATE TABLE IF NOT EXISTS public_sites (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  owner_id text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  source_path text NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING', 'LIVE', 'EXPIRED', 'DELETED')),
  decision_id text,
  file_count integer NOT NULL DEFAULT 0,
  byte_size bigint NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local')
);
CREATE INDEX IF NOT EXISTS public_sites_owner ON public_sites (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS public_sites_open ON public_sites (expires_at) WHERE status IN ('PENDING', 'LIVE');
ALTER TABLE public_sites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public_sites;
CREATE POLICY tenant_isolation ON public_sites USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
