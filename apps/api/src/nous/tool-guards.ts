import { MFA_ASK } from "./predictions.js";
import { labTestHold } from "./pane-watch.js";
import type { NousToolContext } from "./tool-deps.js";
import { GmailMailboxError } from "../job-apply/gmail-mailbox.js";
import { SpaceNotFoundError } from "@space/runtime";
import { clipText } from "./tool-definitions.js";
import type { OwnerQuietState } from "../owner-clock.js";
import { namedSignins, OPERATOR_HANDS, OPERATOR_ORDER_ID, RESET_ASK, resetRefusal, VAULT_SIGNIN_ASK, vaultSigninHold } from "../signin-readback.js";
import { siteSigninDomain, publicSiteHost, type PlanWaitsOn } from "@space/contracts";
import type { SiteSigninsRepository } from "@space/db";
import { type InstanceLinkView, type LinkParity } from "../instance-link/routes.js";
import type { LinkSyncCategory } from "../instance-link/settings-sync.js";
import { NEEDS_YOU_ASKS, NEEDS_YOU_GO_NOW, NEEDS_YOU_HANDS_EXTRAS, needsOperatorHandsText, type NeedsYouAsks, type NeedsYouEvidence, type OperatorHands } from "@space/contracts";
import { z } from "zod";
import { resolveControlSettingsAction } from "../space-control-settings.js";
import {
  controlActionSchema,
  NOUS_TURN_REASONS,
  type NousDecisionAction,
  type NousDecisionCategory, type Pane, type SpaceNotification, type TaskItem,
  type NousTurnReason
} from "@space/contracts";
import { DEFERRAL_FOLLOWUP_MIN_MS } from "./daily-review.js";
import { roomAgentControlRisk } from "../room-agent-tools.js";
import { CLAUDE_PANE_MODEL_PREFIX, claudePaneModelFamily } from "../cli-adapters/model-picker.js";
import type { Effect } from "../effects.js";
import type { NousAllowances } from "./guardrails.js";
import { paneTextVerdict, type BriefScope } from "./pane-text-effects.js";
import {
  sameCardSubject
} from "./pane-notices.js";
import type { CouncilRun } from "@space/contracts";
import { type NotificationRaiseInput } from "@space/contracts";
import { CLAUDE_MODEL_FAMILIES, pathPattern, SPACE_INSTALL_ROOT, type NousHoldCode } from "@space/contracts";

/** R20-fail-1 (a): why Space Control would refuse a decision's batch on the operator's yes (its schema, settings.update's domains), or null. */
export function controlBatchProblem(actions: ReadonlyArray<Record<string, unknown>>): string | null {
  for (const [index, raw] of actions.entries()) {
    const parsed = controlActionSchema.safeParse(raw);
    if (!parsed.success) { const issue = parsed.error.issues[0]!; return `actions.${index}${issue.path.length ? `.${issue.path.join(".")}` : ""}: ${issue.message}.`; }
    // R21-2: a delete runs on its route's :id, and Agent Files and Media check the artifact by the action's own id.
    if (parsed.data.kind === "resource" && ID_DELETES.has(parsed.data.operation) && !deleteId(parsed.data)) {
      return `actions.${index}: ${parsed.data.operation} names nothing to delete: put the id in the action's "id".`;
    }
    if (parsed.data.kind !== "resource" || parsed.data.operation !== "settings.update") continue;
    try { resolveControlSettingsAction(parsed.data); }
    catch {
      const domain = String((parsed.data.input as { domain?: unknown }).domain ?? "");
      return `actions.${index}: settings.update takes the domains appearance, voice, task_titles, tools and plugins with a patch${domain ? `; "${clipText(domain, 40)}" is not one` : ""}. `
        + "Nous, its allowances and the quiet hours are the operator's to set in Settings (Assistants & AI → Nous; Notifications → Quiet hours): ask without an action and name the path and the values.";
    }
  }
  return null;
}

// Designed refusals, not mistakes: the throw sites mark private or mode-700 files, the workspace boundary and answers that name the next call (nearest paths, branches, the repo holding it) with these codes (R84).
export const NAMES_NEXT_CALL: ReadonlySet<NousHoldCode> = new Set(["SECRET_PATH", "PRIVATE_FILE", "SCHEMA", "NOT_FOUND", "AMBIGUOUS_REF", "OPERATOR_RESTORED",
  "IS_FOLDER", "BINARY_FILE", "TOO_BIG", "FILE_EXISTS", "NOT_WRITABLE", "NOT_REGULAR_FILE", "PLAN_DEPENDENCY", "PLAN_HAS_NO_STEPS", "ALREADY_DONE"]);
/** Space Control failure codes (space-control.ts holdEvidence) that are refusals naming the fix: a missing watch or profile, a CLI restarted under the switch, a wrong shape, a busy or unsupported model change, a model the menu lacks, the Vault fence and the MCP gate. */
export const HELD_CONTROL_CODES: ReadonlySet<string> = new Set(["NOT_FOUND", "SESSION_CHANGED", "SCHEMA", "PANE_BUSY", "MODEL_UNSUPPORTED", "MODEL_NOT_IN_MENU", "EFFORT_NOT_IN_MENU", "VAULT_FILL", "MCP_HELD", "MCP_ASK"]);
export const PANE_READY_NEXT = " Read the pane (space_read_pane) and act on what it shows now: answer its current question, or try again in a minute if it is still starting.";
const ID_DELETES = new Set(["files.delete", "media.delete", "tasks.delete", "links.delete"]);
const deleteId = (action: Record<string, unknown>): string | null => {
  const input = action.input && typeof action.input === "object" ? action.input as Record<string, unknown> : {};
  return typeof action.id === "string" ? action.id : typeof input.id === "string" ? input.id : null;
};
/** The operator's yes is each delete's confirmation, so an approved batch runs with confirm and an approvalReason naming the decision (R21-2). */
export function confirmedControlBatch(actions: ReadonlyArray<Record<string, unknown>>, decisionId: string): Array<Record<string, unknown>> {
  return actions.map((action) => {
    if (action.kind === "clipboard" && action.operation === "delete") return { ...action, confirm: true };
    const operation = String(action.operation);
    if (action.kind !== "resource" || !(ID_DELETES.has(operation) || operation === "settings.rollback")) return action;
    const id = ID_DELETES.has(operation) ? deleteId(action) : null;
    return { ...action, ...(id ? { id } : {}), confirm: true, approvalReason: `The operator's yes on ${decisionId}` };
  });
}

export const tokenModelReason = (ctx: NousToolContext): NousTurnReason | "HELPER" | undefined => {
  const reason = ctx.turn?.reason;
  return reason === "HELPER" || NOUS_TURN_REASONS.some((value) => value === reason) ? reason as NousTurnReason | "HELPER" : undefined;
};

/** A page image a look may carry (Claude takes images up to 5 MB; a masked viewport PNG is well under 1 MB). */
export const NOUS_LOOK_MAX_BYTES = 4 * 1_048_576;
/** One page of a tool answer stays within what the CLIs accept as an MCP result; the rest is paged. */
export const NOUS_TOOL_RESULT_MAX_CHARS = 40_000;
// A pane read that hangs (15/11: two reads of Emma passed the 55 s tool answer) answers FAILED well before it, so the turn goes on.
export const NOUS_PANE_READ_MS = 20_000;
/** A paged answer stays readable this long: a turn runs at most 20 minutes, its helpers within it. */
export const RESULT_PAGES_KEEP_MS = 60 * 60_000;
/** R64: what Claude Code shows of an answer it saved to a file (its 2,000-character preview); every longer answer is kept for the turn. */
export const CLI_PREVIEW_CHARS = 2_000;
/** Space Memory matches a space_memory_recall page holds (the memory list's page). */
export const NOUS_MEMORY_PAGE = 25;
/** A pane whose task runs this soon (or is overdue) stays open: closing it would only reopen it (operator order 2026-10-24: task panes close too). */
export const TASK_SOON_MS = 60 * 60_000;
/** Operator 4/12 (Alex/Dana, Eva/Jack, Bruno/Max held for days, never told): a one-off that ran over TASK_SOON_MS ago and is not marked done, which Standing orders names to Nous. */
export const ranOneOff = (paneId: string, tasks: readonly TaskItem[], at: number): TaskItem | null => tasks.find((task) => task.paneId === paneId && task.status === "OPEN"
  && Boolean(task.schedule?.lastRunAt) && !task.schedule?.nextRunAt && at - Date.parse(task.schedule!.lastRunAt!) >= TASK_SOON_MS) ?? null;
/** A task holds its pane when RUNNING, scheduled and due within TASK_SOON_MS or overdue, or a one-off that ran and is not DONE; one reading for close tools and Standing orders (plan clipboard:CTVaL1V3kAFM). */
export function taskHoldsPane(task: TaskItem, at: number): boolean {
  if (task.status === "DONE" || task.status === "ARCHIVED") return false;
  if (task.status === "RUNNING") return true;
  if (!task.schedule) return false;
  if (Date.parse(task.schedule.nextRunAt ?? "") - at < TASK_SOON_MS) return true;
  return Boolean(task.schedule.lastRunAt && !task.schedule.nextRunAt);
}
/** Operator 15/12 (C; Nik closed 15 times in 7 days): a recurring task's pane is kept open, not saved, closed and reopened, while it runs again within this. */
export const RECURRING_KEEP_MS = 6 * 60 * 60_000;
/** The close's task hold (closeouts, space_close_pane): taskHoldsPane, or a recurring task due within RECURRING_KEEP_MS. Load's parking keeps taskHoldsPane (operator 28/11). */
export const taskKeepsPaneOpen = (task: TaskItem, at: number): boolean => taskHoldsPane(task, at) || Boolean(task.status !== "DONE" && task.status !== "ARCHIVED"
  && task.schedule && task.schedule.recurrence?.kind !== "ONCE" && Date.parse(task.schedule.nextRunAt ?? "") - at < RECURRING_KEEP_MS);
/** Technical bound (one tool answer, under NOUS_TOOL_RESULT_MAX_CHARS): a space_conversation page; the answer names the next offset. */
export const NOUS_CONVERSATION_PAGE_CHARS = 30_000;
/** Notes a space_notes page holds (one tool answer). */
export const NOUS_NOTES_PAGE = 40;
// Old facts were told as current, so the warning is said where the old fact is read.
export const DATED_FACTS = "Each entry was true on its date: before you state a balance, credit, renewal, token, risk or pane state from an older one as current, check it on its real surface now, or give its date and say you did not re-check it.";
export { memoryWhen, NEWEST_FIRST_NOTE } from "@space/memory-graph/recency";
// 14/11 (UpCloud's €5.000 wait, Hetzner's credit: told from older notes and reports): a note older than today carries it too.
export const datedNotes = (notes: Array<{ updatedAt: string }>) => notes.some((note) => note.updatedAt.slice(0, 10) < new Date().toISOString().slice(0, 10)) ? `${DATED_FACTS}\n\n` : "";

export { eachPaneModel } from "./set-pane-model-panes.js";

import { literalArgs } from "./literal-args.js";
import { declaredHands, HANDS_LABEL, SECURITY_HANDS } from "./operator-hands.js";
type ZodIssue = z.ZodError["issues"][number];
/** A union's refusal lists the issues of the branch nearest the input (fewest issues, the last on a tie), each with its full path, so the next call is right (R17-4). */
export function nearestIssues(issues: readonly ZodIssue[], path: PropertyKey[] = []): Array<{ path: string; message: string; unknownKeys?: string[] }> {
  return issues.flatMap((issue) => {
    const at = [...path, ...issue.path];
    if (issue.code === "invalid_union" && issue.errors.length) return nearestIssues(issue.errors.reduce((best, branch) => branch.length <= best.length ? branch : best), at);
    return [{ path: at.join(".") || "arguments", message: issue.message, ...(issue.code === "unrecognized_keys" ? { unknownKeys: issue.keys } : {}) }];
  });
}

/** On a tool whose schema was not in the prompt, the one key the schema does not know fills the one missing required key, JSON text parsed (R84). */
export function renamedArgs(schema: unknown, raw: Record<string, unknown>, issues: readonly ZodIssue[]): Record<string, unknown> | null {
  if (!(schema instanceof z.ZodObject)) return null;
  // Daily audit 10/12: a number or flag written as text is read first (literal-args.ts); the renames then see what is left.
  const literal = literalArgs(raw, issues);
  if (literal) { const again = schema.safeParse(literal); return again.success ? literal : renamedArgs(schema, literal, again.error.issues) ?? literal; }
  const top = renamedKeys(schema, raw, issues.filter((issue) => issue.path.length === 1 && raw[issue.path[0] as string] === undefined).map((issue) => String(issue.path[0])));
  // 3/12 (7 days: space_plan_update/space_goal_update waitsOn {reason} ×12, space_nous_outcome items {request, status, note} ×12): the same
  // renames inside each nested object the schema refuses, read from the issues of the top-level result.
  const named = (top ?? raw) as Record<string, unknown>;
  const nested = schema.safeParse(named);
  if (nested.success) return top;
  const out = renamedNested(schema, named, nested.error.issues) ?? top;
  // Then what no rename reaches: a bare id's prefix, an answer-only outcome's summary (filledArgs).
  const after = schema.safeParse(out ?? raw);
  return (after.success ? null : filledArgs(out ?? raw, after.error.issues)) ?? out;
}

