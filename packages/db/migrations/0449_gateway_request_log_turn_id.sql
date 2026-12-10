-- Plan coWUp step 4: the Nous turn (x-space-turn-id) of each gateway request, so the turn trace lists its LLM calls. A correlation id, never auth.
-- Nullable, no default, no index (N-1 safe, instant on the live table); writers trim it to 120 and the trace reads one turn's requested_at window.
ALTER TABLE space_gateway_request_logs ADD COLUMN IF NOT EXISTS turn_id text;
