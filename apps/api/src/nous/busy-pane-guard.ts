import type { ClipboardItem, Pane, TaskItem } from "@space/contracts";
import type { ControlRepository } from "@space/db";
import { openOverlapNames } from "../room-agent-monitor.js";
import { paneLabel } from "./digest.js";
import { NOUS_SAVE_REQUEST, staleAutoQuestion } from "./save-request.js";
import { openPlanStep } from "./stalled-plans.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";
import { BRIEF_MODES } from "./tool-guards.js";
import { freeZenGuard } from "./free-zen-guard.js";
// tools.ts takes the open and close guards through here (its line budget).
export { freeZenOpenRefusal, openCodeLimitStranded } from "./free-zen-guard.js";

/**
 * Busy-pane guard (operator 28/11 22:16 BKK, nous_msg:347b005c): a pane whose own task is unfinished takes no other task;
 * new work goes to a new pane (space_open_panes). tools.ts calls it for space_send_to_pane and space_execute prompts; it also holds work for free Zen panes.
 */

/** A newest report in one of these leaves the pane's task unfinished (DONE, FAILED, TURN_END and TODO do not). */
const OPEN_REPORTS = new Set(["STARTED", "PROGRESS", "HEARTBEAT", "BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING", "QUESTION"]);
/** A continuation without an identity can only resume the current work, never carry another brief. */
const CONTINUE = /^\s*(?:please\s+)?(?:continue|resume|go on)(?:\s+(?:(?:your|the) (?:existing|current|unfinished)(?: approved)? (?:task|work)))?(?:\s+from (?:your|its) last (?:completed )?step)?(?:\s*:\s*(?:the )?quota (?:has )?reset)?[.!]?\s*$/i;
const SAME_TASK = /^\s*(?:please\s+)?(?:continue|resume|go on with)\s+(?:your\s+)?(?:existing|current|same|unfinished)\b/i;

export interface BusyPaneFacts {
  running: boolean;
  /** Prompts Space Control holds for after the pane's turn. */
  queued: number;
  /** The pane's newest work report and newest report of any kind. */
  reports: Array<{ status: string; summary: string; planId?: string | null } | null | undefined>;
  /** Plans bound to the pane with an open step ("N. title (STATUS)"). */
  plans: Array<{ id: string; step: string }>;
  /** Open tasks bound to the pane. */
  tasks: Array<{ id: string }>;
  /** Current native CLI task identity, independent of scheduled tasks. */
  taskKey?: string | null;
  /** What open room-monitor OVERLAP notices naming the pane name (files, tickets): a text naming one coordinates it (30/11: refused, the notice repeated). */
  overlap?: string[];
}

