-- Nous Cloud E2B boxes as Security Copilot hosts (operator 12/12): reach E2B, probed through the provisioner on public-host.
ALTER TABLE security_copilot_hosts DROP CONSTRAINT IF EXISTS security_copilot_hosts_reach_check;
ALTER TABLE security_copilot_hosts ADD CONSTRAINT security_copilot_hosts_reach_check
  CHECK (reach IN ('LOCAL','SSH','PVE_SHELL','QM_GUEST_EXEC','PCT_EXEC','E2B','NONE'));
