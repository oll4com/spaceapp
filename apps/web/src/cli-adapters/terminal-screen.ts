import { SpaceApiError } from "../api.js";
import { claudeFooterLines, claudeFooterModeLabel, type ClaudeFooterModeLabel } from "./cli-build-mode.js";

export const CLAUDE_CLI_RUNTIME_ID = "cli:claude";

export const CLIPBOARD_FAILURE_OUTPUT_PATTERN =
  /Failed to paste image:|clipboard unavailable: Unknown error while interacting with the clipboard:|X11 server connection timed out because it was unreachable/i;

export const VIDEO_FILE_EXTENSION_PATTERN = /\.(?:avi|m4v|mkv|mov|mp4|mpeg|mpg|ogv|webm)$/i;

export function isRetryableCliReconnectError(error: unknown): boolean {
  if (error instanceof SpaceApiError) {
    return (
      error.status === 0 ||
      error.status === 429 ||
      error.status >= 500 ||
      error.code === "REQUEST_TIMEOUT" ||
      error.code === "UPSTREAM_UNAVAILABLE" ||
      error.code === "CLI_SOCKET_ERROR"
    );
  }
  if (error instanceof TypeError) return true;
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError" || error.name === "TimeoutError" || error.name === "NetworkError";
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes("fetch") ||
      msg.includes("network") ||
      msg.includes("timeout") ||
      msg.includes("timed out") ||
      msg.includes("upstream") ||
      msg.includes("502") ||
      msg.includes("503") ||
      msg.includes("504") ||
      msg.includes("econnrefused") ||
      msg.includes("econnreset") ||
      msg.includes("epipe") ||
      msg.includes("html error page")
    );
  }
  return false;
}

// Claude Code status: a spinner line "✻ Razzmatazzing… (12s · thinking with xhigh effort)" while a turn
// runs, and a permission footer that gains "esc to interrupt" (truncated to "esc to …" or "esc t…" in narrow panes).
// Finished turns read "✻ Baked for 35s · done 10:01 AM", which must not count as running.
const CLAUDE_SPINNER_LINE_PATTERN = /^\s*[✢✳✶✻✽*·]\s+[A-Z][\w-]*…(?:\s+\(\s*((?:\d+h\s*)?(?:\d+m\s*)?\d+s)\b[^\n]*)?\s*$/m;
const CLAUDE_FOOTER_LINE_PATTERN = /\(shift\+tab to cycle\)|\? for shortcuts|← for agents/i;
const CLAUDE_FOOTER_INTERRUPT_PATTERN = /esc t(?:o(?: (?:interrupt|…)|…)|…)/i;

function claudeScreenRunningState(screenText: string): boolean | null {
  if (CLAUDE_SPINNER_LINE_PATTERN.test(screenText)) return true;
  // The background agent panel sits below the footer and can push it out of the last lines.
  const footer = claudeFooterLines(screenText).slice(-4);
  if (!footer.some((line) => CLAUDE_FOOTER_LINE_PATTERN.test(line) || claudeFooterModeLabel(line))) return null;
  return footer.some((line) => CLAUDE_FOOTER_INTERRUPT_PATTERN.test(line));
}

export function isTerminalScreenRunningText(screenText: string, runtimeId?: string | null): boolean {
  if (!screenText) return false;
  if (runtimeId === CLAUDE_CLI_RUNTIME_ID) {
    const claudeRunning = claudeScreenRunningState(screenText);
    if (claudeRunning !== null) return claudeRunning;
  }
  const hasIdlePrompt = /(?:ask (?:codex|opencode|gemini|claude)?(?:\s+to do)?\s+anything|ask anything|send a message)/i.test(screenText);
  if (hasIdlePrompt) return false;
  const cleanScreen = screenText.replace(/waiting for background terminal[^\n]*(?:esc(?:ape)? to interrupt|\/ps to view|\/stop to close)[^\n]*/gi, "")
    // Oh My Pi's idle prompt hint ("⇧⇥ to change thinking effort") is not a thinking turn.
    .replace(/to change thinking effort/gi, "");
  // Qwen and Qoder keep their "Type your message" placeholder visible while a turn runs.
  if (/type (?:your )?message/i.test(screenText) && !/esc(?:ape)?\s+to\s+(?:interrupt|cancel)/i.test(cleanScreen)) return false;
  return (
    // Oh My Pi's status line starts with a spinner and the elapsed time while it works (" ⠹ 7s > GPT-6 Sol >"), π when idle.
    // Grok's spinner row carries its clock after the activity ("⠧ Waiting for response… 0.6s", "⠦ Responding… 0.5s").
    /^\s*[\u2800-\u28ff]\s+(?:(?:\d+[hms]\s*)+>|[^\n…]*…\s+\d)/m.test(cleanScreen) ||
    /esc(?:ape)?\s+(?:to\s+)?(?:interrupt|cancel|stop)|\bthinking\b|(?:[\u2800-\u28ff•●◉◎○*o-]\s*working\b|\bworking\s*(?:[(·•]\s*\d+[a-z]*|[.…]))|ctrl\+c to (?:interrupt|stop)|running\s+(?:background\s+)?(?:command|task|subagent|process|test|script|build)[.…]?/i.test(cleanScreen) ||
    // Leading space stays within the line: `\s*[•●*o-]?\s*` backtracked quadratically over space-filled TUI screens (1-2 s per scan).
    /^[ \t]*(?:[•●*o-][ \t]*)?\[(?:\d{1,2}:\d{2}:\d{2}(?:\s*[ap]m)?|task-[a-z0-9_-]+|\d+)\]\s+[^\n]+?\brunning(?:\s*\([^)]*\))?\s*$/im.test(cleanScreen)
  );
}

function parseDurationStringToMs(timeStr: string): number {
  let totalMs = 0;
  const hVal = /(\d+(?:\.\d+)?)\s*h/i.exec(timeStr)?.[1];
  const mVal = /(\d+(?:\.\d+)?)\s*m/i.exec(timeStr)?.[1];
  const sVal = /(\d+(?:\.\d+)?)\s*s/i.exec(timeStr)?.[1];
  if (hVal) totalMs += parseFloat(hVal) * 3600 * 1000;
  if (mVal) totalMs += parseFloat(mVal) * 60 * 1000;
  if (sVal) totalMs += parseFloat(sVal) * 1000;
  return Math.round(totalMs);
}

export function extractTerminalScreenWorkingTimeMs(screenText: string, runtimeId?: string | null): number | null {
  if (!screenText) return null;
  if (runtimeId === CLAUDE_CLI_RUNTIME_ID) {
    // The spinner also carries "thought for Ns", which is only the thinking part of the turn.
    const claudeElapsed = CLAUDE_SPINNER_LINE_PATTERN.exec(screenText)?.[1];
    const ms = claudeElapsed ? parseDurationStringToMs(claudeElapsed) : 0;
    return ms > 0 ? ms : null;
  }
  const match = /(?:working|waiting for background terminal)\s*\(\s*([0-9hms\s]+?)(?:[•·,]|\s+esc|\))/i.exec(screenText);
  if (match?.[1]) {
    const ms = parseDurationStringToMs(match[1]);
    if (ms > 0) return ms;
  }
  const thoughtMatches = Array.from(screenText.matchAll(/(?:thought\s+for|thinking\s*(?:for|\())\s*([0-9hms\s.]+?)(?:[•·,]|\s*\([^\n)]*\)|\s*tokens|\)|\n|$)/gi));
  if (thoughtMatches.length > 0) {
    const lastThought = thoughtMatches[thoughtMatches.length - 1];
    if (lastThought?.[1]) {
      const ms = parseDurationStringToMs(lastThought[1]);
      if (ms > 0) return ms;
    }
  }
  return null;
}

