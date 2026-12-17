-- Bind a CLI lookup to the Azure response that issued the tool call, without retaining tool names, arguments or raw call IDs.
ALTER TABLE space_gateway_request_logs
  ADD COLUMN IF NOT EXISTS azure_resource_name text,
  ADD COLUMN IF NOT EXISTS azure_tool_call_hashes text[];
