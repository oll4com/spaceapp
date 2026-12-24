import { cutAtBoundary, makeNeedsYouAsk, NEEDS_YOU_GO_NOW, NEEDS_YOU_QUESTION_MAX, NEEDS_YOU_TITLE_MAX, needsYouBrowserPage, needsYouHandoffPhrase, needsYouTargetSchema, type NeedsYouHandoffKind, type NotificationListQuery, type Pane, type PaneBrowserSession, type SpaceNotification } from "@space/contracts";
import { SpaceNotFoundError, type SpaceEventBus, type SpaceStore } from "@space/runtime";
import { allNotifications, NOUS_PANE_NOTICE_PREFIX } from "../nous/pane-notices.js";
import { PaneCloseRefusedError } from "../pane-guards.js";
import { createPlanNeedsYou } from "../nous/plan-needs-you.js";
import { parkedForOperator } from "../nous/save-request.js";
import { agentNeedsYouKey } from "../pane-reports.js";
import { namesSite, needsYouPageOnly, siteOf } from "../needs-you-browser-page.js";
import type { NotificationService } from "./service.js";
import type { ClosePaneWorkRef, OnPaneClosed } from "../pane-closed.js";

type HandoffStore = Pick<SpaceStore, "getPane" | "listBrowserHandoffRequests" | "getActiveBrowserHandoffRequest" | "getBrowserHandoffRequest"> & Partial<Pick<SpaceStore, "getPaneBrowserSession" | "getPaneCliSession" | "listClipboardItems">>;
interface SettleDeps { store: HandoffStore; notifications: Pick<NotificationService, "unresolvedBySource" | "resolve">;
  /** Whether the pane filed a done or failed report after `since`; without it a taken handoff's card waits for the operator's answer or the pane's close. */
  reportedDone?(owner: string, paneId: string, since: string, returnedAt?: string | null): Promise<boolean> }

/** One notification per pane: a new handoff request in the pane refreshes it. */
export const browserHandoffNotificationKey = (paneId: string) => `browser-handoff:${paneId}`;
// A deleted pane nulls the notification's pane_id (ON DELETE SET NULL); its dedupe key still names the pane.
/** The agent's reason ("CAPTCHA: Upwork: Cloudflare check, tick the box") names the site and what to click: its first line, without the kind. */
export function browserHandoffTitle(reason: string | null | undefined): string {
  // Notification titles hold 200 characters; a longer first line made the whole alert fail (2026-10-22); the body carries it whole.
  return cutAtBoundary(handoffCardText(reason ?? "").replace(/^(CAPTCHA|LOGIN|MFA|OTHER):\s*/, "").split("\n")[0]?.trim() ?? "", NEEDS_YOU_TITLE_MAX) || "The browser needs you";
}
/** The line Space adds under the agent's words in a handoff reason (the tab's Google account, the stored sign-in): for the agent and the record. */
export const HANDOFF_CONTEXT_MARK = "\nSpace: ";
/**
 * Operator 30/11 00:06 (the AWS MFA card read «[site:amazon.com] Google account …@gmail.com …» and lost the pane's steps): the card shows the agent's
 * words, without the sign-in recipe's site tag or Space's context line with its account addresses.
 */
export const handoffCardText = (reason: string) => reason.replace(/\[site:[^\]]*\]\s*/, "").replace(/\nSpace: [^\n]*/, "").trim();
/** Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): the card's body keeps Space's context line (tab account, stored method) under the agent's words. */
const handoffContextLine = (reason: string) => /\nSpace: [^\n]*/.exec(reason)?.[0].trim() ?? null;
const hostOf = (url: string) => URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : null;
/**
 * Where Go now lands (operator nous_msg:4b36b80e, 6/11: a sign-in card arrived as a list of steps while the pane showed another site): the
 * tab of the page the handoff is about: the https address the reason names, then the site it names (a sign-in popup while another tab is
 * active), then the session's current page; else that page as a new tab.
 */
