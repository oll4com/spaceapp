/**
 * The texts of a finished pane's memory save (standing orders, operator orders 2026-10-21), on their own so tools.ts (which records
 * what Nous sent) and standing-orders.ts (which verifies and lists it) share them without a dependency cycle.
 */
import { SPACE_INSTALL_ROOT } from "@space/contracts";

/** The web quick action's exact text: the CLI runs <install root>/bin/space-memory-save on it (bootstrap "Memory parity"). */
export const NOUS_SAVE_TEXT = "save to memory";
export const NOUS_SAVE_RETRY_TEXT = `Run ${SPACE_INSTALL_ROOT}/bin/space-memory-save with a title, tags and a body of what you learned in this pane, then print the returned id.`;
/** Operator 18/12 (Cody's answer left 8 Semgrep findings and a tsc error, Nous sent the save; «την αναλύει και προχωράει», no keyword list): Nous reads the last answer and judges. */
export const judgeLastAnswer = (report: { summary: string; body?: string | null } | null | undefined): string =>
  `${report ? ` · its last answer: "${(report.body ?? report.summary).replace(/\s+/g, " ").trim()}"` : ""} → judge its last answer first: anything it leaves to do (findings, errors or risks to fix, a next step it names) is work, send it that work (space_send_to_pane), no save; only when nothing is left`;
/** What counts as asking a pane to save: the quick action's exact text, or a text that opens by running the script. A brief that only names the
 * script among its steps is work (4/12: the lab-VM brief to Alex/Emma was refused twice as a save, "not ready to close"). */
export const NOUS_SAVE_REQUEST = /^\s*save to memory[.!]?\s*$|^\s*(?:please\s+)?(?:run\s+)?\S*space-memory-save\b/i;
/** After a send: its `work` key marks the listed piece given (operator 15/12), a save ask opens each pane's closeout. */
export async function noteSent(closeouts: { saveRequested(owner: string, roomId: string, paneIds: string[]): Promise<void>; gave?(owner: string, key: string, paneId: string): Promise<void> } | undefined,
  owner: string, roomId: string, paneIds: string[], text: string, work?: string): Promise<void> {
  if (work && paneIds[0]) await closeouts?.gave?.(owner, work, paneIds[0]).catch(() => undefined);
  if (NOUS_SAVE_REQUEST.test(text)) await closeouts?.saveRequested?.(owner, roomId, paneIds).catch(() => undefined);
}
// 1-7/12: 25 saves refused on a pool with no room said "give the work to a provider with room"; about half of those panes then stayed open.
export const NOUS_SAVE_NO_ROOM = "Its provider has no room, so it cannot run its save: once it is finished, close it with space_close_pane and `moved` (where its work went, or that it finished); Space saves its newest report to Space Memory first.";
/** A text that only asks a pane to save to, or update its own entry in, Space Memory: it answers nothing on the pane's screen. */
export const nousMemoryOnly = (text: string): boolean => text.trim() === NOUS_SAVE_RETRY_TEXT
  || /^\s*(?:save (?:it |this )?to (?:space )?memory|update (?:your|its) (?:own )?space memory entry\b[^\n]*)[.!]?\s*$/i.test(text);

/** Why a pane is not a finished pane to close (standing-orders.ts `closeoutSkipReason`). */
export type CloseoutSkip = "always-on" | "browser-held" | "busy" | "unknown" | "fresh" | "operator-test" | "keep-open" | "waiting-operator" | "card-check" | "task" | "managed" | "plan-open" | "board-waits" | "board-check" | "operator-park" | "awaits-operator" | "scheduled" | "prompted" | "operator-pane" | "pending-deliverables";
/**
 * A finished pane on a pool with no room that closes on its newest report, which Space saves first (tool-kit.ts `closeReadyGuard`, `saveBeforeClose`): no skip but
 * fresh or board-check, or "prompted" by a typed prompt (its save ask) the pool cannot run; a prompt queued for it is work to come and holds it (unread: held).
 * Queue 10/12 REVIEW (idle-panes: 9/12 Hugo, Cody "kept open (prompted)" past 60 min, their save never ran).
 */
