import { cutAtBoundary, heldForNous, NEEDS_YOU_GO_NOW, NEEDS_YOU_QUESTION_MAX, NEEDS_YOU_TITLE_MAX, NEEDS_YOU_KINDS, NEEDS_YOU_START_NOW, needsYou, needsYouBrief, planIsParked, type ClipboardItem, type NeedsYouBrowserPage, type NeedsYouField, type NotificationListQuery, type NotificationRaiseInput, type NousDecision, type PlanResumeCondition, type SpaceNotification } from "@space/contracts";
import type { NotificationMove, NousRepository } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import { agentNeedsYouKey } from "../pane-reports.js";
import { decidesOneItem } from "../notifications/folded-cards.js";
import { replayLostDecisions, type LostDecisionDeps } from "./carried-decisions.js";
import { allNotifications, CLOSED_PANE_NOTICE_PREFIX, NOUS_PANE_NOTICE_PREFIX, NOUS_PLAN_NOTICE_PREFIX } from "./pane-notices.js";

/**
 * Operator 13/11 (nous_msg:2e24947d «Γιατί δεν έρχεται Needs you για plan που με χρειάζεται???»): every open plan that waits on the operator
 * (waitsOn.kind OPERATOR, or a parked plan's open OPERATOR condition) has a Needs you item. A closed pane's open cards move to their plan's item
 * instead of vanishing (`carry`). Operator 13/11 14:41 BKK: a real card that asks for the plan is shown instead of Space's, never both.
 * Operator 13/11 23:56 BKK (nous_msg:4258ef8d, 4 plans waited on him with no card: asking Nous to raise one was not enough): when no real card
 * or decision asks for the plan, Space raises its own (`derived`) with the wait as its question and the answers its wait asks for (`PLAN_CARD_OPTIONS`),
 * and resolves it when the wait clears or a real card appears.
 * Operator 14/11 00:41 BKK (nous_msg:f8a4d2df, an answered plan item stayed in Needs you): every answer closes the card and records the wait it
 * answered (`answeredWait`); Space raises no card for that wait again until it is reopened or its words change.
 */
export const PLAN_NOTICE_PREFIX = NOUS_PLAN_NOTICE_PREFIX;
const NO_PAGE = "no browser pane can show ";
export const planNoticeKey = (planId: string) => `${PLAN_NOTICE_PREFIX}${planId}`;
// Stage 7 (12/12: one plan card raised again every 30 s for 134 minutes): Postgres jsonb stores a field as {type, label}, so compare values, not key order.
const fieldsKey = (fields: unknown) => JSON.stringify(Array.isArray(fields) ? fields.map((field: { label?: unknown; type?: unknown }) => [field.label, field.type]) : null);
/** A closed pane's asks with no plan to carry them: one room item per pane (Needs you lists it without an open pane, contracts `needsYou`). */
export const closedPaneNoticeKey = (paneId: string) => `${CLOSED_PANE_NOTICE_PREFIX}${paneId}`;

type Notifications = Partial<Pick<LostDecisionDeps["notifications"], "get" | "addPayload">> & {
  list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
  raise(input: NotificationRaiseInput, options?: { realert?: boolean }): Promise<SpaceNotification>;
  /** Moves a waiting card to another key, its id and time kept and no alert sent (notifications/service.ts); null when it cannot. */
  move?(card: SpaceNotification, change: NotificationMove): Promise<SpaceNotification | null>;
  resolve(owner: string, dedupeKey: string, reason?: string): Promise<number>;
};
export interface PlanNeedsYouDeps {
  /** The owner's plans that are not completed (parked ones included). */
  plans(owner: string): Promise<ClipboardItem[]>;
  /** The owner's open decisions Needs you shows (not the ones an allowance runs). */
  decisions(owner: string): Promise<NousDecision[]>;
  notifications: Notifications;
  /** The browser tab or pane that shows a page the plan's wait is about (needs-you-browser-page.ts `createPageFor`); null when none. */
  page?(owner: string, ask: { roomId: string; paneId: string; text: string; target?: string }): Promise<NeedsYouBrowserPage | null>;
  /** Applies an answer a merged carried card lost (carried-decisions.ts) in `carryOrphans`; none without. */
  lostDecisions?: Pick<LostDecisionDeps, "decide" | "rulePending">;
}

const live = (item: SpaceNotification) => item.status === "OPEN" || item.status === "READ";
// A closed plan still parked is not finished (score.ts): its operator conditions wait on them too.
export const planOpen = (plan: ClipboardItem) => planIsParked(plan) || (!plan.isCompleted && plan.executionStatus !== "COMPLETED");
/**
 * The answers of Space's own plan card: Done (hands work) or Approve / Decline (an approval); Done and Approve clear the plan's wait
 * (`unblockPlanWait`), each answer closes the card. Operator 30/11 (plan clipboard:_PGpeausc0_y): "Need help from an agent" and "Not now"
 * fitted no ask (12 of 24 answers were his own words); the card's text field takes help, × and "Close without answering" take later.
 */
