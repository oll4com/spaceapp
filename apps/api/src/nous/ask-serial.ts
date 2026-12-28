import type { NousDecision } from "@space/contracts";
import { sameTarget } from "./operator-answered-ask.js";

// Operator 21/12 (nous_decision:b1145efb and 121e4efd: an INBOX and a GOAL turn asked one question in other words 38 s apart): asks of one
// owner run one at a time, and a turn's ask holds while a decision another turn asked, or the operator answered, came after the turn started.
// Decided by ids and times, never by the titles' words (docs/agents/no-text-heuristics.md).

const chains = new Map<string, Promise<unknown>>();
/** Runs one owner's asks one after another (check and insert together), in this API process. */
export function serialAsk<T>(owner: string, run: () => Promise<T>): Promise<T> {
  const next = (chains.get(owner) ?? Promise.resolve()).then(run, run);
  const tail = next.catch(() => undefined);
  chains.set(owner, tail);
  void tail.then(() => { if (chains.get(owner) === tail) chains.delete(owner); });
  return next;
}

const TURN_KEEP_MS = 6 * 3_600_000;
const askedBy = new Map<string, { at: number; ids: Set<string> }>();
/** The decisions a turn asked itself: they are no news to it. */
export function noteAsked(turnId: string, decisionId: string, now = Date.now()): void {
  for (const [id, entry] of askedBy) if (entry.at < now - TURN_KEEP_MS) askedBy.delete(id);
  const entry = askedBy.get(turnId) ?? { at: now, ids: new Set<string>() };
  entry.ids.add(decisionId);
  askedBy.set(turnId, entry);
}

const NEWS: ReadonlySet<NousDecision["status"]> = new Set(["OPEN", "ANSWERED", "APPROVED", "DECLINED"]);
/** Decisions asked or answered since the turn started that it did not ask itself, unless the ask names them (replaces, distinctFrom). */
export function unseenDecisions(listed: readonly NousDecision[], ctx: { turnId: string; turn?: { startedAt?: string } },
  args: { replaces?: string; distinctFrom?: readonly string[] }): NousDecision[] {
  const since = Date.parse(ctx.turn?.startedAt ?? "");
  if (!Number.isFinite(since)) return [];
  const own = askedBy.get(ctx.turnId)?.ids;
  const named = new Set([args.replaces, ...(args.distinctFrom ?? [])]);
  return listed.filter((earlier) => NEWS.has(earlier.status) && !named.has(earlier.id) && !own?.has(earlier.id)
    && (Date.parse(earlier.createdAt) >= since || Date.parse(earlier.answeredAt ?? "") >= since));
}

/** The hold for an ask whose turn has not seen these decisions, or null. */
export function unseenAskHold(listed: readonly NousDecision[], ctx: { turnId: string; turn?: { startedAt?: string } },
  args: { replaces?: string; distinctFrom?: readonly string[] }): { display: string; text: string } | null {
  const unseen = unseenDecisions(listed, ctx, args);
  if (!unseen.length) return null;
  const lines = unseen.map((earlier) => `${earlier.id} ("${earlier.title.slice(0, 100)}", ${earlier.status}${earlier.answer ? `: "${earlier.answer.slice(0, 160)}"` : ""})`);
  return { display: `${unseen.length} decision${unseen.length === 1 ? "" : "s"} came since this turn started`,
    text: `Since this turn started, another turn asked or the operator answered: ${lines.join("; ")}. If one of them asks the same thing, do not ask: `
      + `act on its answer or wait for it. If yours is another question, ask again with "distinctFrom": [${unseen.map((earlier) => `"${earlier.id}"`).join(", ")}]. Nothing asked.` };
}

/** How long an answer holds a new question on the same plan, project, card or mail thread. */
export const ANSWERED_SUBJECT_MS = 7 * 86_400_000;
type Asked = Pick<NousDecision, "title" | "body" | "refs">;
/** The records a decision is about: its typed refs and the plan or project ids its text writes. */
function subjectIds({ title, body, refs }: Asked): string[] {
  return [refs.planId, refs.notificationId, refs.mailThread?.threadId,
    // format: id-prefix
    ...(`${title}\n${body}`.match(/\b(?:clipboard|engproj):[\w-]+/g) ?? [])].filter((id) => id !== undefined);
}

/**
 * Goal ee5a573e (W52: Golf Plus's price asked again on one plan after each answer; 4a68c68e repeated the approved 36cd7d4c of one engproj): a question
 * with no action holds while the operator's answer to another on the same record stands, unless `named` (replaces, distinctFrom) has it.
 */
export function answeredSubjectHold(listed: readonly NousDecision[], ask: Asked, named: readonly (string | undefined)[], now = Date.now()): { display: string; text: string } | null {
  const subject = new Set(subjectIds(ask));
  const answered = listed.filter((earlier) => ["ANSWERED", "APPROVED", "DECLINED"].includes(earlier.status) && !earlier.action && !named.includes(earlier.id)
    && now - Date.parse(earlier.answeredAt ?? earlier.createdAt) <= ANSWERED_SUBJECT_MS && subjectIds(earlier).some((id) => subject.has(id)));
  if (!answered.length) return null;
  const lines = answered.map((earlier) => `${earlier.id} ("${earlier.title.slice(0, 100)}", ${earlier.status}${earlier.answer ? `: "${earlier.answer.slice(0, 160)}"` : ""})`);
  const distinct = [...new Set([...named.filter((id) => id !== undefined), ...answered.map((earlier) => earlier.id)])];
  return { display: "The operator already answered on this subject",
    text: `On the same plan, project, card or mail thread the operator answered: ${lines.join("; ")}. If one of them answers this question, act on that answer; do not ask again. `
      + `If yours is another question, or something changed since (say what in the body), ask again with "distinctFrom": ${JSON.stringify(distinct)}. Nothing asked.` };
}

/**
 * Operator 23/12 (0cd60678 asked 22 min after 9eeae5ff, still open: same pane, other words, other file): while a decision is open, an ask whose action has
 * the same target holds, unless `named` (replaces, distinctFrom) has it or this turn asked it itself. A shared plan alone is no repeat (operator 26/11).
 */
export function openTargetHold(listed: readonly NousDecision[], turnId: string, action: NousDecision["action"] | undefined, named: readonly (string | undefined)[]): { display: string; text: string } | null {
  const own = askedBy.get(turnId)?.ids;
  const open = listed.filter((earlier) => earlier.status === "OPEN" && !named.includes(earlier.id) && !own?.has(earlier.id) && earlier.action && action && sameTarget(earlier.action, action));
  if (!open.length) return null;
  const distinct = [...new Set([...named.filter((id) => id !== undefined), ...open.map((earlier) => earlier.id)])];
  return { display: `${open[0]!.id} is still open for the same target`,
    text: `The operator has not answered yet, for the same target: ${open.map((earlier) => `${earlier.id} ("${earlier.title.slice(0, 100)}", asked ${earlier.createdAt})`).join("; ")}. `
      + `If one of them asks this, in any words, wait for its answer; to correct or widen it, ask once with "replaces": its id. Only if yours is another question, ask again with "distinctFrom": ${JSON.stringify(distinct)}. Nothing asked.` };
}
