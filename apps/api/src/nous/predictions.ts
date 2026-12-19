import { NEEDS_YOU_CHECK_AGAIN, NEEDS_YOU_GO_NOW, nousAnswerIntent, type NousDecision, type SpaceNotification } from "@space/contracts";
import { foldWords } from "./retrieval.js";

// Here, not in tool-guards.ts (which re-exports it): tool-guards → tool-definitions imports this file.
export const MFA_ASK = /\b(?:2fa|mfa|t?otp|one[- ]time (?:code|password|passcode)|two[- ]factor|2[- ]step|authenticator|verification code|security code|sign-in code|sms code|passcode)\b|κωδικ\S* (?:επαλήθευσης|επαληθευσης|μίας χρήσης|μιας χρησης|ασφαλείας|ασφαλειας)/i;

/**
 * The card's own line ("Πρόβλεψη: ναι (90%)", "yes (90%)") as its prediction; null without "N %" at its end. Read back from the end:
 * the one-regex form backtracked cubically (300 characters 400 ms, 2,000 hung the API; Semgrep regex_dos, operator 18/12).
 */
export function predictionLine(value: string): { answer: string; confidence: number } | null {
  const text = value.trim().replace(/^(?:Πρόβλεψη|Prediction)\s*:\s*/iu, "");
  let end = text.length;
  const skip = (chars: RegExp) => { while (end > 0 && chars.test(text[end - 1]!)) end--; };
  skip(/[\s.]/u);
  if (text[end - 1] === ")") end--;
  skip(/\s/u);
  if (text[end - 1] !== "%") return null;
  end--;
  skip(/\s/u);
  const digitsEnd = end;
  while (end > 0 && digitsEnd - end < 3 && /\d/.test(text[end - 1]!)) end--;
  if (end === digitsEnd) return null;
  const confidence = Number(text.slice(end, digitsEnd));
  skip(/\s/u);
  if (text[end - 1] === "(") end--;
  skip(/\s/u);
  return { answer: text.slice(0, end), confidence };
}

/** A recommendation's «Πρόβλεψη»/"Prediction" line with the spaces before it; (?<!\s) starts at a run's first space, so a long run is read once, not once per space. */
export const PREDICTION_TEXT = /(?<!\s)\s*(?:Πρόβλεψη|Prediction)\s*:[^\n]*/giu;

type Predicted = Pick<NousDecision, "recommendation" | "body"> & { refs?: { prediction?: { answer: string } } };

/**
 * Goal 7365014c (zero approvals by 30/11, learn from every yes and no): how often the operator answered as Nous predicted. A decision's
 * prediction is the «Πρόβλεψη: ναι (90%)» / "Prediction: no" line of its recommendation or body; a card's is its ask's recommended option.
 */
