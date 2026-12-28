import type { NousMessage } from "@space/contracts";
import type { TextClassify } from "../text-classifier.js";
import { readsAs } from "./held-once-reads.js";
import { foldWords, rankByWords } from "./retrieval.js";
import { ownWords } from "../space-lines.js";

/**
 * An operator stop beats an older order (lessons-ignored-stop-order: 8/12 02:47 UTC «μην κάνεις τίποτα!!» on the nouscloud Claude sign-up,
 * yet a STANDING turn at 02:51 sent the 16/11 order nous_msg:50ef21af to a new pane). A send is refused while the newest of the operator's
 * messages about it is a stop; a newer message of theirs on that subject that is not a stop lifts it.
 * Replay of 174 sends 7/12 14:00Z-8/12 03:10Z: 2 refused, the 02:51 send and one Vendora SMS send sharing "phone, sms, code" with a Google stop.
 */
// A whole stop, not a scoped ban («μην στείλεις email» is a rule for the work, not a halt of it), read as one typed kind.
const STOP_QUESTION = "The text is one message a person sent their AI assistant, in Greek or English. STOP: in their own words it tells the assistant to do nothing on the matter, or to leave or drop it, for good or for now, also when it asks for an explanation or a report besides. OTHER: anything else: an order for work, also one that leaves one thing and asks for another instead; a ban on one act or one way while the work goes on; a question or a complaint; a stop they only quote, paste or report.";
/** A send that carries the stop out ("STOP the lab@example.invalid Google sign-in…", "Close-out task: … was stopped") always goes. */
const RELAY_QUESTION = "The text is an instruction an AI assistant sends an agent. STOP: it tells the agent to stop, cancel, close or drop the work it is about. OTHER: it starts, continues or changes work, also when it forbids one act in it.";
/** A shared word in at most 1 in RARE of the conversation's messages: "nouscloud" on 8/12 (23 of 500), never "pane", "code" or "check". */
const RARE = 20;
/** Strip Space's appended text and card-answer prefix so only the operator's own words remain (same pattern as work-claims.ts ownWords). */
/** A message the operator typed (pane relays carry meta.person false), with the Nous message it replied to (meta.quote). */
/** The operator's own words minus what they pasted: <pasted_content> blocks, "> " quotes, and a pasted lesson/report block (a "## " header or
 * "- [id]" bullet line up to the next blank line), so a stop quoted inside pasted text is not their stop (9/12 refusals on nous_msg:89c7cf6b). */
const ownStopWords = (content: string) => ownWords(content).replace(/<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content>/gi, "")
  .replace(/^(?:>|#{1,6} |- \[)[^\n]*(?:\n(?!\s*\n)[^\n]*)*/gm, "");
const typed = (message: NousMessage) => message.kind === "OPERATOR" && message.meta?.person !== false;
const subjectOf = (message: NousMessage) => {
  const quote = message.meta?.quote as { text?: unknown } | undefined;
  return `${ownWords(message.content)}\n${typeof quote?.text === "string" ? quote.text : ""}`;
};

/** The refusal naming the operator's stop, or null. `messages` is the newest 500 dialogue rows (any order): with every operator message, 3,008 sends of 17-23/12
 * met two 13-15 day old stops, both on other subjects; `text` is what would be sent. */
export async function stopOrderRefusal(messages: readonly NousMessage[], text: string, classify?: TextClassify): Promise<string | null> {
  const operator = messages.filter(typed);
  // The send's subject: its own words and those of the operator messages it cites (an order cited as nous_msg:50ef21af).
  const cited = [...text.matchAll(/nous_msg:([A-Za-z0-9]{8,})/g)].map((match) => `nous_msg:${match[1]}`);
  const isCited = (message: NousMessage) => cited.some((id) => message.id.startsWith(id));
  const subject = `${text}\n${operator.filter(isCited).map(subjectOf).join("\n")}`;
  // The newest of the other operator messages about this send (rankByWords: rare shared words weigh most, ≥0.3 of the best); a cited one
  // would only match itself. A cited order newer than the stop is the operator's own newer word.
  const stop = rankByWords(operator.filter((message) => !isCited(message)), subjectOf, subject).map((match) => match.doc).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!stop || operator.some((message) => isCited(message) && message.createdAt > stop.createdAt)) return null;
  // At least three shared words, one of them rare in the conversation, so a weak best match does not stop unrelated work.
  const words = new Set(foldWords(subject));
  const shared = [...new Set(foldWords(subjectOf(stop)))].filter((word) => words.has(word));
  const df = (word: string) => messages.filter((message) => foldWords(subjectOf(message)).includes(word)).length;
  if (shared.length < 3 || !shared.some((word) => (messages.length + 1) / (df(word) + 1) >= RARE)) return null;
  const quote = ownStopWords(stop.content).replace(/\s+/g, " ").trim();
  if (!quote || !await readsAs("STOP", STOP_QUESTION, quote, classify) || await readsAs("STOP", RELAY_QUESTION, text, classify)) return null;
  return `Rule matched: the operator's stop order (stop-order.ts, ${stop.id}). `
    + `Not sent: the operator's newest message on this (${stop.id}, ${stop.createdAt.slice(0, 16).replace("T", " ")} UTC: «${quote.length > 300 ? `…${quote.slice(-300)}` : quote}») `
    + `is a stop, newer than the order you are carrying out (shared words: ${shared.join(", ")}). Nothing about it goes to a pane until the operator lifts `
    + "the stop in their own words; answer them instead. If this send is about something else, send it without those words.";
}
