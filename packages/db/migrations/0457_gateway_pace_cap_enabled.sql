-- Pace cap on/off (operator 11/12: a quick toggle and a Space Gateway setting); on, as the operator ordered it the same day.
ALTER TABLE space_gateway_settings
  ADD COLUMN IF NOT EXISTS pace_cap_enabled boolean NOT NULL DEFAULT true;
