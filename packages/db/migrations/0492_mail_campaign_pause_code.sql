-- Plan clipboard:eGnPLOrIPPAU Φ3 (22): the typed cause of a campaign's pause, so the sender job resumes a route failure's pause by its code, not by the words of pause_reason.
-- Stable had no ROUTE pause on 22/12, so nothing is backfilled; a pause without a code is resumed only by a person.
ALTER TABLE mail_campaigns ADD COLUMN IF NOT EXISTS pause_code text CHECK (pause_code IN ('ROUTE'));
