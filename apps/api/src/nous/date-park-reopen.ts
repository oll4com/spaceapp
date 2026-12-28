/**
 * Operator 18/12 16:45Z («οτι pane περιμενει ημερομηνια να κλεινει και να μπαινει αμεσως task με την ημερομηνια και ώρα που πρεπει να ανοιξει ξανα»):
 * a CLI pane closed while it waits for a date gets a one-off task bound to it at that time; Space reopens the closed pane when the task runs.
 */
import type { ClipboardItem, Pane, Room, TaskItem } from "@space/contracts";
import { openPlanStep } from "./stalled-plans.js";
import { armedTrigger } from "./task-waits.js";
import { nothingLeft } from "./done-left.js";
import { parkedUntil, savedAskOf, workOpen } from "./save-request.js";
import type { NousToolDeps, NousToolOutcome } from "./tool-deps.js";

/** RoomCloseout.reopenAt of a pane its own trigger task brings back; no date, so `undatedPlan` holds the pane for any step that can run. */
export const REOPENS_ON_TRIGGER = "when its trigger fires";
/** Said to Nous beside EVENT_WAIT_ASK (save-request.ts): the report triggerParked takes. */
export const DECLARE_TRIGGER = "it closes once its report names that task (space-progress waiting \"...\" --next <task:id>, the id alone)";
const TRIGGER_WAITS = new Set(["WAITING", "BLOCKED"]);
/**
 * Operator 24/12 («Ναι σε ολα!!»: a pane with no step of its own that waits for an event closes and reopens on it): the CLI panes with an armed trigger task of
 * their own or of their plan, no plan step that can run, no wait on the operator, and a waiting or blocked last own report whose `next` is that task's id
 * (operator 24/12, «ναι σε ολα»: Leo closed on a trigger that watched something else). Without such a task, or not declared, the pane stays open.
 */
export async function triggerParked(panes: ReadonlyArray<{ pane: Pane; plan: ClipboardItem | null }>, tasks: readonly TaskItem[], plans: readonly ClipboardItem[],
  lastReport: (paneId: string) => Promise<{ status: string; next?: string | null } | null>): Promise<Set<string>> {
  const armed = tasks.filter(armedTrigger);
  return new Set((await Promise.all(panes.map(async ({ pane, plan }) => {
    const own = pane.mode === "TERMINAL" ? armed.filter((task) => task.paneId === pane.id || (plan && task.planId === plan.id)) : [];
    if (!own.length || plan?.waitsOn?.kind === "OPERATOR" || undatedPlan(plans, pane.id, REOPENS_ON_TRIGGER)) return [];
    const last = await lastReport(pane.id).catch(() => null);
    return last && TRIGGER_WAITS.has(last.status) && own.some((task) => task.id === last.next) ? [pane.id] : [];
  }))).flat());
}

export interface TriggerWaits { now: number; /** triggerParked's panes. */ triggered?: ReadonlySet<string> }
/** What a waiting CLI pane reopens on: its date, or its trigger task; null when nothing brings it back. */
export const reopensOn = (input: Parameters<typeof parkedUntil>[0] & { pane: Pane }, ctx: TriggerWaits): string | null => parkedUntil(input, ctx.now) ?? (ctx.triggered?.has(input.pane.id) ? REOPENS_ON_TRIGGER : null);
/** Nous's own mark of an undated wait holds nothing once a trigger brings the pane back. */
export const triggerEndsMark = (verdict: string, pane: Pane, ctx: TriggerWaits): boolean => (verdict === "WAITING_OTHER" || verdict === "BLOCKED") && ctx.triggered?.has(pane.id) === true;

/**
 * Pane id → the date it waits for (RoomCloseout.reopenAt). space_send_to_pane skips the save's second reading for these (the reading names the
 * wait as work left; the reopen task carries it), and space_close_pane adds their reopen tasks.
 */
export async function reopenDates(closeouts: NousToolDeps["closeouts"], owner: string, roomId: string): Promise<Map<string, string>> {
  const entries = await closeouts?.roomCloseouts?.(owner, roomId).catch(() => null) ?? [];
  return new Map(entries.flatMap((entry) => entry.reopenAt ? [[entry.pane.id, entry.reopenAt] as const] : []));
}

// shortcut: in memory (nous_pane_checks.checked_at moves with every read), so a wait from before a restart still reopens its pane; store the verdict's time if that repeats.
const waitSetAt = new Map<string, number>();
/** Nous recorded WAITING_DATE on this pane now. */
export const noteWait = (paneId: string) => { waitSetAt.set(paneId, Date.now()); };