export const noRoomCloses = (entry: { state: string; closable: boolean; skip: CloseoutSkip | null }, queued: boolean): boolean =>
  !entry.closable && (entry.state === "done" || entry.state === "idle")
  // 18/12 Hugo: an idle/done pane whose finish time Space could not read ("unknown") has no open turn; its newest report is saved before the close.
  && (entry.skip === null || entry.skip === "fresh" || entry.skip === "board-check" || entry.skip === "unknown" || (entry.skip === "prompted" && !queued));
/** The exit of a pane that cannot answer its save, in the refusals and the tick's lines alike. */
/** Operator 7/12 23:49 (Bruno: 11 GLM panes opened with no task): a CLI pane never prompted and with no report has no work and nothing to save.
 * Only a pane opened within the 14 days pane reports are kept (pane-reports.ts RETENTION_MS): an older one may have lost its reports, not its work. */
export const neverUsed = (pane: { createdAt?: string }, report: unknown, promptedAt: number, now: number): boolean =>
  !report && promptedAt === -Infinity && now - Date.parse(pane.createdAt ?? "") < 14 * 86_400_000;
export const NOUS_SAVE_YOURSELF = "save its state yourself (space_memory_save naming its pane id or \"Room/Pane\"), then close it";
/**
 * Plan clipboard:CTVaL1V3kAFM step 9 (a refusal read "kept open (plan-open)" and named no way on): what each reason asks of Nous next, the act
 * that frees the pane or what it waits for. One table for the save and close refusals (tools.ts) and the tick's lines; the type makes a new reason name its step.
 */
export const CLOSEOUT_NEXT: Record<CloseoutSkip, string> = {
  "always-on": "the Mail Copilot works the mail as it arrives and is never finished; leave it open and wait for the operator to close it themselves",
  scheduled: "its copilot still has work queued (a Marketing post scheduled, job applications queued), or its queue could not be read; wait for the post to go out or the queue to empty: it closes once nothing is queued",
  "browser-held": "its browser is in use under a control lease, a handoff or a Vault fence; wait for the holder to release it",
  busy: "it is not done or idle; wait for the turn to end, or read what it shows and act on that (space_read_pane)",
  unknown: "Space could not read its browser or when it finished; try again later",
  "operator-pane": "the operator opened or prompted it; wait for the operator: only their own close order closes it",
  "awaits-operator": "the operator prompted it last, or its last answer asks a question or its report waits; a question you know the answer to: answer it (space_answer_pane); a question moot because its work moved to another pane: close it with space_close_pane and moved 'pane:<id>' of the pane now carrying it; else raise it (space_notify_operator) and wait for the operator's answer",
  prompted: "a prompt was typed since it finished, or one is queued for it; wait for the turn that prompt starts to end",
  "operator-test": "the operator's own test pane, with \"Close your own panes too\" off; wait for the operator to close it",
  "waiting-operator": "a card, a decision or a copilot item on it is open for the operator; wait for the operator's answer: it closes once that is resolved",
  "keep-open": "your space_pane_checked holds it until its next check; a verified save with no prompt since, or an OK_WORKING/NEEDS_ACTION verdict, clears it",
  "operator-park": "close it (space_close_pane) without \"save to memory\", which it would read as its answer: the operator has not answered its card for 4+ h (operator 15/12, E); its cards move to Needs you and the answer reopens it in the same session",
  "card-check": "read the pane (space_pane_reports); nothing left for the operator: resolve it (space_resolve_notification); still theirs: space_pane_checked WAITING_OPERATOR with nextCheckInMinutes",
  task: "a task bound to it runs now, is due within the hour (a recurring one within 6 h), or ran and is not marked done; wait for the turn of its run, or mark it done, remove its schedule or bind it to another pane (space_task_update)",
  managed: "a managed plan execution runs in it; wait for the turn of its step: the pane is free once the execution ends",
  "pending-deliverables": "its worktree holds uncommitted changes or unmerged commits, or git did not answer; have the pane commit and deliver them (space_send_to_pane)",
  "plan-open": "its work is not finished: its linked plan has a step not done, or its last own report is not DONE (operator 15/12); never send it \"save to memory\" nor close it. Send the pane the plan's next runnable step or tell it to go on with its work (space_send_to_pane); a step that waits on a promote or a third party keeps the pane: record what it waits on (space_plan_update) and send the next step once it can run; one that waits on a date: space_pane_checked WAITING_DATE with nextCheckInMinutes to that date, then save and close it, space_close_pane adds the task that reopens it then (operator 18/12)",
  "board-waits": "the board reads its last answer as a wait and it finished only now; read it (space_pane_reports) and wait for the turn's finished time to pass: its line then asks for your check",
  "board-check": "the board reads its last answer as a wait, with nothing open for the operator; read it (space_pane_reports): its task done, send it exactly \"save to memory\" (space_send_to_pane) and close it once the save is verified",
  fresh: "it finished only now; its work done, send it exactly \"save to memory\" (space_send_to_pane) and close it once the save is verified"
};