export function decisionPrediction(decision: Predicted): "APPROVE" | "DECLINE" | null {
  // R12-11: the prediction the server stored wins over the text.
  const stored = decision.refs?.prediction?.answer.toLowerCase();
  if (stored) return stored === "yes" ? "APPROVE" : stored === "no" ? "DECLINE" : null;
  const word = /(?:Πρόβλεψη|Prediction)\s*:\s*([^\s(.,;:]+)/iu.exec(`${decision.recommendation ?? ""}\n${decision.body ?? ""}`)?.[1]?.toLowerCase();
  if (!word) return null;
  if (/^(?:ναι|yes|approve|έγκριση)/u.test(word)) return "APPROVE";
  return /^(?:όχι|οχι|no|decline|απόρριψη)/u.test(word) ? "DECLINE" : null;
}

/**
 * R11-3 (29/10: the ledger stored predicted = null for f229736d «Πρόβλεψη: (α)+(β)+(γ) (80%)» and 47f01ad9 «Πρόβλεψη: επιλογή 1 …»): a
 * prediction that names an option, not yes or no: its text before the "(N%)".
 */
export function decisionPredictedOption(decision: Predicted): string | null {
  if (decisionPrediction(decision)) return null;
  if (decision.refs?.prediction) return decision.refs.prediction.answer;
  // The line, then its text before the first "(N %)": a lazy capture up to that or the line's end was quadratic in the line.
  const line = /(?:Πρόβλεψη|Prediction)\s*:\s*([^\n]*)/iu.exec(`${decision.recommendation ?? ""}\n${decision.body ?? ""}`)?.[1], cut = line?.search(/\(\s*\d{1,3}\s*%\s*\)/) ?? -1;
  const text = (cut >= 0 ? line!.slice(0, cut) : line)?.trim();
  return text ? text.replace(/[.…]+$/u, "").trim().slice(0, 200) || null : null;
}

/** R12-11: an ask's prediction from its «Πρόβλεψη» / "Prediction" line, as the server stores it ("yes", "no" or the option); null without one. */
export function textPrediction(decision: Predicted): { answer: string; confidence: number | null; written?: true } | null {
  const yesNo = decisionPrediction(decision);
  const answer = yesNo ? (yesNo === "APPROVE" ? "yes" : "no") : decisionPredictedOption(decision);
  if (!answer) return null;
  const percent = /(?:Πρόβλεψη|Prediction)\s*:[^\n]*?\(\s*(\d{1,3})\s*%\s*\)/iu.exec(`${decision.recommendation ?? ""}\n${decision.body ?? ""}`)?.[1];
  return { answer, confidence: percent && Number(percent) <= 100 ? Number(percent) : null };
}

/** An option's marks: letters or numbers in parentheses or after "option"/«επιλογή», else its case-folded words. */
function optionMarks(text: string): Set<string> {
  const lower = text.toLowerCase();
  const marks = [...lower.matchAll(/\(\s*([\p{L}]|\d{1,2})\s*\)|(?:option|επιλογή|επιλογη)\s*([\p{L}]|\d{1,2})\b|^\s*([\p{L}]|\d{1,2})\s*[).:]/gmu)].map((match) => match[1] ?? match[2] ?? match[3]!);
  if (marks.length) return new Set(marks);
  // "α, β και γ", "1 and 3": a list of single letters or numbers is that set of options.
  const tokens = lower.split(/[^\p{L}\p{N}]+/u).filter((token) => token && token !== "και" && token !== "and");
  if (tokens.length && tokens.every((token) => /^(?:\p{L}|\d{1,2})$/u.test(token))) return new Set(tokens);
  return new Set([lower.replace(/\s+/g, " ").trim()]);
}

/**
 * Whether the operator answered as an option prediction said: an APPROVED decision chose its recommended option, an ANSWERED one is
 * read from their words (the option's letter or number is enough, case-folded); a DECLINED one chose none.
 */
export function optionPredictionMatched(predicted: string, decision: Pick<NousDecision, "recommendation"> & { options?: string[]; refs?: { prediction?: { written?: true } } },
  status: string, answer: string | null): boolean | null {
  const matched = optionMatched(predicted, decision, status, answer);
  return matched === false && status === "ANSWERED" && !answerLead(status, answer) && asksFirst(answer) ? null : matched;
}

function optionMatched(predicted: string, decision: Pick<NousDecision, "recommendation"> & { options?: string[]; refs?: { prediction?: { written?: true } } },
  status: string, answer: string | null): boolean | null {
  if (decision.refs?.prediction?.written) return writtenPredictionMatched(predicted, status, answer);
  if (status === "DECLINED") return false;
  const said = status === "APPROVED" ? decision.recommendation ?? "" : status === "ANSWERED" ? answer ?? "" : "";
  if (!said.trim()) return null;
  const want = optionMarks(predicted);
  const got = optionMarks(said);
  if ([...want].some((mark) => mark.length > 2) || [...got].some((mark) => mark.length > 2)) {
    const [a, b] = [predicted.toLowerCase(), said.toLowerCase()];
    if (a.includes(b.trim()) || b.includes(a.trim())) return true;
    // 17/11 Affinera: «Ναι όταν μπαίνει κάποιος από Ελλάδα…» chose the one option that leads with yes, the predicted «Ναι: φτιάχνουμε /gr…».
    const saidLead = status === "ANSWERED" ? answerLead(status, answer) : null;
    const led = saidLead ? (decision.options ?? []).filter((option) => lead(option) === saidLead) : [];
    const chosen = led.length === 1 ? led[0]!.toLowerCase().trim() : null;
    if (chosen !== null && (chosen.includes(a.trim()) || a.includes(chosen))) return true;
    return status === "ANSWERED" && writeInGiven(predicted, decision.options ?? [], answer ?? "");
  }
  return want.size === got.size && [...want].every((mark) => got.has(mark));
}

