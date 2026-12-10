-- Plan coWUp-NOwDb6 step 3: a background memory review writes one facts row (reason MEMORY_REVIEW): its cost, and where the next review starts.
-- Widening only (N-1 compatible: the running API never writes the new value).
ALTER TABLE nous_turn_facts DROP CONSTRAINT IF EXISTS nous_turn_facts_reason_check;
ALTER TABLE nous_turn_facts ADD CONSTRAINT nous_turn_facts_reason_check CHECK (reason IN ('OPERATOR', 'INBOX', 'DECISION', 'HEARTBEAT', 'STANDING', 'REVIEW', 'GOAL', 'MEMORY_REVIEW'));
