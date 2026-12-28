import { AsyncLocalStorage } from "node:async_hooks";
import { CLI_PANE_TYPES, type ClipboardItem, type Pane, type TaskItem } from "@space/contracts";
import type { ControlRepository } from "@space/db";
import { openOverlapNames } from "../room-agent-monitor.js";
import { BUSY_PANE_GUARD } from "../space-lines.js";
import { paneLabel } from "./digest.js";
import { isCliPane } from "../pane-guards.js";
import { NOUS_SAVE_REQUEST, staleAutoQuestion, workOpen } from "./save-request.js";
import { paneState, waitsElsewhere } from "./pane-state.js";
import { openRequestsOf, requestMessageIds } from "./request-done.js";
import { openPlanStep } from "./stalled-plans.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";
import { BRIEF_MODES, CODE_WORK } from "./tool-guards.js";
import { freeZenGuard, freeZenPane } from "./free-zen-guard.js";
import { GLM_HELPER_MODEL, glmPane } from "./glm-helper.js";
// tools.ts takes the open and close guards through here (its line budget).
export { freeZenOpenRefusal, modelPanesOpen, openCodeLimitStranded } from "./free-zen-guard.js";
export { GLM_HELPER_MODEL, openPaneModel, withPaneModel } from "./glm-helper.js";
export { CLAUDE_PANE_EFFORT_NOTE } from "./pane-effort.js";

/** A pane on a GLM model takes no code work (CODE_MODEL_RULE, operator 7/12 nous_msg:09ea03ad), as a Flash or Antigravity pane. */
// engproj:qRxuPWOAVF-S: Nous marks browser, sign-in, form or screenshot work "Non-code task:"; nouns like code, build or repository then pass, real code steps never.
const NON_CODE_MARK = /^\s*non-code task\s*:/i;
const HARD_CODE_WORK = /\b(?:worktree|merge[- ]queue|space-queue\s+submit|test:deploy|apk|engineer[- ]copilot|git\s+(?:commit|push|merge|rebase|checkout|add|apply)|npm\s+(?:run|test|install|ci)|code change|change the code|write (?:the )?code)\b/i;
export function glmCodeGuard(panes: Pane[], text: string): { held: Pane[]; text: string } | null {
  const code = NON_CODE_MARK.test(text) ? HARD_CODE_WORK.test(text) : CODE_WORK.test(text);
  const held = code ? panes.filter(glmPane) : [];
  return held.length ? { held, text: `Not sent to ${held.map((pane) => `${paneLabel(pane)} (${pane.modelId})`).join(", ")}: a GLM pane takes non-code work only; `
    + "code goes to Claude Opus (type claude) or GPT-6 Astra (type codex) (CODE_MODEL_RULE). Browser, sign-in, form or screenshot work with no code change, git command, "
    + "build or test run: send it again starting with \"Non-code task:\"." } : null;
}

/**
 * Busy-pane guard (operator 28/11 22:16 BKK, nous_msg:347b005c): a pane whose own task is unfinished takes no other task;
 * new work goes to a new pane (space_open_panes). tools.ts calls it for space_send_to_pane and space_execute prompts; it also holds work for free Zen panes.
 */

