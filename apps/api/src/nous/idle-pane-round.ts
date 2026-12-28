import { planIsParked } from "@space/contracts";
import type { BoardPaneInput } from "./pane-board.js";
import { DECLARE_TRIGGER } from "./date-park-reopen.js";
import { EVENT_WAIT_ASK } from "./save-request.js";
import type { NousTurnItem } from "./turn-items.js";

/**
 * Operator 15/12 09:24 WIB (engproj:-WkTg_6jDMi6) «πρεπει να εχεις περιοδικο ελεγχο σε ολα τα panes αυτη ειναι η δουλεια σου!!»: 8 panes sat idle
 * 2-11 h behind "checked/waiting" verdicts with no act. Each pane the Score's "Idle open panes" tile counts (idle past 60 min) is a hold-A item of the
 * standing tick until Nous acts on it; the alert line carries the tile's own count, so it is the number the operator sees in Score levers.
 */
export const IDLE_PANE_RELIST_MS = 60 * 60_000;

/** Close-guard holds whose next step is a wait or another list's line (save-request.ts CLOSEOUT_NEXT): an idle-round "save"/close on them is only refused (18/12, 27 times). */
export const IDLE_GUARD_HELD: ReadonlySet<string> = new Set(["plan-open", "awaits-operator", "waiting-operator", "card-check", "task", "scheduled", "browser-held", "managed", "always-on", "operator-test", "board-waits"]);

export interface IdleScorePane { id: string; label: string; detail: string }

/** 18/12 (nous_msg:ce6e1381): 27 saves/closes refused on idle panes the close guard holds; its own read (standing-orders.ts roomCloseouts, read only) leaves them out. */
export async function idleGuardHeld(scored: readonly IdleScorePane[], closeouts: () => Promise<Array<{ pane: { id: string }; closable: boolean; skip: string | null }>>): Promise<Map<string, string>> {
  if (!scored.length) return new Map();
  return new Map((await closeouts().catch(() => [])).flatMap((entry) => !entry.closable && entry.skip && IDLE_GUARD_HELD.has(entry.skip) ? [[entry.pane.id, entry.skip] as const] : []));
}

/** The plan's own record of a wait on someone else (plan-map.ts reads it the same way): no text to the pane moves it. */
const planWaits = ({ plan }: BoardPaneInput, now: number): boolean => Boolean(plan && (planIsParked(plan)
  || (plan.waitsOn && plan.waitsOn.kind !== "NOUS" && (plan.waitsOn.kind !== "DATE" || Date.parse(plan.waitsOn.until ?? "") > now))));

/** Operator 24/12: such a wait on an event, whose pane closes once its own trigger task watches it; the operator's waits are on cards, a parked plan's in its own checks. */
const eventWait = (input: BoardPaneInput, now: number): boolean => planWaits(input, now) && !planIsParked(input.plan!) && input.plan!.waitsOn!.kind !== "OPERATOR" && input.plan!.waitsOn!.kind !== "DATE";
/** An event wait is asked for its trigger once a day: a pane whose event no command can check stays open. */
const EVENT_RELIST_MS = 24 * 60 * 60_000;

export function idlePaneItems(args: {
  scored: readonly IdleScorePane[];
  /** Panes the close guard holds (pane id → its skip, IDLE_GUARD_HELD): left out of the round, but "plan-open" (21/12: 1478 of 1895 such rows stood in no other list, so nobody sent the next step). */
  held?: ReadonlyMap<string, string>; panes: readonly BoardPaneInput[]; now: number;
  /** When Nous last prompted the pane; when Space last listed it as an item (owner-scoped by the caller). */
  promptedAt(paneId: string): number; listedAt(paneId: string): number;
  /** The operator's hold on their own pane (operatorCloseHold), null for other panes. */
  operatorHold(input: BoardPaneInput): string | null;
}): { items: NousTurnItem[]; section: string } {
  const open = new Map(args.panes.map((input) => [input.pane.id, input]));
  const unfinished = (id: string) => args.held?.get(id) === "plan-open" && !planWaits(open.get(id)!, args.now);
  const forEvent = (id: string) => args.held?.get(id) === "plan-open" && eventWait(open.get(id)!, args.now);
  const leftOut = (id: string) => Boolean(args.held?.has(id)) && !unfinished(id) && !(forEvent(id) && args.now - args.listedAt(id) >= EVENT_RELIST_MS);
  const held = args.scored.filter((entry) => open.has(entry.id) && leftOut(entry.id));
  const unacted = args.scored.filter((entry) => open.has(entry.id) && !leftOut(entry.id) && open.get(entry.id)!.state !== "working" && args.now - args.promptedAt(entry.id) >= IDLE_PANE_RELIST_MS);
  const items = unacted.filter((entry) => args.now - args.listedAt(entry.id) >= IDLE_PANE_RELIST_MS).map((entry): NousTurnItem => {
    const input = open.get(entry.id)!;
    const name = `${input.room.name}/${entry.label}`;
    const hold = args.operatorHold(input);
    // 18/12 15:59Z: the report's quoted text (already on the pane's line under "Rooms and panes", never cut) and the act repeated in full made each line
    // ~1000 characters; 26 lines outgrew the standing orders' share of the 90k prompt and 11 idle panes went unseen.
    const facts = [input.state, entry.detail.split(" · ")[0], input.report ? `last report ${input.report.status} (its text: the pane's line under Rooms and panes)` : "no report",
      input.check?.verdict ? `your verdict ${input.check.verdict}${input.check.note ? ` "${input.check.note.replace(/\s+/g, " ")}"` : ""}` : null].filter(Boolean).join(" · ");
    const act = hold ? `the operator works there now (${hold}): flag only, space_pane_checked with what you saw; no text, no close until they stop`
      : forEvent(entry.id) ? `its plan [${input.plan!.id}] waits on ${input.plan!.waitsOn!.kind}, nothing reopens it: ${EVENT_WAIT_ASK}; ${DECLARE_TRIGGER}; never "save to memory" nor close it before that`
      : unfinished(entry.id) ? `its work is not finished${input.plan ? ` [${input.plan.id}]` : ""}, never "save to memory" nor close: send its next runnable step or "continue" (space_send_to_pane) · its question → space_answer_pane`
        + `${input.plan ? " · waits on someone → space_plan_update waitsOn" : ""} · waits for its own trigger task → ${DECLARE_TRIGGER} · needs the operator → a card`
      : "one act, not a verdict alone: next step or \"continue\" (space_send_to_pane) · its question → space_answer_pane · needs the operator → a card, or "
        + "WAITING_OPERATOR naming its notification: or nous_decision: id · waits for a date → WAITING_DATE to it, save, close (a task reopens it) · finished (no open step, last report DONE) → save, close · stuck → space_restart_pane";
    return { key: `idle:${entry.id}`, kind: "IDLE", pane: entry.id, paneName: name, ...((unfinished(entry.id) || forEvent(entry.id)) && input.plan ? { plan: input.plan.id } : {}), line: `${name} (${entry.id}) · ${facts}: ${act}.`, ...(hold ? { operator: true } : {}) };
  });
  const section = !unacted.length ? "" : [`## Idle panes past 60 min with no act from you: ${unacted.length} (Score levers "Idle open panes": ${args.scored.length}${held.length ? `; ${held.length} held by Space's close guard left out: ${held.map((entry) => `${entry.label} (${args.held!.get(entry.id)})`).join(", ")}, never "save to memory" nor close them` : ""}); a verdict holds none of them`,
    ...items.map((item) => `- ${item.line}`)].join("\n");
  return { items, section };
}