/** Operator 15/12 (E): a pane whose only operator asks are cards unanswered this long goes to Nous to close; the carry keeps the cards and the answer reopens it. */
export const OPERATOR_PARK_MS = 4 * 60 * 60_000;
/**
 * Operator 18/12 16:45Z (replaces Pane Watch step 6's 12 h floor): a CLI pane waiting for a date (Nous's WAITING_DATE check, or its plan's waitsOn DATE)
 * saves and closes, open plan steps or not; space_close_pane adds the task that reopens it then (date-park-reopen.ts). Returns that date.
 */
export const datePark = (check: { verdict: string | null; nextCheckAt: string | null } | null, now: number,
  plan?: { waitsOn?: { kind: string; until?: string | null } | null } | null): string | null => {
  const at = check?.verdict === "WAITING_DATE" ? check.nextCheckAt : plan?.waitsOn?.kind === "DATE" ? plan.waitsOn.until ?? null : null;
  return at && Date.parse(at) > now ? at : null;
};
/** The date a CLI pane on the board waits for (datePark), when it is one; its close adds the task that reopens it then. */
export const parkedUntil = (input: { pane: { mode: string }; check: { verdict: string | null; nextCheckAt: string | null } | null; plan?: { waitsOn?: { kind: string; until?: string | null } | null } | null }, now: number): string | null =>
  input.pane.mode === "TERMINAL" ? datePark(input.check, now, input.plan) : null;
