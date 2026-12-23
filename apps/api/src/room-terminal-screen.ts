import headless from "@xterm/headless";
import type { PaneCliSession } from "@space/contracts";

/** Only confirmed dimensions of this host generation describe its replay. */
export function restoreRoomTerminalGeometry(generationId: string, restored: boolean,
  persisted: PaneCliSession["terminalGeometry"], initial?: { cols: number; rows: number }) {
  if (!restored) return initial ?? { cols: 100, rows: 30 };
  return persisted?.generationId === generationId ? { cols: persisted.cols, rows: persisted.rows } : null;
}

type ProjectedLine = NonNullable<ReturnType<headless.Terminal["buffer"]["active"]["getLine"]>>;

/**
 * A cell of a placeholder: faint, or the inverse cursor drawn over a placeholder's first letter (Cursor "[A]dd a follow-up", Droid).
 * Cursor's faint "→" that opens its empty composer stays, else the pane shows no composer at all.
 */
function placeholderCell(line: ProjectedLine, x: number, cell: ProjectedCell): boolean {
  if (!cell.isDim()) return Boolean(cell.isInverse() && line.getCell(x + cell.getWidth())?.isDim() && !line.getCell(x - 1)?.isInverse());
  return cell.getChars() !== "→" || line.translateToString(false, 0, x).trim() !== "";
}

/** Faint cells become spaces: a TUI draws placeholders and suggestions faint, never typed text. */
function undimmedLineText(line: ProjectedLine, trimRight: boolean): string {
  let text = "";
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    text += placeholderCell(line, x, cell) ? " ".repeat(cell.getWidth()) : cell.getChars() || " ";
  }
  return trimRight ? text.replace(/\s+$/u, "") : text;
}

/** A palette index (0-255) or a truecolor `#rrggbb`; the terminal's default colour is left out. */
export type TerminalColor = number | `#${string}`;
/** Adjacent cells of one style (SpaceApp Android R9): default attributes are left out, so a plain line is `[{ text }]`. */
export interface TerminalRun { text: string; fg?: TerminalColor; bg?: TerminalColor; bold?: true; dim?: true; italic?: true; underline?: true; inverse?: true }
type ProjectedCell = NonNullable<ReturnType<ProjectedLine["getCell"]>>;

function cellColor(cell: ProjectedCell, which: "Fg" | "Bg"): TerminalColor | undefined {
  const value = which === "Fg" ? cell.getFgColor() : cell.getBgColor();
  if (which === "Fg" ? cell.isFgRGB() : cell.isBgRGB()) return `#${value.toString(16).padStart(6, "0")}`;
  return (which === "Fg" ? cell.isFgPalette() : cell.isBgPalette()) ? value : undefined;
}

function sameRunStyle(left: TerminalRun, right: TerminalRun): boolean {
  return left.fg === right.fg && left.bg === right.bg && left.bold === right.bold && left.dim === right.dim
    && left.italic === right.italic && left.underline === right.underline && left.inverse === right.inverse;
}

/** The line's cells as runs, cut to `length` characters: the line's text is always a prefix of its cells. */
function lineRuns(line: ProjectedLine, omitFaint: boolean, length: number): TerminalRun[] {
  const runs: TerminalRun[] = [];
  let used = 0, lastKey = "";
  for (let x = 0; x < line.length && used < length; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const faint = omitFaint && placeholderCell(line, x, cell);
    let text = faint ? " ".repeat(cell.getWidth()) : cell.getChars() || " ";
    text = text.slice(0, length - used);
    used += text.length;
    const fg = faint ? undefined : cellColor(cell, "Fg");
    const bg = faint ? undefined : cellColor(cell, "Bg");
    const flags = faint ? 0 : (cell.isBold() ? 1 : 0) | (cell.isDim() ? 2 : 0) | (cell.isItalic() ? 4 : 0) | (cell.isUnderline() ? 8 : 0) | (cell.isInverse() ? 16 : 0);
    const key = `${fg ?? ""}|${bg ?? ""}|${flags}`;
    if (runs.length && key === lastKey) runs[runs.length - 1]!.text += text;
    else {
      const run: TerminalRun = { text };
      if (fg !== undefined) run.fg = fg;
      if (bg !== undefined) run.bg = bg;
      if (flags & 1) run.bold = true;
      if (flags & 2) run.dim = true;
      if (flags & 4) run.italic = true;
      if (flags & 8) run.underline = true;
      if (flags & 16) run.inverse = true;
      runs.push(run);
    }
    lastKey = key;
  }
  return runs;
}

