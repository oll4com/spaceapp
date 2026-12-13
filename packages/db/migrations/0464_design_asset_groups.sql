ALTER TABLE design_assets
  ADD COLUMN group_id text,
  ADD COLUMN group_index integer,
  ADD CONSTRAINT design_assets_group_pair CHECK (
    (group_id IS NULL AND group_index IS NULL) OR
    (group_id ~ '^dgroup:[A-Za-z0-9_-]{6,80}$' AND group_index IS NOT NULL AND group_index >= 0)
  );
CREATE UNIQUE INDEX design_assets_group_page ON design_assets(owner_user_id, group_id, group_index) WHERE group_id IS NOT NULL;