const bare = (id: string) => id.replace(/^[a-z_]+:/i, "");
/** The text names this path or ticket as a whole token (an absolute path to it counts), not inside a longer name (REV1130-002). */
const namesWhole = (text: string, name: string) => new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-]|\\.\\w)`).test(text);

const continuationIds = (facts: BusyPaneFacts): string[] => [
  ...(facts.taskKey ? [facts.taskKey] : []),
  ...facts.reports.flatMap((report) => report && OPEN_REPORTS.has(report.status)
    ? Array.from(report.summary.matchAll(/\bgoal\s+(?:nous_goal:)?([A-Za-z0-9_-]{8,})\b/g), (match) => `nous_goal:${match[1]}`) : []),
];

/** Why the pane may not take this text, or null. A queued after-turn prompt always refuses (no second one); answers and saves are the caller's to skip. */
export function busyPaneReason(facts: BusyPaneFacts, text: string): string | null {
  if (facts.queued > 0) return `${facts.queued} prompt${facts.queued === 1 ? "" : "s"} already queued for after its turn`;
  const reasons = [
    facts.running ? "its turn is running" : null,
    ...facts.reports.filter((report) => report && OPEN_REPORTS.has(report.status))
      .map((report) => `its last report is ${report!.status.toLowerCase().replace(/_/g, "-")} ("${report!.summary.slice(0, 120)}")`),
    ...facts.plans.map((plan) => `plan ${plan.id} has open step ${plan.step}`),
  ].filter((reason): reason is string => reason !== null);
  if (!reasons.length) return null;
  // Its own task: the text names the plan or task id from its report, its plans or its tasks; unsure is a refusal.
  const own = [...facts.reports.map((report) => report?.planId), ...facts.plans.map((plan) => plan.id), ...facts.tasks.map((task) => task.id)]
    .filter((id): id is string => Boolean(id)).some((id) => namesWhole(text, bare(id)));
  const identities = [...new Set(continuationIds(facts))];
  const continuation = SAME_TASK.test(text) && identities.some((id) => namesWhole(text, id));
  if (own || continuation || CONTINUE.test(text) || facts.overlap?.some((name) => namesWhole(text, name))) return null;
  return [...new Set(reasons), ...(identities.length ? [`same-task continuation identifiers: ${identities.join(", ")}`] : [])].join("; ");
}

/** Space Control's schedules (space_schedules list) → per pane, the prompts still waiting for its turn to end. */
type ScheduleRow = { status?: string; condition?: string; command?: { actions?: Array<{ kind?: string; operation?: string; target?: { paneIds?: string[] } }> } };
export function queuedAfterTurn(rows: unknown): Map<string, number> {
  const queued = new Map<string, number>();
  for (const row of Array.isArray(rows) ? rows as ScheduleRow[] : []) {
    if (row?.status !== "SCHEDULED" || row.condition !== "AFTER_TURN") continue;
    for (const action of row.command?.actions ?? []) {
      if (action?.kind !== "pane" || action.operation !== "prompt") continue;
      for (const paneId of action.target?.paneIds ?? []) queued.set(paneId, (queued.get(paneId) ?? 0) + 1);
    }
  }
  return queued;
}

/** NousToolDeps.queuedPrompts: the room's after-turn prompts per pane, from Space Control's own records (REV1128-018: the room tool's answer is clipped at 40,000 characters, so a long schedule history read as none queued). */
export function queuedPromptsReader(records: Pick<ControlRepository, "list">) {
  return async (owner: string, roomId: string): Promise<Map<string, number>> => queuedAfterTurn((await records.list("schedule", owner, roomId)).map((record) => record.value));
}

export const BUSY_PANE_NEXT = "a pane with an unfinished task takes no other task (operator 28/11). Open a new pane for this work with space_open_panes and send it there; "
  + "a follow-up names its plan or task id, or explicitly continues its current task using a continuation identifier above; an answer to its question goes through space_answer_pane; "
  + "to wait for it instead, set space_nous_followup {op: \"add\", room, pane} and it wakes you when the pane finishes.";

/** Per tools instance (its deps), owner|turn|pane → when it was held; keys live one hour (a turn ends long before), pruned on write. */
const heldByDeps = new WeakMap<NousToolDeps, Map<string, number>>();
const HELD_KEY_MS = 3_600_000;

const refusal = (display: string, result: string): NousToolOutcome => ({ ok: false, display, result, refused: true });
/** Unreadable facts (a dep missing or failing) are none: the other signals still hold the pane. */
const read = <T,>(get: () => Promise<T> | undefined) => Promise.resolve().then(get).catch(() => null);

/** Panes with an unfinished task, as refusal text; answers, saves and copilot briefs (their own queue) pass. A relayed pane (the operator answered its ask) is held only by a running turn or a queued prompt.
 * Nous resent to the same busy pane 2-5 times in one turn (Daily Nous errors 30/11, 89 refusals in 24 h), so a repeat says so. */
export async function busyPaneGuard(deps: NousToolDeps, panes: Pane[], text: string, ctx: NousToolContext, roomId: string, relayed: ReadonlySet<string> = new Set()): Promise<{ held: Pane[]; text: string } | null> {
  const cli = ctx.answering || NOUS_SAVE_REQUEST.test(text) ? [] : panes.filter((pane) => !BRIEF_MODES.has(pane.mode));
  if (!cli.length) return null;
  // Operator 3/12 (nous_msg:711db3e3): an OpenCode pane on a free Zen model takes no work, busy or not (free-zen-guard.ts).
  const zen = freeZenGuard(cli);
  if (zen) return zen;
  const [queued, plans, tasks] = await Promise.all([read(() => deps.queuedPrompts?.(ctx.owner, roomId)), read(() => deps.plans.list(ctx.owner, false)), read(() => deps.tasks.list(ctx.owner))]);
  const busy = (await Promise.all(cli.map(async (pane) => {
    const [work, newest, observed] = await Promise.all([read(() => deps.paneLastWorkReport?.(ctx.owner, pane.id)), read(() => deps.paneLastReport?.(ctx.owner, pane.id)), read(() => deps.inspectPane(pane))]);
    const current = staleAutoQuestion(newest, observed?.state) ? null : newest;
    const why = busyPaneReason({ overlap: openOverlapNames(pane.id), running: observed?.state === "RUNNING", queued: queued?.get(pane.id) ?? 0, reports: relayed.has(pane.id) ? [] : [work, current],
      plans: relayed.has(pane.id) ? [] : (plans ?? [] as ClipboardItem[]).filter((plan) => plan.paneId === pane.id).flatMap((plan) => { const step = openPlanStep(plan); return step ? [{ id: plan.id, step }] : []; }),
      tasks: (tasks ?? [] as TaskItem[]).filter((task) => task.paneId === pane.id && task.status === "OPEN"), taskKey: pane.taskMetadata?.taskKey }, text);
    return why ? { pane, why } : null;
  }))).filter((entry): entry is { pane: Pane; why: string } => entry !== null);
  if (!busy.length) return null;
  const now = Date.now(), held = heldByDeps.get(deps) ?? new Map<string, number>();
  heldByDeps.set(deps, held);
  for (const [key, at] of held) if (now - at > HELD_KEY_MS) held.delete(key);
  const again = busy.filter(({ pane }) => { const key = `${ctx.owner}|${ctx.turnId}|${pane.id}`, seen = held.has(key); held.set(key, now); return seen; });
  const repeat = again.length ? `refused again this turn for ${again.map(({ pane }) => paneLabel(pane)).join(", ")}: it stays busy until its own task ends, so do not send it this work again. ` : "";
  return { held: busy.map(({ pane }) => pane), text: `Busy-pane guard: ${repeat}not sent to ${busy.map(({ pane, why }) => `${paneLabel(pane)} (${why})`).join("; ")}: ${BUSY_PANE_NEXT}` };
}

/** A pane whose turn still runs is not finished, so it gets no close and no "save to memory". Null: none runs. */
export async function workingGuard(deps: Pick<NousToolDeps, "inspectPane">, panes: Pane[], act: string): Promise<NousToolOutcome | null> {
  const working = (await Promise.all(panes.map(async (pane) => (await read(() => deps.inspectPane(pane)))?.state === "RUNNING" ? pane : null)))
    .filter((pane): pane is Pane => pane !== null);
  if (!working.length) return null;
  return refusal(`${working.map(paneLabel).join(", ")} still ${working.length === 1 ? "works" : "work"}`, `${working.map(paneLabel).join(", ")}: the CLI turn still runs, so the work is not finished. `
    + `No ${act} while it works: wait for its done report (space_read_pane), then send "save to memory" and close it once the save shows. `
    + "A close passes this with force only on the operator's own close order; a turn that is stuck: interrupt it first (space_stop_pane).");
}
