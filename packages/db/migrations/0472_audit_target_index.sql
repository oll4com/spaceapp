-- Pane Watch step 4 (plan clipboard:JDehxybeEgwv): one pane's timeline reads audit_events by target_id (listAuditEventsSince targetId).
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_events (target_id, created_at DESC);