export const PLAN_CARD_OPTIONS = ["Done"] as const;
export const PLAN_APPROVAL_OPTIONS = ["Approve", "Decline"] as const;
/** Every Space plan card but a code card offers it (lessons-1101-hands-card-recommend: his usual answer was "do it yourself"); Nous hands the work to an agent. */
export const PLAN_DO_IT_YOURSELF = "Do it yourself";
// shortcut: words, not meaning (a wait naming a review it is not asking for reads as an approval); Phase 2's structured `waitsOn.ask` replaces it.
const ASKS_APPROVAL = /\b(?:approv\w*|review\w*|sign-?off|go-ahead|yes on|(?:order|permission) to)\b|(?<!\p{L})(?:έγκρι|εγκρί|ενέκρ|εντολ[ήη]\s+(?:σου\s+|του\s+χειριστή\s+)?(?:να|για)|διαβάζει)/iu;
// Operator 7/12 (W50 card "Operator answers whether Nous may ask…; code only if yes" offered Done / Do it yourself): a yes/no question is answered Approve / Decline.
const ASKS_YES_NO = /\b(?:whether|if yes|yes\s*\/\s*no)\b|(?<!\p{L})(?:αν ναι|ναι\s*\/\s*όχι)(?!\p{L})/iu;
export const waitAsksApproval = (what: string): boolean => ASKS_APPROVAL.test(what) || ASKS_YES_NO.test(what);
/** What a plan waits on the operator for: its waitsOn, else a parked plan's open OPERATOR condition; null when nothing of theirs. */
/**
 * Stable 30/11 card b262e6ef: a plan parked until the operator asks for it again ("Operator re-asks for the ERP credit notes") is no ask; its
 * card offered Done on his own future message. shortcut: words, not meaning; let Nous mark the condition itself if another wording shows up.
 */
export const RESUME_ON_OPERATOR_ASK = /\b(?:re-?asks?|re-?requests?|asks?\s+(?:\w+\s+){0,4}again|brings?\s+it\s+up)\b|ξανα(?:ζητ|ρωτ)|(?:ζητ|ρωτ)\p{L}*\s+ξανά|επανέλθ/iu;
export const operatorWait = (plan: ClipboardItem): string | null => plan.waitsOn?.kind === "OPERATOR" ? plan.waitsOn.what
  : planIsParked(plan) ? plan.parked.conditions.find((condition) => condition.who === "OPERATOR" && condition.state === "OPEN" && !RESUME_ON_OPERATOR_ASK.test(condition.what))?.what ?? null : null;
/**
 * Operator 26/11 14:36 BKK («μου λες για 5 αποφάσεις και δεν βλέπω καμία απόφαση»): a wait that asks the operator for decisions, choices or
 * answers to questions cannot be answered on the plan's Done / Need help / Not now card. Each one is its own space_ask_operator decision, named
 * on the wait by id: then those decisions are the plan's Needs you items (`ties`) with their option buttons, and Space raises no card of its own.
 */
const ASKS_DECISIONS = /\b(?:decid\w*|decisions?|choos\w*|choices?|questions?)\b|(?<!\p{L})(?:απ[οό]φ[αά]σ|επιλογ|επιλέξ|επίλεξ|διάλεξ|διαλέξ|ερώτησ|ερωτήσ)/iu;
const DECISION_IDS = /nous_decision:[0-9a-f]{8,}/g;
export const waitDecisionIds = (what: string): string[] => what.match(DECISION_IDS) ?? [];
export const waitAsksUnlinkedDecisions = (what: string): boolean => ASKS_DECISIONS.test(what) && !waitDecisionIds(what).length;
export const NOUS_PLAN_DECISIONS_RULE = "This operator wait asks for decisions, choices or answers, and the plan's own card only offers Done or Approve / Decline, so the operator "
  + "could answer none of them (operator 26/11 14:36 BKK). Bring each one as its own space_ask_operator decision (one question each, with its options and refs.planId), "
  + "then name every decision's id (nous_decision:…) in this wait's text. Nothing changed.";
/**
 * Operator 29/11 (nous_msg:81dbd065, «Αρχικό βάρος, ύψος, ηλικία…» offered Done / Need help / Not now): a wait that asks the operator for
 * information (a question, or a short list of values) is answered by typing it (`answerKind` "text"), never with the action buttons.
 * shortcut: words, not meaning: an action wait phrased as a question or a comma list of 1-3 word items ("Sign, date and send it") reads as information too;
 * let Nous mark the wait itself if that shows up.
 */
