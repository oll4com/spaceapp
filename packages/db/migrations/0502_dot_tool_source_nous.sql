-- A Dot calls Nous's tools (operator 22/12): one more invocation source.
ALTER TABLE dot_tool_invocations DROP CONSTRAINT IF EXISTS dot_tool_invocations_source_check;
ALTER TABLE dot_tool_invocations ADD CONSTRAINT dot_tool_invocations_source_check
  CHECK (source IN ('SPACE_CONTROL','SPACE_RESOURCE','SPACE_NATIVE','SPACE_GOAL','SPACE_SCHEDULE','SPACE_COMPUTER','SPACE_MEMORY','CONNECTOR','BROWSER','MCP','INSTALLED_MCP','NOUS'));