/** A newest report in one of these leaves the pane's task unfinished (DONE, FAILED, TURN_END and TODO do not). */
import { namesRequest, OPEN_REPORTS, requestIdsIn } from "./work-claims.js";
/** A continuation without an identity can only resume the current work, never carry another brief. */
const CONTINUE = /^\s*(?:please\s+)?(?:continue|resume|go on)(?:\s+(?:(?:your|the) (?:existing|current|unfinished)(?: approved)? (?:task|work)))?(?:\s+from (?:your|its) last (?:completed )?step)?(?:\s*:\s*(?:the )?quota (?:has )?reset)?[.!]?\s*$/i;
const SAME_TASK = /^\s*(?:please\s+)?(?:continue|resume|go on with)\s+(?:your\s+)?(?:existing|current|same|unfinished)\b/i;
// Matched without accents: Greek capitals drop the tonos ("ΜΟΝΟ" for "μόνο").
// A text naming its task identity but starting other work ("new unrelated task <id>", "do not continue <id>") is not its own task; matched without accents.
const NOT_OWN = /(?<!\p{L})(?:(?:new|another|unrelated|different|νεο|νεου|νεα|ασχετο|αλλο)\s+(?:\p{L}+\s+)?(?:task|εργο|εργου)|(?:don['’]t|do not|never|μην|μη)\s+(?:continue|resume|συνεχισεις|συνεχισετε))(?!\p{L})/iu;
/** Operator 17/12: only other work stays off a busy pane. New work opens as such or names a plan, task, project or goal id (its own ids passed before); a queue command goes to idle panes only (R31-1). */
const NEW_WORK = /^\s*(?:space-queue|implement|code work|new (?:task|work|job|project)|unrelated|take over|υλοποιησ|αναλαβε|αναληψη|νε(?:ο|α|ου)\s+(?:εργο|εργασια|δουλεια|task|project|βημα))(?!\p{L})/iu;
const OTHER_WORK_ID = /(?<![\w-])(?:clipboard|task|engproj|nous_goal):[A-Za-z0-9_-]{6,}|native:cli:[\w:-]+|(?<!\p{L})(?:[Pp]lan|[Ππ]λανο|[Ππ]λανου|[Tt]ask|[Gg]oal|[Pp]roject)\s+[A-Za-z0-9_-]*(?:\d|_|[a-z][A-Z])[A-Za-z0-9_-]*/u;
const BARE_RESUME = /^\s*(?:please\s+)?(?:continue|resume|go on|συνεχεια|συνεχισε)(?!\p{L})[^.!?\n:]*[.!]?\s*$/iu;
const SAME_TASK_GREEK = /^\s*(?:παρακαλω\s+)?(?:συνεχεια|συνεχισε)\s+(?:μονο\s+)?(?:του\s+(?:τρεχοντος|ιδιου|υπαρχοντος)|το\s+(?:τρεχον|ιδιο|υπαρχον))\s+(?:task|εργου|εργο)(?![\p{L}\p{N}_])/iu;

export interface BusyPaneFacts {
  running: boolean;
  /** Prompts Space Control holds for after the pane's turn. */
  queued: number;
  /** Idle, and its turn ended after its own newest mid-task report. */
  turnEnded?: boolean;
  /** The pane's newest work report and newest report of any kind. */
  reports: Array<{ id?: string; status: string; summary: string; planId?: string | null } | null | undefined>;
  /** Plans bound to the pane with an open step ("N. title (STATUS)"). */
  plans: Array<{ id: string; step: string }>;
  /** Open tasks bound to the pane. */
  tasks: Array<{ id: string }>;
  /** Its task's plan id and its open Nous requests' ids (request, operator message, plan): a text naming one is its own task (operator 5/12). */
  ownIds?: string[];
  /** Its newest work report's summary, settled or not: a continuation naming one of its proper names is its own work (14/12). */
  topic?: string | null;
  /** Current native CLI task identity, independent of scheduled tasks. */
  taskKey?: string | null;
  /** What open room-monitor OVERLAP notices naming the pane name (files, tickets): a text naming one coordinates it (30/11: refused, the notice repeated). */
  overlap?: string[];
}

const bare = (id: string) => id.replace(/^[a-z_]+:/i, "");
/** The text names this path or ticket as a whole token (an absolute path to it counts), not inside a longer name (REV1130-002). */
const namesWhole = (text: string, name: string) => new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-]|\\.\\w)`).test(text);

const FINISHED = new Set(["DONE", "FAILED"]);
const MID_TASK = new Set(["STARTED", "PROGRESS", "HEARTBEAT"]);
const ASKS = new Set(["NEEDS_DECISION", "NEEDS_YOU", "QUESTION"]);
/** Commit hashes (hex with a digit and a letter) and merge-queue tickets a text names, lower-cased. */
const workRefs = (text: string): string[] => Array.from(text.matchAll(/(?<![\w:-])(q-\d{8}-\d{6}-[0-9a-f]{4}|(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40})(?![\w-])/gi), (match) => match[1]!.toLowerCase());
/** 7/12 00:07Z: "Goal … / commit 48fdd34408 superseded, stop the probe loop" to Andy, whose report named that commit, opened Iris and Kate; a commit or ticket its reports name is its own work (a short hash matches its full one). */
const namesReportRef = (facts: BusyPaneFacts, text: string): boolean => {
  const open = facts.reports.flatMap((report) => report && !FINISHED.has(report.status) ? [report.summary] : []);
  const mine = open.flatMap(workRefs);
  // 7/12 03:03Z (lessons-coordination-text-opens-stray-panes): "task _tPzHwtkftrV is NOT yours" to Leo, whose BLOCKED report named task:_tPzHwtkftrV, opened Cody.
  const tasks = open.flatMap((summary) => Array.from(summary.matchAll(/\btask:([A-Za-z0-9_-]{8,})/g), (match) => match[1]!));
  return workRefs(text).some((ref) => mine.some((own) => own.startsWith(ref) || ref.startsWith(own))) || tasks.some((id) => namesWhole(text, id));
};

const continuationIds = (facts: BusyPaneFacts): string[] => [
  ...(facts.taskKey ? [facts.taskKey] : []),
  ...facts.reports.flatMap((report) => report && OPEN_REPORTS.has(report.status)
    // format: id-prefix
    ? Array.from(report.summary.matchAll(/\bgoal\s+(?:nous_goal:)?([A-Za-z0-9_-]{8,})\b/g), (match) => `nous_goal:${match[1]}`) : []),
];

/**
 * 14/12 DestockPlus (Zoe opened beside Hugo): «συνέχισε το DestockPlus όπως είχε οριστεί» named no id. A text that continues (Greek or English)
 * and names a proper name of the pane's newest work report (CamelCase or with a digit: DestockPlus, aggelies247; a domain: example.invalid) is its own work.
 */
const CONTINUES = /(?<!\p{L})(?:συνεχισ|συνεχεια|continue|carry on|resume)/iu;
const properNames = (text: string) => new Set(Array.from(text.matchAll(/(?<![\w.-])(?:[A-Za-z][a-z]+[A-Z0-9][A-Za-z0-9]*|[a-z0-9-]+\.(?:com|gr|net|org|io|eu|fr|de))(?![\w-])/g), (match) => match[0].toLowerCase()));
const continuesTopic = (topic: string | null | undefined, folded: string) => Boolean(topic) && CONTINUES.test(folded) && !NOT_OWN.test(folded)
  && [...properNames(topic!)].some((name) => folded.toLowerCase().split(/[^\p{L}\p{N}.-]+/u).map((word) => word.replace(/\.+$/, "")).includes(name));

/** Its own task: the text names the plan or task id from its report, its plans or its tasks, or continues its topic; unsure is not its own. */
const ownWork = (facts: Omit<BusyPaneFacts, "running" | "queued">, text: string) => [...facts.reports.map((report) => report?.planId), ...facts.plans.map((plan) => plan.id), ...facts.tasks.map((task) => task.id), ...facts.ownIds ?? []]
  .filter((id): id is string => Boolean(id)).some((id) => namesWhole(text, bare(id)))
  // 5/12 (Emma's own nous_msg:9fcf6cc9 went to a new pane, Iris): the operator request its open report names is its own task too, never handed to a new pane.
  || facts.reports.some((report) => report && OPEN_REPORTS.has(report.status) && requestIdsIn(report.summary).some((id) => namesRequest(text, id)))
  // 20/12 Bob (90524/90560): Nous's answer naming the pane's own open question report by its id went to new panes (Hugo, Iris).
  || facts.reports.some((report) => report?.id && ASKS.has(report.status) && new RegExp(`(?<![\\w-])${report.id}(?![\\w-])`).test(text))
  || namesReportRef(facts as BusyPaneFacts, text) || continuesTopic(facts.topic, text.normalize("NFD").replace(/\p{M}/gu, ""));

/** Texts cite an operator message by its first 8 hex characters (nous_msg:b83e0fcb). 14/12 DestockPlus (Zoe, Max opened for Hugo's own plan): the plan of its newest work report is its own, even once that report settled. */
// 14/12 07:13Z: Andy, the Engineer worker of engproj:zkg550pR0x-r, mid-test; «κλείσε το engproj:zkg550pR0x-r» opened Cody, who closed it beside him.
const ownIdsOf = (pane: Pane, work: { planId?: string | null } | null | undefined, requests: ReturnType<typeof openRequestsOf>) => [pane.taskMetadata?.planId, work?.planId, pane.engineerCopilotMetadata?.projectId,
  ...requests.filter((entry) => entry.pane === pane.id).flatMap((entry) => [entry.requestId, entry.plan, ...requestMessageIds(entry).flatMap((id) => [id, id.slice(0, "nous_msg:".length + 8)])])].filter((id): id is string => Boolean(id));

/** 14/12 Kate, Zoe: the operator's pane takes no unrelated Nous work, yet the next step of its own plan went to new panes (two panes did one step); the panes whose own work this text is. */
export async function ownWorkPanes(deps: NousToolDeps, panes: Pane[], text: string, ctx: NousToolContext): Promise<Set<string>> {
  const [plans, tasks, notes] = await Promise.all([read(() => deps.plans.list(ctx.owner, false)), read(() => deps.tasks.list(ctx.owner)), read(() => deps.listNotes?.(ctx.owner))]);
  const requests = openRequestsOf(notes ?? []);
  const own = await Promise.all(panes.map(async (pane) => {
    const work = await read(() => deps.paneLastWorkReport?.(ctx.owner, pane.id));
    return ownWork({ reports: [work], plans: (plans ?? [] as ClipboardItem[]).filter((plan) => plan.paneId === pane.id).map((plan) => ({ id: plan.id, step: "" })),
      tasks: (tasks ?? [] as TaskItem[]).filter((task) => task.paneId === pane.id && task.status === "OPEN"), topic: work?.summary, ownIds: ownIdsOf(pane, work, requests) }, text) ? [pane.id] : [];
  }));
  return new Set(own.flat());
}

/** 14/12 Telegram Cody→Finn: work of a plan held from the operator's pane goes to the one other CLI pane of the room that owns it, never to a new pane beside it; null: no single owner. */
export async function toPlanOwner(deps: NousToolDeps, roomPanes: Pane[], theirs: { held: Pane[]; text: string }, text: string, ctx: NousToolContext, send: (paneIds: string[]) => Promise<NousToolOutcome>): Promise<NousToolOutcome | null> {
  const others = roomPanes.filter((pane) => !pane.isClosed && isCliPane(pane) && !theirs.held.some((held) => held.id === pane.id));
  const owners = others.length ? [...await ownWorkPanes(deps, others, text, ctx)] : [];
  if (owners.length !== 1) return null;
  const sent = await send(owners);
  return { ...sent, result: `${theirs.text.split(": the operator works there")[0]}: the operator works there, so it went to ${paneLabel(others.find((pane) => pane.id === owners[0])!)}, which already owns this work.\n${sent.result}` };
}

/** Why the pane may not take this text, or null. Its own plan, task, request or continuation id passes even behind a queued prompt (queued after it, operator 5/12), a bare continuation only with none queued; answers and saves are the caller's to skip. */
export function busyPaneReason(facts: BusyPaneFacts, text: string): string | null {
  const reasons = [
    facts.queued > 0 ? `${facts.queued} prompt${facts.queued === 1 ? "" : "s"} already queued for after its turn` : null,
    facts.running ? "its turn is running" : null,
    ...facts.reports.filter((report) => report && OPEN_REPORTS.has(report.status))
      .map((report) => `its last report is ${report!.status.toLowerCase().replace(/_/g, "-")} ("${report!.summary.slice(0, 120)}")`),
    ...facts.plans.map((plan) => `plan ${plan.id} has open step ${plan.step}`),
  ].filter((reason): reason is string => reason !== null);
  if (!reasons.length) return null;
  const own = ownWork(facts, text);
  const identities = [...new Set(continuationIds(facts))], folded = text.normalize("NFD").replace(/\p{M}/gu, "");
  // 11/12 Emma: a text addressed to the pane's own task never waits while the pane is idle; refused, no pane could take it (ADDRESSED_NEXT opens none).
  if (!facts.running && !facts.queued && ADDRESSED_TO_PANE.test(folded) && !NOT_OWN.test(folded)) return null;
  const named = identities.some((id) => namesWhole(text, id));
  const continuation = (SAME_TASK.test(text) || SAME_TASK_GREEK.test(folded)) && named;
  // A one-sentence resume naming its key adds nothing behind a queued prompt (3/12 review); a follow-up with work does (operator 5/12).
  if (own || (named && !NOT_OWN.test(folded) && !(facts.queued && BARE_RESUME.test(identities.reduce((rest, id) => rest.split(id).join(""), folded))))) return null;
  // A continuation behind a queued prompt adds nothing (3/12 review: no second continuation queued).
  if (!facts.queued && (continuation || CONTINUE.test(text) || facts.overlap?.some((name) => namesWhole(text, name)))) return null;
  // Operator 17/12 (the 5/12 rule was only about other work): an answer, rule change or follow-up on its project queues behind its turn; 14-17/12 46 such texts opened new panes.
  const foreign = [...properNames(folded)].some((name) => !(facts.topic ?? "").toLowerCase().includes(name));
  // Operator 22/12 (nous_decision:06db84ac): Finn, idle after a finished turn, was refused an answer whose ticket id "ce26" read as another project's name; the approval covers ticket ids, commits and names.
  const answerable = facts.turnEnded && !facts.queued && !facts.plans.length;
  if (!NOT_OWN.test(folded) && !NEW_WORK.test(folded) && !OTHER_WORK_ID.test(folded) && (answerable || (!workRefs(text).length && !foreign)) && !(facts.queued && BARE_RESUME.test(folded))) return null;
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

/** Operator 5/12 (Nous never waits): other work for busy panes goes to new panes of the same CLIs in the same room; the opened panes and a note on any that did not open. */
// 14/12 07:27Z: two sends' hand-offs in one turn ran at once and each took the other's new pane (Kate's text also went to Max, opened for Bob); one opening at a time.
let opening: Promise<unknown> = Promise.resolve();
export function freshPanes(held: Pane[], open: (type: string, count: number) => Promise<NousToolOutcome>, list: () => Promise<Pane[]>): Promise<{ opened: Pane[]; note: string }> {
  const run = opening.then(() => openFresh(held, open, list));
  opening = run.catch(() => undefined);
  return run;
}
async function openFresh(held: Pane[], open: (type: string, count: number) => Promise<NousToolOutcome>, list: () => Promise<Pane[]>): Promise<{ opened: Pane[]; note: string }> {
  const counts = new Map<string, number>();
  for (const pane of held) { const type = CLI_PANE_TYPES.find((entry) => entry.id === pane.terminalRuntimeId)?.typeId; if (type) counts.set(type, (counts.get(type) ?? 0) + 1); }
  const ids = new Set<string>(), failed: string[] = [];
  for (const [type, count] of counts) { const outcome = await open(type, count).catch((error: unknown) => fail(String(error))); if (!outcome.ok) failed.push(`${type}: ${outcome.result}`); else if (!outcome.paneIds?.length) failed.push(`${type}: the open returned no pane ids`); for (const id of outcome.paneIds ?? []) ids.add(id); }
  // Only the panes this open returned: a pane another sender opened meanwhile in the room is not this hand-off's.
  const opened = ids.size ? (await list().catch(() => [] as Pane[])).filter((pane) => ids.has(pane.id) && !pane.isClosed) : [];
  return { opened, note: failed.length ? ` No new pane opened for it (${failed.join("; ")}).` : "" };
}
const fail = (result: string): NousToolOutcome => ({ ok: false, display: "Open failed", result });

/** A text opening as a coordination, addition, clarification, correction or continue speaks to the busy pane's own work; a new pane has none (6/12: 6 such texts opened Bob, Dana, Hugo, Iris in Cleo). Matched without accents.
 * So does "your (own) … task/report/needs-decision/…" in its first 60 characters, unless it opens new work (5-6/12: 36 such texts opened panes using 73.7M tokens, goal 5acd171d). */
export const ADDRESSED_TO_PANE = /^\s*(?:(?:coordination|addition|clarification|correction|continue)(?!\p{L})|συντονισμ|προσθηκ|διευκρινισ|διορθωσ)|^(?!\s*(?:implement|code work|new task|unrelated|take over|αναλαβε|αναληψη))[\s\S]{0,60}?\byour (?:own )?(?:[\w/:.-]+ ){0,3}?(?:task|report|needs-decision|question|ask|plan|step|work)\b/iu;
const ADDRESSED_NEXT = "this text speaks to that pane's own work (a coordination, addition, clarification, correction, continue, or a note on its own task or report), so no new pane opens for it: a new pane has no such work. "
  + "Wait for it with space_nous_followup {op: \"add\", room, pane} and send it when its turn ends, or name its plan or task id so it queues behind its turn.";

/** space_send_to_pane's busy branch: free panes and newly opened ones take the text; with none, the guard's refusal (and why no pane opened) holds it. */
export async function busyHandOff(occupied: { held: Pane[]; text: string; sent?: string }, free: Pane[], room: { name: string }, open: (type: string, count: number) => Promise<NousToolOutcome>, list: () => Promise<Pane[]>,
  send: (paneIds: string[]) => Promise<NousToolOutcome>, noted: (opened: Pane[]) => void, hold: (display: string, result: string) => NousToolOutcome,
  close: (paneIds: string[]) => Promise<NousToolOutcome>): Promise<NousToolOutcome> {
  const addressed = ADDRESSED_TO_PANE.test((occupied.sent ?? "").normalize("NFD").replace(/\p{M}/gu, ""));
  if (addressed && !free.length) return hold("Not sent: busy pane", `${occupied.text.replace(BUSY_PANE_NEXT, ADDRESSED_NEXT)} Nothing was sent.`);
  // 7/12 16:41Z Bruno: the send to a pane this hand-off opened was held again and opened the next, 11 empty panes; one send opens at most one round.
  const nested = rerouteScope.getStore() === true;
  const fresh = addressed || nested ? { opened: [] as Pane[], note: nested ? " Space opened a pane for this send already, so it opens no further one." : "" } : await freshPanes(occupied.held, open, list), to = [...free, ...fresh.opened];
  if (!to.length) return hold("Not sent: busy pane", `${occupied.text}${fresh.note} Nothing was sent.`);
  const sent = await rerouteScope.run(true, () => send(to.map((pane) => pane.id)));
  // A pane opened for this work that did not take it closes at once, never left empty.
  if (!sent.ok && fresh.opened.length) {
    const closed = await close(fresh.opened.map((pane) => pane.id)).catch((error: unknown) => fail(String(error)));
    return { ...sent, result: `${sent.result}\n(${occupied.held.map(paneLabel).join(", ")} busy; ${fresh.opened.map(paneLabel).join(", ")}, opened for this work, did not take it and ${closed.ok ? "was closed again" : `did not close: ${closed.result}`}.)` };
  }
  // CORE-016 holds a resend of this work for the new pane too, not only for the busy one it was aimed at.
  if (sent.ok) noted(fresh.opened);
  const moved = fresh.opened.length ? `${occupied.held.map(paneLabel).join(", ")} busy, so Space opened ${fresh.opened.map(paneLabel).join(", ")} in ${room.name} for this work.${fresh.note}` : occupied.text;
  // Daily Nous errors 7/12 14:06Z: a failed send leads with its own cause, so the error sample names it.
  return { ...sent, result: sent.ok ? `${moved}\n${sent.result}` : `${sent.result}\n(${moved})` };
}

const rerouteScope = new AsyncLocalStorage<true>();

/** Per tools instance (its deps), owner|turn|pane → when it was held; keys live one hour (a turn ends long before), pruned on write. */
const heldByDeps = new WeakMap<NousToolDeps, Map<string, number>>();
const HELD_KEY_MS = 3_600_000;

const refusal = (display: string, result: string): NousToolOutcome => ({ ok: false, display, result, refused: true });
/** Unreadable facts (a dep missing or failing) are none: the other signals still hold the pane. */
const read = <T,>(get: () => Promise<T> | undefined) => Promise.resolve().then(get).catch(() => null);

/** Goal e803a663 (Nik in Cleo 8/12, 10/12, 11/12): a copilot pane holds its own tools and browser, so a new plain CLI pane cannot do its work and the order was lost.
 * It takes the text itself: now when idle at its prompt (between runs, an open report or a waiting copilot question does not hold it), after its turn when running. */
export const TOOL_COPILOT_MODES = new Set<Pane["mode"]>(["JOB_APPLY", "MAIL_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT"]);

/** Panes with an unfinished task, as refusal text; answers, saves and copilot briefs (their own queue) pass. A relayed pane (the operator answered its ask) is held only by a running turn or a queued prompt.
 * Nous resent to the same busy pane 2-5 times in one turn (Daily Nous errors 30/11, 89 refusals in 24 h), so a repeat says so. */
export async function busyPaneGuard(deps: NousToolDeps, panes: Pane[], text: string, ctx: NousToolContext, roomId: string, relayed: ReadonlySet<string> = new Set()): Promise<{ held: Pane[]; text: string } | null> {
  const cli = ctx.answering || NOUS_SAVE_REQUEST.test(text) ? [] : panes.filter((pane) => !BRIEF_MODES.has(pane.mode) && !TOOL_COPILOT_MODES.has(pane.mode));
  if (!cli.length) return null;
  // Operator 3/12 (nous_msg:711db3e3): an OpenCode pane on a free Zen model takes no work, busy or not (free-zen-guard.ts).
  // 7/12 16:41Z Bruno/Andy: an OpenCode pane still starting has no model read yet (Space's GLM set waits for its CLI); it is a GLM pane that queues the text, not a held one.
  const observed = new Map(await Promise.all(cli.map(async (pane) => [pane.id, await read(() => deps.inspectPane(pane))] as const)));
  const starting = (pane: Pane) => freeZenPane(pane) && !pane.modelId && !observed.get(pane.id)?.modelId && observed.get(pane.id)?.state !== "RUNNING";
  const view = cli.map((pane) => starting(pane) ? { ...pane, modelId: GLM_HELPER_MODEL } : pane);
  const zen = freeZenGuard(view) ?? glmCodeGuard(view, text);
  if (zen) return { ...zen, held: cli.filter((pane) => zen.held.some((entry) => entry.id === pane.id)) };
  const [queued, plans, tasks, notes] = await Promise.all([read(() => deps.queuedPrompts?.(ctx.owner, roomId)), read(() => deps.plans.list(ctx.owner, false)), read(() => deps.tasks.list(ctx.owner)), read(() => deps.listNotes?.(ctx.owner))]);
  const requests = openRequestsOf(notes ?? []);
  const busy = (await Promise.all(cli.map(async (pane) => {
    const [work, newest, since] = await Promise.all([read(() => deps.paneLastWorkReport?.(ctx.owner, pane.id)), read(() => deps.paneLastReport?.(ctx.owner, pane.id)), read(() => deps.paneSince?.(pane.roomId, pane.id))]);
    // engproj:1TJyjBe5pIXp: an open report the closeout tick reads settled (workOpen) no longer holds the pane; needs-you and question never settle.
    const live = <R extends { status: string; at: string },>(report: R | null | undefined) => report && OPEN_REPORTS.has(report.status) && !workOpen(report, newest, since, Date.now()) ? null : report;
    const seen = observed.get(pane.id);
    if (waitsElsewhere(work) && seen?.state !== "RUNNING" && !queued?.get(pane.id)) return null;
    const current = staleAutoQuestion(newest, seen?.state) ? null : live(newest);
    // 11/12 Emma: a turn end, done or failed after an ask closes it (her old needs-decision held her idle pane); mid-task reports stay open past a turn end (pane state matrix 4, 13).
    const closed = work && newest && ASKS.has(work.status) && ["TURN_END", ...FINISHED].includes(newest.status) && Date.parse(newest.at) > Date.parse(work.at);
    const why = busyPaneReason({ overlap: openOverlapNames(pane.id), running: seen?.state === "RUNNING", queued: queued?.get(pane.id) ?? 0,
      // An unread queue or plan list is no proof that nothing else holds it.
      turnEnded: Boolean(seen?.state === "IDLE" && queued && plans && work && MID_TASK.has(work.status) && newest?.status === "TURN_END" && Date.parse(newest.at) > Date.parse(work.at)), reports: relayed.has(pane.id) ? [] : [closed ? null : live(work), current],
      plans: relayed.has(pane.id) ? [] : (plans ?? [] as ClipboardItem[]).filter((plan) => plan.paneId === pane.id).flatMap((plan) => { const step = openPlanStep(plan); return step ? [{ id: plan.id, step }] : []; }),
      tasks: (tasks ?? [] as TaskItem[]).filter((task) => task.paneId === pane.id && task.status === "OPEN"), taskKey: pane.taskMetadata?.taskKey, topic: work?.summary, ownIds: ownIdsOf(pane, work, requests) }, text);
    return why ? { pane, why } : null;
  }))).filter((entry): entry is { pane: Pane; why: string } => entry !== null);
  if (!busy.length) return null;
  const now = Date.now(), held = heldByDeps.get(deps) ?? new Map<string, number>();
  heldByDeps.set(deps, held);
  for (const [key, at] of held) if (now - at > HELD_KEY_MS) held.delete(key);
  const again = busy.filter(({ pane }) => { const key = `${ctx.owner}|${ctx.turnId}|${pane.id}`, seen = held.has(key); held.set(key, now); return seen; });
  const repeat = again.length ? `refused again this turn for ${again.map(({ pane }) => paneLabel(pane)).join(", ")}: it stays busy until its own task ends, so do not send it this work again. ` : "";
  return { held: busy.map(({ pane }) => pane), text: `${BUSY_PANE_GUARD}: ${repeat}not sent to ${busy.map(({ pane, why }) => `${paneLabel(pane)} (${why})`).join("; ")}: ${BUSY_PANE_NEXT}` };
}

/** A pane whose turn still runs is not finished, so it gets no close and no "save to memory". Null: none runs. */
export async function workingGuard(deps: Pick<NousToolDeps, "inspectPane">, panes: Pane[], act: string): Promise<NousToolOutcome | null> {
  const working = (await Promise.all(panes.map(async (pane) => paneState({ live: (await read(() => deps.inspectPane(pane)))?.state, last: null }) === "BUSY" ? pane : null)))
    .filter((pane): pane is Pane => pane !== null);
  if (!working.length) return null;
  return refusal(`${working.map(paneLabel).join(", ")} still ${working.length === 1 ? "works" : "work"}`, `${working.map(paneLabel).join(", ")}: the CLI turn still runs, so the work is not finished. `
    + `No ${act} while it works: wait for its done report (space_read_pane), then send "save to memory" and close it once the save shows. `
    + "A close passes this with force only on the operator's own close order; a turn that is stuck: interrupt it first (space_stop_pane).");
}
