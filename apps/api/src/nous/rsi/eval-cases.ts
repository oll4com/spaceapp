import { type NousDecision, type NousTurnFacts, type SpaceNotification } from "@space/contracts";
import type { NousEvalCase, NousEvalCasesRepository, NousEvalKind } from "@space/db";
import { autoAnswered, decisionPredictedOptionId } from "../predictions.js";

// Nous RSI evaluation set (plan clipboard:CCIzkVBIbPpG step 2, docs/agents/nous-rsi.md): cases cut from what really happened, so no
// label is written by Nous. A candidate is scored against them by the matchers production already uses (predictions.ts).

/** Nous's own «Πρόβλεψη: ναι (90%)» / "Prediction: no" is the incumbent's guess: a candidate predicting the same card must not read it. */
const PREDICTION = /(?:Πρόβλεψη|Prediction)\s*:[^\n]*?(?:\(\s*\d{1,3}\s*%\s*\)\.?|$)/gimu;
// Line ends trimmed by trimEnd: /[ \t]+$/gm backtracks quadratically on a long run of spaces mid-line.
const unpredicted = (text: string | null) => (text ?? "").replace(PREDICTION, "").split("\n").map((line) => line.trimEnd()).join("\n").trim();

/** A decision the operator answered themselves: the card as they read it in, their answer out. */
export function decisionCase(decision: NousDecision): NousEvalCase | null {
  if (!decision.answeredAt || !["APPROVED", "DECLINED", "ANSWERED"].includes(decision.status) || autoAnswered(decision)) return null;
  return { ownerUserId: decision.ownerUserId, kind: "PREDICT", source: decision.id, occurredAt: decision.answeredAt,
    input: { form: "DECISION", category: decision.category, title: decision.title, body: unpredicted(decision.body), options: decision.options, recommendation: unpredicted(decision.recommendation) },
    expected: { status: decision.status, answer: decision.answer, incumbent: decisionPredictedOptionId(decision) } };
}

/** A Needs-you card the operator answered themselves (as cardAnswerMatched scores them): its question and options in, their answer out. */
export function cardCase(card: SpaceNotification): NousEvalCase | null {
  const ask = card.payload.ask as { question?: unknown; options?: unknown; recommended?: unknown } | undefined;
  const answer = card.payload.answer as { text?: unknown; at?: unknown; by?: unknown } | undefined;
  if (!ask || typeof answer?.text !== "string" || !answer.text.trim() || answer.by != null) return null;
  // An answer on a card that still waits is a "Go now" visit: no outcome yet.
  if (card.status === "OPEN" || card.status === "READ") return null;
  const options = Array.isArray(ask.options) ? ask.options.filter((option): option is string => typeof option === "string") : [];
  return { ownerUserId: card.ownerUserId, kind: "PREDICT", source: card.id, occurredAt: typeof answer.at === "string" ? answer.at : card.updatedAt,
    input: { form: "CARD", title: card.title, body: card.body, question: typeof ask.question === "string" ? ask.question : "", options },
    // raise()'s fallback recommendedDefault is no prediction (predictions.ts): the incumbent then predicted nothing.
    expected: { answer: answer.text, incumbent: card.payload.recommendedDefault !== true && typeof ask.recommended === "string" ? ask.recommended : null } };
}

/** What the operator corrected, as the turn recorded it: reading for a reflection (plan steps 6 and 8), not a scored case. */
export const correctionCases = (facts: NousTurnFacts[]): NousEvalCase[] => facts.flatMap((turn) => turn.outcomes.flatMap((outcome, index) => outcome.correction
  ? [{ ownerUserId: turn.ownerUserId, kind: "CORRECTION" as const, source: `${turn.turnId}#${index}`, occurredAt: turn.endedAt,
    input: { turnId: turn.turnId, reason: turn.reason, messageIds: outcome.messageIds ?? [] }, expected: { summary: outcome.summary, repeats: outcome.repeats ?? null } }] : []));

export type NousEvalSplit = "TRAIN" | "VALIDATION" | "HELD_OUT";
/** GEPA's own advice for a few hundred cases; the two newer fifths are never shown to whoever proposes a change. */
export const NOUS_EVAL_SHARES = { validation: 0.2, heldOut: 0.2 };

/**
 * The split is by time and read, not stored: of the cases up to `asOf`, the newest fifth is HELD_OUT, the fifth before it VALIDATION,
 * the rest TRAIN. A case only ever ages HELD_OUT → VALIDATION → TRAIN, so nothing a candidate trained on is later used to judge it,
 * and every candidate is judged on the operator's newest answers. One run fixes `asOf` at its start.
 */
export function evalSplit<T extends Pick<NousEvalCase, "occurredAt" | "source">>(cases: T[], asOf: string): Record<NousEvalSplit, T[]> {
  const ordered = cases.filter((item) => item.occurredAt <= asOf).sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.source.localeCompare(right.source));
  const heldOut = Math.round(ordered.length * NOUS_EVAL_SHARES.heldOut), validation = Math.round(ordered.length * NOUS_EVAL_SHARES.validation);
  return { TRAIN: ordered.slice(0, ordered.length - heldOut - validation), VALIDATION: ordered.slice(ordered.length - heldOut - validation, ordered.length - heldOut),
    HELD_OUT: ordered.slice(ordered.length - heldOut) };
}

export interface NousEvalCasesDeps {
  repository: NousEvalCasesRepository;
  decisions(owner: string): Promise<NousDecision[]>;
  cards(owner: string): Promise<SpaceNotification[]>;
  turnFacts(owner: string, since: string): Promise<NousTurnFacts[]>;
  now?: () => number;
}
/** The first sync reads the corrections of the last 30 days (the Score already holds that window in memory); later ones go on from the newest case. */
export const NOUS_EVAL_BACKFILL_MS = 30 * 86_400_000;

/** How many of these cases each split holds at `asOf`. */
export function splitCounts(cases: NousEvalCase[], asOf: string): Record<NousEvalSplit, number> {
  const split = evalSplit(cases, asOf);
  return { TRAIN: split.TRAIN.length, VALIDATION: split.VALIDATION.length, HELD_OUT: split.HELD_OUT.length };
}

export function createNousEvalCases(deps: NousEvalCasesDeps) {
  return {
    /** Adds the cases that happened since the last sync; a case already there is never rewritten. */
    async sync(owner: string): Promise<number> {
      const latest = await deps.repository.latest(owner);
      const since = latest.CORRECTION ?? new Date((deps.now?.() ?? Date.now()) - NOUS_EVAL_BACKFILL_MS).toISOString();
      const [decisions, cards, facts] = await Promise.all([deps.decisions(owner), deps.cards(owner), deps.turnFacts(owner, since)]);
      return deps.repository.add([...decisions.flatMap((decision) => decisionCase(decision) ?? []), ...cards.flatMap((card) => cardCase(card) ?? []), ...correctionCases(facts)]);
    },
    /** How many cases each kind has in each split now. */
    async counts(owner: string, asOf = new Date(deps.now?.() ?? Date.now()).toISOString()): Promise<Record<NousEvalKind, Record<NousEvalSplit, number>>> {
      const all = await deps.repository.list(owner);
      const of = (kind: NousEvalKind) => splitCounts(all.filter((item) => item.kind === kind), asOf);
      return { PREDICT: of("PREDICT"), TOOL: of("TOOL"), CORRECTION: of("CORRECTION") };
    }
  };
}