export function browserHandoffTarget(session: Pick<PaneBrowserSession, "currentUrl" | "pages"> | null | undefined, reason: string | null | undefined, site?: string | null): string | undefined {
  const named = /https:\/\/[^\s"'<>()[\]]+/.exec(reason ?? "")?.[0]?.replace(/[.,;:!?]+$/, "");
  const current = session?.currentUrl && /^https?:\/\//.test(session.currentUrl) ? session.currentUrl : null;
  const pages = (session?.pages ?? []).filter((entry) => entry.url);
  const onHost = (host: string | null | undefined) => host ? pages.find((entry) => { const own = hostOf(entry.url!); return own === host || Boolean(own?.endsWith(`.${host}`)); }) : undefined;
  const page = (named ? pages.find((entry) => entry.url === named) ?? onHost(hostOf(named)) : undefined) ?? titleSitePage(pages, reason ?? "", current) ?? onHost(site?.replace(/^www\./, ""))
    ?? (current ? pages.find((entry) => entry.url === current) ?? onHost(hostOf(current)) : undefined);
  if (page) return needsYouTargetSchema.safeParse(`tab:${page.pageId}`).data;
  const url = named ?? current;
  return url ? needsYouTargetSchema.safeParse(`url:${url}`).data : undefined;
}
/**
 * Operator 18/12 (the TrustMRR card opened the Stripe tab it was asked on): the tab of the one open site the title's lead (before its first
 * «: ») names; a lead naming more sites, or none with a tab, keeps the asked tab (operator and Nous 18/12: no «Εδώ:» guess).
 */
function titleSitePage(pages: readonly { pageId: string; url: string | null }[], text: string, current: string | null) {
  // «: » with its space, so an https:// address in the lead does not cut it.
  const title = browserHandoffTitle(text).split(/:\s/)[0]!;
  const sites = [...new Set(pages.map((entry) => siteOf(entry.url)).filter((entry): entry is string => Boolean(entry && (namesSite(title, entry) || title.toLowerCase().includes(entry)))))];
  const site = sites.length === 1 ? sites[0] : null;
  return site ? [...pages].sort((a, b) => Number(b.url === current) - Number(a.url === current)).find((entry) => siteOf(entry.url) === site) : undefined;
}
/** The job that waits on the handoff (`purpose`), on its own line of the stored reason after the agent's words. */
const HANDOFF_PURPOSE_MARK = "\nFor: ";
/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 6): the reason with the job that waits, where the card's question reads it.
 * shortcut: a reason near the stored 500 characters loses it to that cap and the card asks as before; give it its own column if that shows.
 */
export const handoffReasonWithPurpose = (reason: string, purpose: string) => `${reason}${HANDOFF_PURPOSE_MARK}${purpose.replace(/\s+/g, " ")}`;
/**
 * The card's one short question (the agent's steps stay in its body, behind Details): what to do and where, from the reason's kind, and what
 * for in the agent's own words (operator 12/12, plan clipboard:wPbwNNNHg2q7 stage 5: 54 cards asked a bare phrase): its purpose, else its
 * first sentence; with nothing more to say, the phrase alone (its brief keeps the FIXED_QUESTION gap).
 */
export function browserHandoffQuestion(reason: string | null | undefined, site: string | null): string {
  const kind = (/^(CAPTCHA|LOGIN|MFA|OTHER):/.exec(reason ?? "")?.[1] ?? "OTHER") as NeedsYouHandoffKind;
  const phrase = needsYouHandoffPhrase(kind, site);
  // The sentence without its "<site>:" lead; words the phrase already says ("sign in") add nothing.
  const words = (reason ?? "").replace(/^(?:CAPTCHA|LOGIN|MFA|OTHER):\s*(?:[^\s:]+:\s+)?/, "").split(/\n|(?<=[.!?;])\s|\s(?=\d{1,2}\)\s)/)[0]!.trim().replace(/[.;:]$/, "");
  const purpose = reason?.split(HANDOFF_PURPOSE_MARK)[1]?.split("\n")[0]?.replace(/[\s.;:]+$/, "");
  // Stage 8 (audit: 39 cards held Greek and English): an agent that asks in Greek is the question itself; Space's English phrase is never joined to it.
  if (/\p{Script=Greek}/u.test(words)) return purpose ? `${words}: ${purpose}` : words;
  const adds = words && !phrase.toLowerCase().includes(words.toLowerCase());
  // A sentence naming the site already says what and where: it is the question.
  return purpose ? `${phrase}: ${purpose}` : !adds ? phrase : site && words.toLowerCase().includes(site.toLowerCase()) ? words : `${phrase}: ${words}`;
}
/**
 * A hands card's focus from the agent's text: the site it names, Go now's target, the steps as the body (behind Details) and the one
 * short question. Every sign-in, code or CAPTCHA card uses it, the browser handoff's and the Job Copilot's own (never a plain notice).
 */
