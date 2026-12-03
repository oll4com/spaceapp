import type { SpaceNotification } from "@space/contracts";
import { paneLabel } from "./digest.js";
import type { BoardPaneInput } from "./pane-board.js";
import { awaitsOperator, STALE_WAIT_MS } from "./save-request.js";
import type { NousTurnItem } from "./turn-items.js";

/**
 * Daily Nous errors 30/11 (nous_msg:34afa01f «γιατι δεν εχεις ελενξει ολα τα room panes … ποια θελουν απο εσενα βοηθεια», and nous_msg:36ccec87):
 * Dino/Emma reported BLOCKED 29/11 19:07Z, Dino/Finn NEEDS_DECISION 18:53Z and 20:10Z (the 6 h test filling swap), Dino/Cody NEEDS_DECISION 17:26Z.
 * Each reached one inbox line and no act followed; after STALE_WAIT_MS `reportSettled` reads such a pane finished, so nothing brought it back
 * until the operator asked. A pane whose own newest report asks for help, untouched since, is a turn item until Nous moves it or records its wait.
 */
const ASKS = new Set(["BLOCKED", "NEEDS_DECISION"]);
/** How often an item nobody moved is listed again: each turn that lists it is held twice (NOUS_ITEM_HOLDS), so an hour keeps it from every tick. */
export const WAIT_RELIST_MS = 60 * 60_000;

export interface WaitReport { status: string; at: string; summary: string }
export interface UnansweredWaitsDeps {
  /** The pane agent's own newest work report (wiring `lastWorkReport`: no turn end, todo or heartbeat). */
  lastWorkReport(owner: string, paneId: string): Promise<WaitReport | null>;
  /** When the pane last got a prompt from anyone (queue-operator-grants `lastPromptAt`). */
  promptedAt(paneId: string): number;
  /** Nous's own pane notice: it holds nothing for the operator. */
  nousCard(item: SpaceNotification): boolean;
}

const hhmm = (iso: string) => iso.slice(11, 16);

export function createUnansweredWaits(deps: UnansweredWaitsDeps) {
  const listed = new Map<string, { at: string; listedAt: number }>();
  /** item key → the report it lists, until `listed` marks it. */
  const pending = new Map<string, { key: string; at: string }>();
  return {
    async due(owner: string, panes: readonly BoardPaneInput[], now: number): Promise<NousTurnItem[]> {
      const items: NousTurnItem[] = [];
      for (const input of panes) {
        const { pane, room, check } = input;
        // A working pane is moving; a decision or card the operator holds on it is theirs.
        if (pane.isClosed || input.state === "working" || input.decisions.length || input.notifications.some((item) => !deps.nousCard(item))) continue;
        // Cheap first: the board's newest report is the ask itself or the turn end that follows it, and at least STALE_WAIT_MS old.
        const board = input.report;
        if (!board || now - Date.parse(board.at) < STALE_WAIT_MS) continue;
        // Operator 3/12 («δεν μου εχει ερθει κανενα need you», 9 panes held on a closing question with no card): an answer ending on a question asks too.
        const question = board.status === "TURN_END" || board.status === "DONE" ? awaitsOperator({ status: board.status, summary: board.summary, body: board.body ?? null }, false) : null;
        if (!question && !(ASKS.has(board.status) || board.status === "TURN_END")) continue;
        const report = question ? board : ASKS.has(board.status) && board.source === "AGENT" ? board : await deps.lastWorkReport(owner, pane.id).catch(() => null);
        if (!report || (!question && !ASKS.has(report.status))) continue;
        const asked = Date.parse(report.at);
        if (now - asked < STALE_WAIT_MS || deps.promptedAt(pane.id) > asked) continue;
        // Nous recorded a look at it after the report: wait for that look (or for good when it set none). WAITING_OPERATOR holds only behind a card or decision (checked above).
        if (check && check.verdict !== "WAITING_OPERATOR" && Date.parse(check.checkedAt) > asked && check.verdict && (!check.nextCheckAt || Date.parse(check.nextCheckAt) > now)) continue;
        const key = `${owner}\u0000${pane.id}`, last = listed.get(key);
        if (last && last.at === report.at && now - last.listedAt < WAIT_RELIST_MS) continue;
        const label = `${room.name}/${paneLabel(pane)}`;
        pending.set(`wait:${pane.id}:${report.at}`, { key, at: report.at });
        items.push({ key: `wait:${pane.id}:${report.at}`, kind: "WAIT", pane: pane.id, paneName: label,
          line: `${label} (${pane.id}) · ${question ?? `reported ${report.status.toLowerCase().replace("_", " ")}`} at ${hhmm(report.at)} UTC ("${report.summary.replace(/\s+/g, " ")}"), `
            + `${Math.round((now - asked) / 60_000)} min with nothing sent to it and no wait recorded → help it now: fix what blocks it (send it the fix or its next step, `
            + "or brief a pane that can), answer its decision (space_send_to_pane / space_answer_pane, or space_ask_operator with your recommendation when it is the operator's), "
            + "or record its wait (space_pane_checked WAITING_DATE with nextCheckInMinutes; WAITING_OPERATOR only behind the operator's Needs you card or decision), "
            + "or, its task done and nothing left to wait on, save and close it (a future step goes into a task bound to it, which reopens it when due)" });
      }
      return items;
    },
    /** The turn that lists them started or queued: each is listed again only after WAIT_RELIST_MS while nobody moves it. */
    listed(items: readonly NousTurnItem[], now: number) {
      for (const item of items) { const entry = pending.get(item.key); if (entry) listed.set(entry.key, { at: entry.at, listedAt: now }); }
      pending.clear();
    },
    section: (items: readonly NousTurnItem[]) => items.length
      ? ["## Panes asking for help (their own blocked or needs-decision report, or an answer ending on a question, 30+ min with nothing sent to them and no wait recorded)", ...items.map((item) => `- ${item.line}`)].join("\n") : "",
  };
}
export type UnansweredWaits = ReturnType<typeof createUnansweredWaits>;
