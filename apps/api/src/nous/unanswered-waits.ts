import { cutAtBoundary, NEEDS_YOU_BACK_REPLY_MS, NEEDS_YOU_TITLE_MAX, needsYouBackState, type NotificationRaiseInput, type SpaceNotification } from "@space/contracts";
import { agentNeedsYouKey, askQuestion } from "../pane-reports.js";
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
/** Operator 4/12 (Bruno/Iris stayed open after Nous resolved its Space-raised card): a Space-raised ask that ended without the operator's answer, still the pane's newest word, settles the pane with a DONE report so it saves and closes. */
export async function raisedWaitEnded(record: Pick<SpaceNotification, "roomId" | "paneId" | "payload">, reason: string, reportsOf: (paneId: string) => Promise<Array<{ at: string; status: string }>>, at = new Date().toISOString()) {
  const raised = record.payload.spaceRaisedWait;
  if (!record.paneId || !record.roomId || typeof raised !== "string") return null;
  // A pane that reported since (a failure, `--needs none`, new work) said where it stands; only its screen heartbeats leave the ask its newest word.
  if ((await reportsOf(record.paneId)).some((report) => report.at > raised && report.status !== "HEARTBEAT")) return null;
  return { roomId: record.roomId, paneId: record.paneId, at, source: "AUTO" as const, status: "DONE" as const,
    summary: `Its question to the operator ended without an answer (${reason.replace(/\s+/g, " ").slice(0, 300)}); nothing waits on the operator now.` };
}

export interface WaitReport { status: string; at: string; summary: string }
export interface UnansweredWaitsDeps {
  /** The pane agent's own newest work report (wiring `lastWorkReport`: no turn end, todo or heartbeat). */
  lastWorkReport(owner: string, paneId: string): Promise<WaitReport | null>;
  /** When the pane last got a prompt from anyone (queue-operator-grants `lastPromptAt`). */
  promptedAt(paneId: string): number;
  /** Nous's own pane notice: it holds nothing for the operator. */
  nousCard(item: SpaceNotification): boolean;
  /** Operator 4/12 («ό,τι περιμένει εμένα … needs you … notification … να ενημερώνει το nous»): the operator's Needs you card, raised by Space; false when this ask's card was raised before (a restart forgets `listed`). */
  raise?(card: NotificationRaiseInput): Promise<unknown>;
  /** Operator 5/12: whether the ask needs the operator's hands (hands-only `handsKind`); without it nothing is raised. */
  needsHands?(text: string): boolean;
}

const hhmm = (iso: string) => iso.slice(11, 16);
/** A Space-raised wait's body: what the pane works on, the whole question when the card had to shorten it, its report, and why Space raised it. */
export function spaceWaitBody(pane: { paneName?: string | null | undefined; title: string }, whole: string, summary: string, at: string): string {
  return [`About: ${pane.paneName ? `${pane.paneName} works on` : "The pane"} "${pane.title}"`, askQuestion(whole) === whole ? null : whole, summary === whole ? null : summary,
    `It asked at ${hhmm(at)} UTC; Nous was told and did not answer it or record a wait, so Space brings it to you. Your answer goes to the pane as its next prompt.`]
    .filter(Boolean).join("\n\n").slice(0, 2000);
}

