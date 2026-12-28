-- Ledger 2/5: a decision, allowance or rail event is one ledger row, by its ref. A needs-you card (Go now visits, then the answer) and a question back may repeat.
-- A repeat written before this keeps its row without the ref; the first row keeps it.
-- No writer adds a repeat between the two statements.
LOCK TABLE nous_decision_ledger IN SHARE ROW EXCLUSIVE MODE;
UPDATE nous_decision_ledger later SET ref = NULL WHERE split_part(source, ':', 1) NOT IN ('NEEDS_YOU', 'ASKS_BACK') AND EXISTS (
  SELECT 1 FROM nous_decision_ledger first WHERE first.owner_user_id = later.owner_user_id AND first.source = later.source AND first.ref = later.ref AND first.id < later.id);
CREATE UNIQUE INDEX IF NOT EXISTS nous_decision_ledger_ref_once_idx ON nous_decision_ledger (owner_user_id, source, ref)
  WHERE split_part(source, ':', 1) NOT IN ('NEEDS_YOU', 'ASKS_BACK');
