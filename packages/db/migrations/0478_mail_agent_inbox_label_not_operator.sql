-- 17/12: the agent's label of INBOX came back from Gmail history as the operator's UNARCHIVE (110 rows); they blocked archives as "the operator brought it back". Give them back to the agent.
UPDATE mail_copilot_actions r SET actor = 'AGENT'
WHERE r.actor = 'OPERATOR' AND r.source = 'GMAIL' AND r.action IN ('UNARCHIVE', 'ARCHIVE')
  AND EXISTS (SELECT 1 FROM mail_copilot_actions a
    WHERE a.owner_user_id = r.owner_user_id AND a.account_email = r.account_email AND a.thread_id = r.thread_id
      AND a.actor <> 'OPERATOR' AND 'INBOX' = ANY(a.label_ids)
      AND a.action = CASE r.action WHEN 'UNARCHIVE' THEN 'LABEL' ELSE 'UNLABEL' END
      AND a.occurred_at BETWEEN r.occurred_at - interval '15 minutes' AND r.occurred_at);
