import { NOUS_SAVE_REQUEST } from "./save-request.js";

/**
 * Work a background turn must move before it may answer NOTHING_NEW (operator 31/10 22:19 BKK «δεν προχωράς τίποτα μόνο σου», plan
 * clipboard:ZWJJdBgHm64Z hold A): a request that looks finished, an operator request waiting 3+ minutes behind a busy pane, idle capacity
 * while work waits, a STALLED plan, and every open request of the requests sweep. On 31/10 such lines reached INBOX turns that answered
 * NOTHING_NEW, and Space consumed them with nothing done (11:18 UTC: "edd94aec looks finished", no tool call, no answer).
 */
export interface NousTurnItem {
  /** Stable across turns: the same item held again keeps its key. */
  key: string;
  kind: "REQUEST" | "PLAN" | "UTILIZATION" | "STUCK" | "QUESTION" | "REVIEW" | "WAIT" | "TASKS" | "IDLE";
  /** The item's own line: what it is and what to do (the hold repeats it). */
  line: string;
  messageId?: string;
  plan?: string;
  /** The pane doing it, by id, and as "Room/Pane" (Nous names panes either way). */
  pane?: string;
  paneName?: string;
  /** The open request's note key (request-done.ts). */
  requestKey?: string;
  /** REQUEST with evidence it is finished: a follow-up naming it does not move it (17/11: ten Dones deferred 16 h behind an hourly low-mode follow-up). */
  finished?: boolean;
  /** QUESTION: the ids an act names it by (the card's notification id, the copilot's question or review id). */
  refs?: string[];
  /** R37-1: a copilot review held for Nous, by its item id (mktpost:…, flmsg:…) and its card (notification:…). */
  review?: string;
  notification?: string;
  /** Held even when the turn answers in words, like a question (the 90 % push, 13/11: 121 of 224 pushes got words and no tool call). */
  always?: boolean;
  /** UTILIZATION: the panes to fill (CLI panes not working); one dispatch passed it while 12 of 17 sat free (21/11 04:40-05:20Z). */
  need?: number;
  /** Goal 5acd171d: what a left item's re-push is compared on when its line carries more than the item (the push's pane lists, a request's ages). */
  shape?: string;
  /** Its source keeps it when its holds are spent (a follow-up waits on, still open); without it the item is only in the left items. */
  onLeft?: () => Promise<void>;
  /** IDLE: the operator's own pane, which Nous only flags (a space_pane_checked moves it). */
  operator?: boolean;
}
/** A tool call of the turn (helpers' calls count for their parent turn); `subjects` are toolSubjects' pane and plan keys. */
export interface NousTurnAct { name: string; args: Record<string, unknown>; ok: boolean; subjects: string[] }

/**
 * Technical bound, not a policy: a model that keeps answering NOTHING_NEW must not start turns forever. After this many holds the items
 * go to the chat, where the operator sees what Nous left.
 */
export const NOUS_ITEM_HOLDS = 2;

/** The acts that move an item (plan clipboard:ZWJJdBgHm64Z A); space_nous_outcome too, which the "looks finished" line itself offers. */
// format: id-prefix
const OPEN_CARD_ID = /\b(?:notification|nous_decision):[A-Za-z0-9_-]{6,}/;
const DISPATCH = new Set(["space_send_to_pane", "space_copilot_brief", "space_open_panes", "space_execute"]);
const STARTS: ReadonlySet<unknown> = new Set(["prompt", "open", "reopen", "start", "resume"]);
const UNSTICKS: ReadonlySet<unknown> = new Set(["restart", "stop", "cancel", "close", "reopen", "resume", "start"]);
/** A space_execute call with an action of one of these operations. */
const runs = (act: Pick<NousTurnAct, "args">, operations: ReadonlySet<unknown>) => Array.isArray(act.args.actions)
  && act.args.actions.some((action: { operation?: unknown } | null) => operations.has(action?.operation));
export const dispatches = (act: Pick<NousTurnAct, "name" | "args">) => DISPATCH.has(act.name)
  && (act.name !== "space_execute" || runs(act, STARTS));
function counts(act: NousTurnAct): boolean {
  if (!act.ok) return false;
  switch (act.name) {
    case "space_request_done": case "space_nous_outcome": case "space_plan_update": case "space_task_update": return true;
    // Round 2 (1/11 10:42-10:58 UTC: nine held turns whose act was a follow-up naming the request): a follow-up is the wait recorded.
    case "space_nous_followup": return act.args.op === "add";
    case "space_open_requests": return Array.isArray(act.args.close) && act.args.close.length > 0;
    case "space_programs": return act.args.action === "upsert" || act.args.action === "add_mail";
    case "space_pane_checked": return /^WAITING_/.test(String(act.args.verdict ?? ""));
    default: return dispatches(act);
  }
}
/**
 * An id as Nous writes it: whole, or short as Space itself shows ids (short-id.ts: 8+ characters after the colon), so "plan wqXAmJh1htYM" and
 * "request e2466f64" name clipboard:wqXAmJh1htYM and nous_msg:e2466f6412434b8692338f7d. Step log 30/11 05:13-05:21Z: one plan was held in four
 * turns in a row while each turn's follow-up named it short. An id inside a longer one does not count.
 */
