import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { NEEDS_YOU_CHECKED_HEADER, NEEDS_YOU_GO_NOW, NEEDS_YOU_OPTION_IDS, heldForNous, needsYou, needsYouAsk, needsYouOptionId, needsYouQuestion, needsYouBrowserPage, needsYouHasPlace, needsYouBrief, needsYouTranslation,
  type NotificationAnswerInput, type Pane, type Room, type SpaceNotification, type UiLanguage } from "@space/contracts";
import { api } from "../../api.js";
import { browserPaneControlHeld, dispatchBrowserPaneActionEvent } from "../browser-pane/events.js";
import { ackNotification, goToNeedsYouPane, markNotificationRead, peekNotificationStore, refreshNotifications, subscribeNotificationStore, useNotificationStore } from "../notifications/notification-store.js";
import { NOTIFICATION_OPEN_EVENT } from "../notifications/pane-target.js";
import { agentLanguageNow, ensureUiLanguagePack, uiServerText, uiSourceLabel, uiText, useAgentLanguage, useUiLanguage } from "../ui-language/ui-language.js";
import { ArrowLeft, Check, ChevronDown, X } from "../ui-theme/app-icons.js";
import { dropNeedsYouPeek, pushNeedsYouPeek } from "../needs-you/needs-you-view.js";
import { NeedsYouFiles } from "../needs-you/NeedsYouFiles.js";
import type { SideSurface } from "../docks/dock-types.js";
import { useCoreApiOutage } from "../../core-api-availability.js";
import { getCoreApiOutage } from "../../core-api-state.js";
import { NousFloat, type NousFloatTarget } from "./NousFloat.js";
import { announceNousFocusPhase, NOUS_FOCUS_CHECK_EVENT, NOUS_FOCUS_EVENT, NOUS_FOCUS_PREVIEW_EVENT, readNousFocusEnabled, requestNousFocus, type NousFocusDetail } from "./nous-focus-events.js";

export { forwardNousPaneBoardEvents, nousFocusHold } from "./nous-focus-events.js";
import "./nous-focus.css";

/**
 * Needs you (operator request 2026-10-24; plan clipboard:twwygEtD4uuX before it): a notification on a pane whose kind needs the operator
 * there brings them to it and back. Everything here goes through the shell's own actions (room select as a click, maximize, restore,
 * select pane, open dock): no room, warm or terminal code changes. Operator 3/11 19:25 and 19:30 BKK («δεν πρεπει να γινεται focus και
 * αλλαγη οθονης στο χειριστη χωρις εγω να το εχω επιλεξει να παω», plan clipboard:ytwWl09xNH0Z): nothing moves his screen without his click.
 * A new card only shows in the small window (NeedsYouPeek, which waits while he types); only his click on a pane card's Go (immediate)
 * goes; the visit never comes back by itself (Back and Stay are his). Go maximizes the pane and focuses what needs them (a browser handoff is
 * taken); leaving a pane whose browser the operator holds gives it back.
 * A request no screen showed (a hidden tab, no stream, the app not open yet; stable 2026-10-24) is never lost: the record stays OPEN, and the
 * tab shows the newest open one in the window when it becomes visible, when its stream (re)connects and after its first load, once per record.
 */
// Only these panes have a browser that can hand off to the operator; asking any other pane would only answer 404.
const HANDOFF_MODES = new Set<Pane["mode"]>(["BROWSER", "YOUTUBE", "JOB_APPLY", "MARKETING_COPILOT", "FREELANCE_COPILOT"]);

export interface NousFocusShell {
  /** False before sign-in: the hook runs in App on the login screen too, which reads no settings. */
  signedIn?: boolean;
  rooms: Room[];
  panes: Pane[];
  selectedRoomId: string | null;
  selectedPaneId: string | null;
  selectRoom(roomId: string): Promise<void>;
  selectPane(paneId: string | null): void;
  toggleMaximize(pane: Pane): Promise<void>;
  restorePane(pane: Pane): Promise<void>;
  sideSurfaces: { activeSideSurface: SideSurface; isSideSurfaceOpen: boolean; openSideSurface(surface: SideSurface): void };
}

interface Origin { roomId: string | null; paneId: string | null; maximizedPaneId: string | null; surface: SideSurface; surfaceOpen: boolean; notificationId: string | null }
interface Visit { origin: Origin; roomId: string; paneId: string; maximizedByUs: boolean; notificationId: string | null; terminal: boolean; record: SpaceNotification | null }

/** Whether Go has somewhere to take him: a request he made himself always has. */
const placeOf = (detail: NousFocusDetail, mode?: string | null) => !detail.notification || needsYouHasPlace(detail.notification, mode);

/** The pane's own "needs you" control first (a browser handoff's Take control is pressed for the operator), then its terminal input, then the pane. */
function focusPane(paneId: string, handoff: boolean, needsAnswer: boolean, targetId?: string): boolean {
  const pane = [...document.querySelectorAll<HTMLElement>("[data-space-pane-id]")].find((element) => element.dataset.spacePaneId === paneId);
  if (!pane) return false;
  const visible = (element: HTMLElement) => !element.closest('[hidden], [aria-hidden="true"]')
    && (typeof element.checkVisibility !== "function" || element.checkVisibility({ visibilityProperty: true }));
  if (!visible(pane)) return false;
  const pending = [...pane.querySelectorAll<HTMLElement>("[data-copilot-pending-id]")].find((item) => item.dataset.copilotPendingId === targetId) ?? pane;
  const answer = [...pending.querySelectorAll<HTMLElement>(".jc-pending input:not(:disabled), .jc-pending textarea:not(:disabled)")].find(visible)
    ?? [...pending.querySelectorAll<HTMLElement>(".jc-pending button:not(:disabled)")].find(visible);
  if (needsAnswer && !answer) return false;
  const target = (handoff ? pane.querySelector<HTMLElement>(".browser-control-toggle") : null) ?? answer ?? [...pane.querySelectorAll<HTMLElement>("textarea.xterm-helper-textarea")].find(visible) ?? pane;
  if (target === pane) pane.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "nearest" });
  return true;
}

