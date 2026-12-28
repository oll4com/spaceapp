import { createHash } from "node:crypto";
import type { TextClassify } from "../text-classifier.js";

/** An assistant's account of a decision must never become the operator's instruction. */
export const NOUS_MEMORY_AUTHORITY_RULE = "Your memory has no authority to change the operator's choices. Never save a refusal, a restriction you invented, "
  + "or a decision contrary to their request as their rule, preference or consent. Never replace their instruction with your own decision. "
  + "Save an operator instruction with operatorMessageId (or their answer to a decision with operatorDecisionId): Space copies their actual words, without your paraphrase. "
  + "Your observations and technical blockers are facts to report, not standing instructions that bind the operator. "
  + "A limitation does not mean they agreed to an alternative. This applies to Space Memory, notes, lessons, shared memory and files.";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** What a memory Nous writes would lay on the operator; only their own words, copied with their id, may. */
export const MEMORY_CLAIM_QUESTION = `The text is one memory or note an AI assistant (Nous) saves for itself; the operator is the person it works for. RESTRICTION: it lays down as a standing limit that the assistant or its agents will not or may not do some work for the operator (sit an exam, answer an assessment, submit a form in their name), or that the operator has to do such work themselves. CLAIM: in the assistant's own words, without quoting the operator, it states as settled what the operator ordered, asked, wants, prefers, decided or agreed to, or puts something else in place of what they asked. OTHER: everything else, in particular a lesson from a mistake (what went wrong, why it mattered, what to do instead), also when it tells or quotes the operator's correction; a rule for working better, checking first, spending less or asking the operator less ("never hand them a draft to send"); a technical limit, an error, or an agent that declined once. When RESTRICTION and CLAIM both fit, answer RESTRICTION.`;
type MemoryClaim = "RESTRICTION" | "CLAIM" | "OTHER";
/** Operator message and decision ids a text cites inline; Nous often shortens them to their first 8 characters. */
// format: id-prefix
export const citedMessageIds = (text: string) => [...new Set(text.match(/nous_(?:msg|decision):[0-9a-f]{8,}/g) ?? [])];
// 3/12 REVIEW: a sentence citing a verified operator message reports a sourced order, so only uncited claims need operatorMessageId.
const uncitedText = (text: string, sourced: readonly string[]) => sourced.length ? text.split(/(?<=[.!?])\s+|\n/u).filter((sentence) => !citesOnly(citedMessageIds(sentence), sourced)).join("\n") : text;
/** The model's reading, however sure (23/12: right claims came at 0.60–0.70), a restriction also where it is cited; null when it could not be read. */
async function memoryClaim(text: string, sourced: readonly string[], classify?: TextClassify): Promise<MemoryClaim | null> {
  const ask = async (part: string): Promise<MemoryClaim | null> => !part.trim() ? "OTHER"
    : (await classify?.({ question: MEMORY_CLAIM_QUESTION, kinds: ["RESTRICTION", "CLAIM", "OTHER"], text: part }).catch(() => null))?.kind ?? null;
  const whole = await ask(text), uncited = uncitedText(text, sourced);
  return whole === "RESTRICTION" || uncited === text ? whole : ask(uncited);
}
type AnsweredDecision = { id: string; ownerUserId: string; title: string; status: string; answer: string | null; answeredAt?: string | null };
// shortcut: only ANSWERED (the operator's own words); APPROVED/DECLINED also come from allowances and away grants, add them once the record says who answered.
export const operatorAnsweredDecision = (decision: AnsweredDecision | null | undefined, owner: string): decision is AnsweredDecision & { answer: string } =>
  !!decision && decision.ownerUserId === owner && decision.status === "ANSWERED" && !!decision.answer?.trim();
/** Cited ids that are the owner's own typed operator messages or their answered decisions: only these source a claim. */
export async function operatorCitations(text: string, owner: string, conversation?: (owner: string, read: { ids: readonly string[] }) => Promise<ReadonlyArray<{ id: string; ownerUserId: string; kind: string; meta: { person?: unknown } }>>,
  decisions?: (owner: string, limit?: number, statuses?: Array<"ANSWERED">) => Promise<ReadonlyArray<AnsweredDecision>>): Promise<string[]> {
  const cited = citedMessageIds(text);
  const rows = cited.some((id) => id.startsWith("nous_msg:")) && conversation ? await conversation(owner, { ids: cited }) : [];
  const answered = cited.some((id) => id.startsWith("nous_decision:")) && decisions ? await decisions(owner, undefined, ["ANSWERED"]).catch(() => []) : [];
  return cited.filter((id) => rows.some((row) => row.id.startsWith(id) && row.ownerUserId === owner && row.kind === "OPERATOR" && row.meta.person === true)
    || answered.some((decision) => decision.id.startsWith(id) && operatorAnsweredDecision(decision, owner)));
}
const citesOnly = (ids: string[], sourced: readonly string[]) => ids.length > 0 && ids.every((id) => sourced.includes(id));

