import {
  NEEDS_YOU_BRIEF_LINE_MAX, NEEDS_YOU_BRIEF_NAME_MAX, NEEDS_YOU_CHECKED_HEADER, needsYouAsk, needsYouBrief, needsYouBriefGaps, needsYouBriefSchema, needsYouHandoffPhrase,
  needsYouBrowserPage, needsYouMail, type ClipboardItem, type NeedsYouBrief, type NeedsYouTrigger, type NotificationRaiseInput, type SpaceNotification
} from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { declaredHands, declaresNoHands, HANDS_LABEL, handsForYou } from "../nous/operator-hands.js";

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 2): a card's `payload.brief`, filled from what the server already knows at the one place
 * every card passes (`raise`). It never throws and never refuses a card: what it cannot read is a gap. Notes: docs/agents/needs-you.md.
 */
export type BriefCard = Pick<NotificationRaiseInput, "ownerUserId" | "roomId" | "paneId" | "source" | "kind" | "title" | "body" | "dedupeKey" | "payload">
  & { link?: { target?: string | null | undefined; paneId?: string | null | undefined } | null | undefined };

/** What a brief reads beyond the card itself. Each is optional and may fail or be slow: its answer is then a LOOKUP_ gap. */
export interface BriefLookups {
  room?(roomId: string): Promise<{ name: string } | null>;
  pane?(paneId: string): Promise<{ title: string; paneName?: string | null | undefined } | null>;
  plan?(owner: string, planId: string): Promise<Pick<ClipboardItem, "title" | "text" | "steps"> | null>;
  mail?(owner: string, named: { reviewId: string | null; account: string | null; threadId: string | null }): Promise<{ subject: string; at: string | null; from?: string | undefined } | null>;
  /** The address a browser pane's tab shows. */
  tabUrl?(paneId: string, pageId: string): Promise<string | null>;
  /** The operator's message (nous_msg) a card names as its order. */
  request?(owner: string, id: string): Promise<string | null>;
  lastReport?(owner: string, paneId: string): Promise<{ summary: string } | null>;
  /** Another card this one carries or answers. */
  card?(owner: string, id: string): Promise<Pick<SpaceNotification, "source" | "title" | "body" | "payload"> | null>;
  /** Nous's hands kinds (hands-only.ts), injected: the notification service must not import Nous's guards. */
  handsKind?(text: string): string | null;
}

// shortcut: a read slower than this is a gap until the card's next raise or a needs-you-rebuild; fill it in the background if mail subjects go missing.
export const BRIEF_LOOKUP_MS = 2_000;

