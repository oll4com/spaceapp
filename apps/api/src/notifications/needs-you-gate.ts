import { INBOX_DEADLINE_URGENT_MS, NEEDS_YOU_BRIEF_LINE_MAX, needsYouAsk, needsYouBlockingGaps, needsYouEntryGaps, type NeedsYouStated, type NotificationSource, type SpaceNotification } from "@space/contracts";

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 6): the completeness gate. One check (contracts `briefGaps`) in two places: an author who
 * gets the error back is refused at its entry point; a card that arrives anyway is never refused, it is held for Nous to complete.
 * Notes and the producer table: docs/agents/needs-you.md.
 */
/** The labels Space tells such a tool to write its lines with. */
const BRIEF_LABELS = { about: "About", why: "Why you", effects: "Effects" };
const BRIEF_LINE = new RegExp(`^[ \\t>*•-]*(?:${Object.values(BRIEF_LABELS).join("|")}):.*(?:\\n|$)`, "gim");
const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * What the author stated: its fields, else the lines of its text. An MCP server is loaded once per CLI session, so a session started before
 * the deploy has no such fields in its tool schema: "About: …", "Why you: …" and "Effects: … | …" lines say the same.
 */
export function statedBrief(fields: NeedsYouStated, text = "", clean = (value: string) => value): NeedsYouStated {
  const line = (label: string) => new RegExp(`^[ \\t>*•-]*${label}:[ \\t]*(\\S.*)$`, "im").exec(text)?.[1]?.trim();
  const about = fields.about ? clean(fields.about) : line(BRIEF_LABELS.about);
  const why = fields.why ? clean(fields.why) : line(BRIEF_LABELS.why);
  const effects = fields.effects?.map(clean) ?? line(BRIEF_LABELS.effects)?.split("|").map((part) => part.trim()).filter(Boolean);
  // The ask's `about` takes 10-200 characters (needsYouDataFields): a shorter line states nothing, a longer one keeps its start.
  return { ...(about && about.length >= 10 ? { about: clip(about, 200) } : {}), ...(why && why.length >= 10 ? { why: clip(why, NEEDS_YOU_BRIEF_LINE_MAX) } : {}),
    ...(effects?.length ? { effects: effects.map((effect) => clip(effect, NEEDS_YOU_BRIEF_LINE_MAX)) } : {}) };
}

/** How one entry point names the three fields, and where a tool without them writes their lines. */
export interface EntryNames { about: string; why: string; effects: string; lines: string }
export const briefLinesNote = (field: string) => `A tool that has no such fields writes them as lines of ${field}: "${BRIEF_LABELS.about}: …", "${BRIEF_LABELS.why}: …", "${BRIEF_LABELS.effects}: … | …".`;

/** The refusal an author reads: each missing field by its name here, with an example; null when the ask is complete. */
export function entryRefusal(source: NotificationSource, ask: { question: string; options?: readonly string[] | undefined }, stated: NeedsYouStated, names: EntryNames): string | null {
  const gaps = needsYouEntryGaps(source, ask, stated);
  if (!gaps.length) return null;
  const say = [
    gaps.includes("SUBJECT") && `${names.about} is missing (10-200 characters): what this is and which account or project, for an operator who has never heard of it, e.g. "Acme invoice 114 for March hosting, billed to the company account"`,
    gaps.includes("SUBJECT_IS_QUESTION") && `${names.about} only repeats the question: say what the matter is, e.g. "Acme invoice 114 for March hosting, billed to the company account"`,
    gaps.includes("WHY") && `${names.why} is missing (10-300 characters): why this needs the operator and not you or Nous, e.g. "only you hold the card that pays it"`,
    gaps.includes("EFFECTS") && `${names.effects} is missing or not one per option (${ask.options?.length ?? 0} options): what each answer sets off, in the options' order, e.g. "I pay it today | I cancel the order"`
  ].filter(Boolean);
  return `A Needs you card says what it is about, why it needs the operator and what each answer sets off (operator 12/12): ${say.join("; ")}. ${names.lines}`.trim();
}

/** The stated why and effects where buildBrief already reads them (`payload.why`, the brief a card arrives with); `about` goes into the caller's `ask.about`. */
export const statedPayload = (source: NotificationSource, stated: NeedsYouStated): Record<string, unknown> => ({ ...(stated.why ? { why: stated.why } : {}),
  ...(stated.effects?.length ? { brief: { subject: "", origin: { source, triggers: [] }, why: "", effects: [...stated.effects], gaps: [] } } : {}) });

const COPILOT_FIELDS: EntryNames = { about: "`about`", why: "`why`", effects: "`effects`", lines: briefLinesNote("the question (a report or note: its summary or message)") };
/** The question without the brief lines a tool with no such fields wrote into it. */
export const withoutBriefLines = (text: string) => text.replace(BRIEF_LINE, "").trim() || text;
/**
 * A copilot's ask at its route, where its agent reads the error: its input with what it stated (`stated`, kept on the event's payload) in place
 * of its fields, or the 422 naming the missing one. No `question` means no card now, so nothing is asked of it; its `hands` stay for the card
 * Space may raise from it later (a re-asked mail). Effects are not asked of copilots.
 */