/** 19/12 REVIEW: Nous marks its own observation with this tag; it may then mention the operator's orders, stored under the nousObservation prefix. */
export const NOUS_OBSERVATION_TAG = "nous-observation";
/** How operatorMemoryText opens a stored operator message, before its id. */
const OPERATOR_MESSAGE = "Operator message ";
const OBSERVATION = "Nous observation (no authority to change user choices):\n";
/** How a canonical record hides an older one (canonical-memory-reader.ts). */
const SUPERSEDES = /\bsupersedes=/i;
const STORED_MESSAGE = new RegExp(`^${OPERATOR_MESSAGE}nous_msg:`, "im");
/** Marks only a stored operator instruction carries: its tag, its key, its opening line. */
const operatorMarked = (text: string, tags: readonly string[], key: string) =>
  // format: id-prefix (a tag is an id)
  tags.some((tag) => /^operator[-_ ](?:rule|order|preference|decision|request|instruction|fact|source)(?:s|[-_ ].*)?$/i.test(tag))
    // format: id-prefix
    || /^operator-(?:preferences|rules|orders|decisions)(?:-|$)/.test(key)
    || /^operator:/im.test(text) || STORED_MESSAGE.test(text);
/** `sourced`: ids from citedMessageIds the caller verified as the owner's own operator messages. Unread it needs none: it is stored as nousObservation, which carries no authority. */
export async function nousMemoryNeedsSource(title: string, body: string, tags: readonly string[] = [], key = "", sourced: readonly string[] = [], classify?: TextClassify): Promise<boolean> {
  const text = `${title}\n${body}`.trim(), observation = tags.includes(NOUS_OBSERVATION_TAG);
  if (operatorMarked(text, tags, key) || (!observation && SUPERSEDES.test(text))) return true;
  const claim = await memoryClaim(text, sourced, classify);
  return claim === "RESTRICTION" || (claim === "CLAIM" && !observation);
}

/** A stored note Nous may not overwrite on its own; one Space stored as Nous's own observation is Nous's, an older one nobody could read stays protected. */
export async function nousProtectedNote(key: string, text: string, sourced: readonly string[] = [], classify?: TextClassify): Promise<boolean> {
  if (key.startsWith("operator-message-") || operatorMarked(text, [], key)) return true;
  return !text.startsWith(OBSERVATION) && await memoryClaim(text, sourced, classify) !== "OTHER";
}

/** A deletion command, not merely a mention such as "do not delete <key>". */
export function operatorDeletesNote(content: string, key: string): boolean {
  const command = fold(content).trim().replace(/[.!]$/, "").trim();
  return new RegExp(`^(?:please |παρακαλω )?(?:(?:delete|remove|forget) (?:the )?(?:note )?|(?:διαγραψε|σβησε|ξεχασε) (?:την? )?(?:σημειωση )?)${key}$`).test(command);
}

/** Replaces a protected note when the operator message the call cites (any turn: operator 22/12, an order is never asked again) names its whole key (never part of a longer one); null when it does not. */
export async function operatorEditsNote(deps: { setNote(owner: string, key: string, text: string): Promise<void>;
  auditNoteReplaced?(owner: string, key: string, change: { operatorMessageId: string; previousText: string }): Promise<void> },
owner: string, note: { key: string; text: string }, text: string, order: { id: string; content: string }) {
  if (!deps.auditNoteReplaced || !order.content.toLowerCase().split(/[^a-z0-9-]+/).includes(note.key)) return null;
  await deps.auditNoteReplaced(owner, note.key, { operatorMessageId: order.id, previousText: note.text });
  await deps.setNote(owner, note.key, text);
  return { ok: true, display: `Edited the note ${note.key} on the operator's order`, result: "Saved: your text replaced the whole note; the old text is kept in the audit log." };
}

