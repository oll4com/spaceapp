import type { NousDecision } from "@space/contracts";
import type { TextClassify } from "../text-classifier.js";
import { readsAs } from "./held-once-reads.js";
import { clipText } from "./tool-definitions.js";

/**
 * Daily Nous errors 7/12 (a customer's order): the operator answered 4accc4e5 «Θα το χειριστώ εγώ» on 5/12, and Nous asked the same reply again
 * as bd1a3132 on 6/12, its body citing that answer and the thread; declined 7/12 06:09 (with two Mail Copilot review cards, 4 misses in all).
 * An ask the operator took over, or told Nous to drop, is theirs: a new ask naming it, or its mail thread, is not raised.
 */
// Scope of the check, not a read limit (it reads the decisions space_ask_operator lists, its latest 200): an older takeover is asked about in the dialogue.
export const TAKEN_OVER_SCOPE_MS = 7 * 86_400_000;

const TAKEN_OVER_QUESTION = "The text is a question an AI assistant asked a person, and their answer, in Greek or English. TAKEN: the answer says the person handles the whole matter themselves, or tells the assistant to ignore or drop it. OTHER: any other answer: they pick an option, give an order or a fact, tell the assistant to do it, ask something back, say it is already done, or do only one step (a sign-in, a code, a payment) so the assistant can go on.";

/** The decision the operator took over or dropped (last TAKEN_OVER_SCOPE_MS) that a new ask names by id or by its mail thread, else null. */
export async function takenOverAsk(ask: { title: string; body: string }, decisions: readonly NousDecision[], now: number, classify?: TextClassify): Promise<NousDecision | null> {
  const text = `${ask.title}\n${ask.body}`.toLowerCase();
  const named = decisions.filter((earlier) => {
    if (earlier.status !== "ANSWERED" && earlier.status !== "DECLINED") return false;
    if (!earlier.answer || now - Date.parse(earlier.answeredAt ?? earlier.createdAt) > TAKEN_OVER_SCOPE_MS) return false;
    const hex = earlier.id.slice(earlier.id.indexOf(":") + 1).toLowerCase();
    const thread = earlier.refs.mailThread?.threadId.toLowerCase();
    return text.includes(hex.slice(0, 8)) || (!!thread && text.includes(thread));
  });
  for (const earlier of named) if (await readsAs("TAKEN", TAKEN_OVER_QUESTION, `Question: ${earlier.title}\nAnswer: ${earlier.answer}`, classify)) return earlier;
  return null;
}

/** space_ask_operator's hold for an ask on something the operator took over (takenOverAsk), else null. */
export async function takenOverHold(ask: Parameters<typeof takenOverAsk>[0], decisions: readonly NousDecision[], now: number, classify?: TextClassify): Promise<{ display: string; text: string } | null> {
  const earlier = await takenOverAsk(ask, decisions, now, classify);
  return earlier && { display: `The operator took ${earlier.id} over`, text: `The operator answered ${earlier.id} ("${clipText(earlier.title, 80)}") at `
    + `${(earlier.answeredAt ?? earlier.createdAt).slice(0, 16).replace("T", " ")} UTC: "${clipText(earlier.answer!, 160)}". That subject is theirs now: do not ask it again, `
    + "and tell the pane or copilot holding it to leave it (no reply, no send). New facts on it go to the operator as a line in the dialogue, not a card. Nothing asked." };
}