function renamedNested(schema: z.ZodObject, named: Record<string, unknown>, issues: readonly ZodIssue[]): Record<string, unknown> | null {
  const copy = structuredClone(named);
  let changed = false;
  const parents = new Map<string, Array<string | number>>();
  for (const issue of issues) {
    const parent = issue.code === "unrecognized_keys" ? issue.path : issue.path.slice(0, -1);
    if (parent.length) parents.set(parent.join("."), parent as Array<string | number>);
  }
  for (const parent of parents.values()) {
    const at = parent.reduce<unknown>((value, key) => (value as Record<string | number, unknown> | undefined)?.[key], copy);
    const sub = bare(parent.reduce<z.ZodType | undefined>((field, key) => fieldAt(field, key), schema));
    if (!(sub instanceof z.ZodObject) || !at || typeof at !== "object" || Array.isArray(at)) continue;
    const obj = at as Record<string, unknown>;
    const missing = issues.filter((issue) => issue.path.length === parent.length + 1 && issue.path.slice(0, -1).join(".") === parent.join(".") && obj[issue.path.at(-1) as string] === undefined).map((issue) => String(issue.path.at(-1)));
    const fixed = renamedKeys(sub, obj, missing);
    if (!fixed) continue;
    for (const key of Object.keys(obj)) delete obj[key];
    Object.assign(obj, fixed);
    changed = true;
  }
  return changed ? copy : null;
}

/** One object's renames: the one stray fills the one missing key; otherwise each stray fills the one absent key it names (an optional one only when its value fits). */
function renamedKeys(schema: z.ZodObject, raw: Record<string, unknown>, missing: readonly string[]): Record<string, unknown> | null {
  const shape = schema.shape as Record<string, z.ZodType>;
  missing = [...new Set(missing)];
  const extra = Object.keys(raw).filter((key) => !(key in shape) && raw[key] !== undefined);
  let named = raw;
  // Box ih1th2 4/12: {messageId, outcome, answerOnly} put the message id in summary; a stray that names another absent key goes there instead.
  const namesOther = (stray: string) => !namesArg(stray, missing[0]!) && Object.keys(shape).some((want) => want !== missing[0] && raw[want] === undefined && namesArg(stray, want));
  if (missing.length === 1 && extra.length === 1 && !namesOther(extra[0]!)) { const { [extra[0]!]: value, ...rest } = raw; named = { ...rest, [missing[0]!]: jsonText(value) }; }
  // 30/11 05:39-05:50Z space_set_pane_model {panes, model} ×4 lost both: with several strays, each fills the one missing key it names.
  else for (const key of extra) {
    const meant = Object.keys(shape).filter((want) => named[want] === undefined && namesArg(key, want)
      && (missing.includes(want) || (typeof named[key] !== "boolean" && shape[want]!.safeParse(fitArg(shape[want]!, named[key])).success)));
    if (meant.length === 1) { const { [key]: value, ...rest } = named; named = { ...rest, [meant[0]!]: jsonText(value) }; }
  }
  // A value that does not fit its field is tried as JSON text, as its one item, or as a list of it.
  const fitted = Object.fromEntries(Object.entries(named).map(([key, value]) => [key, shape[key] ? fitArg(shape[key], value) : value]));
  return named !== raw || Object.keys(fitted).some((key) => fitted[key] !== raw[key]) ? fitted : null;
}

/** A field without its optional, nullable and default wrappers. */
function bare(field: z.ZodType | undefined): z.ZodType | undefined {
  // A preprocessed field (z.preprocess, e.g. a string waitsOn) is read as the schema it feeds.
  while (field instanceof z.ZodOptional || field instanceof z.ZodNullable || field instanceof z.ZodDefault || field instanceof z.ZodPipe) field = (field instanceof z.ZodPipe ? field.out : field.unwrap()) as z.ZodType;
  return field;
}

/** The field at one step of an issue path. */
function fieldAt(field: z.ZodType | undefined, key: string | number): z.ZodType | undefined {
  field = bare(field);
  if (typeof key === "number") return field instanceof z.ZodArray ? field.element as z.ZodType : undefined;
  return field instanceof z.ZodObject ? (field.shape as Record<string, z.ZodType>)[key] : undefined;
}

// What a model calls "the words to type or say": a stray one of these names the one such argument the call left out.
const TEXT_ARGS = new Set(["text", "answer", "message", "prompt", "input", "reply", "body", "content"]);
const NAME_ENDINGS = new Set(["", "s", "id", "ids", "label", "ref", "token"]);
const argStem = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
// A name the model keeps giving for an argument no ending rule reaches (7 days to 29/11: space_nous_followup {minutes} ×12, each refused and retried;
// 3/12: waitsOn {type, reason}, space_nous_outcome items {messageId, request|note, status|how|result}; 6/12 21:17Z space_lessons {q};
// 4-11/12: space_net_check {kind, target} ×3, space_nous_followup {when: ISO} ×4). Keys are argStem forms.
const ARG_ALIASES: Record<string, string> = { minutes: "inMinutes", type: "kind", reason: "what", status: "outcome", how: "outcome", result: "outcome",
  request: "summary", note: "summary", messageid: "id", q: "query", kind: "check", target: "host", when: "at",
  // Daily Nous errors 17/12 03:38Z (space_git grep {pattern}): git grep's own word for the text is space_git's grep.
  pattern: "grep" };

// REV1129-001: a bare prefix filled reason→reasoningEffort, siteAccountEmail→site, answerKind→answer; only these endings name the same argument.
function namesArg(stray: string, key: string): boolean {
  const stem = argStem(stray);
  if (ARG_ALIASES[stem] === key) return true;
  const [short, long] = [argStem(key), stem].sort((a, b) => a.length - b.length) as [string, string];
  return (short.length >= 3 && long.startsWith(short) && NAME_ENDINGS.has(long.slice(short.length))) || (TEXT_ARGS.has(stem) && TEXT_ARGS.has(argStem(key)));
}

/** Step log 5-7/12 (4 INBOX turns refused "requests: expected array, received string"): an outcome naming no request in a turn that answers no operator message has nothing to record. */
export function noOutcomeToReport(tool: string, raw: Record<string, unknown>, turn: { operatorMessage?: unknown; replyTo?: readonly string[] } | undefined): { ok: true; display: string; result: string } | null {
  return tool === "space_nous_outcome" && (raw.requests === undefined || (Array.isArray(raw.requests) && !raw.requests.length)) && !turn?.operatorMessage && !turn?.replyTo?.length
    ? { ok: true, display: "No outcome to report", result: "Nothing recorded: this turn answers no operator message, so it needs no outcome." } : null;
}

/** What an answer-only outcome that names no summary records (box ih1th2 1-4/12: space_nous_outcome {id, outcome, answerOnly} refused ×12). */
export const ANSWER_ONLY_SUMMARY = "Answered their question.";

/**
 * Box ih1th2 1-4/12: an id given without its prefix (space_goal_update goal "e370d545…" ×6, space_look artifactId) gets the prefix its pattern
 * names when that makes it valid; an answerOnly outcome without its summary gets ANSWER_ONLY_SUMMARY; a missing threadId takes the messageId
 * beside it. Null when none applies.
 */
export function filledArgs(raw: Record<string, unknown>, issues: readonly ZodIssue[]): Record<string, unknown> | null {
  const copy = structuredClone(raw);
  let changed = false;
  for (const issue of issues) {
    const parent = issue.path.slice(0, -1).reduce<unknown>((value, key) => (value as Record<PropertyKey, unknown> | undefined)?.[key as PropertyKey], copy);
    if (!parent || typeof parent !== "object") continue;
    const obj = parent as Record<PropertyKey, unknown>;
    const key = issue.path.at(-1) as PropertyKey;
    const pattern = issue.code === "invalid_format" && "pattern" in issue && typeof issue.pattern === "string" ? /^\/(\^([a-z_]+):.*)\/([a-z]*)$/.exec(issue.pattern) : null;
    if (pattern && typeof obj[key] === "string" && !(obj[key] as string).includes(":")) {
      const prefixed = `${pattern[2]}:${(obj[key] as string).trim()}`;
      if (new RegExp(pattern[1]!, pattern[3]).test(prefixed)) { obj[key] = prefixed; changed = true; }
    } else if (key === "summary" && obj.summary === undefined && obj.answerOnly === true) { obj.summary = ANSWER_ONLY_SUMMARY; changed = true; }
    // 12/12 step log (space_mail_read {account?, messageId} ×3 in 7 days): Gmail's thread read opens a message id as its thread (R25-2b).
    else if (key === "threadId" && obj.threadId === undefined && typeof obj.messageId === "string" && obj.messageId.trim()) { obj.threadId = obj.messageId; changed = true; }
    // 12/12 step log (space_git {query: "excludedHosts" | "q-20261210-…"} ×2): a search with no op is a literal commit-message search on dev.
    else if (key === "op" && obj.op === undefined && issue.code === "invalid_value" && issue.values.includes("log") && typeof obj.query === "string" && obj.query.trim()) {
      const { query, ...rest } = obj;
      Object.assign(obj, { op: "log", grep: query, grepMode: "fixed", repo: rest.repo ?? "dev" });
      delete obj.query;
      changed = true;
    }
  }
  return changed ? copy : null;
}

/**
 * Daily Nous errors 28/11 19:10Z (space_answer_pane {text}; 22/11 space_files_read {artifact}): a call that parses but names one OPTIONAL
 * argument wrongly loses it (zod drops unknown keys) and the handler finds nothing. The one stray key fills the one argument left out that
 * it means by name (artifact for artifactId) or as the call's words (text for answer), when its value fits. Never a boolean: a flag is not guessed.
 */
export function renamedOptionalArg(schema: unknown, raw: Record<string, unknown>): Record<string, unknown> | null {
  if (!(schema instanceof z.ZodObject)) return null;
  const shape = schema.shape as Record<string, z.ZodType>;
  const stray = Object.keys(raw).filter((key) => !(key in shape) && raw[key] !== undefined);
  if (stray.length !== 1 || typeof raw[stray[0]!] === "boolean") return null;
  const meant = Object.keys(shape).filter((key) => raw[key] === undefined && namesArg(stray[0]!, key) && shape[key]!.safeParse(fitArg(shape[key]!, raw[stray[0]!])).success);
  if (meant.length !== 1) return null;
  const { [stray[0]!]: value, ...rest } = raw;
  return { ...rest, [meant[0]!]: fitArg(shape[meant[0]!]!, value) };
}