export function statedAsk<T extends NeedsYouStated>(source: NotificationSource, input: T, question: string | undefined, text: string): Omit<T, "about" | "why" | "hands"> & { stated?: NeedsYouStated } {
  const { about, why, hands, ...rest } = input;
  if (!question) return hands ? { ...rest, stated: { hands } } : rest;
  const stated = statedBrief({ about, why }, text);
  const lacks = entryRefusal(source, { question: withoutBriefLines(question) }, stated, COPILOT_FIELDS);
  if (lacks) throw Object.assign(new Error(`${lacks} Nothing asked.`), { statusCode: 422 });
  return { ...rest, stated: { ...stated, ...(hands ? { hands } : {}) } };
}
/** A copilot event's stated brief on the card raised from it: `about` on its ask, `why` in its payload, where buildBrief reads them, and `hands` where `declaredHands` does. */
export function withStated<T extends { payload?: Record<string, unknown> | undefined }>(card: T, event: { payload: Record<string, unknown> }): T {
  const stated = event.payload.stated as NeedsYouStated | undefined;
  const ask = card.payload?.ask as Record<string, unknown> | null | undefined;
  if (!stated || !ask) return card;
  return { ...card, payload: { ...card.payload, ...(typeof stated.why === "string" ? { why: stated.why } : {}), ...(stated.hands ? { hands: stated.hands } : {}), ask: { ...ask, ...(typeof stated.about === "string" ? { about: stated.about } : {}) } } };
}

const BRIEF_HOLD = "brief incomplete: ";
type GateCard = Pick<SpaceNotification, "source" | "kind" | "severity" | "title" | "body" | "payload">;
/**
 * Why a card is held for its brief ("brief incomplete: SUBJECT, WHY"), or null. Never a card that runs out (task 6): a one-time code, an
 * URGENT one, a deadline under the urgent limit; those arrive at once with what was filled mechanically.
 */
export function briefHoldReason(card: GateCard, now: number): string | null {
  const ask = needsYouAsk(card);
  if (ask.code || card.severity === "URGENT" || (ask.deadline && Date.parse(ask.deadline) - now < INBOX_DEADLINE_URGENT_MS)) return null;
  const gaps = needsYouBlockingGaps(card);
  return gaps.length ? `${BRIEF_HOLD}${gaps.join(", ")}` : null;
}
/** The fields a held card still lacks, read from its hold's reason; empty when it is not held for its brief. */
export function briefHoldGaps(card: { payload: Record<string, unknown> }): string[] {
  const reason = (card.payload.heldForNous as { reason?: unknown } | undefined)?.reason;
  return typeof reason === "string" && reason.startsWith(BRIEF_HOLD) ? reason.slice(BRIEF_HOLD.length).split(", ") : [];
}
/** What Nous reads at the end of the inbox line of a card held for its brief. */
export function briefHoldNote(card: { payload: Record<string, unknown> }): string {
  const gaps = briefHoldGaps(card);
  return gaps.length ? ` Its brief is incomplete (${gaps.join(", ")}): its writer did not say what it is about or why it needs the operator. If it goes to the operator, your item gives \`about\` and \`why\`; `
    + "left alone it reaches him at the end of its hold with that gap written on it." : "";
}
/** A refreshed card keeps its hold with the reason its new words earn: none once they say what it is about and why. */
export function refreshedHold(hold: unknown, card: GateCard, now: number): Record<string, unknown> {
  const { reason: _before, ...rest } = hold as Record<string, unknown>;
  const reason = briefHoldReason(card, now);
  return { ...rest, ...(reason ? { reason } : {}) };
}

type Completing = ReadonlyArray<{ about?: string | undefined; why?: string | undefined }>;
const completion = (items: Completing): NeedsYouStated => ({ about: items.find((item) => item.about)?.about, why: items.find((item) => item.why)?.why });
/** Why Nous may not show a card held for its brief yet: its note lacks what the card lacks. Null when the card is complete or the note completes it. */
export function heldBriefRefusal(card: Pick<SpaceNotification, "source" | "title" | "body" | "payload">, items: Completing): string | null {
  const gaps = briefHoldGaps(card);
  if (!gaps.length) return null;
  const lacks = entryRefusal(card.source, { question: needsYouAsk(card).question }, completion(items), { about: "`about`", why: "`why`", effects: "`effects`", lines: "" });
  return lacks ? `its agent did not say ${gaps.join(", ").replace(/SUBJECT(?:_IS_QUESTION)?/, "what it is about").replace("WHY", "why it needs the operator")}, so your item says it. ${lacks}` : null;
}
/** What the release adds to the card so its brief is rebuilt complete: Nous's about where its agent stated none (or repeated the question), its why where none was stated, its pick. */
export function heldBriefCompleted(card: Pick<SpaceNotification, "payload">, items: Completing, pick?: string): Record<string, unknown> {
  const { about, why } = completion(items);
  const ask = card.payload.ask as Record<string, unknown> | undefined;
  const subject = about && (!ask?.about || briefHoldGaps(card).includes("SUBJECT_IS_QUESTION")) ? about : undefined;
  // A card with no ask of its own takes the subject where a plan's wait gives it (`payload.what`).
  return { ...(why && !card.payload.why ? { why } : {}), ...(subject && !ask ? { what: subject } : {}),
    ...(pick || (subject && ask) ? { ask: { ...ask, ...(subject ? { about: subject } : {}), ...(pick ? { recommended: pick } : {}) } } : {}) };
}