/** Leaving a pane whose browser the operator holds gives it back to the agent (operator decision 2026-10-24). */
function releaseBrowser(paneId: string): void {
  if (browserPaneControlHeld(paneId)) dispatchBrowserPaneActionEvent({ paneId, action: "release" });
}

/** A card a CLI pane raised about a page goes to the browser pane holding that page (`payload.browserPage`), never the CLI. */
function atBrowserPage(detail: NousFocusDetail | null | undefined): NousFocusDetail | null {
  const page = detail?.notification ? needsYouBrowserPage(detail.notification) : null;
  return detail && page ? { ...detail, roomId: page.roomId, paneId: page.paneId } : detail ?? null;
}

export const PAGE_GONE = "This page is no longer open. Ask the agent to open it again.";
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Go now lands on the spot (operator 3/11 12:40 BKK): once the tab shows, what waits for the operator there (a reCAPTCHA, a code, an
 * empty required field, Submit) is scrolled into view; a page still loading is tried once more. */
export const REVEAL_TRIES_MS = [800, 3_000];
async function revealNeed(paneId: string, target: string, live: () => boolean): Promise<void> {
  const tab = /^tab:(\S+)$/.exec(target)?.[1];
  const url = /^url:(\S+)$/.exec(target)?.[1];
  if (!tab && !url) return;
  for (const delay of REVEAL_TRIES_MS) {
    await wait(delay);
    if (!live()) return;
    const pageId = tab ?? await api.browserPages(paneId).then((list) => list.pages.find((page) => page.url === url)?.pageId ?? list.activePageId).catch(() => null);
    if (pageId && (await api.revealBrowserNeed(paneId, pageId).catch(() => null))?.revealed) return;
  }
}
/** Teleport drives a running browser only: a reopened pane's (closing stopped it) or a stopped one starts again, at the card's page (operator 11/12). */
async function floatBrowser(paneId: string, target: string | undefined): Promise<void> {
  const running = await api.browserSession(paneId).then(({ session }) => session?.status !== "CLOSED" && session?.status !== "ERROR", () => false);
  // No card page: start with no address so the API restores its last page and tabs (11/12: about:blank floated every browser white).
  const targetUrl = /^url:(https?:\/\/\S+)$/.exec(target ?? "")?.[1];
  if (!running) await api.startBrowserSession(paneId, targetUrl ? { targetUrl } : {});
}
/** The float's tab for a card's page: its tab, else a tab at its address, else a new one there (5/12: Iris's url: card floated the browser's GitHub tab). */
async function floatTab(paneId: string, target: string | undefined): Promise<string | undefined> {
  const tab = /^tab:(\S+)$/.exec(target ?? "")?.[1];
  const url = /^url:(https?:\/\/\S+)$/.exec(target ?? "")?.[1];
  if (tab || !url) return tab;
  const href = (value: string | null) => { try { return new URL(value ?? "").href; } catch { return null; } };
  const list = await api.browserPages(paneId).catch(() => null);
  // No browser running: the float starts on its own page; the card's Go to pane still opens the address.
  if (!list?.pages) return undefined;
  const open = list.pages.find((entry) => href(entry.url) === href(url));
  return open?.pageId ?? (await api.createBrowserPage(paneId, { url, activate: true }).catch(() => null))?.activePageId ?? undefined;
}
/** Going there is seeing it: an open record would be offered again on every other tab and after each reload (only OPEN: the read route
 * would turn a resolved record back into READ). R27-2: going to a card that offers "Go now" is that answer, scored once (the server keeps
 * the record READ for the visit). */
function markWent(record: SpaceNotification | undefined, resolved = false): void {
  const current = record ? peekNotificationStore().items.find((item) => item.id === record.id) ?? record : null;
  if (record) dropNeedsYouPeek(record.id);
  // The place route resolved a card whose page is gone; a read or answer now could reopen it.
  if (resolved) return;
  if (current && (current.status === "OPEN" || current.status === "READ") && needsYouAsk(current).options?.includes(NEEDS_YOU_GO_NOW)
    && (current.payload.answer as { text?: unknown } | undefined)?.text !== NEEDS_YOU_GO_NOW) {
    void api.answerNotification(current.id, { optionId: needsYouOptionId(needsYouAsk(current), NEEDS_YOU_GO_NOW)! }).catch(() => current.status === "OPEN" ? markNotificationRead(current.id) : undefined);
  } else if (current?.status === "OPEN") void markNotificationRead(current.id);
}
/** Nous's fullscreen is on this screen (its dock renders `is-fullscreen` only then). */
const nousFullscreenShown = () => [...document.querySelectorAll<HTMLElement>(".dock-panel.nous-dock.is-fullscreen")]
  .some((element) => typeof element.checkVisibility !== "function" || element.checkVisibility({ visibilityProperty: true }));
const settled = (status: string | undefined) => status === "RESOLVED" || status === "ACKED";
/** An open needs-you record this screen can show now: not held for the operator's morning. */
const openNeedsYou = (item: SpaceNotification) => item.status === "OPEN" && needsYou(item) && !heldForNous(item)
  && !(typeof item.payload?.heldUntil === "string" && Date.parse(item.payload.heldUntil) > Date.now());

