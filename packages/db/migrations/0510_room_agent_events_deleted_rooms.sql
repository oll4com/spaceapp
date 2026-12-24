-- A room's deletion ended only its OPEN events; the ESCALATED ones waited for the operator until the 30-day prune (23/12: 141 of deleted rooms).
CREATE OR REPLACE FUNCTION space_room_agent_events_room_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE room_agent_events SET status = 'RESOLVED', outcome = CASE WHEN decision IS NULL THEN 'ROOM_DELETED' ELSE outcome END,
      decision = COALESCE(decision, 'The room was deleted.'), updated_at = now()
    WHERE room_id = OLD.id AND status IN ('OPEN', 'ESCALATED');
  RETURN OLD;
END $$;

UPDATE room_agent_events SET status = 'RESOLVED', outcome = CASE WHEN decision IS NULL THEN 'ROOM_DELETED' ELSE outcome END,
    decision = COALESCE(decision, 'The room was deleted.'), updated_at = now()
  WHERE status IN ('OPEN', 'ESCALATED') AND NOT EXISTS (SELECT 1 FROM rooms WHERE rooms.id = room_agent_events.room_id);
