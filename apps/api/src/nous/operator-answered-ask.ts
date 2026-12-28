import { COPILOT_QUESTION_SOURCES, type NotificationSource, type NousDecision, type NousDecisionAction, type NousMessage, type SpaceNotification } from "@space/contracts";
import { clipText } from "./tool-definitions.js";
export { takenOverHold } from "./taken-over-ask.js";
export { sentMailReaskHold } from "./sent-mail-reask.js";
export { MOVED_HINT, movedNote, movedTo } from "./moved-ask.js";

/**
 * Operator 28/11 14:00 WIB (Dana's hirelo1 interview card, answered «δεν με ενδιαφέρει» from the pane board): the operator's own message about
 * an ask's pane, or naming the ask, written after it, answers it. Then Nous may close the card with a reason and pass the answer to the pane.
 * Null: the operator has not answered it, so the guards hold.
 */
export function operatorAnswerTo(item: Pick<SpaceNotification, "id" | "paneId" | "createdAt">, messages: NousMessage[], named = ""): NousMessage | null {
  const after = Date.parse(item.createdAt);
  // Operator 5/12 (nous_msg:5ae3abf7 «για αυτο το needs you σου εγραψα», a screenshot, no pane ref): a message Nous names by id in its reason answers it too.
  const namedBy = (message: NousMessage) => named.includes(message.id) || named.includes(message.id.slice(message.id.indexOf(":") + 1, message.id.indexOf(":") + 9));
  return messages.filter((message) => message.kind === "OPERATOR" && message.meta.person === true && Date.parse(message.createdAt) > after
    && ((item.paneId && (message.meta.refs as { paneId?: unknown } | undefined)?.paneId === item.paneId) || (item.id && message.content.includes(item.id)) || namedBy(message)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
}

// 2026-12-03 REVIEW (excess asks): nous_decision:b0ae6c76 asked the operator again 3.5 min after their yes to 7528797f because its pane text
// missed the pane; operator nous_msg:1d430271 «προχωρησε χωρις να με ρωτησεις δευτερη φορα». A yes stands until its work is done.
/** How long an approval answers a new ask that names it for the same target. */
export const APPROVED_REASK_MS = 24 * 3_600_000;

/** One of the card's own options, alone or with the operator's note after it, as service.answer stores it; free text is none. */
const pickedOption = ({ status, answer, options }: NousDecision): boolean => status === "ANSWERED" && options.some((option) => answer === option || answer?.startsWith(`${option}: `));

/** The operator's own answer (never an allowance's) to a DESTRUCTIVE card with no action, not carried out yet: nothing ran on it, so one text to a pane may (24/12, nous_decision:a2eb09f2).
 * A picked option may be a no or a later (nous_decision:7bcefbaf): only orderNamesAct tells, so never call it a yes without that. */
export const waitingYes = (decision: NousDecision, now: number): boolean => (decision.status === "APPROVED" || pickedOption(decision)) && decision.category === "DESTRUCTIVE"
  && decision.refs.answeredBy === "OPERATOR" && !decision.action && !decision.outcome && now - Date.parse(decision.answeredAt ?? decision.createdAt) <= APPROVED_REASK_MS;

/** The thing an action acts on: the same target with other words is the same ask. */
export function sameTarget(left: NousDecisionAction, right: NousDecisionAction): boolean {
  if (left.type !== right.type) return false;
  if (left.type === "PANE_TEXT" && right.type === "PANE_TEXT") return left.paneId === right.paneId;
  if (left.type === "COPILOT" && right.type === "COPILOT") return left.copilot === right.copilot && left.itemId === right.itemId;
  if (left.type === "RELEASE_APPROVE" && right.type === "RELEASE_APPROVE") return left.product === right.product;
  if (left.type === "SPACE_CONTROL" && right.type === "SPACE_CONTROL") return left.roomId === right.roomId;
  if (left.type === "MAIL_SEND" && right.type === "MAIL_SEND") return JSON.stringify([...left.mail.to].sort()) === JSON.stringify([...right.mail.to].sort());
  return true;
}

type TrainCandidate = { product: string; sourceSha: string | null; approvedSha?: string | null };

/** A RELEASE_APPROVE acts on its product's one live train at the current candidate: true when that candidate is not the approved one. */
export function newerCandidate(action: NousDecisionAction | null | undefined, trains: readonly TrainCandidate[]): boolean {
  return action?.type === "RELEASE_APPROVE" && trains.some((train) => train.product === action.product && !!train.sourceSha && train.approvedSha !== train.sourceSha);
}

/** The approved decision (last APPROVED_REASK_MS) a new ask names by id and acts on the same target as, else null. */
export function approvedReask(ask: { title: string; body: string; action: NousDecisionAction | null | undefined }, decisions: readonly NousDecision[], now: number, trains: readonly TrainCandidate[] = []): NousDecision | null {
  if (newerCandidate(ask.action, trains)) return null;
  const text = `${ask.title}\n${ask.body}`.toLowerCase();
  return decisions.find((earlier) => {
    if (earlier.status !== "APPROVED" || now - Date.parse(earlier.answeredAt ?? earlier.createdAt) > APPROVED_REASK_MS) return false;
    // A decision is named by its id or the first 8 characters of it, as Nous writes them.
    const hex = earlier.id.slice(earlier.id.indexOf(":") + 1).toLowerCase();
    if (!text.includes(hex.slice(0, 8))) return false;
    return !ask.action || !earlier.action || sameTarget(earlier.action, ask.action);
  }) ?? null;
}

/** space_ask_operator's hold for an ask that re-asks an approval (approvedReask), else null. */
export function approvedReaskHold(ask: Parameters<typeof approvedReask>[0], decisions: readonly NousDecision[], now: number, trains: readonly TrainCandidate[] = []): { display: string; text: string } | null {
  const approved = approvedReask(ask, decisions, now, trains);
  return approved && { display: `${approved.id} already approved this`, text: `The operator approved ${approved.id} ("${clipText(approved.title, 80)}") at `
    + `${(approved.answeredAt ?? approved.createdAt).slice(11, 16)} UTC and this ask names it for the same target: that yes stands (its outcome: ${approved.outcome ?? "none recorded"}). `
    + `Carry it out: when its action did not reach its pane or failed, fix the cause and deliver the approved work yourself (space_send_to_pane ${waitingYes(approved, now) ? `with "effects": ["DESTRUCTIVE"], "operatorDecisionId": "${approved.id}", to one pane` : `citing ${approved.id}`}); `
    + "never ask the operator a second time. A new question on that target is asked on its own, without restating that yes. Nothing asked." };
}

/**
 * 2026-12-03 REVIEW (2/12 SK885776: a Nous card 6 s after the Mail Copilot's on the same pane): R66's hold when the open card that already asks
 * this is a copilot's in Needs you (its answer goes to that copilot), else null.
 */
export function copilotCardHold(twin: { card: { id: string; title: string; source?: string; closed?: string }; text: string; same?: string } | null): [display: string, text: string] | null {
  if (!twin || twin.card.closed || !COPILOT_QUESTION_SOURCES.includes(twin.card.source as NotificationSource)) return null;
  return ["A copilot's card already asks this", `Card ${twin.card.id} ("${clipText(twin.card.title, 80)}") from the ${twin.card.source} is in the operator's `
    + `Needs you and asks "${clipText(twin.text, 120)}"${twin.same ? ` (the same ${twin.same})` : ""}; their answer goes to that copilot. Answer it yourself when the facts `
    + "are at hand (space_copilot_answer: stock, prices, dates, what to reply, read from the mail, the shop or memory), else leave it to that card; nothing was raised. "
    + "Only if this is another subject, raise the item again with ruleDiffers saying how."];
}