function namesRef(text: string, ref: string): boolean {
  const bare = ref.slice(ref.lastIndexOf(":") + 1);
  const short = /^[0-9a-f]{24,}$/.test(bare) ? bare.slice(0, 8) : bare;
  if (short.length < 8) return text.includes(ref);
  for (let at = text.indexOf(short); at >= 0; at = text.indexOf(short, at + 1)) if (at === 0 || !/[a-z0-9_-]/.test(text[at - 1]!)) return true;
  return false;
}
/** The act names the item: its message id, plan, open request or pane (by id, or by name as toolSubjects keys it). */
function names(act: NousTurnAct, item: NousTurnItem): boolean {
  const text = JSON.stringify(act.args).toLowerCase();
  const refs = [item.messageId, item.plan, item.requestKey, item.pane, ...(item.refs ?? [])].filter((ref): ref is string => Boolean(ref)).map((ref) => ref.toLowerCase());
  const panes = [item.pane, item.paneName].filter((ref): ref is string => Boolean(ref)).map((ref) => `pane ${ref.toLowerCase()}`);
  // A call's own {room, pane} too (space_pane_checked is no toolSubjects tool), keyed the way toolSubjects keys a pane.
  const pane = typeof act.args.pane === "string" ? act.args.pane.trim().toLowerCase() : "";
  const own = pane ? `pane ${/pane:[a-z0-9_-]+/.exec(pane)?.[0] ?? `${String(act.args.room ?? "").trim().toLowerCase()}/${pane}`}` : null;
  return refs.some((ref) => namesRef(text, ref)) || [...act.subjects, ...(own ? [own] : [])].some((subject) => panes.includes(subject));
}
/** R35-1: a stuck pane moves only by a control act on it (a text sent to it waits like the ones before). */
const unsticks = (act: NousTurnAct) => act.ok && (["space_restart_pane", "space_stop_pane", "space_close_pane"].includes(act.name)
  || (act.name === "space_execute" && runs(act, UNSTICKS)));
/**
 * Plan clipboard:7L5KyWp3kQsP step 1 (1/11 17:10 UTC: jobq:Tcoa0D_0Vp3t reached an INBOX turn that ended NOTHING_NEW, then sat 9.5 h in Needs
 * you while Job memory held the answer): a copilot question held for Nous moves only by its answer, its forward to the operator (a card with
 * its ref and `checked`, a decision), its close, a brief that answers it, or a recorded reason it stays held (an outcome or follow-up naming it).
 */
const QUESTION_ACTS = new Set(["space_copilot_answer", "space_ask_operator", "space_notify_operator", "space_focus_pane", "space_resolve_notification",
  "space_copilot_brief", "space_nous_outcome", "space_send_to_pane", "space_answer_pane"]);
const settles = (act: NousTurnAct) => act.ok && (QUESTION_ACTS.has(act.name) || (act.name === "space_nous_followup" && act.args.op === "add"));
const WAIT_ACTS = new Set(["space_answer_pane", "space_ask_operator", "space_notify_operator", "space_close_pane", "space_restart_pane"]);
/** R37-1: a held review moves only by Nous's decision on it (approve, edit, revise, reject), a card that asks it, or its card resolved. */
const REVIEW_ACTS = new Set(["space_ask_operator", "space_notify_operator", "space_focus_pane", "space_resolve_notification",
  "space_mail_campaign_resume"]);
const decides = (act: NousTurnAct, item: NousTurnItem) => act.ok && REVIEW_ACTS.has(act.name)
  && [item.review, item.notification].some((ref) => ref && JSON.stringify(act.args).includes(ref));
/**
 * Daily Nous errors 29/11 (nous_msg:16412ee3 «Έπρεπε να το έχεις βάλει ώρες πριν»): alarms "looked finished" and were kept PENDING for "a new APK"
 * naming no pane or ticket; nothing brought it back and no pane built it for 3 h. A finished request's PENDING moves it only with its pane or tickets.
 */
