-- Library favourites (plan clipboard:eomyn4R-tqpn, stage 10): the operator stars a design to find it again; the Library filters by it.
ALTER TABLE design_assets ADD COLUMN IF NOT EXISTS favorite boolean NOT NULL DEFAULT false;