export function createUnansweredWaits(deps: UnansweredWaitsDeps) {
  const listed = new Map<string, { at: string; listedAt: number; raised?: boolean }>();
  /** item key → the report it lists, until `listed` marks it. */
  const pending = new Map<string, { key: string; at: string }>();
  return {
    async due(owner: string, panes: readonly BoardPaneInput[], now: number): Promise<NousTurnItem[]> {
      const items: NousTurnItem[] = [];
      for (const input of panes) {
        const { pane, room, check } = input;
        // Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): a card whose asker never replied to the operator's question back is back in his
        // Needs you ("No reply from …") and is listed here until somebody replies on it.
        for (const card of input.notifications) {
          const owed = needsYouBackState(card, now);
          const key = `wait-back:${card.id}:${owed?.entry.at}`;
          if (owed?.state !== "NO_REPLY" || now - (listed.get(key)?.listedAt ?? 0) < WAIT_RELIST_MS) continue;
          pending.set(key, { key, at: owed.entry.at });
          items.push({ key, kind: "WAIT", pane: pane.id, paneName: `${room.name}/${paneLabel(pane)}`, line: `${room.name}/${paneLabel(pane)} (${pane.id}) · the operator `
            + `${owed.entry.kind === "UNCLEAR" ? "asked back" : "reported a problem"} on Needs-you card ${card.id} at ${hhmm(owed.entry.at)} UTC ("${owed.entry.text.replace(/\s+/g, " ")}") and ${owed.entry.to.name} did not `
            + `reply in ${NEEDS_YOU_BACK_REPLY_MS / 60_000} minutes; the card is back in their Needs you as "No reply from ${owed.entry.to.name}" → reply on that same card now `
            + "(have the pane report needs-you again for the same matter, or space_notify_operator for this pane), never a new card" });
        }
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
        // Operator 4/12 (Bruno/Iris idle since 2/12 with a text left in its composer): a prompt that ran brings a newer report; one with none for 90 min never moved the pane.
        const prompted = deps.promptedAt(pane.id);
        if (now - asked < STALE_WAIT_MS || (prompted > asked && now - prompted < STALE_WAIT_MS + WAIT_RELIST_MS)) continue;
        // Nous recorded a look at it after the report: wait for that look (or for good when it set none). WAITING_OPERATOR holds only behind a card or decision (checked above);
        // operator 4/12 (Dino/Iris: refused WAITING_OPERATOR with no card, Nous recorded KEEP_OPEN and the ask never reached them): neither does KEEP_OPEN.
        if (check && check.verdict !== "WAITING_OPERATOR" && check.verdict !== "KEEP_OPEN" && Date.parse(check.checkedAt) > asked && check.verdict && (!check.nextCheckAt || Date.parse(check.nextCheckAt) > now)) continue;
        const key = `${owner}\u0000${pane.id}`, last = listed.get(key);
        // Nothing moved for STALE_WAIT_MS + WAIT_RELIST_MS (Nous was told at STALE_WAIT_MS; counted from the report, since stable restarts every few minutes on promotes):
        // a question or decision for the operator becomes their card (out of Nous's hold); its answer is the pane's next prompt. An open card skips the pane above.
        const escalate = Boolean(!(last?.at === report.at && last.raised) && deps.raise && (question || report.status === "NEEDS_DECISION")
          // Operator 5/12 («πρεπει πρωτα να ρωτείτε το Nous»): time alone never brings an ask Nous can answer; only one needing the operator's hands.
          && Boolean(deps.needsHands?.(`${report.summary}\n${question ?? ""}`)) && now - asked >= STALE_WAIT_MS + WAIT_RELIST_MS);
        if (last && last.at === report.at && now - last.listedAt < WAIT_RELIST_MS && !escalate) continue;
        const label = `${room.name}/${paneLabel(pane)}`;
        if (escalate && deps.raise) {
          const whole = (/\("([\s\S]*)"\)$/.exec(question ?? "")?.[1] ?? report.summary).replace(/\s+/g, " ").trim();
          const ask = askQuestion(whole);
          // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): the card says what the pane works on and keeps the whole question, not only Space's sentence.
          const raised = await deps.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: cutAtBoundary(`${label} needs you`, NEEDS_YOU_TITLE_MAX),
            body: spaceWaitBody(pane, whole, report.summary, report.at),
            link: { roomId: room.id, paneId: pane.id }, dedupeKey: agentNeedsYouKey(pane.id), telegram: null, payload: { releasedFromNous: true, spaceRaisedWait: report.at, ask: { question: ask, answer: { kind: "PANE" } } } }).then((made) => made === false ? "before" : "now", () => null);
          if (raised) listed.set(key, { at: report.at, listedAt: last?.listedAt ?? now, raised: true });
          if (raised === "now") {
            items.push({ key: `wait-raised:${pane.id}:${report.at}`, kind: "WAIT", pane: pane.id, paneName: label, line: `${label} (${pane.id}) · Space raised the operator's Needs you card "${ask}": `
              + "it waited 90 minutes with no answer and no wait recorded. The operator's answer goes to the pane; record WAITING_OPERATOR on it, or answer it yourself now and resolve the card." });
            continue;
          }
        }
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