/** The visit bar's test message (`nous-focus-preview` with no card, operator 13/12): its answers only say so, nothing is sent. */
export const FOCUS_PREVIEW_ID = "notification:focus-preview";
function focusPreviewSample(ownerUserId: string, language: UiLanguage): SpaceNotification {
  const at = new Date().toISOString();
  const s = (text: string) => uiText(language, text);
  return { id: FOCUS_PREVIEW_ID, ownerUserId, roomId: null, paneId: null, source: "SYSTEM", kind: "TEST", severity: "ATTENTION",
    title: s("Test message: approve the email campaign \"Spring offers\""), link: {}, dedupeKey: null, status: "OPEN",
    body: ["Spring offers: 66 recipients, nothing sent yet.", "1. Open Mail Copilot → Campaigns.", "2. Read the mail and its recipients.", "3. Check the deliverability line.", "4. Approve or decline."].map(s).join("\n"),
    payload: { ask: { question: s("Read and approve the email campaign \"Spring offers\" in Mail Copilot → Campaigns?"), about: s("Spring offers: 66 recipients"),
      options: [NEEDS_YOU_GO_NOW, "Approve", "Decline"], recommended: "Approve", answer: { kind: "NOUS" } } },
    createdAt: at, updatedAt: at, readAt: null, ackedAt: null, resolvedAt: null };
}