export function browserHandoffFocus(session: Pick<PaneBrowserSession, "currentUrl" | "pages"> | null | undefined, reason: string) {
  const text = handoffCardText(reason);
  // R20-asks-1: the site is the first host the text names (repeat cards on it go quiet); the tab's own host once Go now's tab is known (30/11: signin.aws.amazon.com).
  const named = /(?:[a-z0-9-]+\.)+[a-z]{2,24}/i.exec(text)?.[0]?.toLowerCase() ?? null;
  const target = browserHandoffTarget(session, text, named);
  const tabUrl = target?.startsWith("tab:") ? session?.pages?.find((page) => page.pageId === target.slice(4))?.url : null;
  const site = (tabUrl ? hostOf(tabUrl) : null) ?? named;
  // Operator 7/12 («έχω 10 account, πώς ξέρω τι κωδικό»): the account Space's context line names goes into the card's question.
  const email = "([\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+)";
  const account = (new RegExp(`\\nSpace: [^\\n]*?Stored method \\w+, account ${email}`).exec(reason) ?? new RegExp(`\\nSpace: [^\\n]*?${email}`).exec(reason))?.[1];
  const question = browserHandoffQuestion(text, site ?? hostOf(session?.currentUrl ?? ""));
  return { site, target,
    // Steps the agent wrote inline ("1) … 2) …") go on their own lines, so Details lists them.
    body: [/\s1\)\s[\s\S]*\s2\)\s/.test(text) ? text.replace(/\s+(?=\d{1,2}\)\s)/g, "\n") : text, handoffContextLine(reason)].filter(Boolean).join("\n\n"),
    // Done / Failed: the operator closes the card themselves (7/12 nous_msg:9f664d80: giving the browser back no longer does).
    ask: makeNeedsYouAsk(withHandoffAccount(question, account), { kind: "PANE" }, [NEEDS_YOU_GO_NOW, "Done", "Failed"], NEEDS_YOU_GO_NOW) };
}
/** The question schema's 300 characters: the agent's words give way, never the account at its end. */
export const withHandoffAccount = (question: string, account: string | null | undefined) =>
  account ? `${cutAtBoundary(question, NEEDS_YOU_QUESTION_MAX - 4 - account.length)} (${account})` : question;
/**
 * A handoff asked in the operator's quiet hours waits for their morning with its browser open (Nous goal 91e45be1, 16/11: closing it lost
 * Cody's filled Recruitee form); its reason ends with this line, so the card keeps the page should the browser close anyway (Take control
 * reopens it there), and the agent that asked is told once the handoff is done or its card runs out after the morning.
 */
