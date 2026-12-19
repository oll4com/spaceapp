-- Operator 18/12: every task run keeps a full log. reason: why it did not succeed (TASK_FAILED, INFRA_QUOTA, ROUTE, NO_REPORT_TIMEOUT, SKIPPED);
-- runtime_id/model_id: the CLI and model it was sent to; ended_at; events: one entry per change of status, reason, pane, detail or report.
ALTER TABLE task_runs ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE task_runs ADD COLUMN IF NOT EXISTS runtime_id text;
ALTER TABLE task_runs ADD COLUMN IF NOT EXISTS model_id text;
ALTER TABLE task_runs ADD COLUMN IF NOT EXISTS ended_at timestamptz;
ALTER TABLE task_runs ADD COLUMN IF NOT EXISTS events jsonb NOT NULL DEFAULT '[]'::jsonb;

-- The database writes the log, so no writer (dispatcher, report, settle, workflow, approval, N-1 code) can skip a step.
CREATE OR REPLACE FUNCTION task_run_log() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  report_changed boolean := TG_OP = 'UPDATE' AND NEW.report_at IS DISTINCT FROM OLD.report_at;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.reason IS NOT DISTINCT FROM OLD.reason
    AND NEW.pane_id IS NOT DISTINCT FROM OLD.pane_id AND NEW.detail IS NOT DISTINCT FROM OLD.detail AND NOT report_changed THEN
    RETURN NEW;
  END IF;
  IF NEW.ended_at IS NULL AND NEW.status IN ('SUCCEEDED', 'FAILED', 'NO_REPORT', 'SKIPPED', 'REMINDER') THEN
    NEW.ended_at := clock_timestamp();
  END IF;
  NEW.events := COALESCE(NEW.events, '[]'::jsonb) || jsonb_build_object(
    'at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'status', NEW.status,
    'from', CASE WHEN TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN OLD.status END,
    'reason', NEW.reason,
    'paneId', NEW.pane_id,
    'text', CASE WHEN report_changed THEN 'Report: ' || COALESCE(NEW.report, '') ELSE NEW.detail END,
    'note', NULLIF(current_setting('space.task_run_note', true), ''));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS task_run_log ON task_runs;
CREATE TRIGGER task_run_log BEFORE INSERT OR UPDATE ON task_runs FOR EACH ROW EXECUTE FUNCTION task_run_log();

-- Backfill (reversible: each changed row's events name its old status under the note "backfill 0479").
SELECT set_config('space.task_run_note', 'backfill 0479', true);
-- A run whose pane answered (its last report a turn end or a result as progress; pane reports before 4/12 are pruned, their run's report text stands)
-- succeeded; one whose last report was only a start or a heartbeat stays NO_REPORT.
UPDATE task_runs r SET status = CASE WHEN p.status = 'WAITING' THEN 'WAITING' ELSE 'SUCCEEDED' END
FROM (SELECT r2.id, (SELECT x.status FROM pane_reports x WHERE x.owner_user_id = r2.owner_user_id AND x.pane_id = r2.pane_id AND x.at = r2.report_at LIMIT 1) AS status
      FROM task_runs r2 WHERE r2.status = 'NO_REPORT' AND r2.report_at IS NOT NULL) p
WHERE r.id = p.id AND (p.status IS NULL OR p.status IN ('TURN_END', 'PROGRESS', 'WAITING'));
-- Reasons of past runs. Space's own failure reports (AUTO, pruned before 4/12) start as below; an untyped FAILED is the dispatcher's.
UPDATE task_runs SET reason = CASE
    WHEN status = 'NO_REPORT' THEN 'NO_REPORT_TIMEOUT'
    WHEN status = 'SKIPPED' THEN 'SKIPPED'
    WHEN typed AND report_at IS NOT NULL AND NOT (COALESCE(report, '') ~ '^(Run failed [0-9]+ min ago:|Space Gateway |Browser: the Browser Host|\S+ hit its \S+ usage limit)')
      THEN 'TASK_FAILED'
    WHEN COALESCE(report, detail) ~* '(limit|quota|no.?accounts|credit|spent|rate.?limit|no room|429)' THEN 'INFRA_QUOTA'
    ELSE 'ROUTE' END
WHERE reason IS NULL AND status IN ('NO_REPORT', 'SKIPPED', 'FAILED');
SELECT set_config('space.task_run_note', '', true);