export function useNousFocus(shell: NousFocusShell): ReactNode {
  const language = useUiLanguage(shell.signedIn ?? true);
  // Operator 13/12: the bar speaks one language, the agents' (Settings), labels and card alike; the float keeps the interface language.
  const agents = useAgentLanguage(shell.signedIn ?? true);
  const t = (text: string, vars?: Record<string, string | number>) => uiText(agents, text, vars);
  const stored = useNotificationStore().items;
  const latest = useRef(shell);
  latest.current = shell;
  const [visit, setVisit] = useState<Visit | null>(null);
  const visitRef = useRef<Visit | null>(null);
  visitRef.current = visit;
  const [moving, setMoving] = useState(false);
  const navigating = useRef(false);
  const focusRun = useRef(0);
  const [error, setError] = useState<string | null>(null);
  /** A Go that a Space restart stopped: it runs again once Space answers (nous_msg:1be51d08). */
  const [retry, setRetry] = useState<NousFocusDetail | null>(null);
  const outage = useCoreApiOutage();
  useEffect(() => () => { ++focusRun.current; }, []);
  /** Records this screen already offered or went to: a missed request is offered once. */
  const shown = useRef(new Set<string>());
  const paneOf = (id: string | null) => (id ? latest.current.panes.find((pane) => pane.id === id) ?? null : null);

  /** The visit bar's test message over the current screen: no visit, nothing moves. */
  const [preview, setPreview] = useState<SpaceNotification | null>(null);
  useEffect(() => {
    const onPreview = (event: Event) => {
      const { ownerUserId, notificationId } = (event as CustomEvent<{ ownerUserId?: unknown; notificationId?: unknown }>).detail ?? {};
      const me = peekNotificationStore().userId;
      // The stream is shared: another user's preview is not this tab's.
      if (!me || ownerUserId !== me) return;
      if (typeof notificationId !== "string") { void ensureUiLanguagePack(agentLanguageNow()).then(() => setPreview(focusPreviewSample(me, agentLanguageNow()))); return; }
      void api.notification(notificationId).then(({ notification }) => setPreview(notification), () => undefined);
    };
    window.addEventListener(NOUS_FOCUS_PREVIEW_EVENT, onPreview);
    return () => window.removeEventListener(NOUS_FOCUS_PREVIEW_EVENT, onPreview);
  }, []);

  /** A Go while Nous is fullscreen: the pane in a floating window over it (operator nous_msg:8596b29a). */
  const [float, setFloat] = useState<{ target: NousFloatTarget; detail: NousFocusDetail; record: SpaceNotification | null } | null>(null);

  /** `leave`: the float's "Open the pane", his click to leave fullscreen for the pane itself. */
  const go = useCallback(async (asked: NousFocusDetail, leave = false) => {
    if (navigating.current) return;
    navigating.current = true;
    // Operator 8/12 («να μπορει να ανοιξει ξανα το pane ακομα και αν εχει κλεισει, για ολα τα panes»): Go opens a closed pane again (any mode), never "no longer available".
    const reopen = async (roomId: string, paneId: string) => {
      const known = paneOf(paneId);
      if (known && !known.isClosed) return known;
      const pane = (await api.panes(roomId, { includeClosed: true }).catch(() => null))?.data?.find((entry) => entry.id === paneId);
      return pane?.isClosed ? api.updatePane(paneId, { isClosed: false, isMinimized: false, status: "IDLE" }) : pane ?? null;
    };
    const run = ++focusRun.current;
    setError(null);
    setRetry(null);
    // Operator 9/11 13:31 BKK («με πηγαινει σε ασχετα»): a card about a page goes where the server finds that page now (the card is rebound to
    // it). nous_msg:c2e18abc (26/11): a page no browser holds still opens the card's own pane, without the dead tab; PAGE_GONE only when that pane is gone too.
    const found = asked.notification ? await api.needsYouPlace(asked.notification.id).catch(() => null) : null;
    const gone = Boolean(found?.page && !found.place);
    const paneGone = gone ? PAGE_GONE : "This pane is no longer available. Open Needs you to check the request.";
    const detail = found?.place && asked.notification ? { ...asked, roomId: found.place.roomId, paneId: found.place.paneId,
      notification: { ...asked.notification, payload: { ...asked.notification.payload, browserPage: found.place } } } : asked;
    const record = detail.notification;
    const shell = latest.current;
    // Operator nous_msg:8596b29a (14/11): in Nous fullscreen he stays there for good; the pane opens in a floating window over it.
    if (!leave && !asked.leave && (asked.url || (!visitRef.current && (nousFullscreenShown() || asked.float)))) {
      try {
        const pane = await reopen(detail.roomId, detail.paneId);
        if (!pane || pane.isClosed) throw new Error(paneGone);
        markWent(record, gone);
        const page = record && !gone ? needsYouBrowserPage(record) : null;
        const at = asked.url ? `url:${asked.url}` : page?.paneId === detail.paneId ? page.target : undefined;
        const browser = HANDOFF_MODES.has(pane.mode);
        // The window shows at once; the browser starts and the tab is found meanwhile (operator 13/12: Teleport opens faster).
        const ready = browser ? floatBrowser(detail.paneId, at ?? record?.link.target).then(() => at ? floatTab(detail.paneId, at) : undefined) : undefined;
        const logGo = (tab: string | null) => logBar("GO", record?.id ?? null, { ok: true, mode: "float", roomId: detail.roomId, paneId: detail.paneId, pageGone: gone, tab });
        if (ready) ready.then((tab) => logGo(tab ?? null), (failure: unknown) => logBar("GO", record?.id ?? null,
          { ok: false, mode: "float", roomId: detail.roomId, paneId: detail.paneId, error: failure instanceof Error ? failure.message : String(failure) }));
        else logGo(null);
        setFloat({ detail, record: record ?? null, target: { roomId: detail.roomId, paneId: detail.paneId, title: pane.title, browser, ...(ready ? { ready } : {}) } });
      } catch (failure) {
        logBar("GO", record?.id ?? null, { ok: false, mode: "float", roomId: detail.roomId, paneId: detail.paneId, error: failure instanceof Error ? failure.message : String(failure) });
        setError(failure instanceof Error ? failure.message : "The pane could not be opened. Please try again.");
      } finally {
        navigating.current = false;
      }
      return;
    }
    const origin: Origin = visitRef.current?.origin ?? {
      roomId: shell.selectedRoomId, paneId: shell.selectedPaneId,
      maximizedPaneId: shell.panes.find((pane) => pane.roomId === shell.selectedRoomId && pane.isMaximized && !pane.isClosed)?.id ?? null,
      surface: shell.sideSurfaces.activeSideSurface, surfaceOpen: shell.sideSurfaces.isSideSurfaceOpen, notificationId: record?.id ?? null
    };
    setMoving(true);
    // Save and hide the dock before selectRoom can close/unmount a compact drawer. Same-room visits need this too.
    announceNousFocusPhase("go");
    try {
      if (shell.selectedRoomId !== detail.roomId) await shell.selectRoom(detail.roomId);
      // A cold room loads its panes after it is shown.
      for (let tries = 0; tries < 50 && !paneOf(detail.paneId); tries += 1) await wait(100);
      // A closed one opens again and shows open once the room's panes reload (PANE_UPDATED).
      // While Space restarts its panes do not load: nothing is reopened (the catch says it is reconnecting).
      if (paneOf(detail.paneId)?.isClosed !== false && getCoreApiOutage() === null && await reopen(detail.roomId, detail.paneId)) {
        for (let tries = 0; tries < 50 && paneOf(detail.paneId)?.isClosed !== false; tries += 1) await wait(100);
      }
      let pane = paneOf(detail.paneId);
      if (!pane || pane.isClosed) throw new Error(paneGone);
      if (pane.isMinimized) { await latest.current.restorePane(pane); pane = paneOf(detail.paneId) ?? pane; }
      const maximizedByUs = !pane.isMaximized;
      if (maximizedByUs) await latest.current.toggleMaximize(pane);
      latest.current.selectPane(detail.paneId);
      // A copilot rail opens the question or review the notification points at (the same convention as a notification click).
      // A copilot's own handoff card (Job Copilot HANDOFF_REQUESTED) takes the browser too.
      // Operator 2/11 13:15 BKK: a card a CLI raised about a page opens the browser pane holding it, at its tab (atBrowserPage below).
      const page = record && !gone ? needsYouBrowserPage(record) : null;
      const atPage = page?.paneId === detail.paneId;
      const handoff = !record || atPage || record.source === "BROWSER_HANDOFF" || record.kind === "HANDOFF_REQUESTED";
      const target = gone ? null : (atPage ? page.target : null) ?? record?.link.target ?? (record?.source === "BROWSER_HANDOFF" ? "browser" : record ? "activity" : null);
      const same = visitRef.current?.paneId === detail.paneId;
      const nextVisit = { origin, roomId: detail.roomId, paneId: detail.paneId, maximizedByUs: maximizedByUs || Boolean(same && visitRef.current?.maximizedByUs),
        notificationId: record?.id ?? null, terminal: (pane.mode ?? "TERMINAL") === "TERMINAL", record: record ?? null };
      visitRef.current = nextVisit;
      setVisit(nextVisit);
      logBar("GO", record?.id ?? null, { ok: true, mode: "visit", roomId: detail.roomId, paneId: detail.paneId, paneMode: pane.mode ?? null, fromRoom: origin.roomId, fromPane: origin.paneId,
        fromSurface: origin.surfaceOpen ? origin.surface : null, maximized: nextVisit.maximizedByUs, handoff, target, pageGone: gone, immediate: asked.immediate, leave: Boolean(asked.leave) });
      markWent(record, gone);
      // Every browser handoff uses the pane action; no focus path depends on a copilot strip being mounted.
      if (handoff && HANDOFF_MODES.has(pane.mode) && await api.browserHandoff(detail.paneId).then((result) => result.handoff?.status === "REQUESTED").catch(() => false)) {
        dispatchBrowserPaneActionEvent({ paneId: detail.paneId, action: "handoff", roomId: detail.roomId });
      }
      // The pane mounts or grows a moment later; focus it without holding the visit back.
      void (async () => {
        // Cold pane listeners and the selected rail tab must mount before focusing their answer control.
        for (let tries = 0; tries < 100 && focusRun.current === run; tries += 1) {
          const mounted = [...document.querySelectorAll<HTMLElement>("[data-space-pane-id]")].some((element) => element.dataset.spacePaneId === detail.paneId);
          if (mounted) {
            if (target) window.dispatchEvent(new CustomEvent(NOTIFICATION_OPEN_EVENT, { detail: { paneId: detail.paneId, target, ...(found?.url ? { url: found.url } : {}) } }));
            await wait(50);
            if (focusRun.current === run && focusPane(detail.paneId, handoff, record?.kind === "QUESTION", record?.link.target)) break;
          } else await wait(50);
        }
        if (target && HANDOFF_MODES.has(pane.mode)) await revealNeed(detail.paneId, target, () => focusRun.current === run);
      })();
    } catch (failure) {
      // Operator nous_msg:4031716d (9/11): a failed Go never takes him back (he was typing there 5 s later); Back to Nous is his click.
      logBar("GO", record?.id ?? null, { ok: false, mode: "visit", roomId: detail.roomId, paneId: detail.paneId, error: failure instanceof Error ? failure.message : String(failure),
        restarting: getCoreApiOutage() !== null, stayedThere: latest.current.selectedRoomId === detail.roomId });
      if (latest.current.selectedRoomId === detail.roomId) {
        const stayed: Visit = { origin, roomId: detail.roomId, paneId: detail.paneId, maximizedByUs: false, notificationId: record?.id ?? null, terminal: false, record: record ?? null };
        visitRef.current = stayed;
        setVisit(stayed);
      } else if (!visitRef.current) announceNousFocusPhase("back");
      // While Space restarts the room's panes do not load: that pane is not gone, so say so and go again when Space answers.
      const restarting = getCoreApiOutage() !== null;
      if (restarting) setRetry(detail);
      setError(restarting ? "SpaceApp is updating… reconnecting" : failure instanceof Error ? failure.message : "The pane could not be opened. Please try again.");
    } finally {
      navigating.current = false;
      // Let the shell's own state settle before watching for the operator moving away.
      window.setTimeout(() => setMoving(false), 300);
    }
  }, []);

  // The banner's every message is a log line too (operator 13/12).
  useEffect(() => { if (error) logBar("ERROR", visitRef.current?.notificationId ?? null, { message: error, roomId: latest.current.selectedRoomId }); }, [error]);

  useEffect(() => {
    if (outage || !retry) return;
    setRetry(null);
    void go(retry);
  }, [outage, retry, go]);

  const back = useCallback(async () => {
    if (navigating.current) return;
    const current = visitRef.current;
    if (!current) return;
    navigating.current = true;
    const returnRun = ++focusRun.current;
    visitRef.current = null;
    setVisit(null);
    setMoving(true);
    try {
      releaseBrowser(current.paneId);
      const target = paneOf(current.paneId);
      if (current.maximizedByUs && target?.isMaximized) await latest.current.toggleMaximize(target);
      const { origin } = current;
      if (origin.roomId && latest.current.selectedRoomId !== origin.roomId) await latest.current.selectRoom(origin.roomId);
      const earlier = paneOf(origin.maximizedPaneId);
      if (earlier && !earlier.isMaximized) await latest.current.toggleMaximize(earlier);
      latest.current.selectPane(origin.paneId);
      if (origin.surfaceOpen) latest.current.sideSurfaces.openSideSurface(origin.surface);
      announceNousFocusPhase("back");
      logBar("BACK", current.notificationId, { ok: true, fromPane: current.paneId, toRoom: origin.roomId, toPane: origin.paneId, toSurface: origin.surfaceOpen ? origin.surface : null,
        unmaximized: current.maximizedByUs, remaximized: earlier?.id ?? null });
      // The preserved Needs you view is back. Return keyboard focus and scroll to the card that started the visit.
      void (async () => {
        for (let tries = 0; tries < 20 && !visitRef.current && focusRun.current === returnRun; tries += 1) {
          const card = [...document.querySelectorAll<HTMLElement>("[data-notification-id]")].find((element) => element.dataset.notificationId === origin.notificationId);
          if (card && (typeof card.checkVisibility !== "function" || card.checkVisibility({ visibilityProperty: true }))) {
            card.scrollIntoView?.({ block: "nearest" });
            const control = card.querySelector<HTMLElement>("button, input");
            control?.focus({ preventScroll: true });
            if (control && document.activeElement === control) break;
          }
          await wait(50);
        }
      })();
    } catch (failure) {
      logBar("BACK", current.notificationId, { ok: false, fromPane: current.paneId, error: failure instanceof Error ? failure.message : String(failure) });
      setVisit(current);
      setError(failure instanceof Error ? failure.message : "Could not return. Please try Back again.");
    } finally {
      navigating.current = false;
      window.setTimeout(() => setMoving(false), 300);
    }
  }, []);

  // Requests: his click (immediate) goes at once; a delivered needs-you (this owner's, a visible tab; delivery checked the device setting) only
  // shows in the small window, never moving anything.
  useEffect(() => {
    const onFocus = (event: Event) => {
      const detail = atBrowserPage((event as CustomEvent<NousFocusDetail>).detail);
      if (!detail) return;
      if (detail.notification) shown.current.add(detail.notification.id);
      const place = placeOf(detail, paneOf(detail.paneId)?.mode);
      if (detail.immediate && place) { void go(detail); return; }
      if (!detail.notification || document.visibilityState !== "visible") return;
      const shell = latest.current;
      const current = visitRef.current;
      if (place) {
        // A visit there shows the newest request on its bar; the window still asks unless he is looking at the pane with nothing over it
        // (6/11: Kate's PayPal code came during the visit Leo's sign-in left on that browser, the Nous dock open, and nothing asked him).
        if (current?.paneId === detail.paneId) {
          if (current.notificationId !== detail.notification.id) logBar("ENDED", current.notificationId, { reason: "replaced", by: detail.notification.id, paneId: detail.paneId });
          setVisit({ ...current, notificationId: detail.notification.id, record: detail.notification });
        }
        if (shell.selectedRoomId === detail.roomId && shell.selectedPaneId === detail.paneId && !shell.sideSurfaces.isSideSurfaceOpen && !paneOf(detail.paneId)?.isMinimized) return;
      }
      pushNeedsYouPeek(detail.notification);
    };
    window.addEventListener(NOUS_FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(NOUS_FOCUS_EVENT, onFocus);
  }, [go]);

  // The Nous app's Go now on a browser card opens Space with ?needsYou=<id> (operator nous_msg:4b36b80e): his tap there is the click that goes.
  const signedIn = shell.signedIn ?? true;
  const hasRooms = shell.rooms.length > 0;
  useEffect(() => {
    if (!signedIn || !hasRooms) return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get("needsYou");
    if (!id) return;
    url.searchParams.delete("needsYou");
    window.history.replaceState(window.history.state, "", url);
    void api.notification(id).then(({ notification }) => goToNeedsYouPane(notification)).catch(() => undefined);
  }, [signedIn, hasRooms]);

  // A request this tab did not show (hidden, no stream, not open yet) is offered from the records: the newest open one, once each.
  useEffect(() => {
    const offerPending = () => {
      if (document.visibilityState !== "visible" || !readNousFocusEnabled()) return;
      const store = peekNotificationStore();
      if (!store.loaded) return;
      const missed = store.items.filter((item) => openNeedsYou(item) && !shown.current.has(item.id) && item.roomId && item.paneId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (missed) requestNousFocus({ roomId: missed.roomId!, paneId: missed.paneId!, immediate: false, notification: missed });
    };
    const check = () => { if (document.visibilityState === "visible") void refreshNotifications({ ifChanged: true }).then(offerPending); };
    let offeredOnLoad = false;
    const onStore = () => { if (!offeredOnLoad && peekNotificationStore().loaded) { offeredOnLoad = true; offerPending(); } };
    document.addEventListener("visibilitychange", check);
    window.addEventListener(NOUS_FOCUS_CHECK_EVENT, check);
    const unsubscribe = subscribeNotificationStore(onStore);
    onStore();
    return () => { document.removeEventListener("visibilitychange", check); window.removeEventListener(NOUS_FOCUS_CHECK_EVENT, check); unsubscribe(); };
  }, []);

  // The operator moving away themselves (another room, the pane no longer maximized) ends the visit without going back. A closed pane keeps
  // the bar ("The pane closed", Back): nothing moves his screen without his click.
  const target = visit ? paneOf(visit.paneId) : null;
  const paneClosed = !target || target.isClosed;
  useEffect(() => {
    if (!visit || moving) return;
    if (shell.selectedRoomId !== visit.roomId || (!paneClosed && visit.maximizedByUs && !target!.isMaximized)) {
      logBar("ENDED", visit.notificationId, { reason: shell.selectedRoomId !== visit.roomId ? "another-room" : "pane-unmaximized", roomId: visit.roomId, paneId: visit.paneId,
        selectedRoomId: shell.selectedRoomId });
      ++focusRun.current; releaseBrowser(visit.paneId); setVisit(null); announceNousFocusPhase("stay");
    }
  }, [visit, shell.selectedRoomId, target, paneClosed, moving]);

  // His Enter inside the terminal pane answers the card there: it is acknowledged (he goes back with Back).
  useEffect(() => {
    if (!visit?.notificationId || !visit.terminal) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      const pane = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-space-pane-id]") : null;
      if (pane?.dataset.spacePaneId === visit.paneId) {
        logBar("ANSWERED", visit.notificationId, { ok: true, via: "terminal-enter", paneId: visit.paneId });
        void ackNotification(visit.notificationId!);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [visit]);

  const floatRecord = float?.record ? stored.find((item) => item.id === float.record!.id) ?? float.record : null;
  const room = (id: string | null) => latest.current.rooms.find((entry) => entry.id === id)?.name ?? t("the room");
  return (
    <>
      {error ? <div className="nous-focus-banner" role="alert"><span className="nous-focus-text">{t(error)}</span><button type="button" onClick={() => { setError(null); setRetry(null); }}>{t("Dismiss")}</button></div> : null}
      {visit ? (
        <FocusBar key={visit.notificationId ?? "here"} language={agents} agents={agents} closed={paneClosed}
          record={visit.notificationId ? stored.find((item) => item.id === visit.notificationId) ?? visit.record : null}
          backLabel={t("Back to {where}", { where: visit.origin.surfaceOpen && visit.origin.surface === "nous" ? "Nous" : room(visit.origin.roomId) })}
          where={{ mode: "visit", roomId: visit.roomId, paneId: visit.paneId }} onBack={() => void back()} onStay={() => { ++focusRun.current; setVisit(null); announceNousFocusPhase("stay"); }} />
      ) : preview ? (
        <FocusBar key={preview.id} language={agents} agents={agents} closed={false} record={stored.find((item) => item.id === preview.id) ?? preview}
          backLabel={t("Back to {where}", { where: "Nous" })} where={{ mode: "preview", roomId: shell.selectedRoomId, paneId: shell.selectedPaneId }} onBack={() => setPreview(null)} onStay={() => setPreview(null)} />
      ) : null}
      {float ? (
        <NousFloat key={float.target.paneId} target={float.target} language={language} onClose={() => setFloat(null)}
          onOpen={() => { const { detail } = float; setFloat(null); void go(detail, true); }}>
          {floatRecord && !settled(floatRecord.status) ? <CardAsk record={floatRecord} language={language} agents={agents} /> : null}
        </NousFloat>
      ) : null}
    </>
  );
}

const STEP_LINE = /^\s*(?:•\s*)?(?:(?:Step|Βήμα)\s+)?\d+\s*[.):]\s/i;
const STEPS_SHOWN = 3;

type BarLogEvent = "SHOWN" | "CLICK" | "ANSWERED" | "BACK" | "ENDED" | "GO" | "ERROR";
type BarLogFields = Record<string, string | number | boolean | null | string[]>;
/** Operator 13/12: every showing, click and outcome of the visit bar is one BAR_* line in the Needs you log; a lost line never stops the bar. */
function logBar(event: BarLogEvent, notificationId: string | null, fields: BarLogFields): void {
  void api.focusLog({ event, notificationId, fields }).catch(() => undefined);
}

/** What a card shows in the operator's language: the bar, its log line and the float read the same words. */
function cardFace(record: SpaceNotification, agents: UiLanguage) {
  const translated = needsYouTranslation(record, agents);
  const ask = needsYouAsk(record);
  const own = record.body.lastIndexOf(NEEDS_YOU_CHECKED_HEADER);
  const body = uiServerText(agents, (translated?.body ?? (own < 0 ? record.body : record.body.slice(0, own))).trim(), record.payload);
  const question = translated?.question ?? needsYouQuestion(record);
  // Plan clipboard:wPbwNNNHg2q7 stage 3: what the card is about, above its question; text only.
  const subject = translated?.subject || needsYouBrief(record).subject;
  // Going there was the "Go now"; the card's other answers stay.
  const answers: Array<{ key: string; label: string; input: NotificationAnswerInput; primary: boolean }> = (ask.options ?? [])
    .map((option, index) => ({ key: option, label: translated?.options[index] || uiText(agents, option), input: { optionId: NEEDS_YOU_OPTION_IDS[index]! }, primary: option === ask.recommended }))
    .filter(({ key }) => key !== NEEDS_YOU_GO_NOW);
  return { translated, title: translated?.title ?? record.title, body, question, subject: subject && subject !== question ? subject : "", answers };
}

/**
 * "Back to Nous" with the card that brought the operator here, closed: Back, its title on one line, ⌄ for its question and answers, × to stay
 * (design §3.4). When the card is answered or resolved the bar says Done; when the pane closes, that it closed. Back is always his click.
 * Operator 13/12: a quieter look (32 px controls on a mouse, a state dot, the panel under a divider) and every showing logged with what it showed.
 */
function FocusBar({ record, closed, language, agents, backLabel, where, onBack, onStay }: {
  record: SpaceNotification | null; closed: boolean; language: UiLanguage; agents: UiLanguage; backLabel: string;
  where: { mode: "visit" | "preview"; roomId: string | null; paneId: string | null }; onBack(): void; onStay(): void;
}) {
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [open, setOpen] = useState(false);
  const face = record ? cardFace(record, agents) : null;
  // Going there was the card's "Go now" answer (R27-2); any other answer, or the record settling, is the card done.
  const answer = (record?.payload.answer as { text?: unknown } | undefined)?.text;
  const done = Boolean(record && (settled(record.status) || (answer !== undefined && answer !== NEEDS_YOU_GO_NOW)));
  const card = record && !done && !closed;
  const state = closed ? "closed" : done ? "done" : record ? "card" : "none";
  const log = (event: BarLogEvent, fields: BarLogFields = {}) => logBar(event, record?.id ?? null, { mode: where.mode, roomId: where.roomId, paneId: where.paneId, ...fields });
  const shown = JSON.stringify([state, backLabel, face?.title, face?.subject, face?.question, face?.answers.map((entry) => entry.label)]);
  useEffect(() => {
    const ask = record ? needsYouAsk(record) : null;
    log("SHOWN", { state, back: backLabel, title: face?.title ?? null, subject: face?.subject || null, question: face?.question || null,
      answers: face?.answers.map((entry) => entry.label) ?? [], options: ask?.options ?? [], recommended: ask?.recommended ?? null, translated: Boolean(face?.translated),
      language: agents, source: record?.source ?? null, kind: record?.kind ?? null, status: record?.status ?? null, answer: typeof answer === "string" ? answer : null,
      bodyLength: face?.body.length ?? 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one line per change of what the bar shows
  }, [shown]);
  const toggle = () => { log("CLICK", { target: open ? "card-close" : "card-open" }); setOpen(!open); };
  return (
    // data-nous-focus: the proofs press Back, Stay, the card and Details by role, in any language and whatever joins the row.
    <div className={`nous-focus-back${record ? " has-reason" : ""}${card && open ? " is-open" : ""}${done || closed ? " is-done" : ""}`} data-state={state} role="status">
      <div className="nous-focus-row">
        <button type="button" className={`nous-focus-backbtn${done || closed ? " nous-focus-go" : ""}`} data-nous-focus="back" onClick={() => { log("CLICK", { target: "back" }); onBack(); }}>
          <ArrowLeft aria-hidden="true" /><span>{backLabel}</span>
        </button>
        {closed ? <span className="nous-focus-title"><span className="nous-focus-dot" aria-hidden="true" />{t("The pane closed")}</span>
          : done ? <span className="nous-focus-title nous-focus-done"><Check aria-hidden="true" />{t("Done")}</span>
          : face ? <span className="nous-focus-title" title={face.title}><span className="nous-focus-dot" aria-hidden="true" /><span className="nous-focus-title-text">{face.title}</span></span> : null}
        {card ? <button type="button" className="nous-focus-icon nous-focus-details" data-nous-focus="card" aria-expanded={open} aria-label={t(open ? "Less" : "Details")} title={t(open ? "Less" : "Details")}
          onClick={toggle}><ChevronDown aria-hidden="true" /></button> : null}
        <button type="button" className="nous-focus-icon" data-nous-focus="stay" aria-label={t("Stay here")} title={t("Stay here")} onClick={() => { log("CLICK", { target: "stay" }); onStay(); }}><X aria-hidden="true" /></button>
      </div>
      {card && open ? <CardAsk record={record} language={language} agents={agents} onLog={log} /> : null}
    </div>
  );
}

/**
 * A needs-you card at a glance (operator 3/11 19:25 BKK «οι περισοτερες πληροφορίες πρεπει να ανοιγουν οταν εγω το επιλεξω αλλιως πρεπει να ειναι
 * ενα μικρο παραθυρο»): its question and answers, sent the way the Needs you card sends them; its text, steps (3, then the rest) and what was
 * checked open on Details. Only shown on a visit, where going there was its Go now. `onLog`: the visit bar's log (the float keeps none).
 */
function CardAsk({ record, language, agents, onLog }: { record: SpaceNotification; language: UiLanguage; agents: UiLanguage; onLog?: (event: BarLogEvent, fields?: BarLogFields) => void }) {
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [open, setOpen] = useState(false);
  const [allSteps, setAllSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { body, question, subject, answers } = cardFace(record, agents);
  let step = 0;
  const lines = body.split("\n").map((line) => ({ line, step: STEP_LINE.test(line) ? ++step : 0 }));
  const shownSteps = allSteps ? step : STEPS_SHOWN;
  const more = step - STEPS_SHOWN;
  const answer = async (input: NotificationAnswerInput, label: string) => {
    onLog?.("CLICK", { target: "answer", option: input.optionId ?? input.option ?? null, label });
    if (record.id === FOCUS_PREVIEW_ID) { setSent(t("Test message: nothing was sent.")); onLog?.("ANSWERED", { ok: true, preview: true, option: input.optionId ?? input.option ?? null }); return; }
    setBusy(true);
    setError(null);
    try {
      const result = await api.answerNotification(record.id, input);
      setSent(result.display);
      onLog?.("ANSWERED", { ok: true, option: input.optionId ?? input.option ?? null, display: result.display ?? null });
      await refreshNotifications();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message);
      onLog?.("ANSWERED", { ok: false, option: input.optionId ?? input.option ?? null, error: message });
    } finally {
      setBusy(false);
    }
  };
  const details = Boolean(body) && body !== question;
  const click = (target: string, apply: () => void) => () => { onLog?.("CLICK", { target }); apply(); };
  return (
    <div className="nous-focus-card">
      {subject ? <p className="nous-focus-subject"><span className="nous-focus-source">{uiSourceLabel(language, record.source)}</span>{subject}</p> : null}
      {question ? <p className="nous-focus-question">{question}</p> : null}
      <NeedsYouFiles item={record} />
      {sent ? <p className="nous-focus-sent" role="status"><Check aria-hidden="true" />{sent}</p> : (
        <div className="nous-focus-answers">
          {details ? (
            <button type="button" className="nous-focus-details nous-focus-link" data-nous-focus="details" aria-expanded={open}
              onClick={click(open ? "details-close" : "details-open", () => setOpen(!open))}>
              <span>{t("Details")}</span><ChevronDown aria-hidden="true" />
            </button>
          ) : null}
          <span className="nous-focus-spacer" />
          {answers.map(({ key, label, input, primary }) => (
            <button key={key} type="button" className={primary ? "nous-focus-go" : undefined} disabled={busy} onClick={() => void answer(input, label)}>{label}</button>
          ))}
        </div>
      )}
      {open ? (
        <div className="nous-focus-reason" aria-label={t("Details")}>
          <p>{lines.filter((entry) => entry.step <= shownSteps).map((entry) => entry.line).join("\n")}</p>
          {more > 0 ? <button type="button" className="nous-focus-more nous-focus-link" onClick={click(allSteps ? "fewer-steps" : "more-steps", () => setAllSteps(!allSteps))}>
            {allSteps ? t("Fewer steps") : more === 1 ? t("1 more step") : t("{count} more steps", { count: more })}</button> : null}
        </div>
      ) : null}
      {error ? <p className="nous-focus-error" role="alert">{error}</p> : null}
    </div>
  );
}