/** The close's outcome with one line per reopen task added. Recount 22/12: a done report that leaves nothing, newer than the wait, ended it; its reopen only saved and closed the pane again. */
export async function withReopenTasks(closed: NousToolOutcome, deps: Pick<NousToolDeps, "tasks" | "paneLastWorkReport" | "paneWatch" | "closeouts" | "taskMakers">, owner: string, room: Room, panes: Pane[], reopenAt: ReadonlyMap<string, string>): Promise<NousToolOutcome> {
  const waiting: Pane[] = [], lines: string[] = [];
  for (const pane of panes) {
    const at = reopenAt.get(pane.id), setAt = waitSetAt.get(pane.id);
    if (at === REOPENS_ON_TRIGGER) { lines.push(`${pane.title}: its trigger task goes on with the work when it fires; no reopen task added.`); continue; }
    const last = at ? await deps.paneLastWorkReport?.(owner, pane.id).catch(() => null) : null;
    const carrier = at && last?.planId ? await ownPlanTask(deps, owner, pane.id, last.planId, at).catch(() => null) : null;
    if (carrier) {
      await deps.paneWatch?.checked(owner, room, pane, { room: room.id, pane: pane.id, verdict: "NEEDS_ACTION", note: `its own plan task ${carrier.id} goes on with the work` }).catch(() => undefined);
      lines.push(`${pane.title}: no reopen task added: its own open task ${carrier.id} "${carrier.title}" goes on with the plan. If it waits for something else, add its task with space_task_add (ONCE at ${at}, bound to ${pane.id}).`);
      continue;
    }
    if (!last || setAt === undefined || !nothingLeft(last) || Date.parse(last.at) <= setAt) { waiting.push(pane); continue; }
    // Its WAITING_DATE would list the closed pane as parked past its date (parkedPastDate).
    await deps.paneWatch?.checked(owner, room, pane, { room: room.id, pane: pane.id, verdict: "NEEDS_ACTION", note: "finished: its done report leaves nothing" }).catch(() => undefined);
    lines.push(`${pane.title}: no reopen task added: its done report of ${last.at} leaves nothing and is newer than its wait.`);
  }
  lines.push(...await addReopenTasks(deps.tasks, owner, room.id, waiting, reopenAt, await deps.closeouts?.saveIds?.(owner).catch(() => undefined)));
  return lines.length ? { ...closed, result: `${closed.result}\n${lines.join("\n")}` } : closed;
}

/** Operator 23/12: the open task this pane itself added for the plan it last reported on, if it runs by `at` or on a trigger; it opens its own pane, so a reopen too did the step twice. */
async function ownPlanTask(deps: Pick<NousToolDeps, "tasks" | "taskMakers">, owner: string, paneId: string, planId: string, at: string): Promise<TaskItem | null> {
  for (const task of await deps.tasks.list(owner)) {
    const next = task.schedule?.nextRunAt;
    if (task.planId !== planId || task.status !== "OPEN" || task.paneId === paneId || !(task.trigger === "WEBHOOK" || next && Date.parse(next) <= Date.parse(at))) continue;
    if ((await deps.taskMakers?.(task.id))?.includes(paneId)) return task;
  }
  return null;
}

/** The pane's open plan with a step that could run before `at`: the close and save guards hold the pane for it, so its Finished line asks for neither. */
export const undatedPlan = <T extends Pick<ClipboardItem, "paneId" | "steps" | "waitsOn">>(plans: readonly T[], paneId: string, at: string): T | undefined =>
  plans.find((plan) => plan.paneId === paneId && openPlanStep(plan) && !(plan.waitsOn?.kind === "DATE" && Date.parse(plan.waitsOn.until ?? "") >= Date.parse(at)));

/**
 * Plan clipboard:y53qIzTT8fWv step 5 (22/12: 107 of 176 "open work" refusals followed a Finished line asking for that save or close): the line of a finished pane
 * whose date is set while its report is open and a plan step could run before the date, which openWorkGuard holds; null when the guard takes its save and close.
 */