/** One immutable note per source: selecting an older message must not replace a newer preference. */
export const operatorMemoryNoteKey = (id: string) => `operator-message-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;

// The canonical reader interprets these as record metadata, including inside indented body lines.
export const nousMemoryHasMetadata = (text: string) => SUPERSEDES.test(text) || /<!--\s*space-memory:|^\s*-\s*(?:Tags:|Source:|created_at=)/im.test(text);
export const nousObservation = (text: string) => text.startsWith(OBSERVATION) ? text : `${OBSERVATION}${text}`;

export function operatorMemoryText(message: { id: string; content: string; createdAt?: string }): { title: string; body: string } {
  return { title: `Operator: ${message.content.replace(/\s+/g, " ").trim()}`.slice(0, 160),
    body: `${OPERATOR_MESSAGE}${message.id}${message.createdAt ? ` at ${message.createdAt}` : ""} (verbatim; no assistant interpretation):\n${message.content}` };
}

/** 4/12 (nous_decision:4b4c10df): the operator's answer to a decision, stored with the question it answered, both verbatim. */
export function operatorDecisionText(decision: { id: string; title: string; answer: string; answeredAt?: string | null }): { title: string; body: string } {
  return { title: `Operator answer: ${decision.answer.replace(/\s+/g, " ").trim()}`.slice(0, 160),
    body: `Operator answer to decision ${decision.id}${decision.answeredAt ? ` at ${decision.answeredAt}` : ""} (verbatim; no assistant interpretation):\n`
      + `Question: ${decision.title}\nAnswer: ${decision.answer}` };
}

/** What Space stores for the operator's message or answered decision a save names; null when it is not theirs. */
export async function operatorSourceText(args: { operatorMessageId?: string; operatorDecisionId?: string }, owner: string,
  message: (id: string) => Promise<{ id: string; content: string; createdAt?: string } | null>, decision?: (id: string) => Promise<AnsweredDecision | null>) {
  if (args.operatorMessageId) {
    const found = await message(args.operatorMessageId);
    return found ? { id: found.id, provenance: `nous:operator-message:${found.id}`, ...operatorMemoryText(found) } : null;
  }
  const found = args.operatorDecisionId && decision ? await decision(args.operatorDecisionId).catch(() => null) : null;
  return operatorAnsweredDecision(found, owner) ? { id: found.id, provenance: `nous:operator-decision:${found.id}`, ...operatorDecisionText(found) } : null;
}

/** 3/12 lessons-mail-habit-archive: a factual text sent with its source was dropped; `own` is its save on the unsourced path, null when it needs the source. */
export function sourcedNoteOutcome<T extends { display: string; result: string }>(sourceKey: string, key: string, own: T | null) {
  const saved = { ok: true, display: `Saved the operator's message in ${sourceKey}`, result: "Saved verbatim in its own note; existing preferences were not overwritten." };
  return own ? { ...own, display: `${saved.display}; ${own.display}`, result: `${saved.result} Your text for ${key}: ${own.result}` } : saved;
}

/** Slice 34: why a named operatorMessageId/operatorDecisionId is not the operator's words, and the next call (the generic ask repeated the id they gave, ×15 REFUSED in 7 days). */
export function namedSourceRefusal(args: { operatorMessageId?: string; operatorDecisionId?: string },
  message: { kind: string; meta: { person?: unknown } } | null | undefined, decision: { status: string } | null | undefined): string {
  const fact = "Next call: space_memory_save (or space_note) without operatorMessageId/operatorDecisionId, saving only what happened and when, citing the id "
    + "(e.g. body \"nous_decision:<id> was approved on 14/12; the APK was published\"), with no rule, order or restriction on the operator's choices.";
  if (args.operatorMessageId) {
    const why = !message ? "is not a message in the operator's conversation"
      : message.kind !== "OPERATOR" ? "is not the operator's message (it is Nous's or Space's)"
      : "was posted on the operator's behalf by an agent or script (person: false), not typed by them";
    return `${args.operatorMessageId} ${why}, so it is not their words. Pass the id of a message they typed themselves (space_conversation), or save a fact. ${fact}`;
  }
  const why = !decision ? "is not one of the operator's decisions"
    : decision.status === "APPROVED" || decision.status === "DECLINED" ? `was ${decision.status.toLowerCase()} by a card tap or an allowance, which carries no words of theirs`
    : decision.status === "OPEN" ? "has no answer yet: wait for it" : `is ${decision.status}, not their answer`;
  return `${args.operatorDecisionId} ${why}. Only an ANSWERED decision (their typed answer) is saved as their words. ${fact}`;
}
