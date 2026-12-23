-- Plan clipboard:eGnPLOrIPPAU Φ3 (24): the operator's message that orders mail from a program's account (free mail included), typed,
-- so the From resolver no longer reads the words of nous_programs.account.
ALTER TABLE nous_programs ADD COLUMN IF NOT EXISTS account_order text CHECK (account_order ~ '^nous_msg:[A-Za-z0-9_-]{6,80}$');

-- The only two rows whose account cited an order (read on stable 22/12, approved by Nous); another install has none of them.
UPDATE nous_programs SET account_order = 'nous_msg:a57d491142254f24a3729b5d' WHERE owner_user_id = 'user:operator' AND id = 'azure-foundry-quota-Exampleco';
UPDATE nous_programs SET account_order = 'nous_msg:b5418137d75d46b2910f10c0' WHERE owner_user_id = 'user:operator' AND id = 'e2b-for-startups';