// Daily Nous errors 30/11 (9437fba8 «βαλε την διευθυνση του Moonstone δωματιο 614» on «ΟΚ και στα δύο (γράψε και τη διεύθυνσή σου)» scored MISS):
// an answer that gives what only the predicted option's "(write …)" asks for, with no no or question, chose that option.
const WRITE_IN = /\(\s*(?:γράψε|γραψε|δώσε|δωσε|write|give)\s+([^)]*)\)/iu;
function writeInGiven(predicted: string, options: readonly string[], answer: string): boolean {
  const asks = (option: string) => stems(WRITE_IN.exec(option)?.[1] ?? "");
  const said = stems(answer);
  const gives = (option: string) => [...asks(option)].some((word) => said.has(word));
  if (!gives(predicted) || options.some((option) => option !== predicted && gives(option))) return false;
  return answerLead("ANSWERED", answer) !== "DECLINE" && !NOT_AFFIRMATIVE.test(answer) && !/[?;]\s*$/u.test(answer.trim());
}

const YES_NO = new Set(["yes", "ναι", "οχι"]);
// Daily Nous errors 23/11 (833f6705 «στειλε το εμαιλ με ενεργοποιηση της παρακολουθησης» on «Ναι, στείλ' την όπως είναι» / «Όχι ακόμα» scored MISS):
// for scoring only, an answer that opens with "send"/"go on" and sets no condition or asks nothing for the operator first chose the yes.
const ACT_LEAD = new Set(["στειλε", "στειλ", "στειλτε", "προχωρα", "προχωρησε", "send", "proceed"]);
// A time or a condition holds the send wherever it stands; a "not"/"only"/"me" holds it only in the clause that sends.
// Daily Nous errors 26/11 (61db5eaf «προχωρησε … !!! προσοχη δεν την αναφέρεις πουθενα !!! … μονο την Exampleco» scored MISS): later clauses set what the send says.
const ACT_WAIT = /(?<!\p{L})(?:πρωτα|αν|εαν|οταν|μετα|αφου|αυριο|αργοτερα|ακομα|first|if|when|after|tomorrow|later|yet)(?!\p{L})/u;
const ACT_BUT = /(?<!\p{L})(?:μου|μονο|οχι|μην|δεν|me|only|not|don)(?!\p{L})/u;
const lead = (text: string): "APPROVE" | "DECLINE" | null => {
  const folded = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const word = folded.match(/\p{L}+/u)?.[0];
  if (word && ACT_LEAD.has(word) && !ACT_WAIT.test(folded) && !ACT_BUT.test(folded.split(/[.,;:!?\n]/u)[0]!)) return "APPROVE";
  return word === "yes" || word === "ναι" || word === "ok" || word === "οκ" ? "APPROVE" : word === "no" || word === "οχι" ? "DECLINE" : null;
};
// What the operator said: the button, else their words read as a bare yes or no, else the yes or no their words lead with.
const answerLead = (status: string, answer: string | null) =>
  status === "APPROVED" ? "APPROVE" : status === "DECLINED" ? "DECLINE" : answer ? nousAnswerIntent(answer) ?? lead(answer) : null;
const stems = (text: string) => new Set(foldWords(text).filter((word) => !YES_NO.has(word)).map((word) => word.slice(0, 5)));

/**
 * Goal 7365014c step 2 (6/11: 26 of 42 misses were written answers): a predicted written answer ("yes, but all in one week") matches when
 * its yes or no agrees with the operator's and at least half of its other words (accent-folded, first 5 letters) are in what they wrote.
 */
