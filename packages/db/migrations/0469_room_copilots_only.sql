-- The operator's per-room "Copilots only" switch (rooms dock): Nous opens no other pane in such a room.
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS copilots_only boolean NOT NULL DEFAULT false;
