import {
  NEEDS_YOU_CHECKED_HEADER, needsYouAsk, needsYouBrief, needsYouMail, needsYouMailTranslation, needsYouTranslation, NOTIFICATION_SOURCE_LABELS, sameNeedsYouTopic,
  type ClipboardItem, type InboxEvent, type NeedsYouDossier, type NeedsYouDossierEntry, type NeedsYouDossierKey, type NeedsYouDossierSection, type NeedsYouMailTranslation,
  type NotificationListQuery, type SpaceNotification, type UiLanguage
} from "@space/contracts";
import type { PaneReport } from "@space/db";
import { planStep } from "./needs-you-brief.js";
import { needsYouClosedBy } from "./needs-you-history.js";

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 3): everything Space holds about a needs-you card, behind its "Show everything", read when
 * asked and never stored. Each section reads on its own: a missing or failed source leaves that section empty with the reason. Served only to
 * the card's owner and never logged (it can hold mail text and typed answers). Notes: docs/agents/needs-you.md.
 */
export interface DossierReaders {
  card(owner: string, id: string): Promise<SpaceNotification | null>;
  cards(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
  plan?: ((owner: string, planId: string) => Promise<Pick<ClipboardItem, "title" | "text" | "steps"> | null>) | undefined;
  mail?: ((owner: string, named: { reviewId: string | null; account: string | null; threadId: string | null }) => Promise<{ subject: string; text: string; at: string | null; from?: string } | null>) | null | undefined;
  /** The events of the Inbox Thread holding a record, in recorded order; null when none holds it. */
  thread?: ((owner: string, ref: string) => Promise<InboxEvent[] | null>) | undefined;
  /** One pane's reports, newest first. */
  reports?: ((owner: string, paneId: string) => Promise<Array<Pick<PaneReport, "at" | "status" | "summary" | "needs" | "next" | "body">>>) | undefined;
}

// Technical: a history section (THREAD, EARLIER, REPORTS_SINCE) comes 100 entries a page; the answer's `cursor` reads the next page.
export const DOSSIER_PAGE = 100;
// Technical: the owner's cards of the same source and kind are read 200 a page (the list's own page) until none is left.
// shortcut: each Show everything reads all the owner's cards of that source and kind to find the earlier ones, move the match into SQL when that read gets slow.
const LIST_PAGE = 200;
const COULD_NOT_READ = "This could not be read now. Open Show everything again later.";
const LINK = /https?:\/\/[^\s<>()"'`]+[^\s<>()"'`.,;:!?]/g;
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const strings = (value: unknown) => Array.isArray(value) ? value.map(text).filter(Boolean) : [];
const list = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n");

type Built = { entries: NeedsYouDossierEntry[]; empty: string };
async function section(key: NeedsYouDossierKey, build: () => Built | Promise<Built>): Promise<NeedsYouDossierSection> {
  try {
    const { entries, empty } = await build();
    const kept = entries.filter((entry) => entry.text.trim());
    return { key, entries: kept, ...(kept.length ? {} : { empty }) };
  } catch {
    return { key, entries: [], empty: COULD_NOT_READ };
  }
}

/** The card's dossier for its owner; null when the owner has no such card. `cursor` (from a previous answer) reads the history's next page. */
export async function needsYouDossier(readers: DossierReaders, owner: string, id: string, cursor: string | null): Promise<NeedsYouDossier | null> {
  const card = await readers.card(owner, id);
  if (!card) return null;
  const offset = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const ask = needsYouAsk(card);
  const brief = needsYouBrief(card);
  const payload = card.payload;
  const asked = typeof payload.alertAt === "string" ? payload.alertAt : card.createdAt;
  // The kept translations are in the language they were made for: the owner's when they were made.
  const language = (payload.translated as { language?: UiLanguage } | undefined)?.language;
  const translation = language ? needsYouTranslation(card, language) : null;
  let more = false;
  const page = (entries: NeedsYouDossierEntry[]) => { more ||= entries.length > offset + DOSSIER_PAGE; return entries.slice(offset, offset + DOSSIER_PAGE); };
  // One read of the pane's reports for both sections that use it.
  const reports = card.paneId && readers.reports ? readers.reports(owner, card.paneId) : null;
  reports?.catch(() => undefined);

  const history = await Promise.all([
    section("THREAD", async () => {
      if (!readers.thread) return { entries: [], empty: "The Inbox cannot be read here." };
      const events = await readers.thread(owner, card.id);
      return { entries: page((events ?? []).map((event) => ({ at: event.at, text: [event.title ? `**${event.title}**` : "", event.body].filter(Boolean).join("\n\n") }))),
        empty: events ? "The Inbox Thread of this card holds nothing more." : "No Inbox Thread holds this card." };
    }),
    section("EARLIER", async () => {
      const earlier: SpaceNotification[] = [];
      for (let before = card.createdAt; ;) {
        const found = await readers.cards(owner, { status: "ALL", source: card.source, kind: card.kind, limit: LIST_PAGE, before });
        earlier.push(...found.filter((other) => other.id !== card.id && ((card.dedupeKey !== null && (other.dedupeKey === card.dedupeKey || (Array.isArray(other.payload.mergedKeys) && other.payload.mergedKeys.includes(card.dedupeKey))))
          || (Boolean(card.link.target) && other.link.target === card.link.target) || sameNeedsYouTopic(card, other)
          || (Boolean(brief.subject) && needsYouBrief(other).subject === brief.subject))));
        if (found.length < LIST_PAGE) break;
        before = found.at(-1)!.createdAt;
      }
      return { entries: page(earlier.map((other) => {
        const answer = other.payload.answer as { text?: unknown; at?: unknown } | undefined;
        const reason = text(other.payload.resolvedReason);
        const waiting = other.status === "OPEN" || other.status === "READ";
        return { at: other.createdAt, label: text(answer?.text) ? "Answered" : waiting ? "Still waiting" : "Closed without an answer",
          text: [`**${needsYouAsk(other).question}**`, text(answer?.text) ? `«${text(answer!.text)}»` : "", waiting || text(answer?.text) ? reason : `Closed by ${needsYouClosedBy(other)}${reason ? `: ${reason}` : ""}`].filter(Boolean).join("\n\n") };
      })), empty: "No earlier card asked about this." };
    }),
    section("REPORTS_SINCE", async () => {
      if (!reports) return { entries: [], empty: card.paneId ? "Pane reports cannot be read here." : "This card is on no pane." };
      const since = (await reports).filter((report) => report.at > asked).reverse();
      return { entries: page(since.map((report) => ({ at: report.at, label: report.status, text: [report.summary, report.needs, report.next, report.body].map(text).filter(Boolean).join("\n\n") }))),
        empty: "The pane reported nothing since it asked." };
    })
  ]);
  if (offset) return { id: card.id, sections: history, cursor: more ? String(offset + DOSSIER_PAGE) : null };

  const items = (Array.isArray(payload.items) ? payload.items : []) as Array<Record<string, unknown> | null>;
  const answer = payload.answer as { text?: unknown; at?: unknown } | undefined;
  const own = strings((payload.ask as { options?: unknown } | undefined)?.options);
  const effect = (option: string) => brief.effects?.[own.indexOf(option)] ?? "";
  const options = ask.options ?? [];
  const shown = new Set(["ask", "brief", "translated", "mailTranslated", "checked", "recall", "what", "why", "items", "answer", "resolvedReason", "remade"]);
  // Step 11: the words the card had before a rebuild remade it (kept by the first rebuild).
  const remade = payload.remade as { at?: unknown; title?: unknown; question?: unknown; body?: unknown } | undefined;
  const rest = Object.fromEntries(Object.entries(payload).filter(([key]) => !shown.has(key)));
  const planId = [payload.planId, card.dedupeKey?.startsWith("nous:plan:") ? card.dedupeKey.slice("nous:plan:".length) : null, ...items.map((item) => item?.ref)]
    .find((ref): ref is string => typeof ref === "string" && ref.startsWith("clipboard:"));
  const split = card.body.lastIndexOf(NEEDS_YOU_CHECKED_HEADER);
  const named = needsYouMail(card);

  const sections = await Promise.all([
    section("CARD", () => ({ empty: "", entries: [
      { label: "Question", text: ask.question, ...(translation ? { translated: translation.question } : {}) },
      { label: "Subject", text: brief.subject, ...(translation?.subject ? { translated: translation.subject } : {}) },
      { label: "Why you", text: brief.why, ...(translation?.why ? { translated: translation.why } : {}) },
      { label: "Source", text: NOTIFICATION_SOURCE_LABELS[card.source] }, { label: "Room", text: brief.origin.room ?? "" }, { label: "Pane", text: brief.origin.pane ?? "" },
      { label: "Agent", text: brief.origin.agent ?? "" }, { label: "Triggered by", text: list(brief.origin.triggers.map((trigger) => `${trigger.label} (${trigger.ref})`)) },
      { label: "Answers", text: options.map((option, index) => `${index + 1}. ${option}${effect(option) ? `: ${effect(option)}` : ""}`).join("\n"),
        ...(translation ? { translated: options.map((option, index) => `${index + 1}. ${translation.options[index] ?? option}${effect(option) ? `: ${effect(option)}` : ""}`).join("\n") } : {}) },
      { label: "Title", text: card.title, ...(translation ? { translated: translation.title } : {}) },
      { label: "Text", text: split < 0 ? card.body : card.body.slice(0, split), ...(translation ? { translated: translation.body.split(NEEDS_YOU_CHECKED_HEADER)[0]! } : {}) },
      { label: "Items", text: list(items.flatMap((item) => item ? [[item.text, item.about, item.ref, item.since].map(text).filter(Boolean).join(" · ")] : [])) },
      { at: asked, label: "Status", text: card.status },
      { ...(text(answer?.at) ? { at: text(answer!.at) } : {}), label: "Answer", text: text(answer?.text) },
      { ...(card.resolvedAt ?? card.ackedAt ? { at: (card.resolvedAt ?? card.ackedAt)! } : {}), label: "Why it closed", text: text(payload.resolvedReason) },
      { ...(text(remade?.at) ? { at: text(remade!.at) } : {}), label: "Before the rebuild", text: remade ? [`**${text(remade.question)}**`, text(remade.title), text(remade.body)].filter((line) => line && line !== "****").join("\n\n") : "" },
      { label: "Recorded with the card", text: Object.keys(rest).length ? `\`\`\`json\n${JSON.stringify(rest, null, 2)}\n\`\`\`` : "" }
    ] })),
    section("REPORT", async () => {
      if (!reports) return { entries: [], empty: card.paneId ? "Pane reports cannot be read here." : "This card is on no pane." };
      const report = (await reports).find((entry) => entry.status === "NEEDS_YOU" && entry.at <= asked);
      return { entries: report ? [{ at: report.at, label: "Summary", text: report.summary }, { label: "Needs", text: text(report.needs) }, { label: "Report", text: text(report.body) }] : [],
        empty: "The pane kept no report of this question (reports are kept 14 days)." };
    }),
    section("CHECKED", () => {
      const checked = strings(payload.checked);
      const lines = checked.length ? checked : split < 0 ? [] : card.body.slice(split + NEEDS_YOU_CHECKED_HEADER.length).split("\n").map((line) => line.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
      return { entries: [{ text: list(lines) }], empty: "Nothing was checked before asking." };
    }),
    section("RECALL", () => ({ entries: [{ text: list(strings(payload.recall)) }], empty: "Nothing was recalled from memory for this card." })),
    section("WHAT_WHY", () => ({ entries: [{ label: "What", text: text(payload.what) }, { label: "Why", text: text(payload.why) }], empty: "The card states no what or why of its own." })),
    section("PLAN", async () => {
      if (!planId) return { entries: [], empty: "This card names no plan." };
      const plan = readers.plan ? await readers.plan(owner, planId) : null;
      if (!plan) return { entries: [], empty: readers.plan ? "The plan could not be found: it may have been deleted." : "Plans cannot be read here." };
      const steps = plan.steps ?? [];
      return { empty: "", entries: [{ label: "Plan", text: `${plan.title ?? plan.text.split("\n")[0]} (${planId})` }, { label: "Active step", text: planStep(plan, payload.step) },
        { label: "Steps", text: steps.map((step) => `${step.order}. ${step.title}${step.status === "CANCELLED" ? " (cancelled)" : step.completedAt || step.status === "COMPLETED" ? " ✓" : ""}`).join("\n") }] };
    }),
    section("MAIL", async () => {
      if (!named) return { entries: [], empty: "This card names no mail." };
      const live = readers.mail ? await readers.mail(owner, named).catch(() => null) : null;
      const kept = (payload.mailTranslated as Partial<NeedsYouMailTranslation> | undefined)?.original;
      const mail = live ?? (kept ? { ...kept, from: undefined } : null);
      if (!mail) return { entries: [], empty: "The mail could not be read now, and no copy was kept with the card." };
      const words = language ? needsYouMailTranslation(card, language, mail) : null;
      const head = (subject: string) => `**${subject}**${mail.from ? ` · ${mail.from}` : ""}`;
      return { empty: "", entries: [{ ...(mail.at ? { at: mail.at } : {}), label: live ? "Mail" : "Mail (the copy kept with the card)", text: `${head(mail.subject)}\n\n${mail.text}`,
        ...(words ? { translated: `${head(words.subject)}\n\n${words.text}` } : {}) }] };
    })
  ]);
  const all = [...sections, ...history];
  const links = [...new Set(all.flatMap((entry) => entry.entries.flatMap((one) => `${one.text}\n${one.translated ?? ""}`.match(LINK) ?? [])))];
  const order = (key: NeedsYouDossierKey) => ["CARD", "REPORT", "CHECKED", "RECALL", "WHAT_WHY", "PLAN", "MAIL", "THREAD", "EARLIER", "REPORTS_SINCE"].indexOf(key);
  return { id: card.id, sections: [...all.sort((left, right) => order(left.key) - order(right.key)),
    { key: "LINKS", entries: links.length ? [{ text: list(links) }] : [], ...(links.length ? {} : { empty: "No links in what this card holds." }) }],
    cursor: more ? String(offset + DOSSIER_PAGE) : null };
}