function jsonText(value: unknown): unknown {
  if (typeof value === "string" && /^\s*[[{]/.test(value)) try { return JSON.parse(value) as unknown; } catch { /* kept as text: the schema names what is wrong */ }
  return value;
}

function fitArg(field: z.ZodType, value: unknown): unknown {
  if (field.safeParse(value).success) return value;
  const given = jsonText(value);
  // 4-11/12: a renamed {minutes: "25"} is a number written as text (literal-args.ts reads only arguments the schema names).
  const tries = Array.isArray(given) ? [given, ...given.length === 1 ? [given[0]] : []] : [given, [given], ...typeof given === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(given) ? [Number(given)] : []];
  return tries.find((one) => field.safeParse(one).success) ?? given;
}

/** A call to a tool whose schema was not yet in the prompt is held, not a mistake; the answer gives the schema in one line so the next call is right. */
export function missingArgsShape(schema: unknown, raw: Record<string, unknown>): string | null {
  if (!(schema instanceof z.ZodObject)) return null;
  const required = requiredArgs(schema);
  return !required.length || required.some((key) => raw[key] !== undefined) ? null : argsShape(schema);
}

const requiredArgs = (schema: z.ZodObject) => Object.keys(schema.shape).filter((key) => !(schema.shape[key] as z.ZodType).safeParse(undefined).success);

/** A tool's arguments in one line, `?` on the optional ones. */
function argsShape(schema: z.ZodObject): string {
  const required = requiredArgs(schema);
  const json = z.toJSONSchema(schema, { unrepresentable: "any" }) as { properties?: Record<string, { type?: string; enum?: unknown[] }> };
  const type = (key: string) => { const p = json.properties?.[key]; return p?.enum ? p.enum.map(String).join("|") : p?.type ?? "value"; };
  return `{${Object.keys(schema.shape).map((key) => `${key}${required.includes(key) ? "" : "?"}: ${type(key)}`).join(", ")}}`;
}

/** zod silently drops keys a tool does not take, so misnamed arguments reach the handler missing; a failed call names the keys it dropped and the shape. */
export function ignoredArgsNote(schema: unknown, raw: Record<string, unknown>): string {
  if (!(schema instanceof z.ZodObject)) return "";
  const ignored = Object.keys(raw).filter((key) => !(key in schema.shape));
  return ignored.length ? ` (Ignored ${ignored.join(", ")}: not arguments of this tool, which takes ${argsShape(schema)}.)` : "";
}

// A card recommending a quiet-hours slot while another option is a daytime slot is held; ruleDiffers says why the night one.
// Shortcut: the offered options are taken as before the deadline (the card names none); read a deadline from the item when a card carries one.
export function nightSlotNote(item: { options?: string[]; recommended?: string; slots?: string[] }, quiet: Pick<OwnerQuietState, "enabled" | "zoneSet" | "start" | "end" | "night">): string | null {
  if (!item.recommended || !item.options?.length || !item.slots?.length || !quiet.enabled || !quiet.zoneSet || quiet.start === quiet.end) return null;
  const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const [from, to] = [minutesOf(quiet.start), minutesOf(quiet.end)];
  const inQuiet = (at: number) => from < to ? at >= from && at < to : at >= from || at < to;
  const slots = item.slots, night = (slot: string | undefined) => slot === "NOW" ? quiet.night : slot !== undefined && slot !== "ANY" && inQuiet(minutesOf(slot));
  if (!night(slots[item.options.indexOf(item.recommended)])) return null;
  const day = item.options.find((option, index) => option !== item.recommended && slots[index] !== undefined && slots[index] !== "NOW" && slots[index] !== "ANY" && !night(slots[index]));
  return day ? `The card recommends "${clipText(item.recommended, 80)}", inside the operator's quiet hours (${quiet.start}-${quiet.end}), while "${clipText(day, 80)}" is a daytime slot. `
    + "Recommend the daytime slot; nothing was raised. Only if the night slot is needed (the deadline falls before the day one), raise the item again with ruleDiffers saying so." : null;
}

/** The kinds of an ask only the operator's hands answer (15/11 nous_msg:9f70dbbe); a one-time code and Nous's own pane/plan cards are asks too. */
const HANDS_ASK = /^(NEEDS_HANDS|NEEDS_YOU|NEEDS_USER|HANDOFF_REQUESTED|BROWSER_HANDOFF_REQUESTED|SIGN_IN)$/;
export const HANDOFF_ASK = /^(HANDOFF_REQUESTED|BROWSER_HANDOFF_REQUESTED)$/;
export const ASK_PANE_KEY = /^(?:nous:pane:|nous:closed-pane:|browser-handoff:|job-apply:handoff:)(pane:[A-Za-z0-9_-]+)$/;
export const operatorAsk = (item: Pick<SpaceNotification, "kind" | "source" | "dedupeKey" | "payload">) => HANDS_ASK.test(item.kind)
  || Boolean((item.payload.ask as { code?: unknown } | undefined)?.code)
  // format: id-prefix
  || (item.source === "NOUS" && /^nous:(pane|plan|closed-pane):/.test(item.dedupeKey ?? ""));
/** Null when Nous may close a Needs you item with a reason, else what makes it the operator's: a sign-in or code, pairing, a Vault change, payment or KYC, their own interview or test (nous_msg:6573b247). */
export const PAIRING_ASK = /\bpairing\b|\bpair (?:a |the |this |my |his )?(?:device|phone|app|browser)\b|σύζευξ/i;
// Operator 5/12 (nous_msg:d8ba6f30, Iris's card «αποθήκευσέ το στο Vault»): saving or listing a key is an agent's act (space_vault_key_save,
// space_vault_list); only the Vault itself is the operator's: unlocking it, its master or recovery key, an access grant.
const VAULT_WORD = String.raw`(?:\bvault\b|θησαυροφυλάκ\p{L}*)`;
export const VAULT_ASK = new RegExp(String.raw`\bopen (?:the |your )?${VAULT_WORD}|(?:\b(?:unlock|grant|approve|enable|disable|turn (?:on|off))\b|ξεκλείδ|έγκρι|εγκρι)[^.\n]{0,40}${VAULT_WORD}|${VAULT_WORD}[^.\n]{0,40}(?:\bunlock|\bmaster\b|\brecovery\b|\bpassphrase\b|\baccess\b|\bgrant|\bpermission|\bapprov|ξεκλείδ|έγκρισ|πρόσβασ)`, "iu");
const PAYMENT_ASK = /\b(?:pay(?:ment|ing)?|paid|invoice|billing|checkout|purchase|credit card|debit card|card details|bank transfer|wire transfer|top[- ]?up|kyc|identity verification|verify (?:your|my|his) identity|passport|id document)\b|πληρω|ταυτοποίησ/i;
const OWN_TEST_ASK = /\binterview|\bassessment\b|\bexam\b|\b(?:coding|skills?|online|technical|take[- ]home|aptitude|personality) (?:test|challenge|quiz)\b|συνέντευξ/i;
export const securityAsk = (item: Pick<SpaceNotification, "kind" | "source" | "title" | "body" | "payload">): string | null => {
  const declared = declaredHands(item.payload), security = declared.find((hands) => SECURITY_HANDS.has(hands));
  if (security) return HANDS_LABEL[security];
  if (item.kind === "SIGN_IN" || HANDOFF_ASK.test(item.kind)) return "a sign-in";
  if ((item.payload.ask as { code?: unknown } | undefined)?.code) return "a one-time code";
  // Φ1.6: declared hands decide alone. Words stay for cards that declare none (copilots, older cards) or only OPERATOR_ORDER, which names no kind.
  if (declared.length && !declared.includes("OPERATOR_ORDER")) return null;
  const text = `${item.title}\n${item.body ?? ""}`;
  if (/\bsign[- ]?in\b|\blog[- ]?in\b|captcha/i.test(text)) return "a sign-in";
  if (codeAsk([text]) || MFA_ASK.test(text)) return "a one-time code";
  if (PAIRING_ASK.test(text)) return "device pairing";
  if (VAULT_ASK.test(text)) return "a Vault change";
  if (PAYMENT_ASK.test(text)) return "a payment or KYC";
  if (OWN_TEST_ASK.test(text)) return "the operator's own interview or test";
  // Operator 27/11 (nous_msg:766ca4f6): Nous closed a held Crosschq ID.me check with a reason; an identity check is theirs alone too.
  return needsOperatorHandsText(`${text}\n${(item.payload.ask as { question?: unknown } | undefined)?.question ?? ""}`) ? "the operator's own identity check" : null;
};

/** Queue item 38: a pane close past the working/open-work guards (Space Control knows no `force`); never past a needs-you request (15/11). */

/** R22-5: a DATE wait Nous just set on a plan or goal is a deferral the daily REVIEW weighs (tool row meta). */
export const deferralMeta = (kind: "PLAN" | "GOAL", id: string, waits: PlanWaitsOn | null | undefined) =>
  waits?.kind === "DATE" ? { meta: { deferral: { kind, id, until: waits.until, what: waits.what, waitsOn: waits.hold ?? null } } } : {};

const EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
/** The catalogue entry an asked id names: the same id in any case, or on a Claude Code pane the family a full id or bare name gives, as the room controller's findNativeCliModel maps it. */
export function catalogueModel<T extends { id: string }>(modelId: string, models: readonly T[]): T | undefined {
  const wanted = modelId.trim().toLowerCase();
  const family = claudePaneModelFamily(wanted) ?? CLAUDE_MODEL_FAMILIES.find((known) => known === wanted);
  const exact = models.find((entry) => entry.id.toLowerCase() === wanted) ?? (family ? models.find((entry) => entry.id === `${CLAUDE_PANE_MODEL_PREFIX}${family}`) : undefined);
  if (exact) return exact;
  // Daily Nous errors 10/12 (×5): bare "claude-sonnet-5-5" asked of an OpenCode pane listing "space-gateway-claude/claude-sonnet-5-5"; only one provider's id is that model.
  const routed = models.filter((entry) => entry.id.toLowerCase().endsWith(`/${wanted}`));
  return routed.length === 1 ? routed[0] : undefined;
}
/** A modelId with a -high/-xhigh/-max suffix moves the suffix into reasoningEffort when the base model id is in the CLI's catalogue. */
export function effortSuffixed(modelId: string, models?: ReadonlyArray<{ id: string; supportedReasoningEfforts: readonly string[] }>): { modelId: string; reasoningEffort: string } | null {
  if (!models?.length || models.some((entry) => entry.id.toLowerCase() === modelId.toLowerCase())) return null;
  const match = /^(.+)-([a-z]+)$/i.exec(modelId.trim());
  if (!match || !EFFORTS.has(match[2]!.toLowerCase())) return null;
  const base = match[1]!, rawEffort = match[2]!;
  const found = catalogueModel(base, models);
  if (!found) return null;
  const effort = rawEffort.toLowerCase();
  const supported = found.supportedReasoningEfforts;
  const mapped = !supported.length || supported.includes(effort) ? effort
    : (effort === "xhigh" || effort === "max" || effort === "ultra") && supported.includes("max") ? "max"
    : (effort === "xhigh" || effort === "max" || effort === "ultra") && supported.includes("high") ? "high" : effort;
  return { modelId: found.id, reasoningEffort: mapped };
}
/** Work only Claude or Codex may do (CODE_MODEL_RULE): code, worktrees, the merge queue, builds. */
// engproj:fTcGfVDycY6L: model names, MFA/one-time codes and the ops commands "space-queue promote|status" are not code work.
export const CODE_WORK = /\b(?:(?<!\b(?:mfa|2fa|otp|one[- ]time|verification|security|login|sign[- ]in|auth(?:entication)?|confirmation|access|backup|recovery)\s)code|coding|fix(?:es)?|worktree|merge[- ]queue|space-queue(?!\s+(?:promote|status)\b)|apk|build|engineer[- ]copilot|test:deploy)\b/i;
/** A freeze names a period work must not run and only the operator sets one; a freeze with no period (a UI freeze bug) passes. */
export const PLAN_FREEZE = /\b(?:code|deploy(?:ment)?|release|change|merge|sales?|bf|cm|holiday)[ -]freeze\b|\bfreeze (?:until|till|through|ends?)\b|\bfreeze\b[^.\n]{0,20}\d{1,2}\/\d{1,2}|\d{1,2}\/\d{1,2}[^.\n]{0,20}\bfreeze\b|\bembargo\b|(?:μετά|πριν|λόγω)(?: (?:το|του))? π[άα]γ[ωώ]μ|π[άα]γωμα (?:έως|μέχρι|ως) |π[άα]γ[ωώ]μ[^.\n]{0,20}\d{1,2}\/\d{1,2}|\d{1,2}\/\d{1,2}[^.\n]{0,20}π[άα]γ[ωώ]μ/i;
/** An operator message that holds work back: a freeze, pause, wait or stop, or a date it waits for (the loose check on a cited freeze order). */
export const PLAN_HOLD_ORDER = /freez|pause|\bhold|\bstop|\bwait|\buntil\b|\bafter\b|\bembargo|π[άα]γ[ωώ]|σταμ[άα]τ|περ[ίι]μεν|μ[έε]χρι|μετ[άα]|\d{1,2}\/\d{1,2}/i;
/** A time wait over an hour that declares no hold is work for now; an explicit reason overrides it (goal 35813e48). */
export function runNowProblem(what: string, until: string | null | undefined, held: boolean): string | null {
  // 14/11 REVIEW item 6: a wait whose time already passed holds nothing, whatever its words or reason (a follow-up's past time fails in followups.ts).
  if (until && Date.parse(until) <= Date.now()) return `Run it now: ${until} already passed, so "${what.replace(/\s+/g, " ").trim().slice(0, 160)}" waits on nothing. `
    + "Do it in this turn, or set the time it really waits for (clear the wait when nothing holds it).";
  // A DATE wait with no time is held only by its hold or a reason; the REVIEW counts each one with neither as a miss (deferralLines).
  if (held || (until && Date.parse(until) - Date.now() <= DEFERRAL_FOLLOWUP_MIN_MS)) return null;
  return `Run it now: nothing here needs a later time. "${what.replace(/\s+/g, " ").trim().slice(0, 160)}" gives no hold, so nothing named holds it past the hour. `
    + "Do it in this turn; if something real holds it, give waitsOn.hold (TIME, TICKET, PANE_TURN, OPERATOR, THIRD_PARTY, QUOTA_RESET) or reason (kept in the record).";
}

/** R13-12: the sites an EXTERNAL ask names (refs.site, then hosts in its texts; file names and e-mail addresses' domains left out), at most 5. */
export const FILE_SUFFIXES = new Set(["md", "json", "txt", "ts", "tsx", "js", "mjs", "cjs", "html", "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "csv", "log", "sh", "yml",
  "yaml", "sql", "zip", "toml", "py", "css", "mp4", "mp3", "eml", "lock", "env",
  // systemd units (31/10 17:00 BKK: "Sign-ins for space-browser-host.service"); .target is also a real TLD.
  "service", "socket", "timer", "target", "mount", "automount", "path", "slice", "scope", "swap", "device"]);
/** No operator address on a card or decision: every string of `value` except the `keep` keys (ids, targets, actions) gets each `own` address replaced by its kind, e.g. "your Gmail". */
export function withoutOwnAddresses<T>(value: T, own: readonly string[], keep: readonly string[] = []): T {
  if (!own.length) return value;
  const pattern = new RegExp(`(?<![\\w.+-])(?:${own.map((address) => address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-]|\\.\\w)`, "gi");
  const label = (address: string) => ["gmail.com", "googlemail.com"].includes(address.split("@")[1]!.toLowerCase()) ? "your Gmail" : `your ${address.split("@")[1]!.toLowerCase()} mailbox`;
  const walk = (entry: unknown): unknown => typeof entry === "string" ? entry.replace(pattern, label)
    : Array.isArray(entry) ? entry.map(walk)
    : entry && typeof entry === "object" ? Object.fromEntries(Object.entries(entry).map(([key, inner]) => [key, keep.includes(key) ? inner : walk(inner)])) : entry;
  return walk(value) as T;
}
export const CARD_KEEP = ["room", "pane", "ref", "target", "steps"];
export const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** An account a text names: a Reddit user (u/name) or an e-mail address. */
export const ACCOUNT_NAMED = /(?<![\w/@.+-])(?:u\/[\w-]{3,}|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/gi;
export function namedSites(site: string | undefined, texts: string[]): string[] {
  const found = new Set<string>();
  const add = (host: string) => { const named = FILE_SUFFIXES.has(host.split(".").at(-1)!.toLowerCase()) ? null : publicSiteHost(host); if (named) found.add(named); };
  if (site) add(site.replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0]!);
  for (const text of texts) for (const match of text.matchAll(/(?<![\w./@-])(?:[a-z0-9-]+\.)+([a-z]{2,24})(?![\w-])/gi)) add(match[0]);
  // R21-3: a link's host too (a hands card's steps carry the https link; the bare-host match skips what follows "//").
  for (const text of texts) for (const match of text.matchAll(/\bhttps?:\/\/([a-z0-9.-]+)/gi)) add(match[1]!);
  return [...found];
}
/** R20-ask-1: what makes an ask about accounts: the word, signing in or up, creating one, Google. */
export const ACCOUNT_ASK = /\b(?:accounts?|sign(?:ed|ing)?[ -]?(?:in|up)|log(?:ged|ging)?[ -]?in|register|google)\b|λογαριασμ|σύνδεσ|εγγραφ/i;
export const CREATE_ACCOUNT = /\b(?:create|open|register|make|set up)\b[^.\n]{0,30}\baccount\b|\bnew\b[^.\n]{0,20}\baccount\b|\bsign[ -]?up\b|δημιουργ[^.\n]{0,30}λογαριασμ|εγγραφ/i;
export const SIGN_IN_ASK = /\bsign(?:ed|ing)?[ -]?in\b|\blog(?:ged|ging)?[ -]?in\b|\bhandoff\b|σύνδεσ|συνδεθ/i;
/** R21-asklast-pendings (lessons-1031-do-it-yourself: a pendings list put a Vault unlock on the operator): agents fill with no unlock. */
/** R21-3: hands work an agent does itself where the Vault holds a login or Space signed in before (a sign-in, its password or code, a handoff). */
const HANDS_SIGN_IN = new RegExp(`${SIGN_IN_ASK.source}|password|passcode|\\b2fa\\b|\\bmfa\\b|\\botp\\b|verification code`, "i");
/** R60: what only the operator does at a site (money, tax or bank data, an ID, a camera): he lands on a page an agent signed in to. */
export const OPERATOR_ONLY = /\b(?:card|pay|payment|paid|iban|tax|bank|passport|selfie|camera|id check|identity)\b|κάρτα|καρτα|πληρω|πληρώ|φορολογ|ΑΦΜ|τράπεζ|κάμερα|ταυτότητ|διαβατήρ/i;
/** Hands work at a site beyond signing in: tests, forms, uploads, a password or code, and the parts only the operator does (R60). */
export const HANDS_SITE_WORK = new RegExp(`${HANDS_SIGN_IN.source}|\\btests?\\b|assessment|\\bforms?\\b|upload|τεστ|φόρμα|κωδικ|στοιχεί|ανέβ|${OPERATOR_ONLY.source}`, "i");
/** R60: a `checked` item saying an agent signed in and the page is open where he works. */
export const PAGE_READY = /\b(?:signed|logged) in\b[^.\n]{0,80}\b(?:page|open)|\bpage\b[^.\n]{0,40}\bopen|συνδεδεμέν|συνδέθηκ[^.\n]{0,80}σελίδα/i;
/** R21-3: a `checked` item that says why an agent cannot do it (it tried, it failed, the code goes to his phone). */
/** 13/11 (a root install card held by rule 4d47dcab for spaceapp.example): no agent has sudo, so root work is the operator's. */
export const ROOT_WORK = /\bsudo\b|\bas root\b|\broot (?:shell|access|terminal|user)\b|\bsu\s+-|\bsystemctl\s+(?!--user)\w/i;
export const AGENT_CANNOT = /\b(?:cannot|can't|can not|unable|failed|fails|tried|blocked|refused|rejected|phone|sms|passkey|hardware key|biometric)\b|δεν μπορ|απέτυχ|κινητό/i;
// A key named by its last characters, the way cards and reports name keys ("...mFuf", "…z2k0").
export const KEY_TAIL = /(?:\.{3}|…)\s?([A-Za-z0-9]{4,8})\b/g;
export const VAULT_UNLOCK_ASK = /\b(?:unlock|open)\b[^.\n]{0,30}\bvault\b|\bvault\b[^.\n]{0,30}\bunlock|ξεκλείδ[^.\n]{0,30}vault|vault[^.\n]{0,30}ξεκλείδ/i;
/** 2/11 rule 5: a card asking the operator for a one-time code (2FA, OTP, SMS, a login or verification code). */
// Setting up an authenticator key (a setup QR or secret key) is no code to type.
const TOTP_SETUP = /\bqr\b|authenticator key|\b(?:setup|secret) key\b|\bimport\b[^\n]{0,60}\bvault\b/i;
const CODE_ASK = /\b2fa\b|\bmfa\b|\botp\b|one[- ]time (?:code|password)|(?:verification|security|login|sign[- ]?in|confirmation) code|\bsms\b|κωδικ[όο]ς? (?:επαλήθευσης|μιας χρήσης)/i;
export const codeAsk = (texts: string[]) => CODE_ASK.test(texts.join("\n")) && !TOTP_SETUP.test(texts.join("\n"));
/** A `checked` item saying the mailbox was read for it. */
export const MAIL_READ = /\b(?:e-?mails?|mail(?:box)?|inbox|gmail)\b|αλληλογραφ|εισερχ/i;
/** Step 23: a card about signing in, a bot check or a browser handoff (or of such a kind: SIGN_IN, LOGIN, CAPTCHA, HANDOFF). */
const HANDS_ACCOUNT_ASK = /\bsign[-_ ]?in|\blog[-_ ]?in|captcha|i am human|verify (?:that )?you are human|bot check|turnstile|puzzle|hand-?off|σύνδεσ|συνδέσ|συνδεθ|παζλ/i;
/** A card asking for a one-time code is mid sign-in at a site that sent it: no account check (mailCodeHold reads those). */
const ONE_TIME_CODE = /\bcodes?\b|\botp\b|\b2fa\b|\bmfa\b|passcode|κωδικ/i;
/** A `checked` item saying the account exists, or how. */
const ACCOUNT_KNOWN = /\baccount (?:exists|is open|was created|created)\b|\bsigned up\b|\bregistered\b|λογαριασμ[όο]ς υπάρχει/i;
/** An applicant tracking system's guest apply page takes an application with no account, so its bot check is no account's (Lever, Greenhouse, Ashby, Workable, BambooHR, iCIMS, Workday). */
// format: url
const ATS_GUEST_APPLY = /^https?:\/\/(?:jobs\.lever\.co\/[^?#\s]+\/apply\b|(?:boards|job-boards)\.greenhouse\.io\/|jobs\.ashbyhq\.com\/|apply\.workable\.com\/|[a-z0-9-]+\.bamboohr\.com\/careers\b|(?:[a-z0-9-]+\.)*icims\.com\/|(?:[a-z0-9-]+\.)+myworkdayjobs\.com\/[^?#\s]*\/apply\b)/i;
/** A `checked` item naming a guest form (no account there): "guest form: <url>". */
const GUEST_FORM = /^\s*guest form:\s*https?:\/\//i;
/** Card-entry items only: a checkout or billing page or URL, a card form or number, adding a payment method, an amount to pay; a bare "card", payout or Connects is none (R83-1). */
export const CHECKOUT_PAYMENT_ASK = new RegExp([
  // An identity, 2FA, sign-in or pairing page under a payments path, and an "ID card", are no card entry.
  String.raw`\bcheck-?out\b|https?:\/\/(?!\S*(?:identity|verif|2fa|two-?factor|security|log-?in|sign-?in|pair))\S*\b(?:billing|payments?|pay)\b`,
  String.raw`(?<!\b(?:id|identity)\s)\b(?:billing|payment|card|credit card|debit card)\s+(?:page|form|details|info(?:rmation)?|fields?|input|entry)\b`,
  String.raw`\b(?:credit|debit) card\b|\bcard\s*(?:number|no\.?|#)|\bcvc\b|\bcvv\b|\bexpiry date\b`,
  String.raw`\badd\s+(?:a\s+|the\s+)?(?:new\s+)?(?:payment method|card|credit card|billing)\b`,
  String.raw`(?<!\b(?:did|have|has) (?:you|they|we) )\b(?:pay|paying|purchase|buy|top[ -]?up|charge[sd]?)\b[^.\n]{0,40}?(?:[$€£]\s?\d|\d[\d.,]*\s?(?:usd|eur|€|connects?|credits?)\b)`,
  String.raw`\b(?:amount|total)\s+(?:to pay|due)\b|\b(?:buy|purchase)\b[^.\n]{0,40}?\bconnects\b`,
  String.raw`(?:στοιχεί?α|αριθμ\S*|φόρμα|φορμα|πεδία|πεδια)\s+κ[άα]ρτας|πληρωμ\S*\s+(?:με|μέσω|μεσω)\s+κ[άα]ρτα`,
  String.raw`(?:πλήρωσε|πληρωσε|πληρώστε|πληρωστε)(?!\p{L})[^.\n]{0,40}?(?:[$€£]\s?\d|\d[\d.,]*\s?€)`,
].join("|"), "iu");
/** 18/12: freezing, blocking, cancelling, replacing or reporting lost a card in the bank app is no card entry, even when the text names the shop or "CVC". */
export const CARD_FREEZE_ASK = /\b(?:freez|block|cancel|replac)\w*\b[^.\n]{0,60}?\bcard\b|\bcard\b[^.\n]{0,40}?\b(?:freez|block|cancel|replac|lost|stolen)|(?<!\p{L})(?:π[άα]γω|μπλ[οό]κ[άα]ρ|ακ[υύ]ρω|αντικατ[άαέε]στ)\p{L}*[^.\n]{0,60}?κ[άα]ρτ/iu;
/** R83-1: a `checked` item confirming the browser is already at the final card-input form. */
export const CHECKOUT_CARD_FORM_READY = /\b(?:final\b[^.\n]*(?:card|payment|checkout|form)|card(?:[ -]?input)?\b[^.\n]*(?:form|fields?|page)|at the (?:card|checkout|payment)|page open at (?:card|checkout|payment)|card details|form open)\b|φόρμα κάρτας|πεδία κάρτας/i;
/** A card entry is handed over as focus on the card field, never as steps for the operator (enter it yourself, open the page, a new tab, press Pay) (nous_msg:866da6d6). */
export const CARD_ENTRY_STEPS = /\benter (?:it|them|the card|your card) yourself\b|\bopen (?:the|its|a|this)\b[^.\n]{0,30}\b(?:page|tab|link|url)\b|\bnew tab\b|\b(?:press|click|tap|hit)\s+(?:the\s+)?["«“']?(?:pay|subscribe|buy|purchase|place order)\b|(?:^|\s)1[.)]\s[\s\S]*?(?:^|\s)2[.)]\s/i;
export interface AccountEvidence {
  /** Mail with the site's domain in the connected mailboxes: null when that cannot be told (an own or mail-provider domain, a failed read). */
  mail?(owner: string, site: string): Promise<boolean | null>;
  signins?: Pick<SiteSigninsRepository, "list">;
  vaultLogins?(owner: string, site: string): Promise<number>;
}
/** A sign-in, bot-check or handoff card goes to the operator only when the site shows an account (mail from its domain, a working Space sign-in, a Vault login, or `checked`); unknown passes. */
export async function accountHold(evidence: AccountEvidence, owner: string, card: { text: string; target?: string | null; checked?: readonly string[] }): Promise<string | null> {
  if (!HANDS_ACCOUNT_ASK.test(card.text) || ONE_TIME_CODE.test(card.text) || (card.checked ?? []).some((line) => ACCOUNT_KNOWN.test(line) || GUEST_FORM.test(line))) return null;
  // Live box 4/12 (nous_msg:079c3d91): a show-me Teleport card on the operator's order asks no sign-in even when it says "no sign-in needed".
  if ((card.checked ?? []).some((item) => OPERATOR_ORDER_ID.test(ORDER_ITEM.exec(item)?.[1] ?? ""))) return null;
  const page = card.target?.startsWith("url:") ? card.target.slice(4) : undefined;
  const links = [...(page ? [page] : []), ...[...card.text.matchAll(/\bhttps?:\/\/[^\s"'<>)\]]+/gi)].map((match) => match[0])];
  if (BOT_CHECK_ASK.test(card.text) && links.some((link) => ATS_GUEST_APPLY.test(link))) return null;
  const sites = [...new Set(namedSites(page, page ? [] : [card.text]).flatMap((host) => { try { return [siteSigninDomain(host)]; } catch { return []; } }))];
  if (!sites.length) return null;
  const records = evidence.signins ? await evidence.signins.list(owner).catch(() => null) : null;
  for (const site of sites) {
    if (!records || records.some((record) => record.site === site && record.successCount > 0)) return null;
    if (!evidence.vaultLogins || await evidence.vaultLogins(owner, site).catch(() => 1) > 0) return null;
    if (!evidence.mail || await evidence.mail(owner, site).catch(() => null) !== false) return null;
  }
  return `Not raised: nothing shows an account at ${sites.join(", ")}: no mail with ${sites.length === 1 ? "that domain" : "those domains"} in the connected mailboxes `
    + "(30 days), no sign-in by Space that worked there and no Vault login. Check that the account exists, or create it first (sign up with the "
    + "address the task uses, read the site's welcome or code mail, save the login in the Vault and record the sign-in); find out what the site "
    + "refuses before asking for a bot check (6/11: the operator ticked one five times while the site rejected the address). Then raise only the "
    + "step that needs the operator. If the account exists, say how in `checked` (\"account exists: …\"). Nothing raised.";
}
/** What a card's `checked` lines prove, as its asker declared it (contracts NEEDS_YOU_EVIDENCE). */
export interface CardEvidence { evidence?: readonly NeedsYouEvidence[] | undefined }
/** 7/11 REVIEW item 1: a card asking for a bot check (CAPTCHA, "I am human", Turnstile, a puzzle). */
export const BOT_CHECK_ASK = /captcha|i am human|i'm human|(?:verify|confirm) (?:that )?you are human|not a robot|bot check|turnstile|puzzle|παζλ|ρομπότ/i;
/** A bot-check card goes to the operator only once its evidence says every field is filled; the operator gives focus only for the CAPTCHA. */
export function botCheckHold(card: { text: string; checked?: readonly string[] } & CardEvidence): string | null {
  if (!BOT_CHECK_ASK.test(card.text) || card.evidence?.includes("FORM_FILLED")) return null;
  // Live box 4/12 (nous_msg:079c3d91): a show-me Teleport card saying "no CAPTCHA" was held here; the operator's order raises it, as in physicalAskHold.
  if ((card.checked ?? []).some((item) => OPERATOR_ORDER_ID.test(ORDER_ITEM.exec(item)?.[1] ?? ""))) return null;
  return "Not raised: a bot check comes last. Fill every field of the page yourself first (the Vault, Space Memory, the task's facts; what none of them "
    + "holds goes to the operator as one list before the page), up to the bot check, and keep the page fresh. Then raise the card for the bot check "
    + "alone, with evidence FORM_FILLED (a pane: --evidence FORM_FILLED) (7/11: the operator answered «fill everything, give focus only for the CAPTCHA» on "
    + "UpCloud, YZi, lablab, Oracle and Vonage cards). Nothing raised.";
}
/** An ask that needs the operator's hands on hardware: USB or other physical media, or a server's own screen or console. */
const PHYSICAL_ASK = /(?:^|\s)(?:to|on|onto|into|from|σε|από|στο) (?:a |an |the |ένα )?USB\b|\bUSB (?:stick|drive|key|disk|flash)|flash drive|thumb drive|στικάκι|physical (?:media|access|console|disk|drive|key)|(?:local|physical|serial|server'?s?|host'?s?) (?:console|screen|monitor|keyboard)|φυσικ(?:ό|ή) (?:μέσο|πρόσβαση)|τοπική κονσόλα|οθόνη του (?:server|host)/i;
/** The operator has only a PC and a phone, so a card or decision asking for USB, physical media or a server's local screen is refused unless `checked` holds the operator's order. */
export function physicalAskHold(card: { text: string; checked?: readonly string[] }): string | null {
  if (!PHYSICAL_ASK.test(card.text) || (card.checked ?? []).some((item) => OPERATOR_ORDER_ID.test(ORDER_ITEM.exec(item)?.[1] ?? ""))) return null;
  return "Not raised: the operator has only a PC and a phone, no USB, physical media or server screen within reach. Offer a step they can take there: "
    + "a file downloaded to the PC (Agent Files or the app), an escrow copy in the Vault or cloud storage, a console the browser opens. "
    + "Only the operator's own order in `checked` (\"operator order nous_msg:<id>\") raises it as written. Nothing raised.";
}
/** A card or decision asking the operator for a document (statement, certificate, invoice, tax notice); the Greek certificate stem matches only at a word start, not inside the word for confirmation (DEV3D-035). */
export const DOCUMENT_ASK = /\b(?:download|send|upload|give|provide|share|attach|need)\b[^.\n?]{0,60}\b(?:statements?|certificates?|invoices?|receipts?|tax\s+(?:forms?|returns?|notices?)|documents?|pdf)\b|εκκαθαριστικ|(?<!\p{L})βεβαίωσ|αποδεικτικ|κίνηση\s+λογαριασμ/iu;
// The card-shape rules (focus-need.ts's (c) and the 21/11 no-question gate) live here so tools.ts imports no focus-need module (cycle).
export const FOCUS_REFUSED = (why: string) => `Not raised: ${why} (operator rule 13/11 nous_msg:83c0acb8: focus only when it is needed, for a CAPTCHA the internal solver cannot pass or data the agent cannot know, such as a card). Nothing raised.`;
export const DATA_ASK = /\b(?:your|the operator'?s)\s+(?:(?:full|legal)\s+name|(?:phone|mobile|telephone)\s+number|(?:home\s+|postal\s+|billing\s+|street\s+)?address|post\s?code|zip(?:\s+code)?|iban|vat(?:\s+(?:number|id))?|tax\s+(?:id|number)|date\s+of\s+birth|birth\s?date|passport(?:\s+number)?|id\s+(?:card\s+)?number|national\s+id|bank\s+account(?:\s+number)?|e-?mail\s+address)\b|τηλέφωνό\s+σου|διεύθυνσή\s+(?:σου|σας)|(?<!\p{L})(?:ΑΦΜ|ΑΜΚΑ)(?!\p{L})|ημερομηνία\s+γέννησης|διαβατηρίου|αριθμό\s+ταυτότητας/iu;
const stringList = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
/** What the card asks the operator, without what it says was checked: Nous's items, or the agent's summary, needs and options. */
export function cardAsk(input: Pick<NotificationRaiseInput, "title" | "body" | "payload">): { texts: string[]; steps: string[]; asks: NeedsYouAsks[] } {
  const items = Array.isArray(input.payload?.items) ? input.payload.items as Array<Record<string, unknown>> : null;
  const asks = (items ?? [input.payload ?? {}]).flatMap((item) => NEEDS_YOU_ASKS.find((kind) => kind === item.asks) ?? []);
  if (items) return { texts: [input.title, ...items.flatMap((item) => [item.text, item.question].filter((text): text is string => typeof text === "string"))],
    steps: items.flatMap((item) => stringList(item.steps)), asks };
  return { texts: [input.title, input.body], steps: [], asks };
}

// A card asks a concrete question or names the act only the operator can do; status, FYI, words for Nous or an after-the-fact "did you do it?" are no card.
const NO_ASK = (why: string) => `Not raised: ${why} (operator 21/11: a card asks the operator something, a concrete question with options and your recommendation, `
  + "or the act only they can do with its link; status, FYI and what is done or decided go to a report or log, never a card). Nothing raised.";
const NO_STEPS = FOCUS_REFUSED("a card carries no steps for the operator. Do every step yourself up to the one only they can do, then hand them focus there with no list");
/** The asks that are never a card, each with what to do instead. */
const ASK_REFUSED: Partial<Record<NeedsYouAsks, string>> = {
  STEPS: NO_STEPS,
  SCHEDULE: FOCUS_REFUSED("focus is never scheduled for a time of day. Raise the card when the step is ready, and only then"),
  READINESS: FOCUS_REFUSED("a card never asks whether the operator is ready, or whether or when they will do the act. Do it yourself when the Vault, mail or memory hold what it needs; otherwise bring the page to the one step only they can do "
    + "and ask for that act with its link (a fresh code, link or QR made the moment they press Go now is fine); they answer by doing it"),
  FORM_CLICKS: FOCUS_REFUSED("ticking a form's boxes and pressing its button are yours, with no sign-in, code, payment, CAPTCHA or test of the operator's in it. Do them yourself; "
    + "a send to a third party the allowances do not cover goes to Nous as needs-decision, never as a hands card"),
  DONE_CHECK: NO_ASK("a card never asks whether the operator did something. Read the page, setting or pane yourself; if it is not done, ask for the act itself with its link"),
  NEWS: NO_ASK("it has no question and no act for the operator. Words for Nous or an agent are your own work; else put the concrete question (\"Which plan do we buy?\") with options and your recommendation, "
    + "or the act only they can do (\"Approve the npm sign-in at the link\")")
};
/** Why what the card declares it asks is no card, or null; the operator's own order in `checked` overrides (focusNeedHold). */
export const askRefusal = (ask: { steps?: readonly string[]; asks: readonly NeedsYouAsks[] }): string | null =>
  ask.steps?.length ? NO_STEPS : ask.asks.map((kind) => ASK_REFUSED[kind]).find(Boolean) ?? null;
const DOCUMENT_SOURCES: Array<[string, NeedsYouEvidence]> = [["a mail search (MAIL)", "MAIL"], ["a try at the portal that issues it, AADE or the bank's e-banking (PORTAL)", "PORTAL"]];
/** An agent fetches a document itself: why an ask for one waits (sources `evidence` does not name yet) or null; the operator's order overrides. One rule for agents' cards (focusNeedHold) and Nous's decisions. */
export function documentAskMissing(text: string, checked: readonly string[] = [], evidence: readonly NeedsYouEvidence[] = []): string | null {
  if (!DOCUMENT_ASK.test(text) || checked.some((item) => OPERATOR_ORDER_ID.test(ORDER_ITEM.exec(item)?.[1] ?? ""))) return null;
  const missing = DOCUMENT_SOURCES.filter(([, source]) => !evidence.includes(source)).map(([name]) => name);
  return missing.length ? `an agent fetches a document itself. Name ${missing.join(" and ")} in \`evidence\` (a pane: --evidence) and what each showed in \`checked\`; ask only for the step only the operator can do there (a sign-in, a code)` : null;
}
const FAILED_ANSWERS: readonly string[] = [NEEDS_YOU_HANDS_EXTRAS.en[0], NEEDS_YOU_HANDS_EXTRAS.el[0]];
/** The card's own "Failed" option, in either language. */
export const answeredFailed = (answer: string) => FAILED_ANSWERS.includes(answer.trim());
/** A card on a subject the operator answered "Failed" within 7 days fails the same way and waits for evidence CHANGED; one that failed off a computer (`form` is the answering device: a drag slider on a phone) also passes AT_COMPUTER. */
export async function failedRepeatHold(card: { text: string } & CardEvidence,
  answers: () => Promise<ReadonlyArray<{ title: string; answer: string; at: string; form?: string | null }>>): Promise<string | null> {
  if (card.evidence?.includes("CHANGED")) return null;
  const failed = (await answers()).find((row) => answeredFailed(row.answer) && sameCardSubject(row.title, card.text));
  if (!failed || (failed.form !== "DESKTOP" && card.evidence?.includes("AT_COMPUTER"))) return null;
  return `Not raised: the operator answered "Failed" to "${clipText(failed.title, 100)}" at ${failed.at.slice(0, 16).replace("T", " ")} UTC${failed.form ? ` from a ${failed.form.toLowerCase()}` : ""}; the same ask fails the same way. `
    + "Find why it failed (the site's error, the open case, the mail it waits on) and clear that first; raise it again only with evidence CHANGED and a `checked` line saying what is different now"
    + `${failed.form === "DESKTOP" ? "" : ", or, for what a phone's touch screen cannot do (a drag slider: try space_browser_slider_captcha first), with AT_COMPUTER once they are at one"}. Nothing raised.`;
}
/** A card handing the operator a site that blocked this server waits until the pane tried a CLI VPN route. */
export function vpnRouteHold(card: CardEvidence): string | null {
  if (!card.evidence?.includes("SITE_BLOCKED") || card.evidence.includes("VPN_TRIED")) return null;
  return "Not raised: the site blocked this server, and no CLI VPN route was tried. Have the pane retry on the routes (space_browser_set_route mullvad, nord, "
    + "greece, thailand, with a fresh profile); raise it again only if every route is blocked, with evidence VPN_TRIED and the routes in `checked` (\"vpn: mullvad, nord … blocked\"). Nothing raised.";
}
export const CARD_ENTRY_STEPS_REFUSAL = "Not raised: a card entry is never a list of steps for the operator (open the page, a new tab, enter it yourself, press Pay). "
  + "The pane does every step up to the card field; once the card field is open, it hands them focus on that field (space_focus_pane, a browser handoff) with no steps. Nothing raised.";
/** A card-entry ask with steps in its text or the agent's report file is refused; the focus handoff at the card field replaces it. */
export function cardEntryStepsHold(card: { text: string; report?: string }): string | null {
  return CHECKOUT_PAYMENT_ASK.test(card.text) && CARD_ENTRY_STEPS.test(`${card.text}\n${card.report ?? ""}`) ? CARD_ENTRY_STEPS_REFUSAL : null;
}
/** space_nous_outcome's hold: a correction says in `repeats` whether it repeats an earlier complaint (the score charges one mistake once); a request never waits on the operator's test (operator 4/12, 5/12). */
export function outcomeHold(requests: ReadonlyArray<{ summary: string; correction?: boolean | undefined; repeats?: string | undefined }>): [string, string] | null {
  const unsaid = requests.find((request) => request.correction && !request.repeats);
  if (unsaid) return ["Not recorded: a correction that does not say if it repeats one", `"${clipText(unsaid.summary, 160)}": the score charges one mistake once, so `
    + "set repeats to the operator message of the first complaint (space_conversation), or NEW for a new mistake. A request asked again while its work was still pending is no correction: drop correction. "
    + "If you had reported it fixed and it broke again, it is NEW: say in the summary what was wrong. Nothing was recorded."];
  return labTestHold(requests.map((request) => request.summary), "Report it PENDING on the pane running its test. Nothing was recorded.");
}
const foldQuote = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
/** The operator's limits (quoted in scope.limits) that the brief does not hold in their words. */
export const scopeLimitsLost = (limits: readonly string[], brief: string): string[] => limits.filter((limit) => !foldQuote(brief).includes(foldQuote(limit)));
/** Correction 28/11 2ea8dcda: a brief for every host or service quotes the operator's words that say so; the quote their message does not hold, or null. */
export const scopeWidened = (message: string, everywhere: string | undefined): string | null =>
  everywhere !== undefined && !foldQuote(message).includes(foldQuote(everywhere)) ? everywhere : null;
/** The scope note for a brief that drops the operator's limit, widens their order or says neither, or null. */
export function scopeHoldText(message: string, brief: string, scope: BriefScope): string | null {
  if (!scope) return "this call gives no scope: quote the operator's limits on this order in scope.limits ([] when they set none), and in scope.everywhere their words when it acts on every host, service or page.";
  const lost = scopeLimitsLost(scope.limits, brief);
  if (lost.length) return `The operator limited this order: ${lost.map((clause) => `«${clipText(clause, 120)}»`).join(", ")}. Briefs without the limit made panes act beyond the order `
    + "(B2 off on every host for «μονο για το azure server»). Send the pane the limit now, in their words (a translation may follow).";
  const widened = scopeWidened(message, scope.everywhere);
  return widened === null ? null : `The brief acts everywhere on «${clipText(widened, 120)}», which the operator's message does not say. A widened brief made a pane act beyond the order `
    + "(28/11 2ea8dcda: «ο περιορισμός στο api» became no IO caps on the whole host). Name the pane the target in the operator's words now.";
}
/** Correction 180: a pane is never told to give the operator focus at a time; it raises focus when the step is ready. */
export const focusTimeHold = (scope: BriefScope): string | null => !scope?.focusAt ? null
  : `Not sent: it tells the pane to give the operator focus at a time of day or after an event ("${clipText(scope.focusAt, 200)}"). `
    + "Operator rule 13/11 nous_msg:83c0acb8: focus comes when and if it is needed, once the step only they can do is ready (a CAPTCHA the solver "
    + "cannot pass, data the agent cannot know). Tell the pane to bring the page to that step and raise focus then; if the operator asked for that time, schedule the send for it instead.";
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
/** Corrections 23/11 fa4290a8 and 28/11 42da77ca: the note for a brief that creates an account and names no address, or null. */
export const signUpIdentityHold = (brief: string, scope: BriefScope): string | null => !scope?.createsAccount || EMAIL.test(brief) ? null
  : "The brief has the pane create an account and names no address to use. Panes then used the operator's personal Google (oll4.com's Google Partners, an Azure account, never asked). "
    + "Send the pane the address now: the company's mailbox for a company account, the operator's personal one only when they said so.";
/** An error code a flow answered (STEP_UP_REQUIRED, PAIRING_FAILED, ...); upper case only, so prose about a failure does not count. */
const FLOW_ERROR_CODE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:REQUIRED|FAILED|DENIED|FORBIDDEN|INVALID|EXPIRED|ERROR|UNAUTHORI[SZ]ED)\b/;
/** A card recommending acting now waits while its text or `checked` names an error code and no FLOW_PASSES evidence says it passes since; `ruleDiffers` lets it through. */
export function unprovenNowHold(items: ReadonlyArray<{ text: string; question?: string; options?: string[]; recommended?: string; slots?: string[]; ruleDiffers?: string }>, checked: readonly string[] = [], evidence: readonly NeedsYouEvidence[] = []): string | null {
  if (evidence.includes("FLOW_PASSES")) return null;
  for (const item of items) {
    if (!item.recommended || item.ruleDiffers || (item.recommended !== NEEDS_YOU_GO_NOW && item.slots?.[item.options?.indexOf(item.recommended) ?? -1] !== "NOW")) continue;
    const code = [item.text, item.question ?? "", ...checked].map((line) => FLOW_ERROR_CODE.exec(line)?.[0]).find(Boolean);
    if (!code) continue;
    return `The card recommends "${clipText(item.recommended, 80)}" while the flow it names answered ${code} and no evidence says it passes since. `
      + "Fix it and prove it passes (evidence FLOW_PASSES), or recommend waiting; nothing was raised. Only if going now is right despite it, raise the item again with ruleDiffers saying why.";
  }
  return null;
}
/** A Vault fill that missed its field (sealed-fill's own codes, or the words an agent writes for it), English or Greek. */
const VAULT_FILL_GAP = /\b(?:FIELD|QR)_NOT_FOUND(?:_AFTER_RELOAD)?\b|\bvault(?:'s)?(?: fill)? (?:cannot|can't|could not|couldn't|does not|doesn't|did not|didn't|fails? to|failed to) (?:fill|type)|\bvault fill (?:fails|failed)|vault\S* δεν (?:γεμίζ|συμπληρών|μπορεί να (?:γεμίσ|συμπληρώσ))/i;
/** A sign-in the Vault holds but cannot fill is Space's code to fix, never the operator's hands; `ruleDiffers` lets it through. */
export function vaultFillGapRefusal(texts: readonly string[]): string | null {
  const gap = texts.map((text) => VAULT_FILL_GAP.exec(text)?.[0]).find(Boolean);
  if (!gap) return null;
  return `"${gap}" is a Vault fill gap: Space's code to fix, never the operator's hands (operator 29/10 «Μην με ρωτας εμενα να περασω τους κωδικους», 27/11 NBG Business). `
    + "Brief a pane with the fix in apps/api/src/vault/sealed-fill.ts (the role it missed and the page's field markup), then the agent fills again. "
    + "Nothing was shown. Only if the operator must act despite it, raise the item again with ruleDiffers saying why.";
}
/** A sign-in or password card for a site whose login the Vault holds waits for the agent's fill and masked readout (signin-readback.ts) (nous_msg:fcea1c9e). */
/** A site's "was this sign-in you?" security alert: it mentions a sign-in but asks none (notification:97bab974, Apify 8/12; Cloudflare 10/12 «ήταν δική σου;»). */
const SIGNIN_ALERT = /\bwas (?:it|this|that) you\b|\bnew (?:sign[- ]?in|log[- ]?in|login)\b|\b(?:unrecogni[sz]ed|suspicious|unusual|unknown)\b[^.\n]{0,20}\b(?:sign[- ]?in|log[- ]?in|login)|\b(?:sign[- ]?in|log[- ]?in|login)\b[^?\n]{0,40}\byours\b|\b(?:sign[- ]?in|log[- ]?in|login)\b[^.\n]{0,30}\bnew (?:ip|device|location|browser|country)\b|\bsecurity alert\b|νέα σύνδεση|ήσουν εσύ|ήταν δικ(?:ή|ό|ός) σ(?:ου|ας)/i;
/** An outright ask to sign in or enter a password, which keeps even an alert card held. */
const SIGNIN_IMPERATIVE = /(?:^|[.:;!?\n]\s*|\bplease\s+)(?:sign|log)[- ]?in\b|\benter\b[^.\n]{0,30}\bpassword|συνδέσου|συνδεθείτε/im;
export async function vaultReadBackHold(evidence: { signins?: Pick<SiteSigninsRepository, "list">; vaultLogins(owner: string, site: string): Promise<number | null> },
  owner: string, card: { text: string; target?: string | null }): Promise<string | null> {
  if (!VAULT_SIGNIN_ASK.test(card.text) || OPERATOR_HANDS.test(card.text) || (SIGNIN_ALERT.test(card.text) && !SIGNIN_IMPERATIVE.test(card.text))) return null;
  const page = card.target?.startsWith("url:") ? card.target.slice(4) : undefined;
  const sites = [...new Set(namedSites(page, page ? [] : [card.text]).flatMap((host) => { try { return [siteSigninDomain(host)]; } catch { return []; } }))];
  const records = sites.length && evidence.signins ? await evidence.signins.list(owner).catch(() => []) : [];
  for (const site of sites) {
    const named = namedSignins(records, site, card.text);
    const step = await vaultSigninHold(owner, site, named.find((record) => record.accountLabel === "main") ?? named[0] ?? null, () => evidence.vaultLogins(owner, site));
    if (step) return `Not raised: ${step} Nothing raised.`;
  }
  return null;
}
/** A `checked` item carrying the operator's explicit order for a reset: "operator order nous_msg:<id>". */
// format: id-prefix
export const ORDER_ITEM = /\boperator order (nous_msg:[A-Za-z0-9_-]{6,80})\b/i;
/** A card, decision or support message asking a password reset or account recovery at a site whose stored sign-in works is refused unless `checked` holds the operator's order (nous_msg:fe72e061). */
export async function workingSigninHold(signins: Pick<SiteSigninsRepository, "list"> | undefined, owner: string,
  card: { text: string; target?: string | null; site?: string; checked?: readonly string[]; code?: boolean },
  totpSeed?: (site: string) => Promise<boolean | null>): Promise<string | null> {
  // A one-time code card that says "password filled" asks no reset, so only RESET_ASK holds it.
  const codeAsk = card.code || MFA_ASK.test(card.text);
  if (!signins || !(RESET_ASK.test(card.text) || (!codeAsk && SUPPORT_ASK.test(card.text) && /password|κωδικ/i.test(card.text)))) return null;
  const page = card.target?.startsWith("url:") ? card.target.slice(4) : card.site;
  const sites = [...new Set(namedSites(page, page ? [] : [card.text]).flatMap((host) => { try { return [siteSigninDomain(host)]; } catch { return []; } }))];
  if (!sites.length) return null;
  const order = (card.checked ?? []).map((item) => ORDER_ITEM.exec(item)?.[1]).find((id): id is string => Boolean(id && OPERATOR_ORDER_ID.test(id)));
  const records = await signins.list(owner).catch(() => []);
  for (const site of sites) {
    // The account the card names, else every account of the site: refused only while each of them works.
    const named = namedSignins(records, site, [card.text, ...(card.checked ?? [])].join("\n"));
    // A one-time code is never a sign-in or reset: a `code` item passes where the stored MFA is the operator's authenticator or SMS and the Vault holds no TOTP seed for the agent to fill.
    if (card.code && named.every((record) => PHONE_MFA.test(record.mfa ?? "")) && await totpSeed?.(site).catch(() => null) !== true) continue;
    const refusals = named.map((record) => ({ record, refusal: resetRefusal(record, order).refusal }));
    if (refusals.length && refusals.every((entry) => entry.refusal)) {
      const { record, refusal } = refusals[0]!;
      return `Not raised: ${site}${record.accountLabel === "main" ? "" : ` (${record.accountLabel})`}: ${refusal} Nothing raised.`;
    }
  }
  return null;
}
/** A site recipe's `mfa` naming a code only the operator's phone shows. */
const PHONE_MFA = /authenticator|\bsms\b|text message|phone|κινητ/i;
export const NOUS_MAIL_CODE_RULE = "a code that reaches a connected mailbox is an agent's (operator 2/11 10:15 BKK: Twitch 2FA and PayPal SMS cards whose codes also come by mail)";
export { MFA_ASK };
export const SUPPORT_ASK = /\b(?:password|reset|locked|access|support|recover(?:y)?)\b|υποστήριξ|υποστηριξ|κωδικ|επαναφορ/i;
// Handlers answer whole; a long answer is paged in execute (space_tool_result reads on), never cut (operator 31/10 «Βγάλε όλα τα όρια»).
export const clip = (text: string, max = Infinity) => text.length > max ? `${text.slice(0, max - 20)}\n…(truncated)` : text;
/** R65: the hands whose answer a memory fact may already hold; what the others do (sign in, a code, pay, a call) no memory does. */
export const MEMORY_HANDS: ReadonlySet<OperatorHands> = new Set(["PERSONAL_DATA", "OPERATOR_ORDER"]);
// 3/12 REVIEW (ElevenLabs sent, HeyGen "preview before send"): a draft the operator wants to see first is never turned into a send maySend runs.
// Also the operator's own words in the dialogue (preview-first.ts): «Να δω το κείμενο πριν σταλεί», «Να δω το εμαιλ πριν φυγει», «να το δω πρώτα».
export const PREVIEW_ONLY = /\b(?:preview|draft)[- ]only\b|\bpreview\b[^.?!\n]{0,40}\b(?:before|first)\b|\b(?:show|let) me (?:see )?(?:\w+ ){0,3}?(?:first|before)\b|\b(?:do not|don't|never) send\b|\bwithout sending\b|δε[ίι]ξ\p{L}* μου[^.?!\n]{0,30}πρ[ώω]τα|μην (?:το |τα |την |τις )?στε[ίι]λ|πριν (?:να )?(?:το |τα |την )?(?:στε[ίι]λ|σταλ|φ[ύυ]γ)|(?<!\p{L})να (?:το |τα |την |τις )?(?:δω|διαβ[άα]σω)(?!\p{L})[^.?!\n]{0,40}?(?:πρ[ώω]τα|πριν)/iu;
/** space_ask_operator: such a draft is stored with refs.operatorReadsFirst and is not refused for lacking a send action, so it stays the operator's card. */
export const previewOnlyAsk = (args: { title: string; body: string; refs?: { operatorReadsFirst?: true } | null }) => args.refs?.operatorReadsFirst === true || PREVIEW_ONLY.test(`${args.title}\n${args.body}`);
/** An item asking for a phone number, and a labelled number in a memory, so a card never asks for a number memory holds (R66). */
export const PHONE_ASK = /\b(?:phone|mobile|telephone)\b|τηλ[εέ]φων|κινητ[οόή]/i;
export const PHONE_VALUE = /(?:phone|mobile|\btel\b|τηλ[εέ]φων\p{L}*|κινητ\p{L}*)[^\d+\n]{0,40}(\+?\d[\d ().-]{6,18}\d)/giu;
// The hosts a ROOT_HOST item names and a memory entry's access words, so a card never asks for access memory holds.
// shortcut: hosts are IPs, dotted names and pve/vm/ct ids, add a fleet name the cards write otherwise.
export const HOST_NAMED = /(?<![\w.-])(?:\d{1,3}(?:\.\d{1,3}){3}|pve(?:-\w+)?|(?:vm|ct)\d+|[a-z][\w-]*(?:\.[a-z][\w-]+)+)(?![\w-])/gi;
export const ACCESS_WORDS = /\bssh\b|\broot\b|\bsudo\b|\baccess\b|πρόσβασ|προσβασ/i;
/** R66 (4/11 X @oll4com: σύνδεση while the Vault held an x.com login): an item asking someone to sign in (accents folded; «σύνδεσμος» is a link). */
export const SIGN_IN_ITEM = /\bsign(?:ing)?[ -]?in\b|\blog(?:ging)?[ -]?in\b|\blogin\b|συνδεσ(?!μ)|συνδεθ|συνδεου|\b(?:enter|type)\s+(?:in\s+)?(?:your\s+|the\s+)?(?:password|credentials)\b/;
/** An account's name (a login label), not an ask to sign in; case-sensitive on purpose. */
export const ACCOUNT_LABEL = /(?<!\p{L})(?:[Ll]ogin|LOGIN|[Σσ]ύνδεση)\s*:?\s+(?=\p{Lu}|\d)\S+/gu;
/** A site's name as cards write it: its host; in a text naming no host, its brand as a whole word, a one- or two-letter brand only in capitals; a named host decides alone (R66). */
/** Only a host the card names (its link, steps or url: target) is its site, since matching by word hits unrelated words and address fragments. */
export function namesSite(hosts: readonly string[], site: string): boolean {
  return hosts.some((named) => named === site || named.endsWith(`.${site}`) || site.endsWith(`.${named}`));
}
/** What names a card item's subject exactly: its ref (task, decision, notification), its target (page, thread or tab; bare browser/activity/setup names none) and the sites its words or page name. */
export function subjectKeys(item: { text?: unknown; question?: unknown; ref?: unknown; target?: unknown }): string[] {
  const text = (value: unknown) => typeof value === "string" ? value : "";
  // 13/11 (a root install card held as a resolved QR pairing card's subject): a site's bare home page names its host, not a subject.
  const home = (value: string) => { try { const url = new URL(value.slice(4)); return value.startsWith("url:") && url.pathname === "/" && !url.search && !url.hash; } catch { return false; } };
  const target = text(item.target).includes(":") && !home(text(item.target)) ? text(item.target) : "";
  return [...(text(item.ref) ? [`ref ${text(item.ref)}`] : []), ...(target ? [`target ${target}`] : []),
    // The site is its registrable domain: app.meridial.com and meridial.com are one site; namedSites gave only public hosts.
    ...new Set(namedSites(undefined, [text(item.text), text(item.question), target.startsWith("url:") ? target : ""]).map((site) => `site ${siteSigninDomain(site)}`))];
}

/** A Council run as Nous reads it: where it stands, what the coordinator asks, the plan, the answer and the plan record. */
export function councilRunText(run: CouncilRun): string {
  const open = run.qa.at(-1);
  const waiting = open && open.questions.some((question) => !(question.id in open.answers)) ? open.questions.filter((question) => !(question.id in open.answers)) : [];
  return [
    `${run.id} · ${run.status} · stage ${run.stage} · coordinator ${run.coordinatorModelId}${run.error ? ` · error: ${run.error}` : ""}`,
    `Question: ${run.question}`,
    waiting.length ? `Open questions (answer with space_council_answer):\n${waiting.map((question) => `- ${question.id}: ${question.text}`).join("\n")}` : null,
    run.plan ? [`Plan: ${run.plan.understanding}`, `Members: ${run.plan.members.map((member) => member.modelId).join(", ")} · review rounds ${run.plan.reviewRounds}`,
      `Criteria: ${run.plan.criteria.map((criterion) => criterion.label).join(", ")}`, `Personal text shared: ${run.plan.personalContext ? `"${run.plan.personalContext}"` : "none"}`,
      run.estimate ? `Estimate: ${run.estimate.calls} calls, about ${run.estimate.minutes} minutes` : null].filter(Boolean).join("\n") : null,
    run.final ? `Final answer (Top ${run.final.top.length}: ${run.final.top.map((entry) => `${entry.title} ${entry.mean.toFixed(1)}`).join("; ")}):\n${run.final.text}` : null,
    run.clipboardPlan ? `Clipboard plan: ${run.clipboardPlan.status}${run.clipboardPlan.itemId ? ` ${run.clipboardPlan.itemId}` : ""}${run.clipboardPlan.error ? ` (${run.clipboardPlan.error})` : ""}` : null,
    `Recent: ${run.events.slice(-4).map((event) => `${event.at.slice(11, 16)} ${event.text}`).join(" · ")}`
  ].filter(Boolean).join("\n");
}
export const norm = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/^@/, "").trim();
/** Levenshtein distance (a task id with a slip, Daily Nous errors 13/11). */
export const editDistance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
};


/** What Nous runs itself although the Room Agent asks first (operator request 2026-10-17): pane close/stop/restart, rooms, clipboard saves. */
function nousRunsItself(action: Record<string, unknown>): boolean {
  const kind = String(action.kind ?? "");
  const operation = String(action.operation ?? "");
  return (kind === "pane" && ["close", "restart", "stop", "cancel"].includes(operation))
    || (kind === "room" && ["create", "rename", "activate"].includes(operation))
    || (kind === "clipboard" && ["save", "complete"].includes(operation));
}

/** A copy of `record` without `keys`. */
export function without<T extends object, K extends keyof T>(record: T, ...keys: K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !(keys as PropertyKey[]).includes(key))) as Omit<T, K>;
}
const strings = (value: unknown): string[] => typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings)
  : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** A space_execute batch for Nous is RUN, ASK (a SPACE_CONTROL decision run on the operator's yes: deletes, publishing, settings, CLI/VPN switches, tests, releases, third-party sends) or REFUSE (deploys: merge queue only). */
/** The pane id a pane ref holds ("pane:abc", "Andy (pane:abc)"), or null for a plain name. */
// A pane id may end in "-": a trailing \b would cut it off (CI 42885561245 read pane:mKVw4mfJ0JK- as pane:mKVw4mfJ0JK).
/** space_link_parity's answer, one line per category. */
export function parityLines(parity: LinkParity): string {
  const when = (at: string | null) => at ? ` (${at})` : "";
  const category = (name: string, entry: LinkSyncCategory | undefined) => `- ${name}: ${entry?.error ? `failed: ${entry.error}`
    : entry?.same === true ? `matches${when(entry.at)}` : entry?.same === false ? `differs${when(entry.at)}` : "not compared yet"}`;
  const { version, sync } = parity;
  return [
    `- version: ${!version ? "not asked yet" : version.commit && version.commit === parity.commit ? "same commit"
      : `it runs ${version.commit ?? "an unknown commit"}, this one ${parity.commit ?? "an unknown commit"}${version.error ? ` (${version.error})` : ""}`}`,
    `- Vault: ${!parity.vault ? "sync off (Settings > Account > Linked SpaceApps)" : parity.vault.error ? `failed: ${parity.vault.error}` : `synced${when(parity.vault.syncedAt)}`}`,
    `- AI accounts: ${parity.ai === null ? "no Gateway here" : parity.aiError ? `failed: ${parity.aiError}` : parity.ai ? "lent" : "not lent"}`,
    ...(!sync ? ["- settings, memory, sign-ins: not synced yet"] : sync.waiting ? ["- settings, memory, sign-ins: wait until both run the same commit"]
      : [category("settings", sync.settings), category("Space Memory", sync.memory), category("site sign-ins", sync.signins)])
  ].join("\n");
}
/** A linked SpaceApp's error in one line: its code, message and which fields it named. */
export const remoteError = (body: unknown) => {
  const error = (body as { error?: { code?: unknown; message?: unknown; details?: { formErrors?: unknown; fieldErrors?: unknown } } } | null)?.error;
  if (!error || typeof error !== "object") return "";
  const details = error.details && typeof error.details === "object" ? [...(Array.isArray(error.details.formErrors) ? error.details.formErrors : []),
    ...Object.entries(error.details.fieldErrors && typeof error.details.fieldErrors === "object" ? error.details.fieldErrors : {}).map(([key, value]) => `${key}: ${String(value)}`)] : [];
  return ` ${String(error.code ?? "ERROR")}: ${String(error.message ?? "")}${details.length ? ` (${details.join("; ")})` : ""}`;
};
export const instanceLine = (link: InstanceLinkView) => `- ${link.label} (${link.id}) at ${link.origins.join(", ")}: may ${link.scopes.join(", ")}; `
  + (link.lastSeenAt ? `last answered ${link.lastSeenAt}${link.connected ? ", connected" : ""}` : "never connected yet");
export const paneIdIn = (ref: string): string | null => /\bpane:[A-Za-z0-9_-]{4,80}(?![A-Za-z0-9_-])/.exec(ref)?.[0] ?? null;
export const isClosedPane = (pane: Pane): boolean => Boolean(pane.isClosed || (pane as { is_closed?: boolean }).is_closed);

const GENERIC_UTILITY_PATHS = /(?:^|\/)(?:space-progress|space-queue|space-worktree)(?:\.[a-z0-9]+)?$/i;

/** CORE-016: how long work sent to one pane holds the same work for another pane, while the first has not reported done or failed. */
export const NOUS_DUPLICATE_SEND_MS = 30 * 60_000;
/** CORE-016: what names one piece of work in a send: a plan step (English or Greek), an operator request id, a repo file path the send works on. */
/** Two work keys name the same work: equal, or a plan-only key and a step of that plan (it may be any step); two named steps meet only when equal (operator 5/12). */
export const sameWorkKey = (a: string, b: string) => a === b || b.startsWith(`${a} step `) || a.startsWith(`${b} step `)
  // 5/12 (Emma and Iris): one operator message cited by its short id (nous_msg:9fcf6cc9) and by its full id is one piece of work.
  || (a.startsWith("nous_msg:") && b.startsWith("nous_msg:") && (a.startsWith(b) || b.startsWith(a)));
export function sendWorkKeys(text: string): string[] {
  const keys = new Set<string>();
  // format: id-prefix
  for (const match of text.matchAll(/clipboard:([A-Za-z0-9_-]{6,})[^\n]{0,40}?(?<!\p{L})(?:step|βήμα)\s*(\d+)/giu)) keys.add(`plan clipboard:${match[1]} step ${match[2]}`);
  // Operator 5/12 (Kate refused for Bob's other step): a send naming its plan step is keyed by that step alone, so other steps of the plan, and the order they cite, go to other panes freely.
  if (keys.size) return [...keys];
  // A handoff can name its step far from "Plan ID: clipboard:X", so key the plan by its id.
  // format: id-prefix
  for (const match of text.matchAll(/Plan ID:\s*clipboard:([A-Za-z0-9_-]{6,})/gi)) keys.add(`plan clipboard:${match[1]}`);
  for (const match of text.matchAll(/nous_msg:[A-Za-z0-9_-]{8,}/g)) keys.add(match[0]);
  // 16/11 03:44: the Space Memory file (space_memory_2026-11.md) held Finn as Jack's work: an absolute path is a repo path only under a Space checkout.
  for (const match of text.matchAll(new RegExp(`(?<![\\w@./-])(?:\\./|${pathPattern(SPACE_INSTALL_ROOT)}(?:-dev)?/(?:var/worktrees/space/[\\w.-]+/)?)?((?:apps|packages|scripts|deploy|docs|agent-skills)/[\\w.@/-]+)`, "g"))) {
    const path = match[1]!.replace(/[./]+$/, "");
    // A path named off-limits, owned by another pane, or mentioned as a finding is context, not the work.
    const clause = text.slice(0, match.index).split(/[\n;:!?]|\.\s/).pop()!;
    if (/(?<!\p{L})(?:do not|don't|never|not|without|except|leave|off-limits|out of|found|μην|όχι|εκτός)(?!\p{L})/iu.test(clause)) continue;
    if (GENERIC_UTILITY_PATHS.test(path)) continue;
    // Every registry piece names the shared ledger, so one finding held all the others; key by finding id when named.
    if (path === "docs/quality/review-findings.json") {
      // shortcut: model and standard names share the id shape (GPT-6, UTF-8); read the registry's own ids if another one collides.
      const ids = [...text.matchAll(/(?<![\w-])[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?![\w-])/g)].filter((id) => !/^(?:GPT|UTF|SHA|ISO|RFC|TLS|AES|MD)-\d/.test(id[0]));
      if (ids.length) for (const id of ids) keys.add(`registry ${id[0]}`);
      else keys.add(path);
    } else if (/\/[^/]*[\w-]\.[A-Za-z0-9]{1,6}$/.test(path)) keys.add(path);
  }
  return [...keys];
}

/** Round 9 item 2: the reads that may follow a closed pane's name to a pane of the same kind in another room. */
/** R11-2 (5): a failed database read's PostgreSQL code and the column, table or ambiguous name it guessed. */
/** A pane, configure or native_command action's pane written flat (paneId, paneIds, paneName, pane, id) or as target.paneId folds into its target: an id into paneIds, a name into paneNames (R51-2). */
export function nousExecuteTarget(action: unknown): unknown {
  if (!action || typeof action !== "object" || Array.isArray(action)) return action;
  let given = action as Record<string, unknown>;
  // space_send_to_pane's when ("now", "after_turn", "calm") maps to Space Control's, and priority belongs to a calm prompt only.
  const when = typeof given.when === "string" ? ({ now: "NOW", after_turn: "AFTER_TURN", calm: "calm" } as Record<string, string>)[given.when.trim().toLowerCase().replace(/[\s-]+/g, "_")] : undefined;
  if (when && (when !== given.when || (when !== "calm" && "priority" in given))) {
    const { priority, ...rest } = given;
    given = { ...rest, when, ...(when === "calm" && priority !== undefined ? { priority } : {}) };
  }
  if (given.kind !== "pane" && given.kind !== "configure" && given.kind !== "native_command") return given;
  // Daily Nous errors F (9/11 "Unrecognized key: name" renaming a pane, 11/11 "input" prompting one): a pane action's words go in text.
  const alias = given.kind === "pane" && given.text === undefined ? ["name", "title", "input", "message", "prompt"].find((key) => typeof given[key] === "string") : undefined;
  if (alias) { const { [alias]: text, ...rest } = given; given = { ...rest, text }; }
  const refs = (from: Record<string, unknown>, keys: string[]) => keys.flatMap((key) => Array.isArray(from[key]) ? from[key] : typeof from[key] === "string" ? [from[key]] : [])
    .filter((ref): ref is string => typeof ref === "string" && ref.trim() !== "").map((ref) => ref.trim());
  const into = (target: Record<string, unknown>, found: string[]) => {
    const ids = found.filter((ref) => /^pane:|^[A-Za-z0-9_-]{12}$/.test(ref));
    const names = found.filter((ref) => !ids.includes(ref));
    const paneIds = [...refs(target, ["paneIds"]), ...ids];
    const paneNames = [...refs(target, ["paneNames"]), ...names];
    return { ...target, ...(paneIds.length ? { paneIds } : {}), ...(paneNames.length ? { paneNames } : {}) };
  };
  if (given.target && typeof given.target === "object" && !Array.isArray(given.target)) {
    const { paneId, paneName, id, pane, ...target } = given.target as Record<string, unknown>;
    const found = refs({ paneId, paneName, id, pane }, ["paneId", "paneName", "id", "pane"]);
    return found.length ? { ...given, target: into(target, found) } : given;
  }
  if (given.target !== undefined) return given;
  // configure keeps its own optional paneId; only a missing target takes it.
  const keys = given.kind === "configure" ? ["paneId", "paneIds", "paneName", "paneNames", "pane"] : ["paneId", "paneIds", "paneName", "paneNames", "pane", "id"];
  const found = refs(given, keys);
  if (!found.length) return given;
  const rest = Object.fromEntries(Object.entries(given).filter(([key]) => !keys.includes(key) || (given.kind === "configure" && key === "paneId")));
  return { ...rest, target: into({}, found) };
}

/** A read whose connection dropped: db.ts's CONNECTION_DROPPED or node's socket errno, never the error's words. */
export function nousDbConnectionDropped(error: unknown): boolean {
  const { dbCode, code } = (error && typeof error === "object" ? error : {}) as { dbCode?: unknown; code?: unknown };
  return dbCode === "CONNECTION_DROPPED" || code === "ECONNRESET";
}

/** A failed read's PostgreSQL code and guessed name as db.ts put them on the error (R17-3: REFUSED when Space refused it first), never read from the words. */
export function nousDbFailureMeta(error: unknown): Record<string, string> {
  const { dbCode, dbGuess } = (error && typeof error === "object" ? error : {}) as { dbCode?: unknown; dbGuess?: unknown };
  return { dbCode: typeof dbCode === "string" ? dbCode : "other", ...(typeof dbGuess === "string" ? { dbGuess } : {}) };
}

/** A failed mail read's cause, as the tool row's `mailCode`, from Gmail's status and the Mail Copilot's typed codes, never the words (R17-6, Φ1.1 8). */
export function nousMailFailure(error: unknown): { code: "RATE_LIMIT" | "NOT_FOUND" | "ACCOUNT" | "TIMEOUT" | "OTHER"; cause: string; next: string; refused: boolean; retryAfterMs: number | null } {
  const gmail = error instanceof GmailMailboxError ? error : error instanceof Error && error.cause instanceof GmailMailboxError ? error.cause : null;
  const mailCode = (error as { mailCode?: unknown } | null)?.mailCode;
  const out = (code: ReturnType<typeof nousMailFailure>["code"], cause: string, next: string) => ({ code, cause, next, refused: code === "NOT_FOUND" || mailCode === "NOT_MAIL_ACCOUNT", retryAfterMs: gmail?.retryAfterMs ?? null });
  if (gmail?.rateLimited) return out("RATE_LIMIT", "Gmail's rate limit", "read it again after the retry time Gmail gave.");
  // 9/12 19:45-20:05Z (3 failures): Gmail's 400 on a read is a malformed id (17 hex digits), never fixed by reading again.
  if (gmail?.status === 404 || gmail?.status === 400 || error instanceof SpaceNotFoundError) {
    return out("NOT_FOUND", "no such thread in that account", "find it with space_mail_search: a threadId belongs to the account the search named (a messageId is not a threadId).");
  }
  if (mailCode === "ACCOUNT" || mailCode === "NOT_MAIL_ACCOUNT" || gmail?.status === 401 || gmail?.status === 403) {
    return out("ACCOUNT", "that account is not connected for mail", "use one of the connected accounts; a disconnected one is the operator's to reconnect in Setup → Accounts.");
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return out("TIMEOUT", "Gmail did not answer in time", "read it once more in a minute.");
  return out("OTHER", "an unexpected error", "read it once more; if it fails the same way, report the error.");
}

/** R11-2 (2): "YYYY-MM-DD[THH:MM[:SS]]" without an offset, read in the zone (a date alone is 09:00), as UTC ISO; null when it carries one or is no date. */
export function localUntil(text: string, zone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(text.trim());
  if (!match) return null;
  const wall = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), match[4] === undefined ? 9 : Number(match[4]), Number(match[5] ?? 0), Number(match[6] ?? 0));
  if (Number.isNaN(wall)) return null;
  const offset = (at: number) => {
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
        .formatToParts(new Date(at)).map((part) => [part.type, part.value]));
      return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - at;
    } catch { return 0; }
  };
  const first = wall - offset(wall);
  return new Date(wall - offset(first)).toISOString();
}

/** R11-4: the same action a decision runs: the same pane and text, the same release train, the same Space Control batch in the same room. */
export function sameDecisionAction(left: NousDecisionAction, right: NousDecisionAction): boolean {
  if (left.type !== right.type) return false;
  // 5/12 Felix/Finn: "1" approved for the form's Cutover question is no approval of "1" on its Review screen (another fingerprint).
  if (left.type === "PANE_TEXT" && right.type === "PANE_TEXT") return left.paneId === right.paneId && left.mode === right.mode && left.text.trim() === right.text.trim()
    && (left.mode !== "ANSWER" || !left.fingerprint || !right.fingerprint || left.fingerprint === right.fingerprint);
  if (left.type === "RELEASE_APPROVE" && right.type === "RELEASE_APPROVE") return left.product === right.product;
  if (left.type === "SPACE_CONTROL" && right.type === "SPACE_CONTROL") return left.roomId === right.roomId && JSON.stringify(left.actions) === JSON.stringify(right.actions);
  return JSON.stringify(left) === JSON.stringify(right);
}

/** 19/12 09:55 BKK (10 of 11 mail reviews held behind 9232924d over one shared texts file): two copilot items are two decisions, whatever their files, title or pane. */
export function otherCopilotItem(left: NousDecisionAction | null | undefined, right: NousDecisionAction | null | undefined): boolean {
  return left?.type === "COPILOT" && right?.type === "COPILOT" && (left.copilot !== right.copilot || left.itemId !== right.itemId);
}

/** R10-16: Space Control's pane operations that reopen a closed pane. */
export const REOPENS = new Set(["reopen", "start", "resume"]);
/** Tools that slice their own answer with an `offset` argument (what a next slice repeats), so space_tool_result never holds them. */
export const SELF_PAGED: Record<string, string> = { space_db_query: "sql", space_files_read: "path or artifactId", space_git: "arguments", space_web_read: "url" };
export const PURE_READS = new Set(["space_read_pane", "space_pane_reports", "space_look", "space_browser_tabs", "space_pane_checked"]);
/** R28-1: the reads that reach a closed pane itself (its own reports and checks), so another room's pane of that name never stands in. */
export const READS_CLOSED = new Set(["space_pane_reports", "space_pane_checked"]);

/** The tools a pane name may follow to the one other room that has it (reads and prompts); every other change stays in the named room. */
// Daily Nous errors 14/11 (notify_operator ×2 "No open pane named"): a card about a pane follows its name like a read.
export const MOVES_BY_NAME = new Set(["space_read_pane", "space_pane_reports", "space_look", "space_browser_tabs", "space_pane_checked", "space_send_to_pane", "space_notify_operator"]);

export function nousControlRisk(actions: Array<Record<string, unknown>>, allow?: NousAllowances, effects?: readonly Effect[]): { level: "RUN" | "ASK" | "REFUSE"; category: NousDecisionCategory | null; reason: string | null } {
  const all = roomAgentControlRisk("space_execute", { actions });
  if (all.level === "PROTECTED") return { level: "REFUSE", category: null, reason: all.reason };
  const critical = paneTextVerdict(actions.flatMap((action) => strings(without(action, "kind", "operation"))).join("\n"), effects, allow);
  if (critical?.refused) return { level: "REFUSE", category: null, reason: "The batch declares a purchase, which the operator's \"Never buy\" rule declines. Carry the task on without paying." };
  if (critical) return { level: "ASK", category: critical.category, reason: critical.reasons.join(", ") };
  const rest = roomAgentControlRisk("space_execute", { actions: actions.filter((action) => !nousRunsItself(action)) });
  if (rest.level === "DESTRUCTIVE") return { level: "ASK", category: rest.category ?? "DESTRUCTIVE", reason: rest.reason };
  return { level: "RUN", category: null, reason: null };
}

export const MAIL_READ_CACHE_MS = 2 * 60_000;
/** space_mail_read: older messages' text is trimmed to this; the answer names "messageId" to read one whole (23/11 nous_msg:92f82fc2). */
export const OLD_MESSAGE_CHARS = 1_500;
/** Copilot panes whose work comes as a brief (space_copilot_brief); Job and Mail Copilots take prompts in their CLI. */
export const BRIEF_MODES = new Set<Pane["mode"]>(["MARKETING_COPILOT", "FREELANCE_COPILOT", "DESIGN", "APP_STUDIO", "VIDEO", "SECURITY_COPILOT", "MONITORING_COPILOT", "ENGINEER_COPILOT"]);

export type CopilotBriefEvent = { id: string; type: string; status: string | null; message: string; payload: Record<string, unknown>; createdAt: string };
/** Nous's newest PENDING brief under 15 minutes old among a copilot pane's events (Freelance and Marketing mark it `from`, the others `requester`) (R20-1). */
export function pendingNousBriefOf(events: CopilotBriefEvent[], now: number): { id: string; text: string; at: string } | null {
  const brief = events.filter((event) => event.type === "BRIEF" && event.status === "PENDING" && (event.payload.from === "NOUS" || event.payload.requester === "NOUS")
    && Date.parse(event.createdAt) >= now - 15 * 60_000).sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  return brief ? { id: brief.id, text: brief.message, at: brief.createdAt } : null;
}

export const parseResults = (result: string): Array<{ index?: number; paneId?: string | null; status?: string; detail?: string; error?: string; evidence?: { dryRun?: boolean; code?: string; roomId?: string; paneId?: string } }> => {
  try { const parsed = JSON.parse(result) as { results?: unknown }; return Array.isArray(parsed.results) ? parsed.results as never : []; } catch { return []; }
};
/** Each FAILED action, and each UNKNOWN or CANCELLED one as unconfirmed, goes before the receipt so leading ids never hide the cause (R12-7). */
export const failedFirst = <T extends { result: string }>(outcome: T, actions: Array<Record<string, unknown>>): T => {
  const failed = parseResults(outcome.result).filter((entry) => ["FAILED", "UNKNOWN", "CANCELLED"].includes(entry.status ?? "")).map((entry) => {
    const { index = 0, paneId, error, detail, status } = entry as { index?: number; paneId?: string | null; error?: string; detail?: string; status: string };
    const action = actions[index] ?? {};
    const target = paneId ?? ((action.target as { paneIds?: string[] } | undefined)?.paneIds ?? []).join(", ");
    // Space Control's UNKNOWN means it may have run, so it is never repeated blind.
    const label = status === "FAILED" ? "FAILED" : status === "CANCELLED" ? "CANCELLED" : "NOT CONFIRMED";
    const next = status === "UNKNOWN" ? " (it may have run: read the pane with space_read_pane before repeating it)" : "";
    // 13/11 review ("FAILED panes.open: [" ×4): a multi-line error (zod's issue list) on one line, so the first line holds all of it.
    return `${label} ${String(action.operation ?? action.kind ?? "action")}${target ? ` ${target}` : ""}: ${(error || detail || "no reason given").replace(/\s*\n\s*/g, " ")}${next}`;
  });
  return failed.length ? { ...outcome, result: `${failed.join("\n")}\n${outcome.result}` } : outcome;
};
/** Daily Nous errors 3/12 (Oscar ×4): an answer whose prompt closed and whose pane turned busy before the fallback send is a refusal naming its state, not a failure. */
export const closedPromptHold = async (sent: { ok: boolean; result: string; holdCode?: string }, label: string, why: string, inspect: () => Promise<{ state?: string }>) => {
  if (sent.ok || (sent.holdCode !== "PANE_BUSY" && sent.holdCode !== "TURN_UNKNOWN")) return null;
  const state = (await inspect().catch(() => null))?.state ?? "unknown";
  return { ok: false, refused: true, display: `${label}'s prompt had closed`, result: `${label} ${why} and its turn runs now (state ${state}), so nothing was typed. `
    + "Its question was already answered or closed: read it (space_read_pane) once its turn ends and send what it still needs with space_send_to_pane." };
};