export function writtenPredictionMatched(predicted: string, status: string, answer: string | null): boolean | null {
  const want = lead(predicted);
  const got = answerLead(status, answer);
  if (want && got && want !== got) return false;
  const words = stems(predicted);
  if (!words.size) return want && got ? want === got : null;
  const said = stems(answer ?? "");
  if (!said.size) return status === "ANSWERED" ? null : false;
  return [...words].filter((word) => said.has(word)).length * 2 >= words.size;
}

/**
 * Daily Nous errors 4/12 (2e16f34d 30/11: recommended «Ναι σε δοκιμή 250k», predicted «Όχι, κρατάμε 400k», answered the yes): the operator
 * answers as the recommendation says (30 days of option asks: option 1 or approve 34, the hold option 8), so a prediction whose yes or no is
 * the opposite of the recommendation's own is refused before asking.
 */
export function predictionAgainstRecommendation(predicted: string, recommendation: string): boolean {
  const [want, said] = [lead(predicted), lead(recommendation.replace(PREDICTION_TEXT, ""))];
  return !!want && !!said && want !== said;
}
export const PREDICTION_AGAINST_RECOMMENDATION = "Your prediction says the opposite of your recommendation; the operator answers as recommended far more often. "
  + "Predict what you recommend, or recommend what you predict. Nothing asked.";

/** space_ask_operator's prediction as the server stores it: "yes", "no" or the option it names; undefined when it names none. */
export function predictedAnswer(given: string, options: readonly string[]): string | undefined {
  const said = given.trim().toLowerCase();
  // R67 (3/11 16:26 "approve" refused, nothing asked): an approve/decline word is the yes/no it means when no option is named so.
  return ["yes", "ναι"].includes(said) ? "yes" : ["no", "όχι", "οχι"].includes(said) ? "no" : options.find((option) => option.trim().toLowerCase() === said)
    // 13/11 02:49 (refused, nothing asked): "γ" names the option written "γ: …" (also "(γ) …", "A) …", "2. …").
    ?? options.find((option) => /^\(?([^\s:().]{1,3})\s*[:).]/u.exec(option.trim().toLowerCase())?.[1] === said)
    ?? (/^(?:approved?|accept(?:ed)?|ok|go|έγκριση|εγκριση)$/u.test(said) ? "yes" : /^(?:declined?|reject(?:ed)?|deny|denied|απόρριψη|απορριψη)$/u.test(said) ? "no" : undefined);
}

