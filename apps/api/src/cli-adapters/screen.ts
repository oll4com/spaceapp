import { createHash } from "node:crypto";
import { cliTurnInterruptKey } from "@space/contracts";

/** ADAPTER-012: dev's Hermes panes run the profile space-dev, and Hermes puts a named profile before its prompt ("space-dev ❯"). */
const withoutDevProfilePrompt = (screen: string) => screen.replace(/^([ \t\u00a0]*)space-dev (?=❯)/gm, "$1");

/** A rule or box border, with or without a label ("──── YOLO mode (shift + tab to cycle) ──", "╰──── Grok 4.7 (high) · plan ─╯"). */
const isRuleRow = (row = "") => /^\s*[╭╰]?[─━]{2}/.test(row) && /[─━][╮╯]?\s*$/.test(row);

/**
 * The screen with every CLI's composer drawn as Claude's bare "❯ text" row, read from its frame and never from words (tmux 2026-12-22):
 * Grok, Droid and Kimi box it ("╭─╮ │ > text │"), Oh My Pi hangs it under its status rail ("╰─ text"), Qwen and Qoder put "* text" (YOLO)
 * or "> text" between two rules, Cursor writes "→ text". Read as no composer, their scheduled tasks and Nous texts were never typed.
 */
function withPlainComposer(screen: string): string {
  // Qwen ends a draft with a zero-width space.
  const rows = withoutDevProfilePrompt(screen).replace(/\u200b/g, "").split("\n");
  for (let at = 1; at < rows.length; at++) {
    const above = rows[at - 1]!;
    if (/^\s*╭/.test(above) && /^\s*│ [❯›>](?:\s|$)/.test(rows[at]!)) {
      for (let row = at; /^\s*│/.test(rows[row] ?? ""); row++) rows[row] = rows[row]!.replace("│", " ").replace(/│\s*$/, "").trimEnd();
    } else if (/^\s*╰─(?:\s|$)/.test(rows[at]!) && /^\s*(?:\u03c0|[\u2800-\u28ff]\s+(?:\d+[hms]\s*)+)\s*>/.test(above)) {
      rows[at] = rows[at]!.replace("╰─", "❯").replace(/\s⇧⇥ .*$/, "");
    } else if (/^\s*\*(?:\s|$)/.test(rows[at]!) && isRuleRow(above)) {
      let end = at;
      while (rows[end]?.trim() && !isRuleRow(rows[end])) end++;
      if (isRuleRow(rows[end])) rows[at] = rows[at]!.replace("*", "❯");
    }
  }
  // Cursor's composer sits on its own, with at most its mode, model and folder rows below and no other CLI's composer.
  const arrow = rows.findLastIndex((row) => /^\s*→(?:\s|$)/.test(row));
  if (arrow > 0 && !rows[arrow - 1]!.trim()) {
    let end = arrow;
    while (rows[end]?.trim()) end++;
    const below = rows.slice(arrow + 1);
    if (rows.slice(end).filter((row) => row.trim()).length <= 4 && !below.some((row) => /^\s*[❯›>┃│╰]/.test(row))) rows[arrow] = rows[arrow]!.replace("→", "❯");
  }
  return rows.join("\n");
}

const TYPE_MESSAGE = /type (?:your )?message/i;