const infoList = (what: string): string[] | null => {
  // The purpose after the list goes first: «Αρχικό βάρος, ύψος, ηλικία για προσαρμογή του πλάνου» → three values.
  const list = what.trim().replace(/\s+(?:for|to|so|για|ώστε|προκειμένου)\s.*$/isu, "");
  const parts = list.split(/\s*,\s*|\s+(?:and|και|&)\s+/u).filter(Boolean);
  return list.includes(",") && parts.length >= 2 && parts.every((part) => part.split(/\s+/).length <= 3) ? parts : null;
};
export const waitAsksForInfo = (what: string): boolean =>
  /\?/.test(what) || (/;/.test(what) && /\p{Script=Greek}/u.test(what)) || Boolean(infoList(what)); // «;» is the Greek question mark
/**
 * The boxes of a wait that asks 2+ things (operator 30/11 nous_msg:81dbd065): its questions, else its list of values; undefined for one.
 * shortcut: every box is "text" (words cannot tell a number); Nous's structured `waitsOn.ask.fields` sets the type.
 */
export const waitInfoFields = (what: string): NeedsYouField[] | undefined => {
  const greek = /\p{Script=Greek}/u.test(what);
  const questions = (what.match(greek ? /[^?;.!\n]+[?;]/gu : /[^?.!\n]+\?/gu) ?? []).map((question) => question.trim()).filter(Boolean);
  const labels = questions.length >= 2 ? questions : infoList(what);
  if (!labels || labels.length < 2) return undefined;
  return labels.map((label) => ({ label: clipLine(label.charAt(0).toUpperCase() + label.slice(1), 80), type: "text" as const }));
};
/**
 * Operator 30/11 00:06 (card 8a19976d «This plan waits on you: [mail3] SES account: …» with no link and no explanation): Space's plan card says
 * why (the open step), where (the plan's pane) and, for a wait about a site, which page (`page`); with any of them missing it raises nothing and
 * the Score's lever has Nous raise a real card. A typed answer (`waitAsksForInfo`) is answered on the card itself, so it needs no pane; nor does `waitsOn.ask`, but for a code.
 */
const clipLine = (text: string | null | undefined, max: number) => { const line = (text ?? "").replace(/\s+/g, " ").trim(); return line.length > max ? `${line.slice(0, max - 1)}…` : line; };
/**
 * Why the plan waits: the step the wait names («step 72», «βήμα 7»), else its only BLOCKED step, else the plan's own text. The step's title and
 * instructions, never its progress notes (30/11 b1e8cc16: the wait named step 72, the card showed step 5, the first BLOCKED, and its weekly stats).
 */
export function planWaitAbout(plan: ClipboardItem, what = ""): string | null {
  const steps = plan.steps ?? [];
  const named = /(?<!\p{L})(?:step|βήμα(?:τος)?)\s+(\d+)\b/iu.exec(what)?.[1];
  const blocked = steps.filter((entry) => entry.status === "BLOCKED");
  const step = (named ? steps.find((entry) => entry.order === Number(named)) : undefined) ?? (blocked.length === 1 ? blocked[0] : undefined);
  if (step) return clipLine(`Step ${step.order} "${step.title}"${step.instructions ? `: ${step.instructions}` : ""}`, 300);
  return clipLine(plan.text.replace(plan.title ?? plan.text.split("\n")[0] ?? "", ""), 300) || null;
}
/** The wait as one plain question: no `(reason: …)`, `(you mark it)` or leading `[tag]` (38 of 63 cards 16-30/11 carried them). */
export const planWaitQuestion = (what: string): string => what.replace(/\s*\(reason:[^)]*\)?\s*$/i, "").replace(/\s*\(you mark it\)/gi, "").replace(/^\s*\[[\w-]+\]\s*/, "").trim() || what;
/** The cards and decisions a wait names by id (full or the 8-hex short form after "card"/"κάρτα"/"decision"/"απόφαση"). */
// format: id-prefix
export const waitNamedIds = (what: string): string[] => [...new Set([...what.matchAll(/(?:notification|nous_decision):([0-9a-f]{8})[0-9a-f]*|(?<!\p{L})(?:card|κάρτα|decision|απόφαση)\s+([0-9a-f]{8})\b/giu)]
  .map((match) => (match[1] ?? match[2])!.toLowerCase()))];
