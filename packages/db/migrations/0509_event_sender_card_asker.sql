-- Plan clipboard:eGnPLOrIPPAU Φ6 (44): a job mail event's sender and who asks on a needs-you card are declared fields (`payload.sender`,
-- `payload.asker`); the report and the inbox no longer read them from a message or a title. Additive: the rows stored before it, once.
UPDATE job_apply_events SET payload = payload || jsonb_build_object('sender', substring(message from '^Rejection email from (.+?): '))
WHERE type = 'MAIL' AND payload->>'category' = 'REJECTION' AND NOT payload ? 'sender' AND message ~ '^Rejection email from (.+?): ';

WITH asked AS (
  SELECT id, message, 'Action needed: ' || coalesce(nullif(payload->>'subject', ''), '(no subject)') || ' from ' AS head
  FROM job_apply_events WHERE type = 'MAIL' AND payload->>'category' = 'ACTION_NEEDED' AND NOT payload ? 'sender'
)
UPDATE job_apply_events event SET payload = event.payload || jsonb_build_object('sender', split_part(substr(asked.message, length(asked.head) + 1), '. Task: ', 1))
FROM asked WHERE event.id = asked.id AND starts_with(asked.message, asked.head);

-- Cards still waiting: «Mail Copilot needs you (Mail 1)» asks for Mail 1, «Andy needs you» for Andy.
WITH raised AS (
  SELECT id, coalesce(payload->>'raisedTitle', title) AS title FROM space_notifications WHERE status IN ('OPEN', 'READ') AND NOT payload ? 'asker'
)
UPDATE space_notifications card SET payload = card.payload || jsonb_build_object('asker',
  coalesce(substring(raised.title from ' needs you \(([^()]+)\)$'), substring(raised.title from '^(.+) needs you$')))
FROM raised WHERE card.id = raised.id AND raised.title ~ '^.+ needs you( \([^()]+\))?$';
