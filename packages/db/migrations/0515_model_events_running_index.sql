-- Token usage: every period also reads the RUNNING events. Without an index for them the OR read the whole table (2.4 M rows) for a 10-minute window.
CREATE INDEX IF NOT EXISTS system_analytics_model_events_running_idx ON system_analytics_model_events (updated_at) WHERE status = 'RUNNING';
