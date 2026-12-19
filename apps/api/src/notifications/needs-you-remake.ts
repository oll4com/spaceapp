import { isDeepStrictEqual } from "node:util";
import {
  NEEDS_YOU_CHECKED_HEADER, NEEDS_YOU_FIXED_QUESTIONS, NEEDS_YOU_START_NOW, needsYouAsk, needsYouBriefGaps, needsYouMail, needsYouBriefSchema,
  type NeedsYouBrief, type NotificationListQuery, type SpaceNotification
} from "@space/contracts";
import type { PaneReport } from "@space/db";
import { ASK_KINDS, mailNeedsUserOptions, mailReviewQuestion, reaskQuestion, reaskWhy, reviewBody } from "../mail-copilot/notify.js";
import { withCheckedBlock } from "../nous/pane-notices.js";
import { spaceWaitBody } from "../nous/unanswered-waits.js";
import { askQuestion } from "../pane-reports.js";
import { browserHandoffQuestion, browserHandoffTitle, withHandoffAccount } from "./browser-handoff.js";
import { withBriefTitle } from "./needs-you-brief.js";
import { needsUserBody } from "./needs-user-split.js";

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 step 11): a waiting needs-you card written again as today's producers write it (stage 5), from what
 * the card and Space still hold. A shape this does not know stays as it is; nothing is closed or deleted. Notes: docs/agents/needs-you.md.
 */
