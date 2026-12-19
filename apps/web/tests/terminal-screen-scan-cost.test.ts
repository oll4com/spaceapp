import { describe, expect, it } from "vitest";
import { extractTerminalScreenWorkingTimeMs, isTerminalScreenRunningText } from "../src/features/terminal-pane/TerminalPane.js";
import { claudeFooterLines, cliBuildModeState } from "../src/features/terminal-pane/cli-build-mode.js";

// Full-screen TUIs (OpenCode, Codex) paint every cell, so the scanned screen is mostly spaces.
function paintedScreen(cols: number, rows: number, lines: Record<number, string>) {
  return Array.from({ length: rows }, (_, row) => (lines[row] ?? "").padEnd(cols, " ")).join("\n");
}

describe("terminal screen scan cost", () => {
  it("scans a 300x80 space-filled screen in linear time (the rAF scan froze the app for 1-2 s)", () => {
    const screen = paintedScreen(300, 80, { 5: "  OpenCode", 40: "  o - * not a job", 78: "┃ Build  model" });
    const runtimes = ["cli:opencode", "cli:codex", "cli:claude", "cli:gemini", "cli:kimi", "cli:droid", "cli:grok", null];
    const started = performance.now();
    for (const runtimeId of runtimes) {
      expect(isTerminalScreenRunningText(screen, runtimeId)).toBe(false);
      extractTerminalScreenWorkingTimeMs(screen, runtimeId);
      if (runtimeId) cliBuildModeState(runtimeId, screen);
    }
    claudeFooterLines(screen);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("still reads background job rows as running", () => {
    expect(isTerminalScreenRunningText("  • [12:01:02] npm test running")).toBe(true);
    expect(isTerminalScreenRunningText("output\n[task-a1] build running (pid 42)\n")).toBe(true);
    expect(isTerminalScreenRunningText("-  [3]  watcher running   ")).toBe(true);
    expect(isTerminalScreenRunningText("  • [12:01:02] npm test finished")).toBe(false);
  });
});