function ownerlessPending(act: NousTurnAct, item: NousTurnItem): boolean {
  if (act.name !== "space_nous_outcome" || !Array.isArray(act.args.requests)) return false;
  const own = (act.args.requests as Array<Record<string, unknown>>).filter((request) => request && names({ ...act, args: request, subjects: [] }, item));
  return own.length > 0 && own.every((request) => request.outcome === "PENDING" && !request.pane && !(Array.isArray(request.tickets) && request.tickets.length));
}
export const itemActed = (item: NousTurnItem, acts: readonly NousTurnAct[]): boolean =>
  item.kind === "REVIEW" ? acts.some((act) => decides(act, item))
    : item.kind === "QUESTION" ? acts.some((act) => settles(act) && names(act, item))
    // Idle capacity moves by a dispatch, helpers started, or the wait recorded (a follow-up saying what blocks the work and when to look again).
    // 21/11 05:38-06:12Z (load 35-44 %, 2-4 of 19 working): a follow-up on another matter and "save to memory" closeouts (they shrink the pool) passed it.
    : item.kind === "UTILIZATION" ? acts.some((act) => act.ok && (act.name === "space_subagents" || (act.name === "space_nous_followup" && act.args.op === "add" && act.args.about === "UTILIZATION")))
      || acts.filter((act) => act.ok && dispatches(act) && !NOUS_SAVE_REQUEST.test(String(act.args.text ?? ""))).reduce((sum, act) => sum + (Array.isArray(act.args.panes) ? Math.max(1, act.args.panes.length) : 1), 0) >= (item.need ?? 1)
    : item.kind === "STUCK" ? acts.some((act) => unsticks(act) && names(act, item))
    // unanswered-waits.ts: a pane asking for help moves by a text or answer to it, a card for the operator, its wait recorded, or its close.
    : item.kind === "WAIT" ? acts.some((act) => (counts(act) || (act.ok && WAIT_ACTS.has(act.name))) && names(act, item)
      // 22/12: a fired follow-up checked and no longer needed is settled by its own cancel.
      || (act.ok && act.name === "space_nous_followup" && act.args.op === "cancel" && item.refs?.includes(String(act.args.followup))))
    // idle-pane-round.ts: a pane idle past 60 min moves by an act on it, never a verdict alone; a WAITING_OPERATOR verdict naming its open card, or any verdict on the operator's own pane.
    : item.kind === "IDLE" ? acts.some((act) => act.ok && names(act, item) && (dispatches(act) || WAIT_ACTS.has(act.name) || unsticks(act) || (Boolean(item.plan) && act.name === "space_plan_update")
      || (act.name === "space_pane_checked" && (item.operator || (act.args.verdict === "WAITING_OPERATOR" && OPEN_CARD_ID.test(String(act.args.note ?? "")))))))
    // Task review (14/12 stable: a text to a pane about one listed task passed it unreviewed): a task changed, or "keep them all" recorded by its key.
    : item.kind === "TASKS" ? acts.some((act) => act.ok && ((act.name === "space_task_update" && names(act, item))
      || (act.name === "space_nous_followup" && act.args.op === "add" && JSON.stringify(act.args).includes(item.key))))
    // A Done record needs no pane and no tokens, so no wait (low mode included) holds a finished request: its Done, a dispatch or a PENDING outcome naming what brings it back moves it.
    : acts.some((act) => counts(act) && !(item.finished && (act.name === "space_nous_followup" || ownerlessPending(act, item))) && names(act, item));
export const unhandledItems = (items: readonly NousTurnItem[], acts: readonly NousTurnAct[]): NousTurnItem[] => items.filter((item) => !itemActed(item, acts));

/** What moves a held copilot question (the hold line and the pinned section say it the same way). */
export const QUESTION_ACT_LINE = "answer it with space_copilot_answer (the copilot's own memory and Space Memory hold most answers), or forward it to the operator "
  + "(space_notify_operator / space_focus_pane with its ref and checked, or space_ask_operator), or say why it stays held (space_nous_outcome or a space_nous_followup naming its id)";

/** What moves a held review, including when it is pinned or woken again with the held questions. */
export const REVIEW_ACT_LINE = "a copilot review held for you gets your space_ask_operator COPILOT REVIEW call (approve, edit, revise or reject: the line names it), or its card resolved if decided";

/** The hold line: the turn's NOTHING_NEW was not taken while these items had no act (held copilot questions and reviews: whatever the turn answered). */
export function renderItemsHold(reason: string, items: readonly NousTurnItem[], silent = true): string {
  const questions = items.filter((item) => item.kind === "QUESTION").length;
  const question = questions ? ` A copilot question held for you (${questions}) holds any turn that ends without an act on it, words or not: ${QUESTION_ACT_LINE}.` : "";
  if (!silent && questions === items.length) return `Held: your ${reason} turn ended while ${questions === 1 ? "a copilot question" : `${questions} copilot questions`} held for you below had no act.${question}`;
  return `Held: your ${reason} turn ${silent ? "answered NOTHING_NEW" : "ended"} while ${items.length === 1 ? "an item" : `${items.length} items`} below had no act (operator 31/10 22:19 BKK: `
    + "Nous moves work on its own, not only when he asks). Act on each now: a request you checked finished in this turn goes to Done, one at a time with that check (space_request_done, or space_open_requests close of that one); "
    + "a request or plan that waits gets its next step sent to a pane (space_send_to_pane, space_copilot_brief, space_open_panes, space_execute prompt) "
    + "naming its id or plan, or its wait recorded (space_plan_update waitsOn, space_pane_checked WAITING_*, a space_nous_followup naming it); idle capacity gets parallel work started "
    + "(a pane, space_subagents) or what blocks it recorded (space_nous_followup add with about UTILIZATION); "
    + "a pane idle past 60 min gets an act on it (its next step, \"continue\", an answer or a card, \"save to memory\" and close), never a verdict alone; "
    + "a stuck pane is restarted, stopped or closed (space_restart_pane, space_stop_pane, space_close_pane, space_execute); "
    + `${REVIEW_ACT_LINE}. `
    + `If something blocks an item, write it in words instead of NOTHING_NEW.${question}`;
}