export interface RemakeReaders {
  /** The card's brief made with today's builder (the service's `briefOf`). */
  brief(card: SpaceNotification): Promise<NeedsYouBrief>;
  cards(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
  /** One pane's reports, newest first. */
  reports?: ((owner: string, paneId: string) => Promise<Array<Pick<PaneReport, "at" | "status" | "summary" | "needs">>>) | undefined;
  mail?: ((owner: string, named: { reviewId: string | null; account: string | null; threadId: string | null }) => Promise<{ subject: string; at: string | null; from?: string } | null>) | null | undefined;
  now(): string;
}
/** What the store writes (`rewrite`): the new title and body, and the payload keys that changed (merged). */
export interface CardRemake { title: string; body: string; payload: Record<string, unknown> }

// The old shapes (before stage 5): a Mail re-ask's constant question, and the INFO twin that carried a copilot question's details.
const OLD_REASK = /\s*It still waits on you: what should happen with this mail\?$/;
const TWIN_TAIL = /\n\nWhat you need to do: [\s\S]* \(asked in its own card\)$/;
const HANDOFF_KINDS: Array<[RegExp, string]> = [[/^Sign in\b/, "LOGIN"], [/^Enter the sign-in code\b/, "MFA"], [/^Solve the check\b/, "CAPTCHA"], [/^(?:Take over the browser|The browser needs you)\b/, "OTHER"]];
const LIST_PAGE = 200;
const HANDOFF_CODE = /^(?:CAPTCHA|LOGIN|MFA|OTHER):\s*/;
/** What a card still does not say after a rebuild: what it is about or why it needs the operator (the rebuild's `incomplete`). */
const OPEN_GAPS: readonly string[] = ["SUBJECT", "SUBJECT_IS_QUESTION", "WHY"];
export const briefMissing = (card: Pick<SpaceNotification, "source" | "title" | "body" | "payload">): string[] => needsYouBriefGaps(card).filter((gap) => OPEN_GAPS.includes(gap));

/** The body's own text and the lines of its "Checked first" block. */
function bodyParts(body: string): { text: string; checked: string[] } {
  const at = body.lastIndexOf(NEEDS_YOU_CHECKED_HEADER);
  return at < 0 ? { text: body, checked: [] } : { text: body.slice(0, at), checked: body.slice(at + NEEDS_YOU_CHECKED_HEADER.length).split("\n").map((line) => line.replace(/^•\s?/, "").trim()).filter(Boolean) };
}

/** Every record of the query, newest first, until `found` matches one; the list's own page at a time. */
async function firstMatch(cards: RemakeReaders["cards"], owner: string, query: Omit<NotificationListQuery, "limit" | "before">, found: (card: SpaceNotification) => boolean, before?: string) {
  for (;;) {
    const page = await cards(owner, { ...query, limit: LIST_PAGE, ...(before ? { before } : {}) });
    const hit = page.find(found);
    if (hit || page.length < LIST_PAGE) return hit ?? null;
    before = page.at(-1)!.createdAt;
  }
}

/** The card as today's producers write it, or null when it already is (or its shape is unknown). Never throws for a lookup: a failed one keeps that part. */
export async function remakeNeedsYouCard(card: SpaceNotification, readers: RemakeReaders): Promise<CardRemake | null> {
  const owner = card.ownerUserId;
  const payload = card.payload;
  const stored = payload.ask && typeof payload.ask === "object" ? payload.ask as Record<string, unknown> : null;
  const before = needsYouAsk(card).question;
  const { text, checked } = bodyParts(card.body);
  let question = before;
  let options = Array.isArray(stored?.options) ? stored.options as string[] : undefined;
  let body = card.body;
  let title: string | null = null;

  if (stored && before === NEEDS_YOU_START_NOW) {
    // Agent page card (pane-reports): the ask itself, from the pane's report of it; its paragraph leaves the body once it is the question.
    const carried = Array.isArray(payload.carried) ? payload.carried[0] as { paneId?: unknown } | undefined : undefined;
    const paneId = card.paneId ?? (typeof carried?.paneId === "string" ? carried.paneId : null);
    const asked = typeof payload.alertAt === "string" ? payload.alertAt : card.createdAt;
    const reports = paneId && readers.reports ? await readers.reports(owner, paneId).catch(() => []) : [];
    const report = reports.find((entry) => entry.status === "NEEDS_YOU" && entry.at <= asked);
    if (report) {
      question = askQuestion(report.needs?.trim() || report.summary);
      body = withCheckedBlock(text.split("\n\n").filter((part) => part.trim() !== question).join("\n\n"), checked, 2_000);
    }
  }
  const handoff = HANDOFF_KINDS.find(([phrase]) => phrase.test(before));
  if (stored && handoff && NEEDS_YOU_FIXED_QUESTIONS.some((fixed) => fixed.test(before))) {
    // Browser handoff (and the Job Copilot's): the phrase plus the agent's own words, which the body still holds; the account stays at its end.
    const account = /\s\(([^()\s]+@[^()\s]+)\)$/.exec(before)?.[1];
    const phrase = account ? before.slice(0, -(account.length + 3)) : before;
    const site = / (?:to|on) (\S+)$/.exec(phrase)?.[1] ?? (typeof payload.site === "string" ? payload.site : null);
    question = withHandoffAccount(browserHandoffQuestion(/^(?:CAPTCHA|LOGIN|MFA|OTHER):/.test(text) ? text : `${handoff[1]}: ${text}`, site), account);
  }
  const eventId = typeof payload.eventId === "string" ? payload.eventId : null;
  if (stored && card.kind === "NEEDS_USER" && eventId && text.trim() === before.trim()) {
    // Copilot question (needs-user-split): its details were an INFO twin of the same event; they become the body, the twin stays.
    const thread = /^thread:([^:]+):(.+)$/.exec(card.link.target ?? "");
    const keys = [card.dedupeKey ? `${card.dedupeKey}:report` : null, thread ? `mail-copilot:report:${thread[1]}:${thread[2]}`.slice(0, 200) : null].filter((key): key is string => Boolean(key));
    let details: string | null = null;
    for (const dedupeKey of keys) {
      const twin = await firstMatch(readers.cards, owner, { status: "ALL", dedupeKey },
        (other) => other.source === card.source && other.kind === "REPORT" && other.payload.eventId === eventId && TWIN_TAIL.test(other.body)).catch(() => null);
      if (twin) { details = twin.body.replace(TWIN_TAIL, "").trim(); break; }
    }
    if (details !== null) {
      let message = details;
      if (payload.reasked === true && OLD_REASK.test(before)) {
        // Mail re-ask (mail-copilot/notify.ts): named by its sender and subject, and why it came back.
        const named = needsYouMail(card);
        const mail = named && readers.mail ? await readers.mail(owner, named).catch(() => null) : null;
        question = reaskQuestion({ message: details, payload: {} }, mail?.from, mail?.subject || before.replace(OLD_REASK, ""));
        options = mailNeedsUserOptions(question);
        if (mail?.at && thread) {
          const previous = (await Promise.all(ASK_KINDS.map((kind) => firstMatch(readers.cards, owner, { status: "ALL", source: "MAIL_COPILOT", kind },
            (other) => other.id !== card.id && other.link.target === card.link.target, card.createdAt).catch(() => null))))
            .filter((other): other is SpaceNotification => other !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          message = `${details}\n\n${reaskWhy(mail.at, previous)}`;
        }
      }
      body = needsUserBody(message, question, checked);
      if (card.title === before.slice(0, 200)) title = question.slice(0, 200);
    }
  }
  const prior = needsYouBriefSchema.safeParse(payload.brief).data;
  if (stored && typeof payload.spaceRaisedWait === "string" && !text.startsWith("About: ") && before.length < 300 && prior?.origin.pane) {
    // Space-raised wait (unanswered-waits): what the pane works on, from the names its brief kept; the old body was the report and Space's line.
    const summary = text.split("\n\nIt asked at ")[0]!;
    body = spaceWaitBody({ paneName: prior.origin.agent, title: prior.origin.pane }, before, summary, payload.spaceRaisedWait);
  }
  const review = card.source === "MAIL_COPILOT" && card.kind === "REVIEW_REQUESTED" ? payload.review as { to?: unknown; from?: unknown; inReplyTo?: unknown } | undefined : undefined;
  if (stored && Array.isArray(review?.to) && review.to.length && typeof review.from === "string") {
    // Operator 19/12: a mail review asks what Approve does, never the agent's change note (mail-copilot/notify.ts).
    question = mailReviewQuestion(review.to.map(String), review.from, Boolean(review.inReplyTo) || card.link.target?.startsWith("thread:") === true);
    body = reviewBody(card.body);
  }
  // Operator 19/12: a handoff kind code ("OTHER: …") leaked into a Nous card's title; it is Space's word, not the operator's.
  if (HANDOFF_CODE.test(card.title)) title = card.title.replace(HANDOFF_CODE, "");
  if (card.source === "NOUS" && HANDOFF_CODE.test(body)) body = body.replace(HANDOFF_CODE, "");
  if (card.source === "JOB_COPILOT" && card.kind === "HANDOFF_REQUESTED") title = browserHandoffTitle(text);
  const about = card.source === "ROOM_AGENT" && card.kind === "QUESTION" ? /^About: (.+)$/m.exec(text)?.[1] : undefined;
  if (about) title = about.slice(0, 200);

  const ask = stored && (question !== before || !isDeepStrictEqual(options, stored.options)) ? { ...stored, question, ...(options ? { options } : {}) } : stored;
  // The brief is made from the producer's title, as at raise; a generic one then gives way to the subject (withBriefTitle).
  const base = title ?? (typeof payload.raisedTitle === "string" ? payload.raisedTitle : card.title);
  // A subject the last brief only took from the body is no stated subject: kept, it would hide the SUBJECT_FROM_BODY flag.
  const kept = prior?.gaps.includes("SUBJECT_FROM_BODY") ? { ...prior, subject: "" } : prior && HANDOFF_CODE.test(prior.subject) ? { ...prior, subject: prior.subject.replace(HANDOFF_CODE, "") } : payload.brief;
  const brief = await readers.brief({ ...card, title: base, body, payload: { ...payload, brief: kept, ...(ask ? { ask } : {}) } });
  const carriedTitle = !title && card.source === "NOUS" && Array.isArray(payload.carried) && brief.subject ? brief.subject.slice(0, 200) : null;
  const titled = carriedTitle ? { title: carriedTitle, payload: {} as Record<string, unknown> } : withBriefTitle({ title: base, payload: { brief } as Record<string, unknown> });
  const words = titled.title !== card.title || body !== card.body || ask !== stored;
  if (!words && isDeepStrictEqual(brief, payload.brief)) return null;
  return { title: titled.title, body, payload: { brief, ...(ask !== stored ? { ask } : {}), ...(typeof titled.payload.raisedTitle === "string" ? { raisedTitle: titled.payload.raisedTitle } : {}),
    // The first remake keeps the card's original words for Show everything; a later one never overwrites them.
    ...(words && !payload.remade ? { remade: { at: readers.now(), title: card.title, question: before, body: card.body } } : {}) } };
}
