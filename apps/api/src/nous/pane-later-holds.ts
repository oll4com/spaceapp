import type { Pane, TaskItem, TaskRun } from "@space/contracts";
import type { NousPaneCheck } from "@space/db";
import type { NousToolDeps } from "./tool-deps.js";
import { CLOSEOUT_NEXT, type CloseoutSkip } from "./save-request.js";
import { boundTaskClaim, firstClaim, waitsLaterClaim, waitsOnOperatorClaim } from "./pane-watch.js";
import { clipText } from "./tool-definitions.js";
import { TASK_SOON_MS } from "./tool-guards.js";

const PROVIDER = String.raw`(?:claude|codex|gemini|antigravity|copilot|provider|model|plan|max|pro|pool|quota|limit|usage|weekly|5h|5-hour|tokens?|credits?)`;
// queue 3/12 REVIEW (idle-panes): "when Claude Max has room", "Claude Max has no room until 09:00", "save+close after Claude reset", "usage limit", "ποσόστωση".
const QUOTA_CLAIM = new RegExp(String.raw`(?<!\p{L})(?:quota\p{L}*|usage[- ]limit\p{L}*|rate[- ]limit\p{L}*|(?:has|have|had|gets?|regains?|without|no)\s+(?:no\s+|more\s+|enough\s+|free\s+)?room(?!\p{L})|`
  + String.raw`${PROVIDER}(?:\s+\S+){0,2}?\s+reset\p{L}*|reset\p{L}*\s+(?:of|on|for)\s+(?:\S+\s+){0,2}?${PROVIDER}|out of (?:credits?|tokens?)|ορι\p{L}* χρησης|ποσοστωσ\p{L}*)`, "gu");
export const quotaClaim = (note: string) => firstClaim(note, QUOTA_CLAIM);
// 4/12 nous_goal:27387eef (Ivan's opencode, Felix..Tara idle at "Confirm folder trust"): a load-benchmark pane has no work to save; KEEP_OPEN holds it.
export const benchmarkClaim = (note: string) => firstClaim(note, /(?<!\p{L})(?:benchmark\p{L}*|load[- ]tests?|stress[- ]tests?)(?!\p{L})/gu);

/**
 * Step log 12/12 (RED idle panes 8-19 an hour 00-10h UTC): Nous's KEEP_OPEN or WAITING_DATE mark whose note keeps a work pane for its scheduled task
 * (up to 23 h) holds nothing, as the scheduler reopens the closed pane when that task falls due (operator 24/10); a task due within the hour still holds it ("task").
 */
export const markKeepsForTaskOnly = (check: Pick<NousPaneCheck, "verdict" | "note">, pane: Pick<Pane, "id" | "mode">, tasks: readonly TaskItem[]): boolean =>
  pane.mode === "TERMINAL" && (check.verdict === "KEEP_OPEN" || check.verdict === "WAITING_DATE") && boundTaskClaim(check.note ?? "") !== null
  && tasks.some((task) => task.paneId === pane.id && task.status !== "DONE" && task.status !== "ARCHIVED" && Boolean(task.schedule?.nextRunAt));

/**
 * Operator 13/12 (Hugo, Oscar idle for hours after their task's run, held by Nous's own KEEP_OPEN/WAITING_DATE mark): a pane whose newest prompt was a
 * scheduled task's run, and which finished since, closes whatever its mark's note says; a task due within the hour still holds it ("task").
 */
export const markKeepsAfterTaskRun = (check: Pick<NousPaneCheck, "verdict">, pane: Pick<Pane, "mode">, runAt: number | undefined, promptedAt: number, since: string): boolean =>
  pane.mode === "TERMINAL" && (check.verdict === "KEEP_OPEN" || check.verdict === "WAITING_DATE") && runAt !== undefined
  && promptedAt <= runAt + TASK_RUN_PROMPT_SLACK_MS && Date.parse(since) >= runAt;
