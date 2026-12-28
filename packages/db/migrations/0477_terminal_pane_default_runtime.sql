-- A TERMINAL pane created without a runtime always launched Codex; store it so quota resume finds the pane's pool (Alex/Hugo, Andy, Kate 16/12).
UPDATE panes SET terminal_runtime_id = 'cli:codex' WHERE mode = 'TERMINAL' AND terminal_runtime_id IS NULL;
