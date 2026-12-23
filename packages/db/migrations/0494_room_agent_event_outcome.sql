-- Plan clipboard:eGnPLOrIPPAU Φ3 (31): who ended a monitor event, typed, so the scorecard and the autopilot never read the words of `decision`; and whether the wait is a permission prompt.
-- Nothing is backfilled: an older HANDLED row shows its decision text as it is, and the 30-day prune removes them.
ALTER TABLE room_agent_events ADD COLUMN IF NOT EXISTS outcome text
  CHECK (outcome IN ('ESCALATED', 'CONTINUE_MISSED', 'ROOM_DELETED', 'NOUS', 'SENT_TEXT', 'COORDINATION_TEXT', 'PANE_CONTINUED', 'OPERATOR', 'ROOM_AGENT', 'AUTOPILOT', 'GATEWAY'));
ALTER TABLE room_agent_events ADD COLUMN IF NOT EXISTS permission_prompt boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION space_room_agent_events_room_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE room_agent_events SET status = 'RESOLVED', outcome = CASE WHEN decision IS NULL THEN 'ROOM_DELETED' ELSE outcome END,
      decision = COALESCE(decision, 'The room was deleted.'), updated_at = now()
    WHERE room_id = OLD.id AND status = 'OPEN';
  RETURN OLD;
END $$;
