-- Nous Lanes (plan clipboard:CHtRG1NBudx_ step 5): a lane's turn writes a facts row with reason LANE.
-- Widening only (N-1 compatible: the running API never writes the new value).
ALTER TABLE nous_turn_facts DROP CONSTRAINT IF EXISTS nous_turn_facts_reason_check;
ALTER TABLE nous_turn_facts ADD CONSTRAINT nous_turn_facts_reason_check CHECK (reason IN ('OPERATOR', 'INBOX', 'DECISION', 'HEARTBEAT', 'STANDING', 'REVIEW', 'GOAL', 'MEMORY_REVIEW', 'LANE'));
