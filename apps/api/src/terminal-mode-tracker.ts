// DEC private modes a CLI sets once at start and a reattaching xterm must re-enter when the bounded transcript tail has
// dropped that set: alternate screen, mouse tracking and its encodings, focus events, bracketed paste, cursor-key mode.
// Transient ones (?25 cursor, ?2026 synchronized output) are left to the tail itself.
const REPLAY_MODES = new Set([1, 9, 47, 1000, 1002, 1003, 1004, 1005, 1006, 1015, 1016, 1047, 1049, 2004]);
// eslint-disable-next-line no-control-regex -- ESC starts the sequences this reads
const MODE_SEQUENCE = /\x1b\[\?([\d;]+)([hl])|\x1bc/g;
// eslint-disable-next-line no-control-regex -- ESC starts the sequences this reads
const PARTIAL_SEQUENCE = /\x1b(?:\[\??[\d;]*)?$/;

export interface TerminalModeState { set: Set<number>; carry: string }

export function trackTerminalModes(state: TerminalModeState | undefined, data: string): TerminalModeState {
  const next = state ?? { set: new Set<number>(), carry: "" };
  const text = next.carry + data;
  for (const match of text.matchAll(MODE_SEQUENCE)) {
    if (!match[1]) {
      next.set.clear(); // RIS resets every mode
      continue;
    }
    for (const part of match[1].split(";")) {
      const mode = Number(part);
      if (!REPLAY_MODES.has(mode)) continue;
      if (match[2] === "h") next.set.add(mode);
      else next.set.delete(mode);
    }
  }
  // A sequence split across two output chunks completes on the next one.
  next.carry = PARTIAL_SEQUENCE.exec(text)?.[0] ?? "";
  return next;
}

export function terminalModePreamble(state: TerminalModeState | undefined): string {
  return state ? [...state.set].sort((a, b) => a - b).map((mode) => `\x1b[?${mode}h`).join("") : "";
}
