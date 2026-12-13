-- Brand kit from a website (plan clipboard:eomyn4R-tqpn, stage 11): the designer's kit stays a draft until the operator accepts it; a request says what it asks for.
ALTER TABLE design_brand_kits ADD COLUMN IF NOT EXISTS draft boolean NOT NULL DEFAULT false;
ALTER TABLE design_requests ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'GRAPHIC' CHECK (purpose IN ('GRAPHIC', 'BRAND_KIT'));
