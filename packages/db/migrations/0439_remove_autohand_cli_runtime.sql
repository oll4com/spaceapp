-- Autohand removed by operator order (2026-12-05): drop its rows; the runtime_id CHECK lists keep 'cli:autohand' so N-1 still writes.
DELETE FROM cli_runtime_settings WHERE runtime_id = 'cli:autohand';
DELETE FROM cli_account_profiles WHERE runtime_id = 'cli:autohand';
DELETE FROM cli_maintenance_auth_handoffs WHERE runtime_id = 'cli:autohand';
DELETE FROM cli_maintenance_events WHERE runtime_id = 'cli:autohand';
DELETE FROM cli_task_revisions WHERE runtime_id = 'cli:autohand';
DELETE FROM pane_cli_sessions WHERE runtime_id = 'cli:autohand';
DELETE FROM system_analytics_model_events WHERE runtime_id = 'cli:autohand';
DELETE FROM system_analytics_resource_buckets WHERE runtime_id = 'cli:autohand';