// File names (model.md, weekly.json) are no sites.
// format: file-path
const FILE_NAME = /\.(?:md|json|[cm]?[jt]sx?|txt|csv|py|sh|log|pdf|png|jpe?g|html?|ya?ml|sql|toml)$/i;
/** The page a wait is about: an address the wait or its step names, else a host the wait names; null when none. */
export function planWaitPage(what: string, about: string | null): string | null {
  const url = /https?:\/\/[^\s"'<>()[\]]+/.exec(`${what}\n${about ?? ""}`)?.[0]?.replace(/[.,;:!?…]+$/, "");
  if (url) return url;
  const host = [...what.matchAll(/(?<![\w@./-])(?:[a-z0-9-]+\.)+[a-z]{2,24}(?![\w@/-])/gi)].map((match) => match[0]).find((entry) => !FILE_NAME.test(entry));
  return host ? `https://${host.toLowerCase()}/` : null;
}
export const titleOf = (plan: ClipboardItem) => cutAtBoundary(plan.title ?? plan.text.split("\n")[0] ?? plan.id, NEEDS_YOU_TITLE_MAX);
/** The plans a card names: its `planId`, and the plan ids its items came from. */
const plansOf = (card: SpaceNotification) => [card.payload.planId, ...(Array.isArray(card.payload.items) ? card.payload.items.map((item: { ref?: unknown }) => item?.ref) : [])]
  .filter((id): id is string => typeof id === "string" && id.startsWith("clipboard:"));
// The web's `asksPlan` (NousNeedsYou.tsx): the card names the plan, sits on its pane, or what the plan waits on names the card.
const ties = (plan: ClipboardItem, ask: { id: string; planIds: string[]; paneId: string | null }) => ask.planIds.includes(plan.id)
  || Boolean(plan.paneId && ask.paneId === plan.paneId) || Boolean(plan.waitsOn?.what.includes(ask.id))
  // A wait names a card or a decision by its short id too («Card e13f3e9c …» 16/11; 2026-11-27 REVIEW: «Απόφαση 61db5eaf …» got a second card beside its decision).
  // format: id-prefix
  || Boolean(/^(?:notification|nous_decision):/.test(ask.id) && plan.waitsOn?.what.includes(ask.id.split(":")[1]!.slice(0, 8)));
const askOf = (card: SpaceNotification) => ({ id: card.id, paneId: card.paneId,
  planIds: [...plansOf(card), ...(card.dedupeKey?.startsWith(PLAN_NOTICE_PREFIX) ? [card.dedupeKey.slice(PLAN_NOTICE_PREFIX.length)] : [])] });
/** The plan wait a card the operator acted on ended for them: the one recorded with the answer, else a derived card's own (not after Done); null when none. */
const actedWait = (card: SpaceNotification): unknown => card.status !== "ACKED" && !(card.status === "RESOLVED" && card.payload.answer) ? null
  : card.payload.answeredWait !== undefined ? card.payload.answeredWait
    : card.payload.derived && (card.payload.answer as { text?: unknown } | undefined)?.text !== "Done" ? card.payload.what : null;

export function createPlanNeedsYou(deps: PlanNeedsYouDeps) {
  const notifications = deps.notifications;
  // The plans whose card could not be raised at the last sync, with why (the Score's lever names them).
  const missing = new Map<string, Map<string, string>>();
  // The newest card on the plan's own key or its pane's keys was answered for this very wait.
  const answered = async (owner: string, plan: ClipboardItem, what: string) => {
    for (const key of [planNoticeKey(plan.id), ...(plan.paneId ? [`${NOUS_PANE_NOTICE_PREFIX}${plan.paneId}`, agentNeedsYouKey(plan.paneId)] : [])]) {
      const [latest] = await notifications.list(owner, { status: "ALL", dedupeKey: key, limit: 1 });
      if (latest && actedWait(latest) === what) return true;
    }
    return false;
  };
  return {
    /** Raises Space's card for each plan waiting on the operator that no real card asks for, and resolves the ones no longer needed. */
    async sync(owner: string, reopened: string[] = []): Promise<{ raised: number; resolved: number; missing: string[] }> {
      const plans = new Map((await deps.plans(owner)).filter(planOpen).map((plan) => [plan.id, plan]));
      const cards = await allNotifications(notifications.list, owner, { status: "NEEDS_YOU" });
      const own = cards.filter((card) => card.dedupeKey?.startsWith(PLAN_NOTICE_PREFIX));
      const asks = [...cards.filter((card) => !card.dedupeKey?.startsWith(PLAN_NOTICE_PREFIX)).map((card) => ({ id: card.id, planIds: plansOf(card), paneId: card.paneId })),
        ...(await deps.decisions(owner)).map((decision) => ({ id: decision.id, planIds: decision.refs.planId ? [decision.refs.planId] : [], paneId: decision.refs.paneId ?? null }))];
      // Operator 16/11 21:55 BKK: a card on the plan's pane that Nous holds still asks for the plan (NEEDS_YOU leaves held ones out): never two items.
      const held = (await allNotifications(notifications.list, owner, { status: "WAITING", payloadHas: "heldForNous" })).filter((card) => live(card) && needsYou(card) && heldForNous(card));
      const heldOnPane = new Set(held.filter((card) => card.paneId).map((card) => card.paneId!));
      const openIds = new Set([...cards.map((card) => card.id), ...asks.map((ask) => ask.id), ...held.map((card) => card.id)].map((id) => id.split(":").pop()!.slice(0, 8).toLowerCase()));
      const asked = (plan: ClipboardItem) => asks.some((ask) => ties(plan, ask)) || Boolean(plan.paneId && heldOnPane.has(plan.paneId));
      let raised = 0;
      let resolved = 0;
      const failed = new Map<string, string>();
      for (const card of own) {
        const plan = plans.get(card.dedupeKey!.slice(PLAN_NOTICE_PREFIX.length));
        // A carried card or Nous's own plan card stays until its plan closes; Space's own only while the plan waits and nothing else asks.
        // An answered one is from before 14/11, when only Done closed it.
        const reason = !plan ? "its plan is closed" : !card.payload.derived ? null : card.payload.answer ? "you answered it" : !operatorWait(plan) ? "the plan no longer waits on you"
          : asked(plan) ? "another card asks for the plan" : null;
        if (reason) resolved += await notifications.resolve(owner, card.dedupeKey!, reason);
      }
      // Inbox upgrade step 3 (plan clipboard:LkwKdOOh2mXK) + 2026-11-25 REVIEW: Nous's pane card, agent needs-you cards,
      // and carried closed-pane cards asked for a plan close with it once the plan is completed.
      for (const card of cards) {
        const planId = card.payload.planId;
        const planBound = card.dedupeKey && (card.dedupeKey.startsWith(NOUS_PANE_NOTICE_PREFIX)
          || card.dedupeKey.startsWith(CLOSED_PANE_NOTICE_PREFIX)
          || (card.source === "AGENT" && card.dedupeKey.startsWith("agent:needs-you:")));
        if (planBound && typeof planId === "string" && !plans.has(planId)) {
          resolved += await notifications.resolve(owner, card.dedupeKey!, "its plan is closed");
        }
      }
      for (const plan of plans.values()) {
        const what = operatorWait(plan);
        if (!what || asked(plan)) continue;
        const key = planNoticeKey(plan.id);
        const current = own.find((card) => card.dedupeKey === key);
        // Nous's structured ask (waitsOn.ask, 30/11) is shown as given; the word rules are for waits written before it and parked conditions.
        const structured = plan.waitsOn?.kind === "OPERATOR" ? plan.waitsOn.ask : undefined;
        const code = structured?.answer === "CODE";
        const typed = structured ? structured.answer === "TEXT" : waitAsksForInfo(what);
        const options = code ? null : typed ? [PLAN_DO_IT_YOURSELF]
          : [...(structured ? structured.answer === "APPROVE" || (structured.answer === "DONE" && ASKS_YES_NO.test(structured.question)) : waitAsksApproval(what)) ? PLAN_APPROVAL_OPTIONS : PLAN_CARD_OPTIONS, PLAN_DO_IT_YOURSELF];
        const question = structured?.question ?? planWaitQuestion(what);
        const fields = !typed ? undefined : structured ? structured.fields : waitInfoFields(planWaitQuestion(what));
        const currentAsk = current?.payload.ask as { options?: unknown; answerKind?: unknown; question?: unknown; fields?: unknown } | undefined;
        // Nous's or a carried card stays; Space's own is raised again only for a new wait, when its answers' shape changed (buttons ↔ typed) or it
        // predates its why (30/11).
        if (current && (!current.payload.derived || (current.payload.what === what && currentAsk?.question === question && typeof current.payload.why === "string"
          && JSON.stringify(currentAsk?.options ?? null) === JSON.stringify(options) && fieldsKey(currentAsk?.fields) === fieldsKey(fields) && (typed ? currentAsk?.answerKind === "text" : true)))) continue;
        // shortcut: only the plan's own key and its pane's keys are read, so an answer on a card tied by planId from another pane is not seen; read
        // the tied cards too if such an item comes back. A reopened wait (`reopened`, from the plan's update) is asked again.
        if (!reopened.includes(plan.id) && await answered(owner, plan, what)) continue;
        const about = planWaitAbout(plan, structured?.step ? `step ${structured.step}` : what);
        // 30/11 b1e8cc16: the wait named card c154350b, closed the day before; Space's twin asked for a card he could no longer see.
        const named = waitNamedIds(what);
        const stale = named.length && !named.some((id) => openIds.has(id)) ? named : null;
        const url = stale ? null : structured?.url ?? planWaitPage(what, about);
        const page = url && plan.roomId && plan.paneId ? await deps.page?.(owner, { roomId: plan.roomId, paneId: plan.paneId, text: `${what}\n${about ?? ""}`, target: `url:${url}` }).catch(() => null) ?? null : null;
        // Operator 22/12 (nous_decision:7e4616e0): a structured ask needs no pane; its page is then a link in the text. A code still needs one.
        const vague = stale ? `the wait names ${stale.join(", ")}, which is no longer open` : !about ? "no open step or plan text says why it waits on you" : !plan.paneId && !typed && !structured ? "the plan has no pane to act in"
          : url && !page && (plan.paneId || !structured) ? `${NO_PAGE}${url}` : code && !plan.paneId ? "a code has no pane to go to" : null;
        if (vague) {
          failed.set(plan.id, vague);
          if (current) resolved += await notifications.resolve(owner, key, stale ? "the card or decision it names is closed" : `Space's card would not say ${vague.startsWith(NO_PAGE) ? "which page" : "why or where"}`);
          continue;
        }
        const steps = structured?.steps?.length ? structured.steps.map((step, index) => `${index + 1}. ${step}`).join("\n") : null;
        const body = [question, !plan.paneId && url ? `Page: ${url}` : null, steps, `Why: ${about}`, plan.paneId ? `Where: ${plan.paneTitle ?? plan.paneId}${url ? `, page ${url}` : ""}` : null].filter(Boolean).join("\n\n");
        try {
          await notifications.raise({
            ownerUserId: owner, roomId: plan.roomId, paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION", title: titleOf(plan),
            body: body.length > 2000 ? `${body.slice(0, 1999)}…` : body, link: plan.roomId ? { roomId: plan.roomId, ...(plan.paneId ? { paneId: plan.paneId } : {}) } : {}, dedupeKey: key, telegram: null,
            // No recommendation (raise adds none to a derived card): only the operator says the wait is done or approved.
            payload: { planId: plan.id, derived: true, what, why: about, ...(page ? { browserPage: page } : {}), ...(code ? { codePane: plan.paneId } : {}),
              ask: { question: cutAtBoundary(question, NEEDS_YOU_QUESTION_MAX), ...(code ? { code: true } : {}), ...(options ? { options } : {}),
                ...(typed ? { answerKind: "text" } : {}), ...(fields ? { fields } : {}), answer: { kind: "NOUS" } } }
          }, { realert: Boolean(current) });
          raised += 1;
        } catch {
          failed.set(plan.id, "Space's raise failed");
        }
      }
      missing.set(owner, failed);
      return { raised, resolved, missing: [...failed.keys()] };
    },

    /** What the plan a card asks for waits on the operator for (the first open plan it ties to that waits); null when none. */
    async waitOf(owner: string, card: SpaceNotification): Promise<string | null> {
      const ask = askOf(card);
      for (const plan of (await deps.plans(owner)).filter(planOpen)) {
        const what = operatorWait(plan);
        if (what && ties(plan, ask)) return what;
      }
      return null;
    },

    /** Why the last sync raised no card for a plan waiting on the operator (vague or failed); null when it did. */
    missing: (owner: string, planId: string) => missing.get(owner)?.get(planId) ?? null,

    /**
     * A closing pane's open needs-you cards (its agent's, Nous's, its browser handoff's) move to their plan's item, so its ask stays: the plan the
     * card names, else an open plan its items name, else the open plan running in that pane; with no plan, to a room item (`closedPaneNoticeKey`,
     * operator 15/11 nous_msg:9f70dbbe: a forced close never takes an ask out of Needs you). Call before the pane's cards are resolved.
     */
    async carry(owner: string, paneId: string, orphaned?: SpaceNotification[]): Promise<number> {
      const cards: SpaceNotification[] = [];
      // `orphaned` (carryOrphans): the deleted pane's cards, found by their link; none is left for the caller to close.
      const ownKeys = orphaned ? [] : [agentNeedsYouKey(paneId), `${NOUS_PANE_NOTICE_PREFIX}${paneId}`, `browser-handoff:${paneId}`, `job-apply:handoff:${paneId}`];
      for (const key of ownKeys) {
        cards.push(...(await allNotifications(notifications.list, owner, { status: "WAITING", dedupeKey: key })).filter(live));
      }
      // Operator 16/11 21:55 BKK: every other unanswered needs-you card of the pane (a copilot's question, a review) moves too, opened (READ) or not;
      // one Nous still holds stays with Nous. They close once moved (below), so a second PANE_CLOSED finds none.
      // shortcut: a moved card with no dedupeKey stays open beside its copy (counted twice, never lost); resolve by id if one shows up.
      const waiting = (orphaned ?? await allNotifications(notifications.list, owner, { status: "WAITING", paneId }))
        .filter((card) => live(card) && (Boolean(orphaned) || needsYou(card)) && !heldForNous(card) && !cards.some((own) => own.id === card.id) && !ownKeys.includes(card.dedupeKey ?? ""));
      // Request 1feac683 (28/11 "Andy needs sign-in", a deleted room's CLI, carried and open for hours): a Room Agent card reads the pane's own CLI, so it ends with the pane.
      for (const key of new Set(waiting.filter((card) => card.source === "ROOM_AGENT").map((card) => card.dedupeKey).filter((key): key is string => Boolean(key)))) {
        await notifications.resolve(owner, key, "its pane was closed");
      }
      const others = waiting.filter((card) => card.source !== "ROOM_AGENT");
      cards.push(...others);
      if (!cards.length) return 0;
      const plans = (await deps.plans(owner)).filter(planOpen);
      const groups = new Map<string, { plan?: ClipboardItem; cards: SpaceNotification[] }>();
      let carriedCount = 0;
      for (const card of cards) {
        // shortcut: a pane running several plans gives its cards to the first; the card's own planId wins when it has one.
        const cardPlans = plansOf(card);
        const plan = cardPlans.map((id) => plans.find((entry) => entry.id === id)).find(Boolean)
          ?? (cardPlans.length ? undefined : plans.find((entry) => entry.paneId === paneId));
        // 2026-11-25 REVIEW: a card bound to already-completed plan(s) is done — do not carry it onto a closed-pane card.
        if (cardPlans.length && !plan) continue;
        carriedCount += 1;
        // 17/12 (mailrule:ui78SX0-UyPX): one Approve on six merged rule cards decided only the first; a card that decides its own item is carried alone, off the plan.
        // The closed pane's prefix keeps it in Needs you (contracts `needsYou`); its own key keeps it apart.
        if (decidesOneItem(card)) { groups.set(`${closedPaneNoticeKey(paneId)}:${card.dedupeKey ?? card.id}`, { cards: [card] }); continue; }
        const key = plan ? planNoticeKey(plan.id) : closedPaneNoticeKey(paneId);
        groups.set(key, { plan, cards: [...(groups.get(key)?.cards ?? []), card] });
      }
      const inPlace = new Set<string>();
      for (const [dedupeKey, { plan, cards: [first, ...more] }] of groups) {
        // The pane is gone: an answer goes to Nous (never into the closed pane), and a one-time code has nowhere to go.
        const ask = first!.payload.ask as { code?: boolean; question?: string; recommended?: string; answer?: { kind: string; [k: string]: unknown } } | undefined;
        // 2026-11-25 REVIEW (notification:57f14313): a carried "Start now?" / "Go now" card has no live pane target, so mark its default unverified.
        const staleGoNow = Boolean(ask && !ask.code && (ask.question === NEEDS_YOU_START_NOW || ask.recommended === NEEDS_YOU_GO_NOW));
        const body = [first!, ...more].map((card) => more.length ? `${card.title}\n${card.body}` : card.body).join("\n\n");
        const roomId = first!.roomId ?? plan?.roomId ?? null;
        const moved = {
          roomId, paneId: null, source: "NOUS" as const, kind: "NEEDS_HANDS",
          // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): titled by what it is about; its copied brief names the pane that asked (origin, "Asked by").
          title: cutAtBoundary(needsYouBrief(first!).subject || first!.title, NEEDS_YOU_TITLE_MAX), body: body.length > 2000 ? `${body.slice(0, 1999)}…` : body, link: roomId ? { roomId, ...(first!.link.target ? { target: first!.link.target } : {}) } : {}, dedupeKey,
          // Carried, never `derived`: it stays until the plan closes or it is answered, whatever the plan's waitsOn says.
          payload: { ...first!.payload, ...(plan ? { planId: plan.id } : {}), ...(staleGoNow ? { recommendedDefault: true } : {}), derived: false,
            carried: [first!, ...more].map((card) => ({ paneId, dedupeKey: card.dedupeKey, id: card.id })),
            ask: ask && !ask.code ? { ...ask, ...(staleGoNow ? { recommended: undefined } : {}),
              // Pane-independent targets (COPILOT_DECISION, COPILOT_QUESTION, MAIL_FIX) work with paneId null; keep them so the answer reaches the copilot.
              answer: ask.answer && typeof ask.answer === "object" && "kind" in ask.answer && ask.answer.kind !== "PANE" ? ask.answer : { kind: "NOUS" } } : undefined }
        };
        // Operator-approved 22/12: the same card moves, with its id and time and no new alert (46 of a closed Mail Copilot pane came back as new at once).
        // A new one is raised only when that key already has a waiting card (they join) or the card no longer waits.
        if (first!.severity !== "INFO" && await notifications.move?.(first!, moved)) { inPlace.add(first!.id); continue; }
        await notifications.raise({ ownerUserId: owner, ...moved, severity: first!.severity === "INFO" ? "ATTENTION" : first!.severity, telegram: null });
      }
      // The pane's own keys close in the caller (closedPaneNeedsYou, settle); the others here, now that their ask waits on the plan's or room's item.
      for (const key of new Set(others.filter((card) => !inPlace.has(card.id)).map((card) => card.dedupeKey).filter((key): key is string => Boolean(key)))) {
        // A lost answer's replay carries a card already closed: resolving its key again would close the one it just moved to.
        if ((await notifications.list(owner, { status: "WAITING", dedupeKey: key, limit: 1 })).length) await notifications.resolve(owner, key, "moved: its pane was closed");
      }
      return carriedCount;
    },

    /**
     * Operator 8/12: a deleted room's panes took their unanswered cards out of Needs you (pane_id SET NULL, never carried): 66 copilot cards of
     * 13/10–4/12 stayed READ and unseen. A card with an ask moves like a closed pane's (`carry`); an older one without (October copilot runs, before
     * cards carried an ask) resolves, kept in history. Run at start.
     * Since 21/12 a room delete carries its open panes' cards first (room-routes.ts closePaneWork); this catches older deletes and direct store.deleteRoom calls.
     */
    async carryOrphans(owner: string): Promise<{ carried: number; resolved: number }> {
      const orphans = (await allNotifications(notifications.list, owner, { status: "WAITING", aboveInfo: true }))
        // format: id-prefix
        .filter((card) => !card.paneId && card.link?.paneId && live(card) && NEEDS_YOU_KINDS.test(card.kind) && !/^nous:(?:plan|closed-pane):/.test(card.dedupeKey ?? ""));
      let carried = 0;
      let resolved = 0;
      for (const key of new Set(orphans.filter((card) => !card.payload.ask).map((card) => card.dedupeKey).filter((key): key is string => Boolean(key)))) {
        resolved += await notifications.resolve(owner, key, "its room was deleted before its ask was carried");
      }
      const panes = new Map<string, SpaceNotification[]>();
      for (const card of orphans.filter((entry) => entry.payload.ask)) panes.set(card.link.paneId!, [...(panes.get(card.link.paneId!) ?? []), card]);
      for (const [paneId, cards] of panes) carried += await this.carry(owner, paneId, cards);
      const { get, addPayload } = notifications, lost = deps.lostDecisions;
      const replayed = lost && get && addPayload ? await replayLostDecisions(owner, { ...lost, notifications: { list: notifications.list, get, addPayload },
        carry: (owner, paneId, cards) => this.carry(owner, paneId, cards) }) : null;
      return { carried, resolved, ...(replayed ? { replayed } : {}) };
    }
  };
}
export type PlanNeedsYou = ReturnType<typeof createPlanNeedsYou>;

type PlanStore = Pick<SpaceStore, "getClipboardItem" | "updateClipboardItemProgress">;
// derivedPark copies a plan's OPERATOR wait into a MANUAL resume condition: it is the same wait, so the same answer meets it.
const operatorHold = (condition: PlanResumeCondition) => condition.who === "OPERATOR" && condition.state === "OPEN" && condition.check.kind === "MANUAL";
/** Clears a plan's wait on the operator (its waitsOn, and a parked plan's open OPERATOR condition); false when it waits on nothing of theirs. */
export async function unblockPlanWait(store: PlanStore, owner: string, planId: string, evidence = "The operator answered"): Promise<boolean> {
  const plan = await store.getClipboardItem(owner, planId);
  if (!plan) return false;
  const waits = plan.waitsOn?.kind === "OPERATOR";
  // Operator 13/11 nous_msg:0fa7d370: with only waitsOn cleared, the parked condition kept the plan "waiting on you" (plan map, pendings list).
  const held = planIsParked(plan) && plan.parked.conditions.some(operatorHold);
  if (!waits && !held) return false;
  const at = new Date().toISOString();
  await store.updateClipboardItemProgress(owner, planId, { ...(waits ? { waitsOn: null } : {}),
    ...(held ? { parked: { ...plan.parked!, conditions: plan.parked!.conditions.map((condition) => operatorHold(condition) ? { ...condition, state: "MET" as const, metAt: at, checkedAt: at, evidence } : condition) } } : {}) });
  return true;
}

/**
 * Operator 13/11 15:37 BKK: a plan's item stayed open after its decision was approved and done. Every answer to a decision that names a plan
 * (whatever path answers it) ends the plan's wait on the operator, and the card Nous raised for that wait goes with it (a card carried from a
 * closed pane holds that pane's own ask and stays); a cancelled decision leaves both. The parked-plan check resumes a plan whose conditions are all met.
 * A wait that names several decisions by id ends only when none of them is still open.
 */
export function closePlanWaitOnAnswer(repository: Pick<NousRepository, "answerDecision" | "getDecision">, store: PlanStore, notifications?: Pick<Notifications, "list" | "resolve">): void {
  const answer = repository.answerDecision.bind(repository);
  // 26/11 (plan m9BqtYYcfwzX: approving 1 of its 5 decisions met the wait): a wait naming its decisions ends when none of them is still open.
  const othersOpen = async (owner: string, planId: string, id: string) => {
    const plan = await store.getClipboardItem(owner, planId);
    const what = plan ? operatorWait(plan) : null;
    for (const other of what ? waitDecisionIds(what).filter((entry) => entry !== id) : []) {
      if ((await repository.getDecision(owner, other).catch(() => null))?.status === "OPEN") return true;
    }
    return false;
  };
  repository.answerDecision = async (owner, id, patch) => {
    const decision = await answer(owner, id, patch);
    const planId = decision && decision.status !== "CANCELLED" && !await othersOpen(owner, decision.refs.planId ?? "", id).catch(() => false) ? decision.refs.planId : null;
    if (!planId || !await unblockPlanWait(store, owner, planId, `Decision ${id} ${decision!.status.toLowerCase()}`).catch(() => false)) return decision;
    const key = planNoticeKey(planId);
    const cards = await notifications?.list(owner, { status: "WAITING", dedupeKey: key, limit: 200 }).catch(() => []) ?? [];
    if (cards.some((card) => live(card) && !card.payload.carried)) await notifications!.resolve(owner, key, `Decision ${id} ${decision!.status.toLowerCase()}`).catch(() => 0);
    return decision;
  };
}