// Nous errors 24/11 (ledger: Microsoft SR mail review, predicted APPROVE, answered «θελω να μου εξηγησεις … δεν εχω καταλαβει!!!»): words
// with no yes or no that ask back (a question, "explain", "I don't understand") answer nothing yet; the re-ask is scored on its own.
const ASKS_BACK = /[?;]\s*$|(?<!\p{L})(?:εξηγ|explain|καταλαβ|understand)/u;
// Daily Nous errors 4/12 (lumora #160002 «ελενξε αν η πελατισα εχει κανει λαθος … και ενημερωσε με», CV v9 «Θελω να μου αναφέρει σε ενα MD file
// όλες τις αλλαγές»): words that send Nous to check or report first, forbidding nothing, answer nothing yet either.
const ASKS_FIRST = /(?<!\p{L})(?:(?:ελεγξε|ελενξε|check)\s+(?:αν|εαν|if|whether)|ενημερωσε\s+με|let me know|μου\s+αναφερ|αναφερ\p{L}*\s+μου|report back)/u;
const FORBIDS = /(?<!\p{L})(?:μην|δεν|don'?t|do not|never)(?!\p{L})/u;
const folded = (answer: string | null) => (answer ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const asksFirst = (answer: string | null) => ASKS_FIRST.test(folded(answer)) && !FORBIDS.test(folded(answer));

/** 14/11: a yes or no prediction matches a written answer that leads with the same yes or no («Ναι, 12:15 στο PC μου»), not only the buttons. */
export function yesNoPredictionMatched(predicted: "APPROVE" | "DECLINE", status: string, answer: string | null,
  decision?: Pick<NousDecision, "recommendation"> & { options?: string[] }): boolean | null {
  const got = answerLead(status, answer);
  // b736a99b (18/12: «Πρόβλεψη: ναι» on options Α/Β/Γ, answered «Α: …», the recommended one, scored MISS): on an ask with options the yes is its recommended option.
  if (!got && predicted === "APPROVE" && status === "ANSWERED" && decision?.options?.length && decision.recommendation?.trim()
    && optionMatched(decision.recommendation.replace(PREDICTION_TEXT, "").trim(), { recommendation: null, options: decision.options }, status, answer)) return true;
  if (!got && status === "ANSWERED" && (ASKS_BACK.test(folded(answer)) || asksFirst(answer))) return null;
  return got === predicted;
}

/** An answer Space gave for the operator (a standing "Always approve", an away grant, an allowance): not their own, never scored. */
export const AUTO_APPROVED = /^Approved by (?:your "Always approve"|away grant|allowance )/;
export interface PredictionScore { matched: number; total: number }

/** Decisions answered since `since` by the operator (not an "Always approve" or away grant) and Nous's cards answered since then. */
export function predictionAccuracy(decisions: NousDecision[], cards: SpaceNotification[], since: string): { decisions: PredictionScore; cards: PredictionScore } {
  const scored = { decisions: { matched: 0, total: 0 }, cards: { matched: 0, total: 0 } };
  for (const decision of decisions) {
    if ((decision.answeredAt ?? "") < since || !["APPROVED", "DECLINED", "ANSWERED"].includes(decision.status)) continue;
    if (AUTO_APPROVED.test(decision.answer ?? "")) continue;
    const predicted = decisionPrediction(decision);
    if (!predicted) {
      // R11-3: an option prediction counts too.
      const option = decisionPredictedOption(decision);
      const matched = option ? optionPredictionMatched(option, decision, decision.status, decision.answer) : null;
      if (matched === null) continue;
      scored.decisions.total += 1;
      if (matched) scored.decisions.matched += 1;
      continue;
    }
    const matched = yesNoPredictionMatched(predicted, decision.status, decision.answer, decision);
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
// R21-pred-1 (ledger 166 «ειναι ετοιμο εβαλα καρτα -- προχωρησε την χρεωση» on "Card added", 168 «ναι δουλεψε μια χαρα» on "Installed, download works",
// both scored MISS): words that say yes or that the act is done confirm a recommended option that is itself the affirmative one.
const NOT_AFFIRMATIVE = /\b(fail\w*|still|need|not|no|cannot|can'?t|later|tomorrow|skip|stop|cancel|decline|reject)\b|δεν|όχι|οχι|αργότερα|αυριο|αύριο/iu;
// JavaScript's \b sees no Greek letter as a word character: the word ends at a space, a mark or the end. R60 (2-3/11: «στο προσθεσα», «μολις
// ανεβασα», «τον αλλαξα» scored MISS): the act done with its object («άλλαξα» alone is also "I changed my mind"), after «μόλις» too.
const DONE_WORDS = /^\s*(?:μόλις\s+|μολις\s+)?(?:ναι|ok|οκ|έτοιμο|ετοιμο|είναι έτοιμο|ειναι ετοιμο|έγινε|εγινε|το έκανα|το εκανα|έκανα|εκανα|έβαλα|εβαλα|δουλεύει|δουλευει|δούλεψε|δουλεψε|(?:στο |το |τα )?(?:πρόσθεσα|προσθεσα|ανέβασα|ανεβασα)|(?:τον|την|το|τα) (?:άλλαξα|αλλαξα)|(?:έλεγξα|ελεγξα|έλεγξε|έλεγξέ|ελεγξε|έλενξα|ελενξα|έλενξε|έλενξέ|ελενξε|recheck|rechecked)|done|ready|did it|installed|works|it works|yes)(?=$|[\s,.!;:—–-])/iu;
// R74 (4/11 UNICEF card: «Ναι, όλα Όχι» answered «ναι σε όλα …» scored MISS): an option opening with yes is affirmative though it says no later,
// when it is the card's only option that opens with yes.
const YES_FIRST = /^\s*(?:ναι|yes)(?=$|[\s,.!;:—–-])/iu;
// Goal 7365014c (ledger 1608, 17/11 «ειναι εοτιμο ςο λογαριασμος τον εφτιαξα» on "Έγινε" scored MISS): «I made it» with its object anywhere
// in an answer with no negation, since typos before it defeat the opening-word match.
const MADE_IT = /(?:^|[\s,.!;:—–-])(?:τον|την|το|τα) (?:έφτιαξα|εφτιαξα)(?=$|[\s,.!;:—–-])/iu;
export function cardWordsConfirm(recommended: string | null | undefined, words: string | null | undefined, intent: "APPROVE" | "DECLINE" | null, options: readonly string[] = []): boolean {
  const yesFirst = !!recommended && YES_FIRST.test(recommended) && !options.some((option) => option !== recommended && YES_FIRST.test(option));
  if (!recommended || !words?.trim() || (NOT_AFFIRMATIVE.test(recommended) && !yesFirst) || /\?\s*$/u.test(words)) return false;
  return intent === "APPROVE" || DONE_WORDS.test(words) || (MADE_IT.test(words) && !NOT_AFFIRMATIVE.test(words));
}

export function cardAnswerMatched(card: SpaceNotification, since: string): boolean | null {
  const recommended = (card.payload.ask as { recommended?: unknown } | undefined)?.recommended;
  const answer = card.payload.answer as { text?: unknown; at?: unknown; by?: unknown; routed?: unknown } | undefined;
  // Space's own answers, on "Always answer like this" (7365014c-d) or the standing timing answer (R16-3), are not the operator's.
  // Goal 7365014c: raise()'s fallback recommendedDefault is no producer or base-rate prediction, so it is never scored.
  if (card.payload.recommendedDefault === true || typeof recommended !== "string" || typeof answer?.text !== "string" || String(answer.at ?? card.updatedAt) < since || answer.by === "ALWAYS" || answer.by === "TIMING") return null;
  // R38: a "Go now" visit (R27-2) only takes the operator to the work; while the card still waits its outcome is unknown, so it is not scored yet.
  if (answer.text === NEEDS_YOU_GO_NOW && (card.status === "OPEN" || card.status === "READ")) return null;
  // Daily Nous errors 1/12 (Fiverr verification card 31d13a2a): the page watch closes the card because the operator acted in the page, i.e. went now.
  if (answer.routed === "PAGE" && recommended === NEEDS_YOU_GO_NOW) return true;
  return cardTextMatched(card.payload.ask as { recommended?: unknown; options?: unknown }, answer.text);
}

// "I'll type it" options: the operator typing the value is that option (R38: 27/10 a postal address and a postal code scored MISS).
// R60 (2/11 0c53714e: the IBAN typed on «Στέλνω ελληνικό IBAN + ΑΦΜ» scored MISS): "I send it" is the same.
const TYPE_IT = /^(?:i'?ll|i will)\s+(?:type|write|enter|send)\b|^θα\s+(?:το\s+)?(?:γράψω|γραψω|πληκτρολογήσω|πληκτρολογησω|στείλω|στειλω)|^(?:στέλνω|στελνω)(?=\s|$)/iu;
// 2026-11-16 REVIEW (hands cards 49 of 85, 58%: «ανοιξε σελιδα και δωσε μου focus», «εχω ολοκληρωση την διαδικασία!!», «συνεχισε» scored MISS):
// on a "Go now" card, words that open the page, say it is done or say go on are the visit. Accent-folded word stems.
// 21/11 REVIEW: the operator arriving or finishing in other words: «μπήκα», «έχω μπει», «δείξε μου τη σελίδα», «πάμε», «ξεκίνα», «το έλυσα», "signed in".
// Goal 7365014c (ledger 23/11 13:04 BKK «τα εχω κανει ολα!!» on "Start now?" scored MISS): «έχω κάνει» is finishing too.
// Nous errors 24/11 (ledger 23/11: «περασα το νεο κλειδη στο vault», «οι διακοπτες ειναι ολοι ενεργοποιημενοι!!!» scored MISS): the step
// reported done, «πέρασα», «ενεργοποίησα» / «ενεργοποιημένοι», «άναψα»; the imperatives («πέρασε», «ενεργοποίησε») stay misses.
// 2026-11-25 REVIEW (ledger 24/11: "Start now?" answered «ελενξε το ξανα»): recheck / check-again answers count as the visit too.
// Goal 7365014c (ledger 3/12, 6/12): an expired hand-off card's own recommended answer "I am here now: offer the browser handoff again." scored MISS ("here" is a stop word, so the hand-off asked again is the visit).
const GO_NOW_WORDS = /^(?:ανοιξ|ανοιγ|focus|ολοκληρ|τελειωσ|συνεχ|προχωρ|μπηκα|μπει|δειξ|παμε|ξεκιν|ελυσα|κανει|περασα|ενεργοποιησα|ενεργοποιημεν|αναψα|ελενξ|ελεγξ|open|continue|proceed|done|finished|completed|signed|logged|solved|ready|enabled|added|saved|check|recheck|handoff)/u;
// 2026-11-25 REVIEW: on a "Check again" card, words asking for a recheck or saying it is done already are that option.
const CHECK_AGAIN_WORDS = /^(?:ελενξ|ελεγξ|ξανα|ηδη|ολοκληρ|τελειωσ|κανει|check|recheck|again|already|done|finished|completed)/u;
/**
 * The one matcher of a card's stored answer against its recommended option, for the scorecard, the REVIEW and the decision ledger (R38):
 * the option itself or with a note (R19-3: "<option>: <note>"); else, when the answer is no option of the card, a typed value on an
 * "I'll type it" option, or words confirming the affirmative option (R21-pred-1). Any other text, or another option, is a miss.
 */
export function cardTextMatched(ask: { recommended?: unknown; options?: unknown; question?: unknown }, stored: string): boolean {
  const recommended = typeof ask.recommended === "string" ? ask.recommended : "";
  const text = stored.trim();
  if (!recommended || !text) return false;
  if (text === recommended || text.startsWith(`${recommended}: `)) return true;
  const options = Array.isArray(ask.options) ? ask.options.filter((option): option is string => typeof option === "string") : [];
  if (options.some((option) => text === option || text.startsWith(`${option}: `))) return false;
  const intent = nousAnswerIntent(text);
  if (TYPE_IT.test(recommended)) return intent !== "DECLINE" && !/[?;]\s*$/u.test(text);
  if (recommended === NEEDS_YOU_GO_NOW && intent !== "DECLINE" && !NOT_AFFIRMATIVE.test(text) && !/[?;]\s*$/u.test(text)
    && foldWords(text).some((word) => GO_NOW_WORDS.test(word))) return true;
  if (recommended === NEEDS_YOU_CHECK_AGAIN && intent !== "DECLINE" && !NOT_AFFIRMATIVE.test(text) && !/[?;]\s*$/u.test(text) && foldWords(text).some((word) => CHECK_AGAIN_WORDS.test(word))) return true;
  // Daily Nous errors 4/12 (AWS MFA card 270d9406 29/11, «Το έκανα» answered with the 6 digits, scored MISS): the code on a code ask is the act done.
  if (/^\d{4,8}$/u.test(text) && typeof ask.question === "string" && MFA_ASK.test(ask.question)) return cardWordsConfirm(recommended, "done", "APPROVE", options);
  // Daily Nous errors 18/12 (af7ea56c «λογω διακοπως … δεν μπορώ να λαβω κανενα sms» on «Δεν μπορώ να πάρω SMS» scored MISS): a negative
  // recommended option said back in the operator's own negative words (half its stems, no other option's) is that option.
  if (NOT_AFFIRMATIVE.test(recommended) && NOT_AFFIRMATIVE.test(text) && !/[?;]\s*$/u.test(text) && echoes(recommended, text)
    && !options.some((option) => option !== recommended && echoes(option, text))) return true;
  return cardWordsConfirm(recommended, text, intent, options);
}
const echoes = (option: string, text: string) => {
  const [want, said] = [stems(option), stems(text)];
  return want.size > 0 && [...want].filter((word) => said.has(word)).length * 2 >= want.size;
};

export const predictionText = ({ matched, total }: PredictionScore) => total ? `${matched} of ${total} as predicted (${Math.round((100 * matched) / total)}%)` : "none to score";
