import type { BoardPaneInput } from "./pane-board.js";
import type { NousTurnItem } from "./turn-items.js";

/**
 * Operator 15/12 09:24 BKK (engproj:-WkTg_6jDMi6) «πρεπει να εχεις περιοδικο ελεγχο σε ολα τα panes αυτη ειναι η δουλεια σου!!»: 8 panes sat idle
 * 2-11 h behind "checked/waiting" verdicts with no act. Each pane the Score's "Idle open panes" tile counts (idle past 60 min) is a hold-A item of the
 * standing tick until Nous acts on it; the alert line carries the tile's own count, so it is the number the operator sees in Score levers.
 */
export const IDLE_PANE_RELIST_MS = 60 * 60_000;

export interface IdleScorePane { id: string; label: string; detail: string }

export function idlePaneItems(args: {
  scored: readonly IdleScorePane[]; panes: readonly BoardPaneInput[]; now: number;
  /** When Nous last prompted the pane; when Space last listed it as an item (owner-scoped by the caller). */
  promptedAt(paneId: string): number; listedAt(paneId: string): number;
  /** The operator's hold on their own pane (operatorCloseHold), null for other panes. */
  operatorHold(input: BoardPaneInput): string | null;
}): { items: NousTurnItem[]; section: string } {
  const open = new Map(args.panes.map((input) => [input.pane.id, input]));
  const unacted = args.scored.filter((entry) => open.has(entry.id) && open.get(entry.id)!.state !== "working" && args.now - args.promptedAt(entry.id) >= IDLE_PANE_RELIST_MS);
  const items = unacted.filter((entry) => args.now - args.listedAt(entry.id) >= IDLE_PANE_RELIST_MS).map((entry): NousTurnItem => {
    const input = open.get(entry.id)!;
    const name = `${input.room.name}/${entry.label}`;
    const hold = args.operatorHold(input);
    const facts = [input.state, entry.detail.split(" · ")[0], input.report ? `last report ${input.report.status} "${input.report.summary.replace(/\s+/g, " ")}"${input.report.next ? `, next: ${input.report.next.replace(/\s+/g, " ")}` : ""}` : "no report",
      input.check?.verdict ? `your verdict ${input.check.verdict}${input.check.note ? ` "${input.check.note}"` : ""}` : null].filter(Boolean).join(" · ");
    const act = hold ? `the operator's pane (${hold}): flag only, space_pane_checked with what you saw; no text, no close`
      : "one act now, a verdict alone does not count: its next step (space_send_to_pane); \"continue\" if it stopped on a limit whose pool has room again; "
        + "a question it asks → space_answer_pane, or space_notify_operator / space_ask_operator (already on a card: space_pane_checked WAITING_OPERATOR naming the card's notification: or nous_decision: id); "
        + "finished (no open plan step AND its last report DONE) → \"save to memory\" then space_close_pane; stuck → space_restart_pane";
    return { key: `idle:${entry.id}`, kind: "IDLE", pane: entry.id, paneName: name, line: `${name} (${entry.id}) · ${facts}: ${act}.`, ...(hold ? { operator: true } : {}) };
  });
  const section = !unacted.length ? "" : [`## Idle panes past 60 min with no act from you: ${unacted.length} (Score levers "Idle open panes": ${args.scored.length}); a verdict holds none of them`,
    ...items.map((item) => `- ${item.line}`)].join("\n");
  return { items, section };
}
