-- Three variants to choose from (plan clipboard:eomyn4R-tqpn, stage 7): how many directions a request asks for and who picks.
ALTER TABLE design_requests ADD COLUMN IF NOT EXISTS variants smallint NOT NULL DEFAULT 1 CHECK (variants BETWEEN 1 AND 3);
ALTER TABLE design_requests ADD COLUMN IF NOT EXISTS chooser text NOT NULL DEFAULT 'REQUESTER' CHECK (chooser IN ('OPERATOR', 'REQUESTER'));