// The scheduler stamps the pane's Space prompt as it types, a little before the run row's time (submitCliPrompt's Enter re-presses).
const TASK_RUN_PROMPT_SLACK_MS = 2 * 60_000;
/** Typed task runs read per page (listTaskRunsQuerySchema's max); taskRunPanes reads every page of the window. */
const TASK_RUN_PAGE = 500;
type TaskRunPage = { runs: Array<Pick<TaskRun, "id" | "paneId" | "at" | "typed">>; hasMore: boolean };
/** When a scheduled task's run was last typed into each pane: its bound tasks' last run, and the typed runs `runs` pages through (a run on a pane in place of its own). */
export async function taskRunPanes(tasks: readonly TaskItem[], runs: (page: { limit: number; before?: string }) => Promise<TaskRunPage>): Promise<Map<string, number>> {
  const last = new Map<string, number>();
  const note = (paneId: string | null | undefined, iso: string | null | undefined) => { const at = Date.parse(iso ?? ""); if (paneId && at > (last.get(paneId) ?? -Infinity)) last.set(paneId, at); };
  for (const task of tasks) note(task.paneId, task.schedule?.lastRunAt);
  for (let before: string | undefined; ;) {
    const page = await runs({ limit: TASK_RUN_PAGE, ...(before ? { before } : {}) });
    for (const run of page.runs) if (run.typed) note(run.paneId, run.at);
    if (!page.hasMore || !page.runs.length) return last;
    before = page.runs[page.runs.length - 1]!.id;
  }
}

/** A closeout skip that holds the pane open whatever Nous does now (its save is refused too); fresh, board-check and keep-open still save and close. */
export const closeoutKeepsOpen = (skip: CloseoutSkip | null) => skip !== null && skip !== "fresh" && skip !== "board-check" && skip !== "keep-open";
const closeoutSkip = async (pane: Pane, read: { deps?: Pick<NousToolDeps, "closeouts">; owner?: string }) =>
  (await read.deps?.closeouts?.roomCloseouts?.(read.owner ?? "", pane.roomId).catch(() => null))?.find((entry) => entry.pane.id === pane.id)?.skip ?? null;

/**
 * Why space_close_pane keeps this pane open, null when it may close: its due task (dueTasks, close_pane's own task rule), a closeout skip that
 * holds it (closeReadyGuard's rule: a prompt typed, queued or held, an operator card...) or its copilot run with briefs open.
 * space_pane_checked reads it so its notes never say "close it" for a pane the close refuses (engproj:VrLm7dDFstL7).
 */
export async function spaceKeepsPane(pane: Pane, dueTasks: () => Promise<TaskItem[]>, read: { deps?: Pick<NousToolDeps, "closeouts" | "copilotRunOn">; owner?: string }): Promise<string | null> {
  const [task] = await dueTasks().catch(() => []);
  if (task) return `its task "${task.title}" [${task.id}] is due`;
  const skip = await closeoutSkip(pane, read);
  if (closeoutKeepsOpen(skip)) return `${skip}: ${CLOSEOUT_NEXT[skip!]}`;
  return await read.deps?.copilotRunOn?.(read.owner ?? "", pane).catch(() => false) ? "its copilot run is on with briefs open" : null;
}

/**
 * space_pane_checked: a KEEP_OPEN, WAITING_DATE or BLOCKED note on an open work pane that waits for something the pane does not act on now; null lets the check through.
 * `read`: a pane whose memory save is verified (closeouts) closes now, one whose save is refused (saveRefused) keeps its wait; a quota claim holds only on a pane stopped on its usage limit (quotaWaits; unread passes).
 */