export function roomTerminalState(screen: string): "RUNNING" | "IDLE" | "WAITING_FOR_INPUT" | "UNKNOWN" {
  screen = withPlainComposer(screen);
  // Claude Code's "Switch model? … 1. Yes, switch to … 2. No, go back" is a question with options, not an idle composer (27/10).
  if (/select (?:a |an )?(?:session|model|option)|enter to (?:confirm|select)|allow (?:once|always)|approve this|do you want to proceed|switch model\?[\s\S]{0,800}?\b1\.\s+yes,?\s+switch\b/i.test(screen)) return "WAITING_FOR_INPUT";
  if (/(?:ask (?:codex|opencode|gemini|claude)?(?:\s+to do)?\s+anything|ask anything|send a message)/i.test(screen)) return "IDLE";
  const cleanScreen = screen.replace(/waiting for background terminal[^\n]*(?:esc(?:ape)? to interrupt|\/ps to view|\/stop to close)[^\n]*/gi, "");
  // Qwen and Qoder keep their "Type your message" placeholder visible while a turn runs.
  if (TYPE_MESSAGE.test(screen) && !/esc(?:ape)?\s+to\s+(?:interrupt|cancel)/i.test(cleanScreen)) return "IDLE";
  if (
    // Oh My Pi's status line starts with a spinner and the elapsed time while it works (" ⠹ 7s > GPT-6 Sol >"), π when idle.
    // Grok's spinner row carries its clock after the activity ("⠧ Waiting for response… 0.6s", "⠦ Responding… 0.5s").
    /^\s*[\u2800-\u28ff]\s+(?:(?:\d+[hms]\s*)+>|[^\n…]*…\s+\d)/m.test(cleanScreen) ||
    // Claude Code's spinner ("✢ Nesting…", "· Simmering… 5s · thinking"), whose "esc to interrupt" a narrow pane cuts (stable
    // 2026-10-17: Nous's prompts were refused as not ready instead of waiting for the turn); a finished turn reads "✻ Cooked for 13s".
    /^\s*[\u273b\u273d\u2736\u2733\u2722\u00b7*\u25cf]\s*[A-Z][a-z]+ing\u2026/m.test(cleanScreen) ||
    /esc(?:ape)?\s+(?:to\s+)?(?:interrupt|cancel|stop)|thinking[.…]|(?:[\u2800-\u28ff•●◉◎○*o-]\s*working\b|\bworking\s*(?:[(·•]\s*\d+[a-z]*|[.…]))|ctrl\+c to (?:interrupt|stop)|running\s+(?:background\s+)?(?:command|task|subagent|process)[.…]?/i.test(cleanScreen) ||
    /^[ \t]*(?:[•●*o-][ \t]*)?\[(?:\d{1,2}:\d{2}:\d{2}(?:\s*[ap]m)?|task-[a-z0-9_-]+|\d+)\]\s+[^\n]+?\brunning(?:\s*\([^)]*\))?\s*$/im.test(cleanScreen)
  ) return "RUNNING";
  // Idle composers seen in tmux on 2026-10-14: a prompt inside a frame (Droid "│ > Try", Grok "│ ❯"),
  // Cursor's "→ Plan, search, build anything" and Oh My Pi's "π >" input line.
  if (/(?:^|\n)\s*(?:[│┃]\s*)?[❯›>]\s*[^\n]*$/m.test(screen) || /plan, search, build anything|(?:^|\n)\s*π >/i.test(screen)) return "IDLE";
  return "UNKNOWN";
}

/**
 * A Claude pane's state with Claude's own session status over the room screen: busy is running, a screen that only looks
 * busy is idle, and an idle Claude is idle when the screen cannot tell (R9-9, 28/10: a browser-attached pane's screen, rebuilt
 * from the output tail, lost its idle composer and four prompts to Alex/Hugo were refused as not ready). A question stays one.
 * 16/11 (Dino/Cody): "shell" (turn done, a background shell still running) takes prompts, so it is idle too.
 * 23/12 (Alex/Bob): "waiting" is a question whatever the screen lost: "enter to selec " read idle and the operator's pick was refused 3 times.
 */
export function claudeRoomState<S extends string>(state: S, native: { busy: boolean; status: string | null }): S | "RUNNING" | "IDLE" | "WAITING_FOR_INPUT" {
  if (native.busy) return "RUNNING";
  if (native.status === "waiting") return "WAITING_FOR_INPUT";
  return state === "RUNNING" || (state === "UNKNOWN" && (native.status === "idle" || native.status === "shell")) ? "IDLE" : state;
}

export function roomTerminalCommands(screen: string): string[] {
  return [...new Set(screen.match(/\/[a-z][a-z0-9_-]*(?=\s|$)/gi) ?? [])].slice(0, 100);
}

/** The server becomes idle before a fresh OpenCode attach renders its input. */
export function roomOpenCodeTerminalState(screen: string, isTurnActive: boolean, advertisedModes: string[]) {
  if (isTurnActive) return "RUNNING" as const;
  if (roomTerminalState(screen) === "WAITING_FOR_INPUT") return "WAITING_FOR_INPUT" as const;
  return roomTerminalMode("cli:opencode", screen, advertisedModes) ? "IDLE" as const : "UNKNOWN" as const;
}

