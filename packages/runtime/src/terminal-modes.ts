/** DEC private modes a CLI sets once at start and a transcript replay must restore (mouse, alt screen, paste, cursor, focus), with
 * their power-on state: only modes that differ from it are carried. Operator nous_msg:8cc047a3abc64287982d92d5 («γενικό για όλα τα CLI»). */
const restoredModeDefaults = new Map<number, boolean>([
  [1, false], [7, true], [25, true], [47, false], [1000, false], [1002, false], [1003, false], [1004, false], [1005, false],
  [1006, false], [1015, false], [1047, false], [1049, false], [2004, false]
]);

const altScreenFirst = (mode: number) => ([47, 1047, 1049].includes(mode) ? 0 : 1);

/** Folds `text` after the carried `prior` prefix (this function's own output) and returns the prefix that restores the open modes.
 * shortcut: a sequence split across the fold boundary or a soft reset (CSI ! p) is missed; carry a parser tail if a CLI shows it. */
export function foldTerminalModes(prior: string, text: string): string {
  const state = new Map<number, boolean>();
  // eslint-disable-next-line no-control-regex -- DEC mode escapes are what this reads
  for (const match of `${prior}${text}`.matchAll(/\x1b\[\?([\d;]+)([hl])|\x1bc/g)) {
    if (!match[1]) { state.clear(); continue; } // RIS: full reset to power-on modes
    for (const param of match[1].split(";")) {
      const mode = Number(param);
      if (restoredModeDefaults.has(mode)) state.set(mode, match[2] === "h");
    }
  }
  // Alt screen first, so the modes after it apply to the screen the replay draws on.
  return [...state].filter(([mode, on]) => restoredModeDefaults.get(mode) !== on)
    .sort(([left], [right]) => altScreenFirst(left) - altScreenFirst(right) || left - right)
    .map(([mode, on]) => `\x1b[?${mode}${on ? "h" : "l"}`).join("");
}
