-- Plan clipboard:eGnPLOrIPPAU Φ1.5 (operator 19/12): a done report's left[] (what is still to do, [] = nothing), the only source of "work left"; null on other reports and on done before this.
ALTER TABLE pane_reports ADD COLUMN IF NOT EXISTS left_items jsonb;
