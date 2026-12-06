-- The Investors page (operator 1/12): VC funds, accelerators, angels and pre-seed funds, and which startup programs their backing unlocks
-- (Vercel for Startups needs a partner investor). Class A, like every nous_programs row.
ALTER TABLE nous_programs DROP CONSTRAINT IF EXISTS nous_programs_page_check;
ALTER TABLE nous_programs ADD CONSTRAINT nous_programs_page_check CHECK (page IN ('startup', 'oll4-funding', 'affiliate', 'investors'));
ALTER TABLE nous_programs ADD COLUMN IF NOT EXISTS investor jsonb;
