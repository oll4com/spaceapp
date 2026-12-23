-- Plan clipboard:eGnPLOrIPPAU Φ3 (51): what an approved decision's action came to is typed in `outcome_code`; the code never reads the words of `outcome` again.
-- Older rows: filled once, here, from the fixed openings Space itself wrote. An open decision's outcome is a hold line, not a result: it stays null.
ALTER TABLE nous_decisions ADD COLUMN IF NOT EXISTS outcome_code text CHECK (outcome_code IN
  ('OK', 'ANSWERED', 'UNCONFIRMED', 'HELD', 'NOT_SENT', 'ITEM_STALE', 'DONE', 'VOID', 'FAILED', 'NOT_RUN', 'SESSION_GONE', 'ITEM_DECIDED'));
UPDATE nous_decisions SET outcome_code = CASE
    WHEN outcome ~ '^(Failed|Held): MARKETING_STALE: ' THEN 'ITEM_STALE'
    WHEN outcome ~ '^Failed\M' AND outcome LIKE '%the approved question went with that CLI session%' THEN 'SESSION_GONE'
    WHEN outcome ~ '^Failed: (This (post|message) is no longer waiting for a decision\.|Review \S+ is already decided\.)' THEN 'ITEM_DECIDED'
    WHEN outcome ~ '^(Failed|Not answered)\M' THEN 'FAILED'
    WHEN outcome ~ '^Not run\M' THEN 'NOT_RUN'
    WHEN outcome ~ '^(Reopened [^;]+; )?Held for ' THEN 'HELD'
    WHEN outcome LIKE 'Held, nothing sent: %' THEN 'NOT_SENT'
    WHEN outcome LIKE 'NOT verified as sent: %' OR outcome LIKE 'Left as an unsent draft in %' THEN 'UNCONFIRMED'
    WHEN outcome LIKE 'Done (marked by Nous): %' THEN 'DONE'
    WHEN outcome LIKE 'Void (marked by Nous): %' THEN 'VOID'
    WHEN outcome ~ '^Answered\M' THEN 'ANSWERED'
    ELSE 'OK' END
  WHERE status = 'APPROVED' AND outcome IS NOT NULL AND outcome_code IS NULL;