// Claude Code lists background agents below its footer ("● main", then "◯ Plan  Inspecting…  7m 13s"),
// as the web pane reads it in apps/web/src/features/terminal-pane/claude-agent-panel.ts.
const CLAUDE_PANEL_MAIN_ROW = /^\s*(?:❯\s*)?[●◯◉○]\s*main(?:\s{2,}\S.*)?$/;
const CLAUDE_PANEL_FOOTER = /shift\+tab to cycle|\? for shortcuts|← (?:for|\d+) agents?|esc to (?:interrupt|…)|(?:bypass permissions|plan mode|accept edits|auto mode) on/i;
const CLAUDE_MODE_LABEL = /^(?:⏵⏵|⏸)\s*(accept edits|plan mode|bypass permissions|auto mode|manual mode) on\b/;
const CLAUDE_MODES: Record<string, string> = {
  "plan mode": "plan", "accept edits": "accept edits", "bypass permissions": "bypass permissions", "auto mode": "auto", "manual mode": "default"
};

/** Claude's normalized footer and prompt lines, without the background agent panel below them. */
function claudeFooterLines(screen: string): string[] {
  const lines = screen.split(/\r?\n/);
  for (let index = lines.length - 1; index >= Math.max(0, lines.length - 20); index--) {
    if (!CLAUDE_PANEL_MAIN_ROW.test(lines[index]!)) continue;
    const above = lines.slice(0, index).filter((line) => line.trim()).slice(-2);
    if (above.some((line) => CLAUDE_PANEL_FOOTER.test(line))) lines.length = index;
    break;
  }
  return lines.map((line) => line.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** The modes Copilot, Cursor, Grok and Antigravity write on their rail, as Shift+Tab cycles them (tmux 2026-12-22). */
export const RAIL_MODES: Readonly<Record<string, string[]>> = {
  "cli:copilot": ["interactive", "plan", "autopilot"],
  "cli:cursor": ["agent", "plan", "debug", "ask"],
  "cli:grok": ["build", "plan"],
  "cli:gemini": ["default", "accept-edits", "auto", "plan"]
};

function railMode(runtimeId: string, screen: string): string | null {
  const modes = RAIL_MODES[runtimeId]!;
  const rows = withPlainComposer(screen).split("\n").filter((row) => row.trim());
  const segments = (row = "") => row.toLowerCase().split(/\s{2,}|·|[─╰╯]/).map((part) => part.trim()).filter(Boolean);
  // Grok ends its composer box with "Grok 4.7 (high) · plan · always-approve ─╯"; without a segment it builds.
  if (runtimeId === "cli:grok") {
    const rail = rows.slice(-4).findLast((row) => /^\s*╰─.*─╯\s*$/.test(row));
    return rail ? segments(rail).includes("plan") ? "plan" : "build" : null;
  }
  // Cursor writes "Plan (shift+tab to cycle)" below its composer and nothing in Agent mode.
  if (runtimeId === "cli:cursor") {
    const at = rows.findLastIndex((row) => /^\s*❯/.test(row));
    return at < 0 ? null : rows.slice(at + 1).map((row) => row.toLowerCase().split("(")[0]!.trim()).find((label) => modes.includes(label)) ?? "agent";
  }
  const mode = segments(rows.at(-1)).find((part) => modes.includes(part));
  if (mode || runtimeId !== "cli:gemini") return mode ?? null;
  // Antigravity's default mode shows only "<model> · <effort>"; a narrow pane drops that and leaves the composer's "> Accept-edits mode: …".
  if (rows.at(-1)?.includes(" · ")) return "default";
  const composer = rows.slice(-4).findLast((row) => /^\s*>/.test(row))?.toLowerCase().trim().split(" ") ?? [];
  return composer[2] === "mode:" && modes.includes(composer[1]!) ? composer[1]! : null;
}

export function roomTerminalMode(runtimeId: string, screen: string, advertisedModes: string[] = []): string | null {
  if (runtimeId === "cli:opencode") {
    // OpenCode 2's sidebar sits right of its footer's "ctrl+p commands" (rc3 Windows 17/12): read the main column only.
    const rows = screen.split(/\r?\n/);
    const end = rows.findLast((line) => /ctrl\+p commands/i.test(line))?.toLowerCase().lastIndexOf("ctrl+p commands") ?? -1;
    if (end >= 0) screen = rows.map((line) => line.slice(0, end + "ctrl+p commands".length)).join("\n");
    // Narrow panes wrap the mode independently from the model/provider
    // columns (e.g. "Buil" then "d"). Require the complete empty composer
    // frame and shortcut footer; server idle alone never proves readiness.
    const lines = screen.toLowerCase().split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(-9);
    const border = lines.findLastIndex(line => /^╹[▀━─]{3,}$/.test(line));
    if (border === lines.length - 2 && /^(?:\/|~\/|[a-z]:\\).*(?:\btab agents\b|\d+(?:\.\d+)?[kmb]? \((?:100|\d{1,2})(?:\.\d+)?%\)).*\bctrl\+p commands$/.test(lines[border + 1] ?? "") && /^[┃│║]$/.test(lines[border - 1] ?? "")) {
      let start = border - 2;
      while (start >= 0 && /^[┃│║]\s+\S/.test(lines[start]!)) start--;
      const rows = lines.slice(start + 1, border - 1);
      if (/^[┃│║]$/.test(lines[start] ?? "") && rows.length >= 1 && rows.length <= 3) {
        const label = rows.map(line => line.match(/^[┃│║]\s+(\S+)/)?.[1] ?? "").join("");
        const mode = advertisedModes.find(mode => mode.toLowerCase() === label);
        if (mode) return mode;
      }
    }
  }
  const footer = screen.split(/\r?\n/).map((line) => line.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean).slice(-4);
  if (runtimeId === "cli:claude") {
    const rail = claudeFooterLines(screen).slice(-4);
    // The mode label opens the footer even when background shells drop its hints ("⏵⏵ bypass permissions on · 3 shells").
    const label = rail.map((line) => CLAUDE_MODE_LABEL.exec(line)?.[1]).findLast(Boolean);
    if (label) return CLAUDE_MODES[label] ?? null;
    for (const line of [...rail].reverse()) {
      const context = rail.join(" ");
      if (!context.includes("for agents")) continue;
      if (context.includes("shift+tab to cycle")) {
        for (const [label, mode] of [["plan mode on", "plan"], ["accept edits on", "accept edits"], ["bypass permissions on", "bypass permissions"], ["auto mode on", "auto"]]) {
          if (line.includes(label!)) return mode!;
        }
      }
      if (line.includes("? for shortcuts")) return "default";
    }
    return null;
  }
  const text = footer.join("\n");
  if (RAIL_MODES[runtimeId]) {
    const mode = railMode(runtimeId, screen);
    if (mode) return mode;
  }
  if (runtimeId === "cli:opencode") {
    const hasAgentHint = /\btab agents\b/.test(text);
    return advertisedModes.find((mode) => footer.some((line, index) => {
      const label = line.replace(/^[┃│║]\s*/, "");
      const hasSeparator = label.startsWith(`${mode.toLowerCase()} · `);
      if (!hasSeparator && !label.startsWith(`${mode.toLowerCase()} `)) return false;
      // Compact OpenCode panes can omit the shortcut row. Require the empty
      // input rail and its closing border together, optionally followed by
      // the native cwd/context status row, never a historical
      // "▣ Build · model · 1.9s" result or prose mentioning a mode.
      return (hasAgentHint && hasSeparator) || (/^[┃│║]\s/.test(line) &&
        /^[┃│║]$/.test(footer[index - 1] ?? "") &&
        /^╹[▀━─]{3,}$/.test(footer[index + 1] ?? "") &&
        (index + 2 === footer.length || (index + 3 === footer.length &&
          /^(?:\/|~\/|[a-z]:\\)\S*(?: [^\r\n]*)? \d+(?:\.\d+)?[kmb]? \((?:100|\d{1,2})(?:\.\d+)?%\)(?: ctrl\+p commands)?$/.test(footer[index + 2] ?? ""))));
    })) ?? null;
  }
  // Codex's normal composer has no "Default mode" badge. Require its empty
  // prompt and model/cwd footer together; a menu or unsubmitted slash command
  // does not prove the default collaboration mode.
  if (runtimeId === "cli:codex") {
    const promptAt = footer.findLastIndex(line => /^›/.test(line));
    const controls = promptAt >= 0 ? footer.slice(promptAt + 1) : footer;
    // The native badge can share the model/cwd status line on wide panes.
    // Require the cycle hint so prose or slash-command suggestions cannot
    // masquerade as the active mode.
    if (controls.some(line => /\bplan mode \(shift\+tab to (?:cycle|switch)\)/.test(line))) return "plan";
    if (promptAt >= 0 && /^›\s*ask codex to do anything$/.test(footer[promptAt]!) &&
      controls.some(line => /^gpt-[\w.-]+\s+\w+\s*[·•]\s*\//.test(line))) return "default";
    return null;
  }
  // Rails captured from the installed TUIs (omp 18.6, qodercli 1.1.58, droid 0.234); prose never matches.
  const recent = screen.split(/\r?\n/).map((line) => line.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean).slice(-10);
  if (runtimeId === "cli:omp") {
    // Status rail "π > ⟳ <model> > 🗺 Plan > 📁 /etc ▶─…": absent in Build, and "🗺 Plan ⏸" once paused (19.1).
    const rail = recent.findLast((line) => /^π\s*>/.test(line));
    const plan = rail?.match(/🗺\s*plan\b\s*(⏸)?/);
    return rail ? (plan ? (plan[1] ? "paused" : "plan") : "build") : null;
  }
  if (runtimeId === "cli:qoder") {
    // Mode rail "YOLO Shift+Tab to Auto Mode | plan on"; the default mode shows only its hint.
    const rail = recent.findLast((line) => /shift\+tab to /.test(line));
    if (!rail) return null;
    if (/\|\s*plan on\b/.test(rail)) return "plan";
    return rail.match(/^(yolo|auto mode|don't ask|accept edits)\s+shift\+tab to /)?.[1] ?? (rail.startsWith("shift+tab to ") ? "default" : null);
  }
  if (runtimeId === "cli:droid") {
    // Spec mode titles the composer box; the autonomy rail is always present (narrow panes clip it to "Auto…").
    if (recent.some((line) => /^╭─+\s*spec\s*─/.test(line))) return "plan";
    return recent.some((line) => /^auto(?: \((?:off|low|medium|high)\)(?:\s|$)|…)/.test(line)) ? "build" : null;
  }
  if (runtimeId === "cli:deepseek") {
    const match = text.match(/(?:^|\[)\s*(workspace|read[- ]only|ask|auto|yolo|plan)\s*[·•](?:\s*ready\b|.*shift\+tab)/m);
    if (match?.[1]) return match[1].replace(" ", "-");
    return text.match(/\b(workspace|read-only|yolo|plan)\b/i)?.[1]?.toLowerCase() ?? null;
  }
  return text.match(/\b(plan|build|default|auto|yolo|ask|auto edit)\s*(?:mode|on)\b/i)?.[1]?.toLowerCase() ?? null;
}

/** Mirrors the native floating Stop control: the TUI's own interrupt key (see cliTurnInterruptKey). */
export function roomTerminalInterruptKey(runtimeId: string): string {
  return cliTurnInterruptKey(runtimeId) === "escape" ? "\u001b" : "\u0003";
}

/**
 * Text followed by Enter goes as a bracketed paste, like the local composer: Claude Code reads unbracketed text of
 * about 60+ characters that arrives in one read with its Enter as a paste and drops the Enter, leaving a draft
 * (scheduled tasks 2026-10-20). Single-key menu answers and answers without Enter stay keys.
 */
export function roomAnswerInput(answer: string, submit: boolean): string {
  return submit && answer.length > 1 ? `\u001b[200~${answer}\u001b[201~` : answer;
}

/**
 * The CLI's composer is empty: its last prompt row is bare, or carries only Claude Code's status of the finished turn ("❯ Cogitated for 18s ·
 * done 5:49 PM", "❯ Churned for 45s · done 6:46 PM · 1 sh↓ …"): 28/10 a scheduled task and held texts waited on such idle panes as if they held a draft.
 */
export function roomComposerEmpty(screen: string): boolean {
  screen = withPlainComposer(screen);
  const lines = screen.split("\n").filter((line) => line.trim());
  const tail = lines.slice(-6).join("\n");
  if (CODEX_PLACEHOLDER_ROW.test(tail) || openCodeComposerEmpty(tail)) return true;
  // The composer is the screen's last prompt row, whatever follows it: on 31/10 Claude Code listed a background shell under its footer,
  // five rows pushed Alex/Emma's empty "❯" out of a 6-line window, and every brief kick waited 7 hours. Claude's panel rows ("❯ ● main") are no composer.
  const prompt = lines.slice(-24).findLast((line) => /^[ \t\u00a0]*[❯›>]/.test(line) && !CLAUDE_PANEL_MAIN_ROW.test(line));
  return prompt !== undefined && (EMPTY_PROMPT_ROW.test(prompt) || AGY_MODE_ROW.test(prompt) || CLAUDE_PLACEHOLDER_ROW.test(prompt)
    // Qwen and Qoder draw their placeholder past an extra cursor cell ("*   Type your message"); typed text follows after one space.
    || (/^\s*[❯>] {3}\S/.test(prompt) && TYPE_MESSAGE.test(prompt)));
}
/**
 * Antigravity's (cli:gemini) empty composer shows its mode: "> Accept-edits mode: file edits auto-approved (shift+tab to cycle)"
 * (1.4.12; "> Accept-edits mode" before; also Plan, Auto and "Best-of-N"). 1/11 the Crypto task VCLveLP_3o8g waited on idle Crypto/Andy as if it held a draft.
 * A narrow pane cuts the hint ("> Accept-edits mode: file edits auto-approve...", 48 columns).
 * shortcut: a draft typed word for word as the hint reads as empty, like Codex's placeholder.
 */
const AGY_MODE_ROW = /^[ \t\u00a0]*>[ \t\u00a0]+[A-Z][a-z]*(?:-[A-Za-z]+)* mode(?:: [^\n]*(?:\(shift\+tab to cycle\)|\.\.\.))?[ \t\u00a0]*$/;
/**
 * Why text typed now would not start a turn, from what the screen shows around its composer: the CLI's spinner right above the
 * composer box, or a composer holding text (a draft, a menu). Null when the composer is bare or not on screen (a lost composer is no
 * evidence: R9-9). 31/10 Alex/Max: Nous's text was typed while Claude worked and stayed an unsent draft.
 */
export function roomComposerNotReady(screen: string): string | null {
  screen = withPlainComposer(screen);
  const lines = screen.split("\n").filter((line) => line.trim());
  const at = lines.findLastIndex((line, index) => index >= lines.length - 24 && /^[ \t\u00a0]*[❯›>]/.test(line) && !CLAUDE_PANEL_MAIN_ROW.test(line));
  if (at < 0) return null;
  let above = at - 1;
  while (above >= 0 && isRuleRow(lines[above])) above--;
  if (above >= 0 && roomTerminalState(lines[above]!) === "RUNNING") return "its CLI is working";
  return roomComposerEmpty(screen) ? null : "its composer holds text";
}
/**
 * An empty prompt row. It may also carry only Claude Code's status of the finished turn: any capitalised verb ending -ed, accented ones too
 * ("❯ Sautéed for 40s · done 3:31 AM · 1 shell still running", 31/10 Alex/Emma), or its "new task? /clear to save 122.2k tokens" hint
 * (31/10 03:15 BKK Cleo/Kate; 1.1M counts too).
 */
const EMPTY_PROMPT_ROW = /^[ \t\u00a0]*[❯›>][ \t\u00a0]*(?:\p{Lu}\p{Ll}+ed for (?:\d+h ?)?(?:\d+m ?)?\d+s(?: · [^\n]*)?|new task\? \/clear to save [\d.]+[kM]? tokens)?[ \t\u00a0]*$/u;

/**
 * OpenCode 2's input box: rows starting "┃" above its "┃ Build · <model>" status row; rows that are empty or show its "Ask anything…"
 * placeholder are an empty composer (30/10 11:32 BKK: task Q9kP5IL44A-W waited on Alex/Bob's idle OpenCode as if it held a draft).
 */
function openCodeComposerEmpty(tail: string): boolean {
  const box = openCodeBox(tail);
  return box.length > 0 && box.every((row) => row === "" || /^Ask anything…/.test(row));
}

/** The rows of OpenCode 2's input box, top down, trimmed; none without its status row. */
function openCodeBox(tail: string): string[] {
  const lines = tail.split("\n");
  // 16/12 a status row read "┃ Claude Opus 4.6 (Amazon… · low" (no agent name): the row right above the box's "╹▀" border is its status row too.
  const status = lines.findLastIndex((line, at) => /^[ \t\u00a0]*┃[ \t\u00a0]+(?:Build|Plan)\b(?:[^\n]* · |[ \t\u00a0]{2,}\S)/.test(line)
    || (/^[ \t\u00a0]*┃[ \t\u00a0]+\S/.test(line) && /^[ \t\u00a0]*╹▀/.test(lines[at + 1] ?? "")));
  const box: string[] = [];
  for (let at = status - 1; at >= 0 && /^[ \t\u00a0]*┃/.test(lines[at]!); at--) box.unshift(lines[at]!.replace(/^[ \t\u00a0]*┃/, "").trim());
  return box;
}

/**
 * Claude Code's dim placeholders of an empty composer ("Resend your message to try again" after "API Error: Connection lost mid-response",
 * 'Try "…"' suggestions, the queued-messages hint): 23/11 every prompt to Jack (Job Copilot) was refused "its composer holds text" for 4 h.
 * Cursor's and Droid's follow them. shortcut: a draft typed word for word as a placeholder reads as empty; the undimmed read (cli-prompt-submit) still tells them apart.
 */
const CLAUDE_PLACEHOLDER_ROW = /^[ \t\u00a0]*[❯>][ \t\u00a0]*(?:Resend your message to try again|Try "[^"\n]*"|Press up to edit queued messages|Plan, search, build anything|Add a follow-up(?: +ctrl\+c to stop)?|Droid will research and plan before making changes|Enter to steer · Ctrl\+Enter to queue)[ \t\u00a0]*$/;

/**
 * Codex's dim placeholder of an empty composer (0.152 rotates a list, 0.165 shows "Ask Codex to do anything"): 29/10 the kits task
 * tC05_57xRiBO waited on Alex/Kate's idle Codex as if it held a draft. shortcut: a draft typed word for word as a placeholder reads as
 * empty; the undimmed read (cli-prompt-submit) still tells them apart.
 */
const CODEX_PLACEHOLDER_ROW = /^[ \t\u00a0]*›[ \t\u00a0]*(?:Ask Codex to do anything|Explain this codebase|Summarize recent commits|Implement \{feature\}|Find and fix a bug in @filename|Write tests for @filename|Improve documentation in @filename|Run \/review on my current changes|Use \/skills to list available skills|Check recently modified functions for compatibility|How many files have been modified\?|Will this algorithm scale well\?)[ \t\u00a0]*$/m;

/**
 * Whether the composer (the last prompt line and the lines wrapped under it) still holds the typed text: its end, or
 * Claude's "[Pasted text #N]" placeholder (OpenCode 2: its ┃ box, or "[Pasted ~N lines]"). Spaces are ignored, so wrapping does not matter; the last marker is the
 * composer because earlier prompts echo above it.
 */
export function roomComposerHolds(screen: string, typed: string): boolean {
  const held = composerText(screen);
  return held !== "" && (held.endsWith(compactSpaces(typed).slice(-32)) || PASTE_PLACEHOLDER.test(held));
}
/** Whether the last rows show a long paste's placeholder: Claude's "[Pasted text #N]" or OpenCode's "[Pasted ~N lines]". */
export const roomShowsPastePlaceholder = (screen: string): boolean => /\[Pasted text #\d+|\[Pasted ~?\d+ lines?\]/.test(screen.split("\n").slice(-8).join("\n"));
/**
 * The composer shows nothing but a typed text: all of it, or the end of a long one scrolled to its end (Claude Code 2.1.307), at least 32
 * characters of it. Never a paste placeholder, which could be anyone's paste.
 */
export function roomComposerShowsOnly(screen: string, typed: string): boolean {
  const held = composerText(screen);
  const whole = compactSpaces(typed);
  return held !== "" && held.length >= Math.min(whole.length, 32) && whole.endsWith(held);
}
const compactSpaces = (value: string) => value.replace(/\s+/g, "");
// Codex 0.166 shows a long paste as "[Pasted Content 1532 chars]".
const PASTE_PLACEHOLDER = /^\[Pasted(?:text#\d+(?:\+\d+lines)?|~?\d+lines?|Content\d+chars)\](?:#\d+)?$/;
/**
 * Codex's footer right under its composer, no blank row between (real 0.165/0.166 screens): "  GPT-5.5 default · ~/proj",
 * "  ← for agents · ? for shortcuts". 3/11 20:41 UTC Bruno/Oscar: read as part of the draft, a Nous text that stayed in the
 * composer looked sent, so no Enter was pressed again and no pane-draft line reached Nous.
 */
const CODEX_FOOTER_ROW = /^[ \t\u00a0]*(?:gpt-[\w.-]+(?: [\w-]+)* · |[←?] for )/i;
/** The composer's text without spaces ("" when empty): OpenCode 2's box, else the last prompt line and the lines wrapped under it. */
function composerText(screen: string): string {
  screen = withPlainComposer(screen);
  // R43-2: OpenCode 2's box (real PTY 2/11: a multi-line paste reads "[Pasted ~3 lines]").
  const box = compactSpaces(openCodeBox(screen).filter((row) => !/^Ask anything…/.test(row)).join(""));
  if (box) return box;
  const lines = screen.split("\n");
  const at = lines.findLastIndex((line) => /^[ \t\u00a0]*[❯›>]/.test(line));
  if (at < 0) return "";
  const composer = [lines[at]!];
  for (const line of lines.slice(at + 1)) {
    if (!line.trim() || isRuleRow(line) || CODEX_FOOTER_ROW.test(line)) break;
    composer.push(line);
  }
  return compactSpaces(composer.join("")).slice(1);
}

const FINGERPRINT_TAIL_CHARS = 800;
/**
 * Identifies the question a CLI is showing: the last non-blank characters of the redacted screen.
 * An answer decided on one inspection is refused when the screen now shows another question.
 */
export function roomPromptFingerprint(redactedScreen: string): string {
  const lines = redactedScreen.split("\n").map(fingerprintLine).filter(Boolean);
  // 14/11 REVIEW item 5 (4 answers refused 13/11 at ~2 min): Claude's "will automatically block this request in 0:28" ticks every second, so the
  // same question never matched its own fingerprint; the countdown (wrapped or not) is not part of the question.
  // nous_msg:1d430271 review: the bottom of the screen without whitespace, so the same question rewrapped at another width matches.
  const question = lines.join("\n").replace(/(automatically \w+ this request\s+in\s+)\d+:\d{2}/gi, "$1-:--").replace(/\s+/g, "").slice(-FINGERPRINT_TAIL_CHARS);
  return createHash("sha256").update(question).digest("hex").slice(0, 16);
}
/**
 * A screen line without what a CLI redraws while the question stays (operator nous_msg:1d430271, an idle OpenCode pane's approved
 * answer refused as "prompt changed"): frames, bars and spinner glyphs, and only the status rows' own meters: "(… esc to interrupt)",
 * "· 5.5s · 140.7 tok/s", "13,724 tokens", "7% used", "$0.12 spent", "97% context left", "13.7K (7%) ctrl+p" and an MCP row's state.
 * The question's own words, numbers, times and option marks (●/○) stay, so two questions that differ there never match.
 */
function fingerprintLine(line: string): string {
  return line
    .replace(/[\u2500-\u259f\u2800-\u28ff✻✶✳✢✽✺✹✷·•⏺]/g, " ")
    .replace(/\([^()]*\besc to interrupt\)/gi, "(esc to interrupt)")
    .replace(/(?:(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s\s+)?\d+(?:\.\d+)?\s*tok\/s\b/g, "# tok/s")
    .replace(/(^|\s{2,})(?:\d[\d,.]*[kKmM]?\s+tokens|\d+%\s+used|\$\d[\d,.]*\s+spent)\s*$/, "$1#")
    .replace(/\b\d+%\s+context left\b/g, "# context left")
    .replace(/\d[\d,.]*[kKmM]?\s*\(\d+%\)(?=\s+ctrl\+p\b)/g, "#")
    .replace(/(\s{2,})(?:Connected|Connecting|Disconnected|Disabled|Failed|Needs auth(?:entication)?)\s*$/, "$1~")
    .replace(/\s+/g, " ").trim();
}

/** A permission or confirmation prompt (as opposed to a session or model picker). */
export function roomApprovalPromptCue(screen: string): boolean {
  const recent = screen.split("\n").slice(-30).join("\n");
  return /allow (?:once|always)|approve|do you want to (?:proceed|make this edit|run|create|allow|apply|delete|overwrite)|would you like to (?:run|proceed|apply|make)|permission|yes, and (?:don't|do not) ask again|\((?:y\/n|yes\/no)\)|\[(?:y\/n|yes\/no)\]|press enter to confirm|confirm (?:this|the) (?:action|command|change)/i.test(recent);
}

/** The CLI answered a typed slash command with "unknown command". */
export const roomCommandRejected = (screen: string): boolean =>
  /unknown command|unrecognized command|invalid slash command/i.test(screen);

// Chrome a TUI draws around its answer: borders, the composer and footer hints.
const CHROME = /^[\s│┃║╭╮╰╯─━═┌┐└┘├┤┬┴┼|>❯›π.·…]*$|shortcuts|esc to|ctrl\+|tab to|send a message|type your message|ask anything|\d+(?:\.\d+)?k? tokens|context left|% context/i;
export const screenChrome = (line: string): boolean => CHROME.test(line);

/** A lone answer to a CLI menu, never a prompt. */
export const cliMenuKey = (text: string): boolean => /^\s*(?:\d{1,2}|[yn]|yes|no|skip|cancel)\s*$/i.test(text);
