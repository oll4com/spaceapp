-- The Proxmox server a Security Copilot host runs on (operator 12/12: hypervisor, civo-host2, hz-pve ... each finding names its server).
ALTER TABLE security_copilot_hosts
  ADD COLUMN IF NOT EXISTS server text;
