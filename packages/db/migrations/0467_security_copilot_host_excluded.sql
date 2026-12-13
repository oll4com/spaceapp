-- Watched toggles kept per owner on the host (12/12: deleting room Dino cascade-deleted the Security pane and with it the hz-pve exclusion).
ALTER TABLE security_copilot_hosts ADD COLUMN IF NOT EXISTS excluded boolean NOT NULL DEFAULT false;
UPDATE security_copilot_hosts AS host SET excluded = true
  WHERE EXISTS (SELECT 1 FROM panes AS pane WHERE pane.mode = 'SECURITY_COPILOT'
    AND jsonb_typeof(pane.security_copilot_metadata->'settings'->'excludedHosts') = 'array'
    AND pane.security_copilot_metadata->'settings'->'excludedHosts' ? host.id);
