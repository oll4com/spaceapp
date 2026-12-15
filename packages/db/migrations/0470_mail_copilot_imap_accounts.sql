-- Mail Copilot IMAP mailboxes (operator 14/12, plan clipboard:c9d6Ld3lwEvJ): read only, the password sealed like the Freelance mailbox.
CREATE TABLE IF NOT EXISTS mail_copilot_imap_accounts (
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_email text NOT NULL CHECK (char_length(account_email) BETWEEN 3 AND 320),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  password_sealed text NOT NULL CHECK (char_length(password_sealed) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tenant_id text NOT NULL DEFAULT COALESCE(NULLIF(current_setting('space.tenant_id', true), ''), 'tenant:local'),
  PRIMARY KEY (owner_user_id, account_email)
);
ALTER TABLE mail_copilot_imap_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON mail_copilot_imap_accounts;
CREATE POLICY tenant_isolation ON mail_copilot_imap_accounts USING (tenant_id = current_setting('space.tenant_id', true)) WITH CHECK (tenant_id = current_setting('space.tenant_id', true));
