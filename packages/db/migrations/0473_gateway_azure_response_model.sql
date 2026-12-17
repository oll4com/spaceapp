-- The deployment used for billing can differ from Azure's response model.
ALTER TABLE space_gateway_request_logs
  ADD COLUMN IF NOT EXISTS azure_response_model text,
  ADD COLUMN IF NOT EXISTS codex_thread_hash text;