export function undatedHold(plans: readonly ClipboardItem[], input: Parameters<typeof parkedUntil>[0] & { pane: Pane; report: Parameters<typeof workOpen>[1] }, last: Parameters<typeof workOpen>[0], since: string | null, now: number, savedAt?: number): { key: string; line: string } | null {
  const until = parkedUntil(input, now);
  const plan = until && workOpen(last, input.report, since, now, savedAskOf(savedAt, since)) ? undatedPlan(plans, input.pane.id, until) : undefined;
  return plan ? { key: `undated:${plan.id}:${last!.at}`, line: `waits until ${until!.slice(0, 16).replace("T", " ")} UTC, but its plan [${plan.id}] "${plan.title}" has a step that could run before it (${openPlanStep(plan)}), so Space refuses its save and close `
    + "→ send it that step (space_send_to_pane); the whole plan waits for the date too: record that on the plan (space_plan_update waitsOn DATE), then save and close it" } : null;
}

/** Of `reopenAt`, the panes with nothing but the date to wait for: no turn runs, no prompt is queued and each open plan of theirs waits until that date or later. An unread fact holds the pane. */
export async function onlyDated(deps: Pick<NousToolDeps, "inspectPane" | "plans" | "queuedPrompts">, owner: string, roomId: string, panes: Pane[], reopenAt: ReadonlyMap<string, string>): Promise<Set<string>> {
  const dated = panes.filter((pane) => reopenAt.has(pane.id));
  if (!dated.length || !deps.queuedPrompts) return new Set();
  try {
    const [queued, plans, live] = await Promise.all([deps.queuedPrompts(owner, roomId), deps.plans.list(owner, false), Promise.all(dated.map((pane) => deps.inspectPane(pane)))]);
    return new Set(dated.filter((pane, index) => live[index]!.state !== "RUNNING" && !queued.get(pane.id) && !undatedPlan(plans, pane.id, reopenAt.get(pane.id)!)).map((pane) => pane.id));
  } catch { return new Set(); }
}

/** Tasks are keyed by their objective, so it names the pane: two panes waiting for the same minute shared one task, and the later overwrote the first. */
export function reopenObjective(at: string, paneId: string, saveId?: string): string {
  return `The date you waited for has come (${at.slice(0, 16).replace("T", " ")} UTC). Read your memory save of this work${saveId ? ` (space-memory-recall --id ${saveId})` : ""} from ${paneId}, check what you waited for, `
    + "then go on with the work; report your progress (space-progress), and if it still waits, say until when. "
    // 23/12 recount: 20 of 47 repeated "save to memory" sends went to reopened panes; a save after the last report is verified unasked (standing-orders.ts `verifyNow`).
    + "After that last report, before you end the turn, save what changed to Space Memory (space-memory-save), even if it still waits.";
}

/** Adds the reopen task of each closed pane in `reopenAt` that no open scheduled or trigger task already brings back; returns one line per pane. */
export async function addReopenTasks(tasks: NousToolDeps["tasks"], owner: string, roomId: string, panes: Pane[], reopenAt: ReadonlyMap<string, string>, saveIds?: ReadonlyMap<string, string>): Promise<string[]> {
  if (!panes.some((pane) => reopenAt.has(pane.id))) return [];
  const open = await tasks.list(owner);
  const lines: string[] = [];
  for (const pane of panes) {
    const at = reopenAt.get(pane.id);
    if (!at) continue;
    // Operator 23/12: a trigger task has no nextRunAt, so its pane got a timed reopen too (43 of 186 runs, 7 ended done).
    const has = open.find((task: TaskItem) => task.paneId === pane.id && task.status === "OPEN" && (task.schedule?.nextRunAt || task.trigger === "WEBHOOK"));
    if (has) { lines.push(`${pane.title}: its task "${has.title}" reopens it ${has.schedule?.nextRunAt ? `at ${has.schedule.nextRunAt}` : "when its trigger fires"}.`); continue; }
    try {
      const task = await tasks.add(owner, { title: `Reopen ${pane.title}: its wait ends`, objective: reopenObjective(at, pane.id, saveIds?.get(pane.id)), roomId, paneId: pane.id, paneTitle: pane.title,
        schedule: { recurrence: { kind: "ONCE", at } } });
      lines.push(`${pane.title}: task ${task.id} reopens it at ${task.schedule?.nextRunAt ?? at}.`);
    } catch (error) {
      // The pane is closed already: the line tells Nous to add the task itself, so the work is not lost.
      lines.push(`${pane.title}: its reopen task failed (${error instanceof Error ? error.message : String(error)}); add it now with space_task_add (ONCE at ${at}, bound to this pane).`);
    }
  }
  return lines;
}
