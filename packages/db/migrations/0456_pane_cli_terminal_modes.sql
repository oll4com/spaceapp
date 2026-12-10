-- DEC private modes (mouse, alt screen, paste, ...) still open in a CLI session's trimmed transcript rows, as the escape prefix a replay
-- writes first (foldTerminalModes in packages/runtime/src/terminal-modes.ts). Operator nous_msg:8cc047a3abc64287982d92d5.
ALTER TABLE pane_cli_sessions ADD COLUMN IF NOT EXISTS terminal_modes text NOT NULL DEFAULT '';
