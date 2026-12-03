-- Nous «Επαφές» (operator 3/12, nous_msg:928678b24d964c59ac46a899, plan clipboard:D-VJNPQKyV41): companies, their domains and addresses, and the
-- Gmail messages exchanged with each address (metadata only, read from the connected accounts; nothing is sent or changed in Gmail).
-- Companies, domains and addresses are class A (only an explicit merge or edit changes them); the message links and sync cursors are
-- what Gmail already holds, rebuilt by the sync.
CREATE TABLE IF NOT EXISTS nous_contact_companies (
  owner_user_id text NOT NULL,
  id text NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'OTHER',
  pinned boolean NOT NULL DEFAULT false,
  note text,
  source text NOT NULL DEFAULT 'MAIL',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, id)
);
ALTER TABLE nous_contact_companies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_contact_companies;
CREATE POLICY tenant_isolation ON nous_contact_companies USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

CREATE TABLE IF NOT EXISTS nous_contact_domains (
  owner_user_id text NOT NULL,
  domain text NOT NULL,
  company_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, domain)
);
CREATE INDEX IF NOT EXISTS nous_contact_domains_company ON nous_contact_domains (owner_user_id, company_id);
ALTER TABLE nous_contact_domains ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_contact_domains;
CREATE POLICY tenant_isolation ON nous_contact_domains USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

CREATE TABLE IF NOT EXISTS nous_contact_addresses (
  owner_user_id text NOT NULL,
  address text NOT NULL,
  name text,
  role text,
  note text,
  company_id text,
  manual boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, address)
);
ALTER TABLE nous_contact_addresses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_contact_addresses;
CREATE POLICY tenant_isolation ON nous_contact_addresses USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

CREATE TABLE IF NOT EXISTS nous_contact_messages (
  owner_user_id text NOT NULL,
  account text NOT NULL,
  message_id text NOT NULL,
  address text NOT NULL,
  thread_id text NOT NULL,
  direction text NOT NULL,
  subject text NOT NULL DEFAULT '',
  from_address text NOT NULL DEFAULT '',
  rfc_message_id text,
  sent_at timestamptz NOT NULL,
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, account, message_id, address)
);
CREATE INDEX IF NOT EXISTS nous_contact_messages_address ON nous_contact_messages (owner_user_id, address, sent_at DESC);
ALTER TABLE nous_contact_messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_contact_messages;
CREATE POLICY tenant_isolation ON nous_contact_messages USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

CREATE TABLE IF NOT EXISTS nous_contact_sync (
  owner_user_id text NOT NULL,
  account text NOT NULL,
  history_id text,
  last_synced_at timestamptz,
  last_error text,
  failures integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, account)
);
ALTER TABLE nous_contact_sync ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_contact_sync;
CREATE POLICY tenant_isolation ON nous_contact_sync USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));

-- One Gmail listing per account and target (SENT, a company domain, a hand-added address, a gap after an expired history), resumable by its page token.
CREATE TABLE IF NOT EXISTS nous_contact_backfills (
  owner_user_id text NOT NULL,
  account text NOT NULL,
  target text NOT NULL,
  page_token text,
  done boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, account, target)
);
ALTER TABLE nous_contact_backfills ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON nous_contact_backfills;
CREATE POLICY tenant_isolation ON nous_contact_backfills USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
