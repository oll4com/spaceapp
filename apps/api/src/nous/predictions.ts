import { NEEDS_YOU_GO_NOW, needsYouOptionId, nousDecisionOptions, type NousDecision, type NousDecisionOptionId, type SpaceNotification } from "@space/contracts";

// Here, not in tool-guards.ts (which re-exports it): tool-guards → tool-definitions imports this file.
export const MFA_ASK = /\b(?:2fa|mfa|t?otp|one[- ]time (?:code|password|passcode)|two[- ]factor|2[- ]step|authenticator|verification code|security code|sign-in code|sms code|passcode)\b|κωδικ\S* (?:επαλήθευσης|επαληθευσης|μίας χρήσης|μιας χρησης|ασφαλείας|ασφαλειας)/i;

type Scored = Pick<NousDecision, "answer" | "options" | "action"> & { status: string; refs?: { prediction?: { optionId?: string; answer?: string; written?: true } } };

/**
 * Plan eGnPLOrIPPAU Φ1.3 (3b): a stored value as one of the decision's answer ids (nousDecisionOptions): the id itself, or what Space stored
 * before ids, read only as those exact values ("yes", "no", an option's label). Null for anything else, words included.
 */
export function decisionOptionIdOf(decision: Pick<NousDecision, "options" | "action">, value: string | null | undefined): NousDecisionOptionId | null {
  const answers = nousDecisionOptions(decision);
  const id = value === "yes" ? "approve" : value === "no" ? "decline" : answers.find((answer) => answer.id === value || (answer.effect === "CUSTOM" && answer.label === value))?.id;
  return answers.find((answer) => answer.id === id)?.id ?? null;
}

/** The answer id Nous predicted (refs.prediction, written by the server when it asked); null without one or for a predicted text. */
export const decisionPredictedOptionId = (decision: Scored): NousDecisionOptionId | null => {
  const prediction = decision.refs?.prediction;
  return prediction && !prediction.written ? decisionOptionIdOf(decision, prediction.optionId ?? prediction.answer) : null;
};

/** The answer id the operator chose: the button's status, or the option Space stored as its label or "<label>: <note>"; words without one are null. */
export function decisionAnsweredOptionId(decision: Scored): NousDecisionOptionId | null {
  if (decision.status === "APPROVED") return decisionOptionIdOf(decision, "approve");
  if (decision.status === "DECLINED") return "decline";
  if (decision.status !== "ANSWERED" || !decision.answer) return null;
  const answer = decision.answer;
  return decisionOptionIdOf(decision, decision.options.find((option) => answer === option || answer.startsWith(`${option}: `)));
}

/** Whether the operator chose the answer Nous predicted, compared by id; null when either is unknown. */
export function decisionPredictionMatched(decision: Scored): boolean | null {
  const predicted = decisionPredictedOptionId(decision);
  const chosen = predicted && decisionAnsweredOptionId(decision);
  // Plan y53qIzTT8fWv step 11 (7 of the 13 misses of 15-22/12): with an action the card shows no option buttons, so its Approve is no answer against a predicted option.
  if (chosen === "approve" && predicted !== "approve" && predicted !== "decline") return null;
  return predicted && chosen ? predicted === chosen : null;
}

/** An answer Space gave for the operator (a standing "Always approve", an away grant, an allowance, their release OK or npm request): not their own, never scored. */
export const autoAnswered = (decision: Pick<NousDecision, "refs">) => !!decision.refs?.answeredBy && decision.refs?.answeredBy !== "OPERATOR";
export interface PredictionScore { matched: number; total: number }

/** Decisions answered since `since` by the operator (not an "Always approve" or away grant) and Nous's cards answered since then. */
export function predictionAccuracy(decisions: NousDecision[], cards: SpaceNotification[], since: string): { decisions: PredictionScore; cards: PredictionScore } {
  const scored = { decisions: { matched: 0, total: 0 }, cards: { matched: 0, total: 0 } };
  for (const decision of decisions) {
    if ((decision.answeredAt ?? "") < since || !["APPROVED", "DECLINED", "ANSWERED"].includes(decision.status)) continue;
    if (autoAnswered(decision)) continue;
    const matched = decisionPredictionMatched(decision);
    if (matched === null) continue;
    scored.decisions.total += 1;
    if (matched) scored.decisions.matched += 1;
  }
  for (const card of cards) {
    const matched = cardAnswerMatched(card, since);
    if (matched === null) continue;
    scored.cards.total += 1;
    if (matched) scored.cards.matched += 1;
  }
  return scored;
}

/** A card the operator answered since `since` against its recommended option: whether they chose it; null when not scored. */
export function cardAnswerMatched(card: SpaceNotification, since: string): boolean | null {
  const recommended = (card.payload.ask as { recommended?: unknown } | undefined)?.recommended;
  const answer = card.payload.answer as { text?: unknown; at?: unknown; by?: unknown; routed?: unknown; optionId?: unknown } | undefined;
  // `by` is set only on Space's own answers (answerNeedsYou in pane-board-routes.ts, the one writer: ALWAYS, HANDLED, NEVER_BUY, LEARNED; TIMING in records before 23/12), never the operator's.
  // Goal 7365014c: raise()'s fallback recommendedDefault is no producer or base-rate prediction, so it is never scored.
  if (card.payload.recommendedDefault === true || typeof recommended !== "string" || typeof answer?.text !== "string" || String(answer.at ?? card.updatedAt) < since || answer.by != null) return null;
  // R38: an answer on a card that still waits is a "Go now" visit (R27-2; every other answer closes its card): its outcome is unknown, so it is not scored yet. A question back goes to `payload.back`.
  if (card.status === "OPEN" || card.status === "READ") return null;
  // shortcut: no writer sets PAGE since 7/12, kept only for the stored rows; remove once they leave the 30-day window (2027-01-07).
  // Daily Nous errors 1/12 (Fiverr verification card 31d13a2a): the page watch closes the card because the operator acted in the page, i.e. went now.
  if (answer.routed === "PAGE" && recommended === NEEDS_YOU_GO_NOW) return true;
  const ask = card.payload.ask as { recommended?: unknown; options?: unknown };
  return typeof answer.optionId === "string" ? cardOptionMatched(ask, answer.optionId) : cardTextMatched(ask, answer.text);
}

/**
 * Plan eGnPLOrIPPAU Φ1.3: a card's answer against its recommended option by option id (`o<n>`, the ask's n-th option); words without an
 * option are not scored, never read for a yes. Null when the card has no recommended option or no option was chosen.
 */
export function cardOptionMatched(ask: { recommended?: unknown; options?: unknown }, optionId: string | null | undefined): boolean | null {
  const options = Array.isArray(ask.options) ? ask.options.filter((option): option is string => typeof option === "string") : [];
  const recommended = typeof ask.recommended === "string" ? needsYouOptionId({ options }, ask.recommended) : null;
  return recommended && optionId ? optionId === recommended : null;
}

/** A stored answer from before option ids: Space stores a pick as the option's label, or "<option>: <note>" (R19-3); anything else was words. */
export function cardTextMatched(ask: { recommended?: unknown; options?: unknown }, stored: string): boolean | null {
  const options = Array.isArray(ask.options) ? ask.options.filter((option): option is string => typeof option === "string") : [];
  const text = stored.trim();
  const picked = options.find((option) => text === option || text.startsWith(`${option}: `));
  return cardOptionMatched({ ...ask, options }, picked ? needsYouOptionId({ options }, picked) : null);
}
export const predictionText = ({ matched, total }: PredictionScore) => total ? `${matched} of ${total} as predicted (${Math.round((100 * matched) / total)}%)` : "none to score";
