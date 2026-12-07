-- Nous Cloud second phone (plan clipboard:-5Mce2Hy6JSm step 3): each extra phone slot of the box owner has its own 256-bit secret, kept as
-- sha256 hex. The provisioner writes and deletes these rows inside the box; SpaceApp only reads them. Class A (only an explicit revoke deletes).
CREATE TABLE IF NOT EXISTS owner_device_credentials (
  slot integer NOT NULL CHECK (slot BETWEEN 2 AND 20),
  id text NOT NULL UNIQUE,
  secret_sha256 text NOT NULL CHECK (secret_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (tenant_id, slot)
);
ALTER TABLE owner_device_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON owner_device_credentials;
CREATE POLICY tenant_isolation ON owner_device_credentials USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
