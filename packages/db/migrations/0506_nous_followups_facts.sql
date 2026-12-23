-- Plan clipboard:eGnPLOrIPPAU Φ6 (25): what a follow-up waits on, whether it is about utilization and whether it follows a reboot are declared
-- in `facts`; the code never reads the words of `note` again. Open rows set before it hold nothing quiet and fire as before.
ALTER TABLE nous_followups ADD COLUMN IF NOT EXISTS facts jsonb NOT NULL DEFAULT '{}'::jsonb;
