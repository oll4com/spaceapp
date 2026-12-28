-- Plan clipboard:eGnPLOrIPPAU Φ1.3 (6): who answered a decision is the typed refs.answeredBy (and refs.npmRequest), written with the answer.
-- Decisions answered before carry it only in Space's own fixed answer texts; this reads them once so the code never reads an answer's words.
UPDATE nous_decisions SET refs = refs || jsonb_build_object('answeredBy',
    CASE WHEN answer LIKE 'Approved by allowance %' THEN 'ALLOWANCE'
         WHEN answer LIKE 'Approved by your "Always approve"%' THEN 'ALWAYS'
         WHEN answer LIKE 'Approved by away grant%' THEN 'AWAY'
         WHEN answer LIKE 'Approved by your release OK%' THEN 'RELEASE_OK' END)
  WHERE NOT refs ? 'answeredBy' AND (answer LIKE 'Approved by allowance %' OR answer LIKE 'Approved by your "Always approve"%'
    OR answer LIKE 'Approved by away grant%' OR answer LIKE 'Approved by your release OK%');

UPDATE nous_decisions d SET refs = d.refs || jsonb_build_object('answeredBy', 'NPM_REQUEST',
    'npmRequest', jsonb_build_object('messageId', m.parts[1], 'product', m.parts[2], 'version', m.parts[3]))
  FROM (SELECT id, regexp_match(answer, '^Approved by operator npm request (nous_msg:\S+) \((\S+) (\S+)\)$') AS parts FROM nous_decisions) m
  WHERE m.id = d.id AND m.parts IS NOT NULL AND NOT d.refs ? 'answeredBy';