function appendRuns(target: TerminalRun[], runs: TerminalRun[]) {
  const last = target.at(-1), [first, ...rest] = runs;
  if (last && first && sameRunStyle(last, first)) { last.text += first.text; target.push(...rest); }
  else target.push(...runs);
}

async function projectRoomTerminal(chunks: string[], cols: number, rows: number, unwrap: boolean, omitFaint: boolean, styled: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const terminal = new headless.Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
  try {
    // The host already retains at most 8 MiB. Cutting that replay again can
    // discard an unchanged composer or split an ANSI command, leaving only
    // animation deltas on an otherwise blank screen. Reject oversized input
    // instead of silently treating a partial reconstruction as current state.
    const replay = chunks.join("");
    if (Buffer.byteLength(replay, "utf8") > 8 * 1024 * 1024) throw new Error("Room terminal replay exceeds the projection limit.");
    // OSC 8 hyperlinks never reach the text, and registering each one was xterm's largest cost here (setHyperlink 15.3 s self time,
    // profile 2026-11-21). The styled projection keeps them: xterm underlines a linked cell.
    // eslint-disable-next-line no-control-regex -- terminal escape sequences are what this strips
    const content = styled ? replay : replay.replace(/\x1b\]8;[\x20-\x7e]*(?:\x07|\x1b\\)/g, "");
    // Fed in 64 KiB writes: xterm parses one write whole, so an 8 MiB replay in one write held the API's main thread 1.5 s (stable 4/11,
    // operator-approved change); between writes a cancellable read stops and other requests run. xterm's parser keeps its state across writes.
    const step = 64 * 1024;
    for (let at = 0; at < content.length; at += step) {
      signal?.throwIfAborted();
      await new Promise<void>((resolve) => terminal.write(content.slice(at, at + step), resolve));
    }
    signal?.throwIfAborted();
    const buffer = terminal.buffer.active;
    const lines: string[] = [];
    const runs: TerminalRun[][] = [];
    for (let index = 0; index < buffer.length; index++) {
      const line = buffer.getLine(index);
      const trimRight = !(unwrap && buffer.getLine(index + 1)?.isWrapped);
      const text = !line ? '' : omitFaint ? undimmedLineText(line, trimRight) : line.translateToString(trimRight);
      const lineStyle = styled && line ? lineRuns(line, omitFaint, text.length) : [];
      if (unwrap && line?.isWrapped && lines.length) { lines[lines.length - 1] += text; if (styled) appendRuns(runs[runs.length - 1]!, lineStyle); }
      else { lines.push(text); if (styled) runs.push(lineStyle); }
    }
    return { text: lines.join('\n'), runs };
  } finally { terminal.dispose(); }
}

/** Bounded, on-demand terminal projection; does not mount or resize the live pane. */
export async function projectRoomTerminalScreen(chunks: string[], cols = 100, rows = 30, unwrap = false, omitFaint = false, signal?: AbortSignal): Promise<string> {
  return (await projectRoomTerminal(chunks, cols, rows, unwrap, omitFaint, false, signal)).text;
}

/** The same projection with each line's runs of equal style too, from one replay, so `runs` are the lines of `text`. */
export function projectRoomTerminalRuns(chunks: string[], cols = 100, rows = 30, unwrap = false, omitFaint = false, signal?: AbortSignal): Promise<{ text: string; runs: TerminalRun[][] }> {
  return projectRoomTerminal(chunks, cols, rows, unwrap, omitFaint, true, signal);
}

export const TERMINAL_RUNS_MAX_LINES = 2_000;
export const TERMINAL_RUNS_MAX_BYTES = 256 * 1024;

/**
 * The runs for exactly the lines of `text` as it is sent (redacted): a line whose runs read otherwise goes as one plain run, so the
 * colours never carry text the answer left out; runs that are not this text's lines go out not at all. Past the bounds: TOO_LARGE.
 */
export function styledRunsFor(text: string, runs: TerminalRun[][] | undefined): { runs?: TerminalRun[][]; runsOmitted?: "TOO_LARGE" } {
  const lines = text.split("\n");
  if (!runs || runs.length !== lines.length) return {};
  if (lines.length > TERMINAL_RUNS_MAX_LINES) return { runsOmitted: "TOO_LARGE" };
  const aligned = lines.map((line, index) => runs[index]!.map((run) => run.text).join("") === line ? runs[index]! : line ? [{ text: line }] : []);
  return Buffer.byteLength(JSON.stringify(aligned), "utf8") > TERMINAL_RUNS_MAX_BYTES ? { runsOmitted: "TOO_LARGE" } : { runs: aligned };
}