export const parkedForOperator = (cards: Array<{ updatedAt: string }>, now: number): boolean => cards.length > 0 && cards.every((card) => now - Date.parse(card.updatedAt) >= OPERATOR_PARK_MS);
// WAITING too (operator 15/11 nous_msg:9f70dbbe: a pane that reported waiting was saved and closed under the operator).
const WAITING_REPORTS = new Set(["BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "QUESTION", "WAITING"]);
/**
 * Operator 28/11 09:40 BKK (nous_msg:57f3908d69dd4398a16e20fe, «διορθωσε τον κώδικα σου!!»): a waiting, needs-decision or blocked report with
 * nothing moved since for STALE_WAIT_MS is a finished pane's, once no card, decision or question of the operator waits on it (closeoutSkipReason).
 */
export const STALE_WAIT_MS = 30 * 60_000;
const STALE_WAIT_REPORTS = new Set(["WAITING", "NEEDS_DECISION", "BLOCKED"]);
type MovedReport = { status: string; at: string; source?: string };
/**
 * Plan clipboard:CTVaL1V3kAFM step 2: the one reading of "this report no longer holds its pane", for the tick and the tools alike (each had its own
 * clock, and the tick lacked the progress rule). `newest` is the pane's newest report of any kind, `since` when its state last changed; the clock
 * is the newest of the three. A waiting, needs-decision or blocked report settles once nothing moved for STALE_WAIT_MS; a progress or started one
 * once Space's own turn end followed it and nothing moved for as long (operator 28/11 nous_msg:d2faedf0: scheduled runs report their result as progress).
 */
export function reportSettled(report: MovedReport, newest: MovedReport | null | undefined, since: string | null | undefined, now: number, savedAsk?: number): boolean {
  const times = [report.at, newest?.at, since].map((at) => Date.parse(at ?? "")).filter(Number.isFinite);
  // 30/11 Cleo/Iris (saved on Nous's ask, told "close it", the close refused ×3 as unfinished): the turn of a verified save is no new work, so a report 30+ min old at that ask stays settled.
  const atAsk = savedAsk !== undefined && savedAsk - Date.parse(report.at) >= STALE_WAIT_MS;
  if (!atAsk && (!times.length || now - Math.max(...times) < STALE_WAIT_MS)) return false;
  const progress = report.status === "PROGRESS" || report.status === "STARTED";
  // Operator 3/12 (Eva/Cody idle 3 days on a 30/11 progress report: Codex stopped mid-turn on its quota, so no turn end ever came): unmoved NO_TURN_END_MS settles it too.
  return STALE_WAIT_REPORTS.has(report.status) || (progress && newest?.status === "TURN_END" && newest.source === "AUTO" && newest.at >= report.at)
    || (progress && times.length > 0 && now - Math.max(...times) >= NO_TURN_END_MS);
}
/** How long a progress or started report with no turn end after it holds an idle pane: a CLI stopped mid-turn (quota, crash) writes none. */
export const NO_TURN_END_MS = 2 * 60 * 60_000;
/** The ask of a verified save the pane ran after it (its state moved after the ask), for `reportSettled`; a save of the pane's own has no ask before it. */
export const savedAskOf = (ask: number | undefined, since: string | null | undefined): number | undefined => ask !== undefined && Date.parse(since ?? "") > ask ? ask : undefined;
/** A pane's own work is open: its newest work report (`last`) is not done or failed and has not settled. Needs-you and question reports never settle. */
export const workOpen = (last: MovedReport | null | undefined, newest: MovedReport | null | undefined, since: string | null | undefined, now: number, savedAsk?: number): boolean =>
  Boolean(last) && last!.status !== "DONE" && last!.status !== "FAILED" && !reportSettled(last!, newest, since, now, savedAsk);
/** An AUTO report that waits for the operator (QUESTION, NEEDS_DECISION, BLOCKED). */
export const autoWaitReport = (report: { source?: string; status: string } | null | undefined): boolean =>
  report?.source === "AUTO" && (report.status === "QUESTION" || report.status === "NEEDS_DECISION" || report.status === "BLOCKED");
/** Daily Nous errors 30/11 (Cody/Max "Needs input" after CLI returned IDLE) & 8/12 Max AUTO NEEDS_DECISION while RUNNING: an auto waiting report is gone once live state is provably not waiting. */
export const staleAutoQuestion = (report: { source?: string; status: string } | null | undefined, liveState: string | null | undefined): boolean =>
  autoWaitReport(report)
  && (liveState === "IDLE" || liveState === "RUNNING" || liveState === "EXITED" || liveState === "idle" || liveState === "done" || liveState === "working");
// A question ending the answer ("?", the Greek question mark, or ";" after Greek words: in code ";" ends a statement), or asking words in its last lines.
const ASK_END = /[?\u037e]\s*$|\p{Script=Greek}[^;]*;\s*$/u;
const ASK_WORDS = /\b(which (one|of)|would you like|do you want|want me to|shall i|should i|let me know (which|if|whether)|tell me which|your call|pick one)\b|(πείτε μου|πες μου|θέλετε|θέλεις|ποιο από|ποια από|να προχωρήσω|επιλέξτε|διαλέξτε)/i;
// Operator 15/12 (this pane: «…και να μου πεις τι θέλεις για τα C, D και E.» then «Δεν έλεγξα …» got Space's save): a direct ask counts even above a caveat footer.
const DIRECT_ASK = /\b(let me know|tell me (which|what|if|whether)|do you want|would you like|want me to|shall i|should i)\b|(μου (πεις|πείτε)|πείτε μου|πες μου|θέλεις να|θέλετε να)/i;
// A done answer's closing caveat ("I didn't open the transcript", "Not checked: ...", «Δεν έλεγξα ...»), when it asks nothing itself.
const RULE = /^(?:[-*_=]\s*){3,}$/;
const CAVEAT = /^(?:[-*•]\s*)?(?:(?:I (?:didn['’]t|did not|haven['’]t|have not)|not (?:checked|verified|tested|run)|skipped)\b|δεν (?:έλεγξα|άνοιξα|έτρεξα|έκανα|δοκίμασα))/i;
/**
 * Operator 8/11 20:08-20:09 BKK (Alex/Bob ended «Πείτε μου ποιο από τα δύο θέλετε» and Nous sent it "save to memory"): why a CLI pane idle at its
 * prompt is not finished, null when nothing says it waits: its last answer asks the operator, its report is blocked or needs a decision, or the
 * operator in person prompted it last (their own pane, answered and waiting for them).
 */
export function awaitsOperator(report: { status: string; summary: string; body: string | null } | null, operatorLast: boolean): string | null {
  if (operatorLast) return "the operator prompted it last and has not written since its answer";
  if (!report) return null;
  if (WAITING_REPORTS.has(report.status)) return `its last report is ${report.status.toLowerCase().replace("_", " ")}`;
  const lines = (report.body ?? report.summary).split("\n").map((line) => line.trim()).filter(Boolean);
  let end = lines.length;
  // 23/11 02:36Z Cody: «…στο dev μέσω του merge queue;», then "---" and «Δεν έλεγξα …»: the rule line hid the question and the pane got a sweep.
  while (end && (RULE.test(lines[end - 1]!) || (CAVEAT.test(lines[end - 1]!) && !ASK_END.test(lines[end - 1]!) && !ASK_WORDS.test(lines[end - 1]!)))) end--;
  const tail = lines.slice(Math.max(0, end - 3), end);
  const last = tail.at(-1) ?? "";
  // An answer closing on caveats is a done report (14/11 21:41Z, Bob's "...it's your call." to Nous, then "I didn't open..."): only a question asks.
  // shortcut: an ask without "?" followed by a caveat footer reads as done; add its words to the footer check if one turns up.
  const asks = ASK_END.test(last) || tail.some((line) => DIRECT_ASK.test(line)) || (end === lines.length && tail.some((line) => ASK_WORDS.test(line)));
  return asks ? `its last answer asks the operator ("${last.slice(0, 120)}")` : null;
}

/** Goal 5acd171d 1/12 (35 INBOX turns in 13 h woke only to type the save): Space sends it itself to a TERMINAL pane that reported done or failed, with no tab note; a failed send still asks Nous. */
// Goal 5acd171d 1/12 (30/11: 194 of 313 saves refused): a send the guard refused gets no line either, since Nous's own send meets the same guard; the next tick tries again.
export const spaceSendsSave = (pane: { mode: string }, last: { status: string } | null, tabNote: string): boolean =>
  pane.mode === "TERMINAL" && !tabNote && (last?.status === "DONE" || last?.status === "FAILED");
/** 4/12 Cody (idle 3 h): a board-check pane whose own last report is DONE/FAILED, nothing open for the operator, gets Space's save once STALE_WAIT_MS passed, as a settled waiting report does (operator 28/11 nous_msg:57f3908d). */
export const boardWaitSettled = (pane: { mode: string }, last: { status: string } | null, tabNote: string, finishedAt: string, now: number): boolean =>
  now - Date.parse(finishedAt) >= STALE_WAIT_MS && spaceSendsSave(pane, last, tabNote);
