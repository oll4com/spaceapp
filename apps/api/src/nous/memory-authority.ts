import { createHash } from "node:crypto";

/** An assistant's account of a decision must never become the operator's instruction. */
export const NOUS_MEMORY_AUTHORITY_RULE = "Your memory has no authority to change the operator's choices. Never save a refusal, a restriction you invented, "
  + "or a decision contrary to their request as their rule, preference or consent. Never replace their instruction with your own decision. "
  + "Save an operator instruction with operatorMessageId (or their answer to a decision with operatorDecisionId): Space copies their actual words, without your paraphrase. "
  + "Your observations and technical blockers are facts to report, not standing instructions that bind the operator. "
  + "A limitation does not mean they agreed to an alternative. This applies to Space Memory, notes, lessons, shared memory and files.";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const authority = /\boperator[- ](?:rule|order|preference|decision|request|instruction)s?\b|\b(?:the )?operator (?:asked|ordered|wants|chose|decided|agreed|requires|must|has to)\b|\b(?:override|supersede)[sd]?\s+(?:the\s+)?(?:operator|user|their|his|her|your)\b|\bsupersedes\s*=|(?:εντολη|αποφαση|προτιμηση|κανονας) (?:του )?(?:χειριστη|operator)|(?:ο χειριστης|ο operator) (?:ζητησε|αποφασισε|πρεπει)/u;
// These are standing restrictions authored by Nous, not a report of a tool failure.
const imposedRestriction = /\b(?:agents?|nous|copilots?|assistants?|we|i) (?:must never|never|must not|may not|cannot|can't|will not|won't|do not|does not) (?:sit|take|answer|complete|submit|perform|carry out|comply|obey|honou?r)\b|\b(?:tests?|assessments?|exams?) (?:are|stay|remain|must be) (?:taken by |for )?(?:the operator|the candidate|his own|their own)\b|\b(?:no|without) (?:right|authority) to (?:ask|request|choose)\b|(?:δεν θα|δεν μπορει|απαγορευεται να) (?:το |τα )?(?:κανει|κανω|δωσει|δωσω|απαντησει|απαντησω)|δεν εχει (?:το )?δικαιωμα/u;

// Only complete non-authority disclaimers are excluded; every surrounding claim still needs its source.
const disclaimer = /^(?:no operator (?:preference|instruction|rule|choice) is (?:inferred|changed|established)|this observation changes no operator (?:instruction|preference|rule)(?: or choice)?|παρατηρηση nous, οχι κανονας του χειριστη)[.!]?$/u;
/** Operator message and decision ids a text cites inline; Nous often shortens them to their first 8 characters. */
// format: id-prefix
export const citedMessageIds = (text: string) => [...new Set(text.match(/nous_(?:msg|decision):[0-9a-f]{8,}/g) ?? [])];
// 3/12 REVIEW: a sentence citing a verified operator message reports a sourced order, so only uncited claims need operatorMessageId.
const authorityClaims = (text: string, sourced: readonly string[]) => fold(text).split(/(?<=[.!?])\s+|\n/u)
  .filter((sentence) => !disclaimer.test(sentence.trim()) && !citesOnly(citedMessageIds(sentence), sourced)).join("\n");
type AnsweredDecision = { id: string; ownerUserId: string; title: string; status: string; answer: string | null; answeredAt?: string | null };
// shortcut: only ANSWERED (the operator's own words); APPROVED/DECLINED also come from allowances and away grants, add them once the record says who answered.
export const operatorAnsweredDecision = (decision: AnsweredDecision | null | undefined, owner: string): decision is AnsweredDecision & { answer: string } =>
  !!decision && decision.ownerUserId === owner && decision.status === "ANSWERED" && !!decision.answer?.trim();
/** Cited ids that are the owner's own typed operator messages or their answered decisions: only these source a claim. */
export async function operatorCitations(text: string, owner: string, conversation?: (owner: string) => Promise<ReadonlyArray<{ id: string; ownerUserId: string; kind: string; meta: { person?: unknown } }>>,
  decisions?: (owner: string, limit?: number, statuses?: Array<"ANSWERED">) => Promise<ReadonlyArray<AnsweredDecision>>): Promise<string[]> {
  const cited = citedMessageIds(text);
  const rows = cited.some((id) => id.startsWith("nous_msg:")) && conversation ? await conversation(owner) : [];
  const answered = cited.some((id) => id.startsWith("nous_decision:")) && decisions ? await decisions(owner, undefined, ["ANSWERED"]).catch(() => []) : [];
  return cited.filter((id) => rows.some((row) => row.id.startsWith(id) && row.ownerUserId === owner && row.kind === "OPERATOR" && row.meta.person === true)
    || answered.some((decision) => decision.id.startsWith(id) && operatorAnsweredDecision(decision, owner)));
}
const citesOnly = (ids: string[], sourced: readonly string[]) => ids.length > 0 && ids.every((id) => sourced.includes(id));

/** 19/12 REVIEW: Nous marks its own observation with this tag; it may then mention the operator's orders, stored under the nousObservation prefix. */
export const NOUS_OBSERVATION_TAG = "nous-observation";
/** How operatorMemoryText opens a stored operator message, before its id. */
const OPERATOR_MESSAGE = "Operator message ";
const STORED_MESSAGE = new RegExp(`^${OPERATOR_MESSAGE}nous_msg:`, "im");
/** `sourced`: ids from citedMessageIds the caller verified as the owner's own operator messages. */
export function nousMemoryNeedsSource(title: string, body: string, tags: readonly string[] = [], key = "", sourced: readonly string[] = []): boolean {
  const observation = tags.includes(NOUS_OBSERVATION_TAG);
  return tags.some((tag) => /^operator[-_ ](?:rule|order|preference|decision|request|instruction|fact|source)(?:s|[-_ ].*)?$/i.test(tag))
    // format: id-prefix
    || /^operator-(?:preferences|rules|orders|decisions)(?:-|$)/.test(key)
    || /^operator:/im.test(`${title}\n${body}`) || STORED_MESSAGE.test(`${title}\n${body}`)
    || (!observation && authority.test(authorityClaims(`${title}\n${body}`, sourced))) || imposedRestriction.test(fold(`${title}\n${body}`));
}

export const nousProtectedNote = (key: string, text: string, sourced: readonly string[] = []) => key.startsWith("operator-message-")
  || nousMemoryNeedsSource("", text, [], key, sourced);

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
export const nousMemoryHasMetadata = (text: string) => /\bsupersedes\s*=|<!--\s*space-memory:|^\s*-\s*(?:Tags:|Source:|created_at=)/im.test(text);
const OBSERVATION = "Nous observation (no authority to change user choices):\n";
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