export type ClaudePermissionMode = "default mode" | "accept edits on" | "plan mode on" | "bypass permissions on" | "auto mode on";
const CLAUDE_PLAN_MODE_SHIFT_TABS: Record<ClaudePermissionMode, number> = {
  "default mode": 2,
  "accept edits on": 1,
  "plan mode on": 0,
  "bypass permissions on": 4,
  "auto mode on": 3
};

const CLAUDE_FOOTER_MODES: Record<ClaudeFooterModeLabel, ClaudePermissionMode> = {
  "accept edits": "accept edits on",
  "plan mode": "plan mode on",
  "bypass permissions": "bypass permissions on",
  "auto mode": "auto mode on",
  "manual mode": "default mode"
};

export function claudePermissionMode(screenText: string): ClaudePermissionMode | null {
  const footerLines = claudeFooterLines(screenText)
    .map((line) => line.toLowerCase())
    .slice(-4);
  const modes: ClaudePermissionMode[] = ["accept edits on", "plan mode on", "bypass permissions on", "auto mode on"];
  const candidates: Array<{ mode: ClaudePermissionMode; lineIndex: number; columnIndex: number }> = [];
  footerLines.forEach((line, lineIndex) => {
    // The mode label is enough while background shells or a narrow pane drop the footer hints.
    const label = claudeFooterModeLabel(line);
    if (label) candidates.push({ mode: CLAUDE_FOOTER_MODES[label], lineIndex, columnIndex: line.indexOf(label) });
    const nearbyFooter = footerLines
      .slice(Math.max(0, lineIndex - 1), Math.min(footerLines.length, lineIndex + 2))
      .join(" ");
    if (nearbyFooter.includes("shift+tab to cycle") && nearbyFooter.includes("for agents")) {
      for (const mode of modes) {
        const columnIndex = line.lastIndexOf(mode);
        if (columnIndex >= 0) candidates.push({ mode, lineIndex, columnIndex });
      }
    }
    const defaultColumnIndex = line.lastIndexOf("? for shortcuts");
    if (defaultColumnIndex >= 0 && nearbyFooter.includes("for agents")) {
      candidates.push({ mode: "default mode", lineIndex, columnIndex: defaultColumnIndex });
    }
  });
  return candidates.sort((left, right) => right.lineIndex - left.lineIndex || right.columnIndex - left.columnIndex)[0]?.mode ?? null;
}

export function claudePlanModeShiftTabCount(screenText: string): number | null {
  const currentMode = claudePermissionMode(screenText);
  return currentMode ? CLAUDE_PLAN_MODE_SHIFT_TABS[currentMode] : null;
}

export const cliPaneTitle = (title: string) => title.replace(/^Terminal\b/i, "CLI");

export const cliChangedBeforeShortcut = (message: string) => message.includes("CLI changed before the shortcut could be sent");
