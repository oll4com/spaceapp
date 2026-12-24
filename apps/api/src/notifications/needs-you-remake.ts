import { isDeepStrictEqual } from "node:util";
import {
  NEEDS_YOU_CHECKED_HEADER, NEEDS_YOU_START_NOW, needsYouAsk, needsYouBriefGaps, needsYouHandoffOf, needsYouBriefSchema,
  type NeedsYouBrief, type SpaceNotification
} from "@space/contracts";
import type { PaneReport } from "@space/db";
import { mailReviewQuestion, reviewBody } from "../mail-copilot/notify.js";
import { withCheckedBlock } from "../nous/pane-notices.js";
import { spaceWaitBody } from "../nous/unanswered-waits.js";
import { askQuestion } from "../pane-reports.js";
import { browserHandoffQuestion, browserHandoffTitle, withHandoffAccount } from "./browser-handoff.js";
import { withBriefTitle } from "./needs-you-brief.js";

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 step 11): a waiting needs-you card written again as today's producers write it (stage 5), from what
 * the card and Space still hold. A shape this does not know stays as it is; nothing is closed or deleted. Notes: docs/agents/needs-you.md.
 */
export interface RemakeReaders {
  /** The card's brief made with today's builder (the service's `briefOf`). */
  brief(card: SpaceNotification): Promise<NeedsYouBrief>;
  /** One pane's reports, newest first. */
  reports?: ((owner: string, paneId: string) => Promise<Array<Pick<PaneReport, "at" | "status" | "summary" | "needs">>>) | undefined;
  now(): string;
}
/** What the store writes (`rewrite`): the new title and body, and the payload keys that changed (merged). */
export interface CardRemake { title: string; body: string; payload: Record<string, unknown> }

const HANDOFF_CODE = /^(?:CAPTCHA|LOGIN|MFA|OTHER):\s*/;
/** What a card still does not say after a rebuild: what it is about or why it needs the operator (the rebuild's `incomplete`). */
const OPEN_GAPS: readonly string[] = ["SUBJECT", "SUBJECT_IS_QUESTION", "WHY"];
export const briefMissing = (card: Pick<SpaceNotification, "source" | "title" | "body" | "payload">): string[] => needsYouBriefGaps(card).filter((gap) => OPEN_GAPS.includes(gap));

/** The body's own text and the lines of its "Checked first" block. */
function bodyParts(body: string): { text: string; checked: string[] } {
  const at = body.lastIndexOf(NEEDS_YOU_CHECKED_HEADER);
  return at < 0 ? { text: body, checked: [] } : { text: body.slice(0, at), checked: body.slice(at + NEEDS_YOU_CHECKED_HEADER.length).split("\n").map((line) => line.replace(/^•\s?/, "").trim()).filter(Boolean) };
}

/** The card as today's producers write it, or null when it already is (or its shape is unknown). Never throws for a lookup: a failed one keeps that part. */
export async function remakeNeedsYouCard(card: SpaceNotification, readers: RemakeReaders): Promise<CardRemake | null> {
  const owner = card.ownerUserId;
  const payload = card.payload;
  const stored = payload.ask && typeof payload.ask === "object" ? payload.ask as Record<string, unknown> : null;
  const before = needsYouAsk(card).question;
  const { text, checked } = bodyParts(card.body);
  let question = before;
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
  const handoff = stored && needsYouHandoffOf(before);
  if (handoff) {
    // Browser handoff (and the Job Copilot's): the phrase plus the agent's own words, which the body still holds; the account stays at its end.
    const site = handoff.site ?? (typeof payload.site === "string" ? payload.site : null);
    question = withHandoffAccount(browserHandoffQuestion(/^(?:CAPTCHA|LOGIN|MFA|OTHER):/.test(text) ? text : `${handoff.kind}: ${text}`, site), handoff.account);
  }
  const prior = needsYouBriefSchema.safeParse(payload.brief).data;
  if (stored && typeof payload.spaceRaisedWait === "string" && !text.startsWith("About: ") && before.length < 300 && prior?.origin.pane) {
    // Space-raised wait (unanswered-waits): what the pane works on, from the names its brief kept; the old body was the report and Space's line.
    const summary = text.split("\n\nIt asked at ")[0]!;
    body = spaceWaitBody({ paneName: prior.origin.agent, title: prior.origin.pane }, before, summary, payload.spaceRaisedWait);
  }
  const review = card.source === "MAIL_COPILOT" && card.kind === "REVIEW_REQUESTED" ? payload.review as { to?: unknown; cc?: unknown; bcc?: unknown; from?: unknown; inReplyTo?: unknown } | undefined : undefined;
  if (stored && Array.isArray(review?.to) && review.to.length && typeof review.from === "string") {
    // Operator 19/12: a mail review asks what Approve does, never the agent's change note (mail-copilot/notify.ts).
    question = mailReviewQuestion(review.to.map(String), review.from, Boolean(review.inReplyTo) || card.link.target?.startsWith("thread:") === true,
      Array.isArray(review.cc) ? review.cc.length : 0, Array.isArray(review.bcc) ? review.bcc.length : 0);
    body = reviewBody(card.body);
  }
  // Operator 19/12: a handoff kind code ("OTHER: …") leaked into a Nous card's title; it is Space's word, not the operator's.
  if (HANDOFF_CODE.test(card.title)) title = card.title.replace(HANDOFF_CODE, "");
  if (card.source === "NOUS" && HANDOFF_CODE.test(body)) body = body.replace(HANDOFF_CODE, "");
  if (card.source === "JOB_COPILOT" && card.kind === "HANDOFF_REQUESTED") title = browserHandoffTitle(text);
  const about = card.source === "ROOM_AGENT" && card.kind === "QUESTION" ? /^About: (.+)$/m.exec(text)?.[1] : undefined;
  if (about) title = about.slice(0, 200);

  const ask = stored && question !== before ? { ...stored, question } : stored;
  // The brief is made from the producer's title, as at raise; a generic one then gives way to the subject (withBriefTitle).
  const base = title ?? (typeof payload.raisedTitle === "string" ? payload.raisedTitle : card.title);
  // A subject the last brief only took from the body is no stated subject: kept, it would hide the SUBJECT_FROM_BODY flag.
  const kept = prior?.gaps.includes("SUBJECT_FROM_BODY") ? { ...prior, subject: "" } : prior && HANDOFF_CODE.test(prior.subject) ? { ...prior, subject: prior.subject.replace(HANDOFF_CODE, "") } : payload.brief;
  const brief = await readers.brief({ ...card, title: base, body, payload: { ...payload, brief: kept, ...(ask ? { ask } : {}) } });
  const carriedTitle = !title && card.source === "NOUS" && Array.isArray(payload.carried) && brief.subject ? brief.subject.slice(0, 200) : null;
  const titled = carriedTitle ? { title: carriedTitle, payload: {} as Record<string, unknown> } : withBriefTitle({ title: base, payload: { brief, ...(title === null ? { asker: payload.asker, raisedTitle: payload.raisedTitle } : {}) } as Record<string, unknown> });
  const words = titled.title !== card.title || body !== card.body || ask !== stored;
  if (!words && isDeepStrictEqual(brief, payload.brief)) return null;
  return { title: titled.title, body, payload: { brief, ...(ask !== stored ? { ask } : {}), ...(typeof titled.payload.raisedTitle === "string" ? { raisedTitle: titled.payload.raisedTitle } : {}),
    // The first remake keeps the card's original words for Show everything; a later one never overwrites them.
    ...(words && !payload.remade ? { remade: { at: readers.now(), title: card.title, question: before, body: card.body } } : {}) } };
}
