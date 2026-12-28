-- WAITING_OTHER: a pane that waits for someone else with no date stays open until its next check, with no reopen task (operator 21/12).
ALTER TABLE nous_pane_checks DROP CONSTRAINT IF EXISTS nous_pane_checks_verdict_check;
ALTER TABLE nous_pane_checks ADD CONSTRAINT nous_pane_checks_verdict_check
  CHECK (verdict IN ('OK_WORKING', 'WAITING_OPERATOR', 'WAITING_DATE', 'NEEDS_ACTION', 'BLOCKED', 'OPERATOR_TEST', 'KEEP_OPEN', 'WAITING_OTHER'));
