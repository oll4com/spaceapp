-- A setup check of a CLI that keeps its own login ends as 'Ready': there is no live answer to verify and nothing is missing.
-- Only widens the stage list of 0066.
ALTER TABLE space_setup_connection_check_events DROP CONSTRAINT IF EXISTS space_setup_connection_check_events_stage_check,
  ADD CONSTRAINT space_setup_connection_check_events_stage_check CHECK (stage IN ('Detecting CLI','Checking saved credential','Sending live provider challenge',
    'Confirming credential identity','Saving result','Verified','Ready','Quota limited','Timed out','Needs setup','Provider failed','Credential changed','CLI unavailable'));