export async function paneLaterHold(args: { verdict: string; note?: string | null | undefined; nextCheckInMinutes?: number | undefined }, pane: Pane,
  dueTasks: () => Promise<TaskItem[]>, saveStep: () => Promise<string>, at = Date.now(),
  read: { deps?: Pick<NousToolDeps, "closeouts" | "quotaWaits" | "paneLastReport">; owner?: string; saveRefused?: () => Promise<boolean> } = {}): Promise<{ display: string; result: string } | null> {
  if (!["KEEP_OPEN", "WAITING_DATE", "BLOCKED"].includes(args.verdict) || pane.mode !== "TERMINAL") return null;
  // Only while it never reported done or failed work: a pane that did finish work still saves and closes (unreadable reports hold as before).
  if (args.verdict === "KEEP_OPEN" && benchmarkClaim(args.note ?? "")) {
    const last = await read.deps?.paneLastReport?.(read.owner ?? "", pane.id).catch(() => undefined);
    if (last === null || (last && last.status !== "DONE" && last.status !== "FAILED")) return null;
  }
  // Operator 15/12 nous_msg:7e13ef86: a pane with an open plan step gets its next step, never a save or close hint.
  const skip = await closeoutSkip(pane, read);
  if (skip === "plan-open") return args.verdict === "BLOCKED" ? null : { display: "has unfinished work", result: `${CLOSEOUT_NEXT["plan-open"]}.` };
  const verified = async () => (await read.deps?.closeouts?.savedUnprompted?.(read.owner ?? "", [pane.id]).catch(() => null))?.has(pane.id) ?? false;
  const closeStep = async (): Promise<string> => await verified() ? "Its memory save is verified: close it now (space_close_pane)" : `${await saveStep()} and close it once the save shows (space_close_pane)`;
  // Audit r2 brief 8 (8 refusals 6/12 on Bruno/Leo, Bruno/Cody): an unsaved pane whose save its own guard refuses cannot save and close either, so its later wait is recorded.
  const saveHeld = async () => !(await verified()) && (await read.saveRefused?.().catch(() => false)) === true;
  // queue 3/12 REVIEW (idle-panes: "task done; Claude Max has no room until 09:00"): a finished pane kept for a quota it did not stop on; Space saves a no-room pane's report on close.
  const quota = pane.isClosed || waitsOnOperatorClaim(args.note ?? "") ? null : quotaClaim(args.note ?? "");
  const quotaWait = async () => read.deps?.quotaWaits ? (await read.deps.quotaWaits(pane.roomId).catch(() => null))?.some((wait) => wait.paneId === pane.id && !wait.handedOver) ?? null : null;
  // C (Bruno/Emma task:aAf9ejJEwBT3 overdue on a provider with no room): a pane close_pane keeps for its due task keeps its quota wait.
  if (quota && await quotaWait() === false && !(pane.isClosed ? [] : await dueTasks()).length) return { display: "is not waiting on its quota", result: `Your note ("${clipText(quota, 120)}") keeps it for its provider's quota, `
    + "but its turn did not stop on a usage limit: it finished at its prompt. Close it now with space_close_pane: when its provider has no room, Space saves its newest report "
    + `to Space Memory before the close; when it has room, ${(await closeStep()).replace(/^./, (first) => first.toLowerCase())}. Work still to do goes to a task or a pane with room.` };
  if (args.verdict === "BLOCKED") return null;
  // A work pane kept only for a promote or a third party's reply holds a slot for nothing; it saves and closes, and the work reopens one.
  const outside = waitsLaterClaim(args);
  // 5/12 REVIEW (~12 refusals in an hour on Kate, Bob, Emma, Oscar): a pane Space itself keeps open cannot save and close, so its later wait is recorded.
  if (outside && (closeoutKeepsOpen(skip) || await saveHeld())) return null;
  // Findings 9/12 (Bruno/Leo, Bruno/Paul): space_close_pane keeps a pane with a due task open, so its later wait goes to the task check below.
  const due = outside && !pane.isClosed ? await dueTasks() : [];
  if (outside && !due.length) return { display: "need not stay open", result: `Your note ("${clipText(outside, 120)}") waits on a promote, a third party or a later time, which the pane `
    + `does not act on now. ${await closeStep()}; a task bound to it (space_task_add with its pane and schedule), the plan step or follow-up reopens a pane with the work. `
    + "Keep it open only for work the pane itself does: record that reason." };
  // queue 3/12 REVIEW (idle-panes: Bruno/Nik, Bruno/Hugo idle 4 h for ONCE tasks due 02:30 that never typed; Bruno/Bob kept for a recurring task due tomorrow).
  const taskNote = pane.isClosed ? null : boundTaskClaim(args.note ?? "") ?? (due.length ? outside : null);
  if (!taskNote) return null;
  if (!due.length) due.push(...await dueTasks());
  // A due task still holds the pane (13/11 MSfS: a close undoes the scheduler's reopen), but one over TASK_SOON_MS late never typed: waiting will not run it.
  // C: a task its provider's quota holds back waits with the pane; a restart would not type it either.
  const stalled = quota ? undefined : due.find((task) => task.status !== "RUNNING" && at - Date.parse(task.schedule?.nextRunAt ?? "") >= TASK_SOON_MS);
  if (stalled) return { display: "has a task that never typed", result: `Your note ("${clipText(taskNote, 120)}") waits for "${stalled.title}" [${stalled.id}], `
    + `due ${stalled.schedule!.nextRunAt} and still untyped on this pane: waiting will not run it. Read the pane (space_read_pane), clear a draft (space_clear_pane_draft) `
    + "or restart the pane (space_restart_pane) so the scheduler can type it, then record the check." };
  if (due.length || await saveHeld()) return null;
  return { display: "need not stay open for its task", result: `Your note ("${clipText(taskNote, 120)}") keeps it for a task, and no task bound to it runs within the hour: `
    + `the scheduler reopens a closed pane when its task falls due. ${await closeStep()}. `
    + "Keep it open only for work the pane itself does now: record that reason." };
}
