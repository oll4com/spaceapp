-- Needs you stage 9 (plan clipboard:wPbwNNNHg2q7): a card's subject (a 300-character brief line) and where it comes from reach Telegram whole, never cut at 120/160.
ALTER TABLE telegram_notification_outbox
  DROP CONSTRAINT IF EXISTS telegram_notification_outbox_agent_label_check,
  DROP CONSTRAINT IF EXISTS telegram_notification_outbox_task_title_check,
  ADD CONSTRAINT telegram_notification_outbox_agent_label_check CHECK (char_length(agent_label) BETWEEN 1 AND 1000),
  ADD CONSTRAINT telegram_notification_outbox_task_title_check CHECK (char_length(task_title) BETWEEN 1 AND 300);