const clip = (value: unknown, max = NEEDS_YOU_BRIEF_LINE_MAX): string => {
  const line = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  // Cut between words (audit 12/12: 34 titles cut inside a word).
  return line.length > max ? `${line.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : line;
};
export const firstSentence = (text: string) => text.split(NEEDS_YOU_CHECKED_HEADER)[0]!.split(/(?<=[.!?;·])\s|\n/).map((part) => part.replace(/^[•\-*\d.)\s]+/, "").trim()).find(Boolean) ?? "";
const same = (left: string, right: string) => left.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() === right.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const hostOf = (url: string | null | undefined) => url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "";
/** The plan's open step as "N/M "title"", the same in every language: the one the pane's report named (`payload.step`), else its only blocked one, else the one in progress; never a guess (22/12: a card about the Shopflix reviews gave an unrelated first open step). */
export function planStep(plan: Pick<ClipboardItem, "steps">, named: unknown): string {
  const steps = plan.steps ?? [];
  const blocked = steps.filter((step) => step.status === "BLOCKED");
  const step = steps.find((entry) => entry.order === named) ?? (blocked.length === 1 ? blocked[0] : undefined) ?? steps.find((entry) => entry.status === "IN_PROGRESS");
  return step ? `${step.order}/${steps.length} "${step.title}"` : "";
}

export async function buildBrief(card: BriefCard, lookups: BriefLookups = {}): Promise<NeedsYouBrief> {
  const gaps: string[] = [];
  const readable = { source: card.source, title: card.title, body: card.body, payload: card.payload };
  try {
    /** One read: null and its gap when the reader is missing, fails, finds nothing or is slower than BRIEF_LOOKUP_MS. */
    const read = async <T>(gap: string, reader: (() => Promise<T | null>) | null | undefined | false): Promise<T | null> => {
      let timer: NodeJS.Timeout | undefined;
      const found = reader ? await Promise.race([Promise.resolve().then(reader).catch(() => null), new Promise<null>((resolve) => { timer = setTimeout(resolve, BRIEF_LOOKUP_MS, null); })]) : null;
      clearTimeout(timer);
      if (found === null && gap && !gaps.includes(gap)) gaps.push(gap);
      return found;
    };
    const payload = card.payload;
    const owner = card.ownerUserId;
    // A carried or released card arrives with the brief it had: its names outlive the pane, and it fills what cannot be read any more.
    const prior = needsYouBriefSchema.safeParse(payload.brief).data;
    const question = needsYouAsk(readable).question;
    const items = (Array.isArray(payload.items) ? payload.items : []) as Array<{ about?: unknown; ref?: unknown } | null | undefined>;
    const refs = items.map((item) => item?.ref).filter((ref): ref is string => typeof ref === "string");
    const paneId = card.paneId ?? card.link?.paneId ?? null;
    const named = needsYouMail({ body: card.body, payload, link: card.link ?? null });
    const planId = [payload.planId, card.dedupeKey?.startsWith("nous:plan:") ? card.dedupeKey.slice("nous:plan:".length) : null, ...refs]
      .find((id): id is string => typeof id === "string" && id.startsWith("clipboard:"));
    const page = needsYouBrowserPage(readable);
    const target = page?.target ?? card.link?.target ?? "";
    const pagePane = page?.paneId ?? paneId;
    const requestIds = [...new Set(`${Array.isArray(payload.checked) ? payload.checked.join("\n") : ""}\n${card.body}`.match(/\bnous_msg:[A-Za-z0-9_-]{6,80}/g) ?? [])];
    const carried = (Array.isArray(payload.carried) ? payload.carried : []) as Array<{ id?: unknown } | null | undefined>;
    const cardIds = [...new Set([...carried.map((entry) => entry?.id), ...refs].filter((id): id is string => typeof id === "string" && id.startsWith("notification:")))];
    // Read together: a card waits for the slowest one read, not for their sum.
    const [room, pane, mail, plan, tab, report, requests, cards] = await Promise.all([
      card.roomId ? read("LOOKUP_ROOM", lookups.room && (() => lookups.room!(card.roomId!))) : null,
      paneId ? read("LOOKUP_PANE", lookups.pane && (() => lookups.pane!(paneId))) : null,
      named ? read("LOOKUP_MAIL", lookups.mail && (() => lookups.mail!(owner, named))) : null,
      planId ? read("LOOKUP_PLAN", lookups.plan && (() => lookups.plan!(owner, planId))) : null,
      target.startsWith("tab:") && pagePane ? read("LOOKUP_PAGE", lookups.tabUrl && (() => lookups.tabUrl!(pagePane, target.slice(4)))) : null,
      // No gap: the card names no report, and most panes have none. A copilot's card is about its own item, never its CLI's last report
      // (stable 17/12: 14 Mail Copilot rule cards were titled with Cody's unrelated progress line "Διόρθωση προς Nous…").
      card.paneId && lookups.lastReport && (card.source === "AGENT" || card.source === "NOUS") ? read("", () => lookups.lastReport!(owner, card.paneId!)) : null,
      Promise.all(requestIds.map((id) => read("LOOKUP_REQUEST", lookups.request && (() => lookups.request!(owner, id))))),
      Promise.all(cardIds.map((id) => read("LOOKUP_CARD", lookups.card && (() => lookups.card!(owner, id)))))
    ]);

    const triggers: NeedsYouTrigger[] = [];
    const add = (kind: NeedsYouTrigger["kind"], label: string, ref: string) => { if (clip(label)) triggers.push({ kind, label: clip(label), ref }); };
    const mailSubject = mail?.subject.trim() ? `"${mail.subject.trim()}"${mail.from?.trim() ? ` from ${mail.from.trim()}` : ""}` : "";
    if (named) add("MAIL", mailSubject ? `${mailSubject}${mail?.at ? `, ${mail.at.slice(0, 10)}` : ""}` : "A mail thread", named.target);
    const planTitle = plan ? clip(plan.title ?? plan.text.split("\n")[0], NEEDS_YOU_BRIEF_NAME_MAX) : "";
    const step = plan ? planStep(plan, payload.step) : "";
    const planLine = planTitle ? `${planTitle}${step ? `: ${step}` : ""}` : "";
    if (planId) add("PLAN", planLine || "A plan", planId);
    const site = clip(payload.site, NEEDS_YOU_BRIEF_NAME_MAX) || hostOf(target.startsWith("url:") ? target.slice(4) : tab);
    // The account a sign-in card names in its question (browserHandoffFocus, operator 7/12: ten accounts, which one).
    const account = /\(([^()\s]+@[^()\s]+)\)\s*$/.exec(question)?.[1];
    if (site) add("PAGE", account ? `${site} (${account})` : site, target || site);
    requestIds.forEach((id, index) => add("REQUEST", (requests[index] ?? "").split("\n").map((line) => line.trim()).find(Boolean) ?? "", id));
    cardIds.forEach((id, index) => {
      const origin = cards[index] ? needsYouBrief(cards[index]).origin : carried.some((entry) => entry?.id === id) ? prior?.origin : undefined;
      const asker = origin?.agent ?? origin?.pane;
      add("TASK", asker ? `Asked by ${asker}` : cards[index] ? `Card "${cards[index].title}"` : "", id);
    });
    for (const kept of prior?.origin.triggers ?? []) if (!triggers.some((trigger) => trigger.kind === kept.kind && trigger.ref === kept.ref)) triggers.push(kept);

    const text = [card.title, card.body.split(NEEDS_YOU_CHECKED_HEADER)[0]!, question].join("\n");
    const declared = declaredHands(payload)[0];
    const hands = declared ? HANDS_LABEL[declared] : lookups.handsKind && !declaresNoHands(payload) ? (() => { try { return lookups.handsKind!(text); } catch { return null; } })() : null;
    const review = payload.review as { text?: unknown } | undefined;
    // In order (stage 2 task 6); a candidate that only repeats the question is no subject.
    const pick = (values: unknown[]) => values.map((value) => clip(value)).find((value) => value && !same(value, question)) ?? "";
    let subject = pick([...items.map((item) => item?.about), (payload.ask as { about?: unknown } | undefined)?.about, payload.what, mailSubject, planLine,
      card.source === "BROWSER_HANDOFF" || /HANDOFF/.test(card.kind) ? firstSentence(card.body).replace(/^(?:CAPTCHA|LOGIN|MFA|OTHER):\s*/, "") : "",
      /^About: (.+)$/m.exec(card.body)?.[1], report?.summary, prior?.subject]);
    // Nothing stated it: the card's own first words stand in, flagged so that the builder still counts as not saying its subject.
    if (!subject && (subject = pick([typeof review?.text === "string" ? firstSentence(review.text) : "", firstSentence(card.body).replace(/^(?:CAPTCHA|LOGIN|MFA|OTHER):\s*/, "")]))) gaps.push("SUBJECT_FROM_BODY");
    // 12/12 (stage 6 review): a campaign review's producer (mail-campaigns/campaigns.ts) states no why; its rule is one (stable had 2 such cards without).
    const why = clip(payload.why) || (card.kind === "CAMPAIGN_REVIEW" ? "No mail of a campaign is sent before you have read it and approved it yourself in Mail Copilot → Campaigns." : "") || (hands ? clip(`Only you can do this: it needs ${handsForYou(hands)}.`) : "") || prior?.why || "";
    const own = (payload.ask as { options?: unknown } | undefined)?.options;
    const effects = Array.isArray(own) && prior?.effects?.length === own.length ? prior.effects : undefined;
    const name = (value: unknown) => clip(value, NEEDS_YOU_BRIEF_NAME_MAX) || undefined;
    const origin = { source: card.source, room: name(room?.name) ?? prior?.origin.room, pane: name(pane?.title) ?? prior?.origin.pane, agent: name(pane?.paneName) ?? prior?.origin.agent, triggers };
    // JSON drops the absent names; parsed so that what is stored is always a brief every reader accepts.
    const brief = needsYouBriefSchema.parse(JSON.parse(JSON.stringify({ subject, origin, why, ...(effects ? { effects } : {}), gaps })));
    return { ...brief, gaps: needsYouBriefGaps({ ...readable, payload: { ...payload, brief } }) };
  } catch {
    // Never a lost card: whatever went wrong, the card goes out with its source and its gaps.
    return { subject: "", origin: { source: card.source, triggers: [] }, why: "", gaps: ["SUBJECT", "WHY", "ORIGIN", "LOOKUP_FAILED"] };
  }
}

/**
 * Task 8: a title that only names who asks becomes the subject before it is stored; `raisedTitle` keeps the producer's for its own compares.
 * Its producer says so with `payload.asker`: the pane the inbox names («Question from Mail 1»), or null when the inbox keeps the subject.
 */
export function withBriefTitle<T extends { title: string; payload: Record<string, unknown> }>(card: T): T {
  const subject = needsYouBriefSchema.safeParse(card.payload.brief).data?.subject;
  const { asker, raisedTitle } = card.payload;
  // A card made again or carried brings its `raisedTitle`: another title on it is already its subject.
  const generic = raisedTitle === undefined ? asker !== undefined || card.title === needsYouHandoffPhrase("OTHER", null) : raisedTitle === card.title;
  return subject && generic ? { ...card, title: clip(subject, NEEDS_YOU_BRIEF_NAME_MAX), payload: { ...card.payload, raisedTitle: card.title } } : card;
}

/** The store's side of the lookups (Nous wiring adds the request, the report and the hands kinds). */
export const storeBriefLookups = (store: Pick<SpaceStore, "getRoom" | "getPane" | "getClipboardItem" | "getActivePaneBrowserSession">,
  rest: Pick<BriefLookups, "request" | "lastReport" | "handsKind">): BriefLookups => ({
  ...rest,
  room: async (roomId) => store.getRoom(roomId),
  pane: async (paneId) => store.getPane(paneId),
  plan: async (owner, planId) => store.getClipboardItem(owner, planId),
  tabUrl: async (paneId, pageId) => (await store.getActivePaneBrowserSession(paneId))?.pages?.find((entry) => entry.pageId === pageId)?.url ?? null
});