export const NIGHT_HANDOFF_MARK = "Held for the morning; the browser keeps it open on";
// shortcut: handoffs asked before 16/11 closed their browser at once and carry this mark; drop it once none waits (one night after the deploy).
const CLOSED_NIGHT_MARK = "Closed for the night; Take control reopens it on";
// A handoff reason is capped at 500 characters with the agent's words first. Sign-in URLs can be longer (27/11 ibank.nbg.gr MFA), and
// the agent's words were then left with no room. Long URLs therefore lose their query, then their tail; the full URL stays in the open browser.
const NIGHT_PAGE_MAX = 200;
export const nightHandoffLine = (url: string | null | undefined) => {
  const page = !url ? "its last page" : url.length <= NIGHT_PAGE_MAX ? url : url.replace(/[?#].*$/, "").slice(0, NIGHT_PAGE_MAX);
  return `\n${NIGHT_HANDOFF_MARK} ${page}.`;
};
/** A night handoff's page (from its reason), or null for a day handoff. */
export function nightHandoffPage(reason: string): string | null {
  for (const mark of [NIGHT_HANDOFF_MARK, CLOSED_NIGHT_MARK]) {
    const at = reason.indexOf(mark);
    if (at >= 0) return reason.slice(at + mark.length).trim().replace(/\.$/, "");
  }
  return null;
}
/** The pane's night handoff still waiting on a browser that closed (none once a browser runs there again). */
export async function closedNightHandoff(store: Pick<SpaceStore, "listBrowserHandoffRequests" | "getActiveBrowserHandoffRequest">, pane: { id: string; roomId: string }, liveSessionId?: string) {
  for (const entry of await store.listBrowserHandoffRequests(pane.roomId)) {
    if (entry.paneId !== pane.id || entry.sessionId === liveSessionId || entry.status !== "REQUESTED" || nightHandoffPage(entry.reason) === null) continue;
    const active = await store.getActiveBrowserHandoffRequest(entry.sessionId);
    if (active?.handoffRequestId === entry.handoffRequestId) return active;
  }
  return null;
}
const paneOfKey = (dedupeKey: string | null) => dedupeKey?.startsWith("browser-handoff:") ? dedupeKey.slice("browser-handoff:".length) : null;

/**
 * Resolves (never deletes) the BROWSER_HANDOFF notifications whose handoff is over: completed, cancelled, timed out
 * (the store's active-handoff read applies the TTL), its pane closed or deleted. `paneId` checks that pane only.
 * shortcut: a new request landing between the check and the resolve is resolved with the old one; key by request id if that bites.
 */
export async function settleBrowserHandoffNotifications(deps: SettleDeps, paneId?: string): Promise<number> {
  let resolved = 0;
  for (const notification of await deps.notifications.unresolvedBySource("BROWSER_HANDOFF")) {
    const pane = notification.paneId ?? paneOfKey(notification.dedupeKey);
    if (!pane || (paneId && pane !== paneId) || notification.dedupeKey !== browserHandoffNotificationKey(pane)) continue;
    if (await handoffActive(deps.store, pane) || await takenStepOpen(deps, notification.ownerUserId, pane)) continue;
    const why = await handoffEndReason(deps.store, pane).catch(() => "the browser handoff is over");
    resolved += await deps.notifications.resolve(notification.ownerUserId, notification.dedupeKey, why, "Space");
    // The Job Copilot agent logs the same handoff as HANDOFF_REQUESTED and nothing else resolves that card.
    await deps.notifications.resolve(notification.ownerUserId, `job-apply:handoff:${pane}`, why, "Space");
  }
  return resolved;
}

/** Stage 7 (12/12): why a pane's handoff card closed, in a sentence (it used to say only "resolved"). */
async function handoffEndReason(store: HandoffStore, paneId: string): Promise<string> {
  const pane = await Promise.resolve().then(() => store.getPane(paneId)).catch((error: unknown) => { if (error instanceof SpaceNotFoundError) return null; throw error; });
  if (!pane || pane.isClosed) return "its pane was closed";
  const latest = (await store.listBrowserHandoffRequests(pane.roomId)).find((handoff) => handoff.paneId === paneId);
  // A taken handoff closes only once the agent reported done after it (takenStepOpen); one never taken ran out.
  return latest?.status === "CANCELLED" ? "the agent cancelled the browser handoff"
    : latest?.acceptedAt ? "you took the browser and the agent reported the step done after it" : "the browser handoff ran out before anyone took it";
}

/** What a COMPLETED handoff tells its agent: the operator gave the browser back, which is not the step done. */
export const RETURNED_HANDOFF_NOTE = "The operator gave the browser back; that does not mean the step is done. Check the page: if it is done, continue and report done "
  + "(space-progress done), which closes the Needs you card; if not, the card stays open: request the handoff again or report what is still needed.";
/**
 * Operator 7/12 nous_msg:9f664d80 (a KYC card vanished when the browser came back after 12 s): a handoff the operator took and gave back
 * (released, expired, tab closed) keeps its card until the asking pane reports done or failed after the ask (or progress after the browser
 * came back: operator 13/12, a solved BytePlus CAPTCHA reported as progress surfaced again in the morning), the operator answers the card or the pane closes. A cancelled or never-taken one ends as before.
 */
async function takenStepOpen(deps: SettleDeps, owner: string, paneId: string): Promise<boolean> {
  const pane = await Promise.resolve().then(() => deps.store.getPane(paneId)).catch((error: unknown) => { if (error instanceof SpaceNotFoundError) return null; throw error; });
  if (!pane || pane.isClosed) return false;
  const latest = (await deps.store.listBrowserHandoffRequests(pane.roomId)).find((handoff) => handoff.paneId === paneId);
  if (!latest?.acceptedAt || latest.status === "CANCELLED") return false;
  return !(await deps.reportedDone?.(owner, await askerPaneId(deps.store, latest) ?? paneId, latest.requestedAt, latest.completedAt ?? latest.expiredAt).catch(() => false));
}

/** The pane of the CLI that asked for a handoff; null when no CLI asked or its session is gone. */
const askerPaneId = async (store: HandoffStore, handoff: { requestedById: string }): Promise<string | null> =>
  handoff.requestedById.startsWith("cli:") && store.getPaneCliSession
    ? (await Promise.resolve().then(() => store.getPaneCliSession!(handoff.requestedById.slice(4))).catch(() => null))?.paneId ?? null : null;

/** A taken handoff's step ended: DONE/FAILED after the ask, or PROGRESS after the browser came back (the agent moved past it). */
export const reportsEndTakenStep = (reports: ReadonlyArray<{ status: string; at: string }>, since: string, returnedAt?: string | null): boolean =>
  reports.some((report) => ((report.status === "DONE" || report.status === "FAILED") && report.at > since)
    || (report.status === "PROGRESS" && Boolean(returnedAt) && report.at > returnedAt!));

export async function handoffActive(store: HandoffStore, paneId: string): Promise<boolean> {
  const pane = await Promise.resolve().then(() => store.getPane(paneId)).catch((error: unknown) => { if (error instanceof SpaceNotFoundError) return null; throw error; });
  if (!pane || pane.isClosed) return false;
  const sessions = new Set((await store.listBrowserHandoffRequests(pane.roomId))
    .filter((handoff) => handoff.paneId === paneId && (handoff.status === "REQUESTED" || handoff.status === "ACCEPTED")).map((handoff) => handoff.sessionId));
  for (const sessionId of sessions) if ((await store.getActiveBrowserHandoffRequest(sessionId))?.paneId === paneId) return true;
  return false;
}

/**
 * Operator 15/11 nous_msg:9f70dbbe («έκλεισες panes που περίμεναν εμένα»: 9 Needs you items became 5): no pane closes while an unanswered
 * Needs you item or a held browser handoff waits on it, whoever closes it (Nous, a pane agent, the Room Agent, a sweep). Only the operator's
 * own close forces it (`operatorForce`), and then its items move to the plan or room (plan-needs-you.ts `carry`), never resolve.
 * Operator 15/12 (E): its own card unanswered 4+ h no longer holds it; the close carries the card and the answer reopens the pane.
 */
export const operatorWaitCloseGuard = (deps: { store: HandoffStore; roomOwner(roomId: string): Promise<string | null>;
  list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>; now?: () => number }) => async (pane: Pane): Promise<void> => {
  const owner = await deps.roomOwner(pane.roomId);
  // Goal 7365014c 22/11: protect a browser pane holding the page for another pane's open Needs you card (payload.browserPage.paneId).
  const items = owner ? (await allNotifications(deps.list, owner, { status: "NEEDS_YOU" }))
    .filter((card) => (card.paneId === pane.id && !parkedForOperator([card], (deps.now ?? Date.now)())) || needsYouBrowserPage(card)?.paneId === pane.id) : [];
  const handoff = await handoffActive(deps.store, pane.id);
  if (!items.length && !handoff) return;
  const what = [...items.map((item) => `"${item.title}" [${item.id}]`), ...(handoff ? ["a browser handoff the operator holds or was asked for"] : [])];
  throw new PaneCloseRefusedError(`This pane stays open: it waits for the operator (${what.join("; ")}). Only the operator can close it now.`,
    { needsYou: items.map((item) => ({ id: item.id, title: item.title })), handoff }, "PANE_WAITS_FOR_OPERATOR");
};

/**
 * Browser handoff notifications, one per pane: raised when an agent asks for the operator (BROWSER_HANDOFF_REQUESTED) and
 * resolved when the handoff is over. A handoff ends without an event (completed, cancelled, its TTL applied when read, its
 * pane closed): settles once at start (the ones left open before), every 15 s and on a published PANE_CLOSED.
 * Returns the stop, for the app's onClose.
 */
export function startBrowserHandoffNotifications(deps: SettleDeps & {
  notifications: Pick<NotificationService, "unresolvedBySource" | "resolve" | "raise" | "addPayload"> & Partial<Pick<NotificationService, "list" | "move">>; eventBus: Pick<SpaceEventBus, "subscribe">;
  roomOwner(roomId: string): Promise<string | null>; log: { warn(meta: Record<string, unknown>, message: string): void };
  /** The wake of agents whose handoff ended: `tell` resolves once the asking CLI was told or has no pane left, throws to try again;
   * `lastDriver` is the CLI pane that last used a pane browser. */
  wake?: { quiet(owner: string): Promise<boolean>; tell(cliSessionId: string, text: string): Promise<void>; lastDriver?(browserPaneId: string): { paneId: string; at: number } | null };
  /** Φ1.4: the rest of the closed pane's work (plan steps, requests) ends after its cards moved (pane-closed.ts). */
  onPaneClosed?: OnPaneClosed;
  /** Φ1.4: filled with this close chain for a room delete, which awaits it before the cascade (room-routes.ts). */
  closePaneWork?: ClosePaneWorkRef;
}): () => void {
  const settle = (paneId?: string) => void settleBrowserHandoffNotifications(deps, paneId)
    .catch((error: unknown) => deps.log.warn({ err: error, paneId }, "Browser handoff notifications could not be settled."));
  // Operator 13/11 nous_msg:2e24947d: a closing pane's open asks move to the item of the plan it worked on first (plan-needs-you.ts), never vanish.
  const list = deps.notifications.list;
  const listPlans = deps.store.listClipboardItems;
  const plans = list && listPlans ? createPlanNeedsYou({ notifications: { list, raise: deps.notifications.raise, resolve: deps.notifications.resolve, move: deps.notifications.move }, decisions: async () => [],
    plans: async (owner) => {
      const out = [];
      for (let page = 1; ; page += 1) {
        const result = await Promise.resolve(listPlans.call(deps.store, owner, { source: "PLAN", includeCompleted: false, page, pageSize: 100 }));
        out.push(...result.items);
        if (!result.items.length || out.length >= result.total) return out;
      }
    } }) : null;
  // A closed pane's needs-you cards (a CLI's, Nous's, its browser handoff's) move to its plan's or room's item (`carry`), then the pane's own resolve.
  // 15/11 nous_msg:9f70dbbe: an operator-forced close keeps every ask in Needs you; a failed move keeps the pane's cards (closed pane: hidden, not lost).
  const closedPaneNeedsYou = async (roomId: string | null, paneId: string) => {
    const owner = roomId ? await deps.roomOwner(roomId) : null;
    if (!owner) return;
    // Cards first: carry reads the plan the pane ran, which onPaneClosed then releases.
    const moved = plans ? await plans.carry(owner, paneId).catch((error: unknown) => { deps.log.warn({ err: error, paneId }, "A closed pane's needs-you cards could not move to their plan or room."); return null; }) : null;
    await deps.onPaneClosed?.({ owner, roomId, paneId, cards: moved ?? 0 }).catch((error: unknown) => deps.log.warn({ err: error, paneId }, "A closed pane's work could not end."));
    if (moved === null) return;
    for (const key of [agentNeedsYouKey(paneId), `${NOUS_PANE_NOTICE_PREFIX}${paneId}`]) {
      await deps.notifications.resolve(owner, key, "its pane was closed").catch((error: unknown) => deps.log.warn({ err: error, paneId }, "A closed pane's needs-you card could not be resolved."));
    }
  };
  // Correction 19/11 74a2b433 & Goal 7365014c 22/11 (stale "Go now" cards ef567c5d, 99bc2421): an open Needs you card of another pane whose page
  // was in the closed browser resolves when it exists for that page (its CLI asks again with a new page); 30/11 (Bob's GoAffPro yes/no card lost):
  // any other ask stays open and only loses its page, so its Go leaves.
  const closedBrowserBoundCards = async (roomId: string | null, paneId: string) => {
    const owner = roomId ? await deps.roomOwner(roomId) : null;
    if (!owner || !list) return;
    // WAITING, not NEEDS_YOU: a card held for Nous is bound too (7/12: Dana's held card kept the closed browser and was carried onto its plan card).
    for (const card of await allNotifications(list, owner, { status: "WAITING" })) {
      if (card.paneId === paneId || !card.dedupeKey || needsYouBrowserPage(card)?.paneId !== paneId) continue;
      if (needsYouPageOnly(card)) await deps.notifications.resolve(owner, card.dedupeKey, "the browser holding its page was closed");
      else await deps.notifications.addPayload(owner, card.id, { browserPage: null });
    }
  };
  // A night handoff's agent stopped; once the operator's quiet hours end it learns whether they did it (a kept browser: once done or run out).
  // Operator 23/12: a day handoff's agent is told too, once the browser is back or nobody took it; it had ended its turn and never went on.
  // shortcut: in memory, so an API restart forgets a pane whose card already closed and may tell an agent that ignored it again; store it on the handoff if that bites.
  const askedPanes = new Map<string, string>();
  const woken = new Set<string>();
  const wakeAskers = async (wake: NonNullable<typeof deps.wake>) => {
    for (const card of await deps.notifications.unresolvedBySource("BROWSER_HANDOFF")) {
      const paneId = card.paneId ?? paneOfKey(card.dedupeKey);
      if (paneId && card.roomId) askedPanes.set(paneId, card.roomId);
    }
    for (const [paneId, roomId] of askedPanes) {
      const latest = (await deps.store.listBrowserHandoffRequests(roomId)).find((entry) => entry.paneId === paneId);
      const page = latest ? nightHandoffPage(latest.reason) : null;
      if (!latest || !latest.requestedById.startsWith("cli:") || latest.status === "CANCELLED" || woken.has(latest.handoffRequestId)) {
        askedPanes.delete(paneId);
        continue;
      }
      const ended = (latest.status !== "REQUESTED" && latest.status !== "ACCEPTED") || Date.parse(latest.expiresAt) <= Date.now();
      if (page === null) {
        const owner = ended ? await deps.roomOwner(roomId) : null;
        if (!owner) continue;
        const asker = await askerPaneId(deps.store, latest);
        const driver = wake.lastDriver?.(paneId);
        // An agent that used the browser again, or reported past the step, already went on.
        const wentOn = (driver && driver.paneId === asker && driver.at > Date.parse(latest.completedAt ?? latest.expiredAt ?? latest.expiresAt))
          || (latest.acceptedAt ? !(await takenStepOpen(deps, owner, paneId)) : await deps.reportedDone?.(owner, asker ?? paneId, latest.requestedAt, null));
        if (wentOn) { askedPanes.delete(paneId); continue; }
        const asked = `Your browser handoff "${browserHandoffTitle(latest.reason)}" (browser pane ${paneId}) ended. `;
        await wake.tell(latest.requestedById.slice(4), asked + (latest.acceptedAt ? RETURNED_HANDOFF_NOTE
          : "The operator did not take it in time and its card closed. Go on with what does not need it; if the task still waits on it, report that (space-progress blocked) instead of asking again at once."))
          .then(() => { woken.add(latest.handoffRequestId); askedPanes.delete(paneId); }, () => undefined);
        continue;
      }
      const kept = latest.reason.includes(NIGHT_HANDOFF_MARK);
      if (!ended && (latest.status === "ACCEPTED" || kept)) continue;
      const owner = await deps.roomOwner(roomId);
      if (!owner || await wake.quiet(owner)) continue;
      const what = `the browser handoff you asked for last night ("${browserHandoffTitle(latest.reason)}")`;
      await wake.tell(latest.requestedById.slice(4), latest.status === "COMPLETED" ? `The operator is available again and gave the browser back after ${what}. Check in the pane's browser whether that step is done; if it is not, the card stays open and you request the handoff again.`
        : kept ? `The operator is available again; ${what} is not done and its card ran out. Open ${page} again in the pane's browser if it no longer shows it (your filled form may be there still) and request the handoff again.`
        : `The operator is available again; ${what} is not done: its browser closed for the night. Open ${page} again in the pane's browser and request the handoff again (it replaces last night's card).`)
        .then(() => { woken.add(latest.handoffRequestId); askedPanes.delete(paneId); }, () => undefined);
    }
  };
  let waking = false;
  const tick = () => {
    settle();
    if (!deps.wake || waking) return;
    waking = true;
    void wakeAskers(deps.wake).catch((error: unknown) => deps.log.warn({ err: error }, "Ended browser handoffs could not wake their agents.")).finally(() => { waking = false; });
  };
  tick();
  const timer = setInterval(tick, 15_000);
  timer.unref();
  const unsubscribe = deps.eventBus.subscribe((event) => {
    // The cards move before settle resolves the handoff card of the closed pane.
    // shortcut: the 15 s tick can settle in the few ms before the move; carry by request id if a handoff card is ever lost that way.
    if (event.type === "PANE_CLOSED" && event.paneId) {
      const paneId = event.paneId;
      void closedPaneNeedsYou(event.roomId, paneId).finally(() => settle(paneId));
      void closedBrowserBoundCards(event.roomId, paneId).catch((error: unknown) => deps.log.warn({ err: error, paneId }, "A closed browser's bound cards could not be resolved."));
    }
    if (event.type !== "BROWSER_HANDOFF_REQUESTED" || !event.roomId) return;
    const roomId = event.roomId;
    void (async () => {
      const owner = await deps.roomOwner(roomId);
      if (!owner) return;
      const handoffId = event.payload.handoffRequestId;
      const handoff = typeof handoffId === "string" ? await deps.store.getBrowserHandoffRequest(handoffId) : null;
      const reason = handoff?.reason ?? null;
      const session = handoff && deps.store.getPaneBrowserSession ? await Promise.resolve().then(() => deps.store.getPaneBrowserSession!(handoff.sessionId)).catch(() => null) : null;
      const dedupeKey = event.paneId ? browserHandoffNotificationKey(event.paneId) : `event:${event.id}`;
      // R20-asks-1 (30/10: 50 handoff notices reached the operator, 1 acknowledged): a new handoff on the same pane and site within 24 hours
      // after the last one is recorded (Needs you shows it) without Telegram or push; the site is the first host its reason names.
      // 2026-11-27 REVIEW (26/11: linkedin, E2B, x.com asked again 65-101 min after an untaken handoff): 24 h, the window operatorAsksByDay counts a repeat in.
      const { site, target, body, ask } = browserHandoffFocus(session, reason ?? event.message);
      // A one-time code (MFA) expires in minutes (6/11 PayPal: a held repeat reached nobody): never held, and its card takes the code
      // itself. Every card's answer goes to the CLI that asked (`codePane`): the browser pane has no agent to read it.
      const mfa = /^MFA:/.test(reason ?? "");
      const codePane = handoff ? await askerPaneId(deps.store, handoff) : null;
      const last = event.paneId && deps.notifications.list ? (await deps.notifications.list(owner, { status: "ALL", dedupeKey, limit: 1 }).catch(() => []))[0] : undefined;
      // A handoff the operator took was answered: the pane's next one is a new ask, whoever asks (6/11: Kate's PayPal code after Leo's
      // sign-in on the same browser was held and reached no phone).
      const recent = Boolean(last && Date.parse(last.createdAt) > Date.now() - 24 * 3_600_000 && (last.payload.site ?? null) === site);
      const taken = recent && Boolean((await Promise.resolve().then(() => deps.store.listBrowserHandoffRequests(roomId)).catch(() => []))
        .find((entry) => entry.paneId === event.paneId && entry.handoffRequestId !== handoffId)?.acceptedAt);
      const repeat = !mfa && recent && !taken;
      await deps.notifications.raise({
        ownerUserId: owner, roomId, paneId: event.paneId ?? null, source: "BROWSER_HANDOFF", kind: event.type, severity: "ATTENTION", title: browserHandoffTitle(reason),
        body,
        link: { roomId, ...(event.paneId ? { paneId: event.paneId } : {}), ...(event.paneId && target ? { target } : {}) }, dedupeKey,
        payload: { ...(site ? { site } : {}), ...(repeat ? { repeat: true } : {}), ...(codePane ? { codePane } : {}), ask: mfa && codePane ? { question: ask.question, code: true, answer: ask.answer } : ask },
        telegram: null
      }, repeat ? { held: true } : {});
    })().catch((error: unknown) => deps.log.warn({ err: error, eventId: event.id }, "Notification producer failed."));
  });
  if (deps.closePaneWork) deps.closePaneWork.current = async (roomId, paneId) => {
    await closedPaneNeedsYou(roomId, paneId);
    await closedBrowserBoundCards(roomId, paneId).catch((error: unknown) => deps.log.warn({ err: error, paneId }, "A closed browser's bound cards could not be resolved."));
  };
  return () => { clearInterval(timer); unsubscribe(); if (deps.closePaneWork) deps.closePaneWork.current = null; };
}
