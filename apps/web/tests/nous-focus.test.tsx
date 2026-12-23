import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsYouCardTexts, needsYouPlace, type Pane, type Room, type SpaceNotification } from "@space/contracts";
import type { SideSurface } from "../src/features/docks/dock-types.js";
import { BROWSER_PANE_ACTION_EVENT, publishBrowserPaneControl, registerBrowserPaneEventTarget, type BrowserPaneActionDetail } from "../src/features/browser-pane/events.js";
import { REVEAL_TRIES_MS, useNousFocus } from "../src/features/nous-focus/NousFocus.js";
import { clampBounds, FLOAT_BOUNDS_KEY, LIVE_LANES, readFloatBounds, resizeBounds, toPage } from "../src/features/nous-focus/NousFloat.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NotificationToastHost } from "../src/features/notifications/NotificationToastHost.js";
import { dropNeedsYouPeek } from "../src/features/needs-you/needs-you-view.js";
import { PEEK_SENT_MS } from "../src/features/needs-you/NeedsYouPeek.js";
import { forwardNousPaneBoardEvents, NOUS_FOCUS_PHASE_EVENT, NOUS_PANE_BOARD_EVENT, requestNousFocus, writeNousFocusEnabled } from "../src/features/nous-focus/nous-focus-events.js";
import { deliverNotifications } from "../src/features/notifications/notification-delivery.js";
import { peekNotificationStore, refreshNotifications, resetNotificationStore } from "../src/features/notifications/notification-store.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
import { announceAgentLanguage, announceUiLanguage, ensureUiLanguagePack } from "../src/features/ui-language/ui-language.js";
import { reportCoreApiFailure, reportCoreApiSuccess, resetCoreApiAvailability } from "../src/core-api-state.js";

vi.mock("../src/features/desktop-widgets/audio-chime.js", () => ({ playChime: vi.fn() }));

// Needs you (operator request 2026-10-24): a notification on a pane whose kind needs the operator brings them there and back, only on their click
// (plan clipboard:ytwWl09xNH0Z: a new card shows in the small window, NeedsYouPeek, and nothing moves by itself).
const rooms = [{ id: "room:home000001", name: "Home" }, { id: "room:work000001", name: "Work" }] as Room[];
const pane = (id: string, roomId: string, paneName: string, patch: Partial<Pane> = {}) =>
  ({ id, roomId, paneName, title: paneName, isMaximized: false, isMinimized: false, isClosed: false, ...patch }) as Pane;
const HOME_MAX = "pane:homemax0001";
const EMMA = "pane:emma0000001";
const CODY = "pane:cody0000001";
const at = "2026-10-24T08:00:00.000Z";
const needsYou = (id: string, patch: Partial<SpaceNotification> = {}): SpaceNotification => ({
  id: `notification:${id}`, ownerUserId: "user:operator", roomId: "room:work000001", paneId: EMMA, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
  title: "Emma needs you", body: "Pick the colour", link: { roomId: "room:work000001", paneId: EMMA }, dedupeKey: `agent:needs-you:${EMMA}`, status: "OPEN", payload: {},
  createdAt: at, updatedAt: at, readAt: null, ackedAt: null, resolvedAt: null, ...patch
});

/** A card with somewhere to go in Space (its target): a bare agent card on a CLI pane has none (operator 3/11 19:25 BKK). */
const there = (id: string, patch: Partial<SpaceNotification> = {}) => needsYou(id, { link: { roomId: "room:work000001", paneId: EMMA, target: "activity" }, ...patch });
// The window waits while he types and the last key is module state: each test's clock starts an hour after the last one's.
let clockHours = 0;

const calls: string[] = [];
let place: unknown = {};
let activity: Record<string, string> = {};
let handoffStatus: string | null = null;
let emmaMode: Pane["mode"] = "TERMINAL";
let emmaClosed = false;
/** false: the room's panes have not loaded (Space restarting). */
let emmaLoaded = true;
let records: SpaceNotification[] = [];
let visibility = "visible";
/** Nous's dock is fullscreen on this screen. */
let nousFullscreen = false;
/** The shell's reload after a reopen (PANE_UPDATED): Emma shows open. */
let reopenEmma: () => void = () => undefined;

function Harness() {
  const [selectedRoomId, setRoom] = useState<string | null>("room:home000001");
  const [selectedPaneId, setPane] = useState<string | null>(HOME_MAX);
  const [panes, setPanes] = useState<Pane[]>([pane(HOME_MAX, "room:home000001", "Andy", { isMaximized: true }), pane(EMMA, "room:work000001", "Emma", { mode: emmaMode, isClosed: emmaClosed }),
    pane(CODY, "room:work000001", "Cody", { mode: "BROWSER" })]);
  const [dock, setDock] = useState<{ surface: SideSurface; open: boolean }>({ surface: "nous", open: true });
  reopenEmma = () => setPanes((current) => current.map((item) => item.id === EMMA ? { ...item, isClosed: false } : item));
  const element = useNousFocus({
    rooms, panes: emmaLoaded ? panes : panes.filter((item) => item.id !== EMMA), selectedRoomId, selectedPaneId,
    selectRoom: async (roomId) => { calls.push(`room ${roomId}`); setRoom(roomId); },
    selectPane: (id) => { calls.push(`select ${id}`); setPane(id); },
    // As the shell's toggleMaximize: one maximized pane on screen.
    toggleMaximize: async (target) => {
      calls.push(`${target.isMaximized ? "unmax" : "max"} ${target.id}`);
      setPanes((current) => current.map((item) => item.id === target.id ? { ...item, isMaximized: !target.isMaximized } : !target.isMaximized ? { ...item, isMaximized: false } : item));
    },
    restorePane: async (target) => { calls.push(`restore ${target.id}`); },
    sideSurfaces: { activeSideSurface: dock.surface, isSideSurfaceOpen: dock.open, openSideSurface: (surface) => { calls.push(`dock ${surface}`); setDock({ surface, open: true }); } }
  });
  return <>{element}<NotificationToastHost />
    <button type="button" onClick={() => setRoom("room:home000001")}>Switch myself</button>
    <button type="button" onClick={() => setDock((current) => ({ ...current, open: false }))}>Close dock</button>
    <input aria-label="Draft" />
    <section data-space-pane-id={EMMA}>
      {emmaMode === "TERMINAL" ? <textarea className="xterm-helper-textarea" aria-label="Emma terminal" /> : null}
    </section>
    <section data-space-pane-id={CODY} />
    {nousFullscreen ? <section className="dock-panel nous-dock is-fullscreen" aria-label="Nous" /> : null}
    <input aria-label="Elsewhere" />
  </>;
}

const deliver = (record: SpaceNotification) => act(async () => { records = [record]; deliverNotifications([record], null); });
/** The small window a new card arrives in (null when none shows). */
const peek = () => screen.queryByRole("status", { name: "Needs you" });
const takeMeThere = () => act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true }));
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The visit bar's log lines sent so far (POST /api/notifications/focus-log). */
const logged = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/focus-log"))
  .map(([, init]) => JSON.parse(String(init?.body)) as { event: string; notificationId: string | null; fields: Record<string, unknown> });
const fetched = (suffix: string) => vi.mocked(fetch).mock.calls.some(([url]) => decodeURIComponent(String(url)).includes(suffix));
const actions: BrowserPaneActionDetail[] = [];
const onAction = (event: Event) => actions.push((event as CustomEvent<BrowserPaneActionDetail>).detail);

beforeEach(() => {
  // Browser action queues outlive a component mount; these fixtures reuse a pane id, so drain the previous fixture first.
  registerBrowserPaneEventTarget(EMMA)();
  installSpaceRuntime(liveRuntime);
  vi.useFakeTimers({ now: Date.now() + ++clockHours * 3_600_000 });
  calls.length = 0;
  actions.length = 0;
  dropNeedsYouPeek();
  activity = {};
  handoffStatus = null;
  emmaMode = "TERMINAL";
  emmaClosed = false;
  emmaLoaded = true;
  records = [];
  place = {};
  visibility = "visible";
  nousFullscreen = false;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
  writeNousFocusEnabled(true);
  resetNotificationStore("user:operator");
  window.addEventListener(BROWSER_PANE_ACTION_EVENT, onAction);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = decodeURIComponent(String(input));
    if (url.endsWith("/dashboard-agents")) return Response.json({ data: [], activity });
    if (url.endsWith("/browser/handoff")) {
      return handoffStatus ? Response.json({ handoff: { status: handoffStatus, expiresAt: "2099-01-01T00:00:00.000Z" } }) : Response.json({ error: "none" }, { status: 404 });
    }
    // One frame, then the long poll waits.
    if (url.includes("/teleport/frame")) return url.endsWith("after=0") ? Response.json({ frame: { sequence: 1, data: "AAAA", mimeType: "image/jpeg", width: 412, height: 800, capturedAt: at } }) : new Promise<Response>(() => undefined);
    if (url.endsWith("/reveal")) return Response.json({ revealed: "recaptcha" });
    if (url.endsWith("/place")) return Response.json(place);
    if (/\/notifications\/notification:[^/]+\/answer$/.test(url)) return Response.json({ routed: "NOUS", display: "Going to Emma.", notification: null });
    if (url.includes("/notifications/pending")) return Response.json({ total: records.length, bySource: {}, byRoom: {}, byPane: {}, latest: records.filter((item) => item.status === "OPEN") });
    const settled = /\/notifications\/(notification:[^/]+)\/(ack|read)$/.exec(url);
    if (settled) {
      records = records.map((item) => item.id === settled[1] ? { ...item, status: settled[2] === "ack" ? "ACKED" : "READ" } : item);
      return Response.json({ notification: records.find((item) => item.id === settled[1]) ?? null });
    }
    const one = /\/notifications\/(notification:[^/?]+)$/.exec(decodeURIComponent(url));
    if (one) return Response.json({ notification: records.find((item) => item.id === one[1]) ?? null });
    if (url.includes("/notifications")) return Response.json({ notifications: records });
    return Response.json({});
  }));
});
afterEach(() => {
  window.removeEventListener(BROWSER_PANE_ACTION_EVENT, onAction); publishBrowserPaneControl(EMMA, false); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  (document.activeElement as HTMLElement | null)?.blur?.(); delete (document as { visibilityState?: string }).visibilityState;
});

describe("Needs you brings the operator to a pane", () => {
  it("R27-2: going to a Nous card that offers Go now is that answer (scored by the server), not a bare read", async () => {
    // Mercor card 11:52 (1/11) went unscored; the operator answered «open the page and go to the point» 2/2.
    render(<Harness />);
    await deliver(there("g1", { source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: `nous:pane:${EMMA}`,
      payload: { ask: { question: "Sign in to Mercor", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } } } }));
    fireEvent.click(within(peek()!).getByRole("button", { name: "Go to pane" }));
    await advance(300);
    expect(calls).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
    const answered = vi.mocked(fetch).mock.calls.find(([url]) => decodeURIComponent(String(url)).includes("/notifications/notification:g1/answer"));
    expect(JSON.parse(String(answered?.[1]?.body))).toEqual({ optionId: "o0" });
    expect(fetched("/notifications/notification:g1/read")).toBe(false);
  });

  it("operator 3/11 19:25 and 19:30 BKK: a delivered needs-you only shows the small window; 60 s later nothing moved and his focus is where it was", async () => {
    render(<Harness />);
    const own = screen.getByRole("button", { name: "Switch myself" });
    own.focus();
    await deliver(there("n0"));
    const window = peek()!;
    expect(within(window).getByRole("article", { name: "Emma needs you" })).toBeTruthy();
    // One answer and Details; the rest waits behind Details.
    expect(within(window).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(["Later", "Go to pane", "1 more answer", "Details"]);
    expect(peekNotificationStore().toasts).toEqual([]);
    await advance(60_000);
    expect(calls).toEqual([]);
    expect(document.activeElement).toBe(own);
    // Operator 13/12: it stays until he closes it; the card waits unread.
    expect(peek()).toBeTruthy();
    expect(fetched("/notifications/notification:n0/read")).toBe(false);
  });

  it("operator 3/11 19:25 and 19:30 BKK: his Go to pane goes; when the card resolves the bar says Done and nothing comes back by itself", async () => {
    const phases: string[] = [];
    window.addEventListener(NOUS_FOCUS_PHASE_EVENT, (event) => phases.push((event as CustomEvent<string>).detail));
    render(<Harness />);
    await deliver(there("n1"));
    await advance(19_000);
    expect(calls).toEqual([]);
    fireEvent.click(within(peek()!).getByRole("button", { name: "Go to pane" }));
    await advance(100);
    expect(calls).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
    expect(peek()).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Emma terminal"));
    // Visited is seen: no other tab or reload offers it again.
    expect(fetched("/notifications/notification:n1/read")).toBe(true);
    const bar = screen.getByRole("status");
    expect(bar.textContent).toContain("Emma needs you");
    // Resolved elsewhere: the bar says Done, the way back stays his, nothing moves.
    calls.length = 0;
    records = [there("n1", { status: "RESOLVED" })];
    await act(() => refreshNotifications());
    await advance(60_000);
    expect(calls).toEqual([]);
    expect(bar.textContent).toContain("Done");
    fireEvent.click(screen.getByRole("button", { name: "Back to Nous" }));
    await advance(0);
    expect(calls).toEqual([`unmax ${EMMA}`, "room room:home000001", `max ${HOME_MAX}`, `select ${HOME_MAX}`, "dock nous"]);
    expect(phases).toEqual(["go", "back"]);
    expect(screen.queryByRole("button", { name: "Back to Nous" })).toBeNull();
  });

  it("operator 3/11 19:30 BKK: no window pops while he types (a draft, the terminal); it shows once he stops; Later marks the record read", async () => {
    render(<Harness />);
    screen.getByLabelText("Draft").focus();
    await deliver(there("typed1"));
    await advance(5_000);
    expect(peek()).toBeNull();
    screen.getByLabelText("Draft").blur();
    await advance(300);
    expect(peek()).toBeTruthy();
    fireEvent.click(within(peek()!).getByRole("button", { name: "Later" }));
    expect(peek()).toBeNull();
    await advance(0);
    expect(fetched("/notifications/notification:typed1/read")).toBe(true);
    // Keys in a terminal are typing too (its hidden input is always focused, so only its recent keys count).
    fireEvent.keyDown(screen.getByLabelText("Emma terminal"), { key: "a" });
    await deliver(there("typed2"));
    expect(peek()).toBeNull();
    await advance(2_300);
    expect(peek()).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("design §3.1: one window for many, the newest first; a newer card never replaces the one under the pointer; it stays until he closes it (operator 13/12)", async () => {
    render(<Harness />);
    await deliver(there("a1", { title: "First card" }));
    await act(async () => { records = [there("a2", { title: "Second card", createdAt: "2026-10-24T08:01:00.000Z" }), ...records]; deliverNotifications([records[0]!], null); });
    expect(within(peek()!).getByRole("article").getAttribute("aria-label")).toBe("Second card");
    expect(peek()!.textContent).toContain("1 more wait for you");
    fireEvent.pointerEnter(peek()!);
    await act(async () => { records = [there("a3", { title: "Third card", paneId: CODY, link: { roomId: "room:work000001", paneId: CODY, target: "activity" } }), ...records]; deliverNotifications([records[0]!], null); });
    expect(within(peek()!).getByRole("article").getAttribute("aria-label")).toBe("Second card");
    await advance(40_000);
    expect(peek()).toBeTruthy();
    fireEvent.pointerLeave(peek()!);
    await advance(120_000);
    expect(peek()).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("operator 3/11 19:30 BKK: the window lets a card go the moment it is resolved or answered elsewhere", async () => {
    render(<Harness />);
    await deliver(there("r1"));
    expect(peek()).toBeTruthy();
    records = [there("r1", { status: "RESOLVED" })];
    await act(() => refreshNotifications());
    await advance(0);
    expect(peek()).toBeNull();
    await deliver(there("r2"));
    records = [there("r2", { status: "READ", payload: { answer: { text: "Failed", at, routed: "NOUS" } } })];
    await act(() => refreshNotifications());
    await advance(0);
    expect(peek()).toBeNull();
    expect(calls).toEqual([]);
  });

  it("operator 3/11 19:25 and 19:30 BKK: a card with nothing to do in Space (a phone's steps) offers no Go, even from a click; «Το έκανα, όλα καλά» goes as his words and closes it; its steps wait behind Details", async () => {
    announceAgentLanguage("el");
    try {
      render(<Harness />);
      const card = needsYou("phone", { source: "NOUS", kind: "NEEDS_HANDS", title: "SpaceApp 0.2.13: update on the phone", body: "Update SpaceApp on the phone\n1. Open the Play Store.\n2. Update SpaceApp.",
        payload: { paneMode: "APP_STUDIO", ask: { question: "Is SpaceApp 0.2.13 on the phone?", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } } } });
      records = [card];
      // A click that asks to go there shows the card instead: it has nowhere to go.
      await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: card }));
      await advance(1_000);
      expect(calls).toEqual([]);
      const window = peek()!;
      expect(window.querySelector("[data-needs-you-place]")?.getAttribute("data-needs-you-place")).toBe("OFF_SPACE");
      expect(within(window).queryByRole("button", { name: /Go to pane|Go now/ })).toBeNull();
      expect(within(window).queryByRole("button", { name: "Χρειάζομαι οδηγίες" })).toBeNull();
      expect(window.textContent).toContain("Is SpaceApp 0.2.13 on the phone?");
      expect(window.textContent).not.toContain("Open the Play Store");
      fireEvent.click(within(window).getByRole("button", { name: "Details" }));
      fireEvent.click(within(window).getByRole("button", { name: "More" }));
      expect(window.textContent).toContain("Open the Play Store.");
      // Plan clipboard:va__qa_eBMYr: a problem is his words in the field, its hint in the agents' language.
      expect((within(window).getByRole("textbox", { name: "What went wrong?" }) as HTMLInputElement).placeholder).toBe("Υπάρχει πρόβλημα; γράψ' το");
      fireEvent.click(within(window).getByRole("button", { name: "Το έκανα, όλα καλά" }));
      await advance(0);
      const sent = vi.mocked(fetch).mock.calls.find(([url]) => decodeURIComponent(String(url)).endsWith("notification:phone/answer"));
      expect(JSON.parse(String(sent?.[1]?.body))).toEqual({ text: "Done, all good" });
      expect(window.textContent).toContain("Going to Emma.");
      await advance(PEEK_SENT_MS);
      expect(peek()).toBeNull();
      expect(calls).toEqual([]);
    } finally {
      announceAgentLanguage("en");
    }
  });
  it("keeps the toast when this device turned the setting off, shows no banner for the pane already on screen, and Take me there goes at once", async () => {
    render(<Harness />);
    writeNousFocusEnabled(false);
    await deliver(needsYou("n1"));
    expect(peek()).toBeNull();
    expect(peekNotificationStore().toasts.map((toast) => toast.id)).toEqual(["notification:n1"]);
    writeNousFocusEnabled(true);
    await takeMeThere();
    await advance(0);
    expect(calls).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
    // Already there with nothing over the pane: no window; the bar shows the newest request instead, and stays after it resolves.
    fireEvent.click(screen.getByRole("button", { name: "Close dock" }));
    await deliver(there("n2"));
    expect(peek()).toBeNull();
    records = [there("n2", { status: "RESOLVED" })];
    await act(() => refreshNotifications());
    await advance(5_000);
    expect(calls).not.toContain("room room:home000001");
  });

  it("acknowledges the record on the operator's Enter inside the terminal pane and stays there; Enter elsewhere changes nothing", async () => {
    render(<Harness />);
    await deliver(there("n1"));
    fireEvent.click(within(peek()!).getByRole("button", { name: "Go to pane" }));
    await advance(0);
    calls.length = 0;
    fireEvent.keyDown(screen.getByLabelText("Elsewhere"), { key: "Enter" });
    await advance(2_000);
    expect(fetched("/notifications/notification:n1/ack")).toBe(false);
    fireEvent.keyDown(screen.getByLabelText("Emma terminal"), { key: "Enter" });
    await advance(0);
    expect(fetched("/notifications/notification:n1/ack")).toBe(true);
    await advance(5_000);
    expect(calls).toEqual([]);
    expect(screen.getByRole("button", { name: "Back to Nous" })).toBeTruthy();
  });
  it("takes a requested copilot handoff through the browser action and releases it on Back", async () => {
    emmaMode = "FREELANCE_COPILOT";
    handoffStatus = "REQUESTED";
    render(<Harness />);
    const unregister = registerBrowserPaneEventTarget(EMMA);
    await deliver(needsYou("h1", { source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", title: "Upwork: tick the box", dedupeKey: `browser-handoff:${EMMA}` }));
    expect(within(peek()!).getByRole("article", { name: "Upwork: tick the box" })).toBeTruthy();
    fireEvent.click(within(peek()!).getByRole("button", { name: "Go to pane" }));
    await advance(100);
    expect(actions).toEqual([{ paneId: EMMA, action: "handoff", roomId: "room:work000001" }]);
    actions.length = 0;
    publishBrowserPaneControl(EMMA, true);
    fireEvent.click(screen.getByRole("button", { name: "Back to Nous" }));
    await advance(0);
    expect(actions).toEqual([{ paneId: EMMA, action: "release" }]);
    unregister();
  });

  it("operator nous_msg:4b36b80e: the Nous app's Go now opens Space with ?needsYou=<id>, which goes to the handoff's own tab once", async () => {
    emmaMode = "JOB_APPLY";
    handoffStatus = "REQUESTED";
    const unregister = registerBrowserPaneEventTarget(EMMA);
    records = [needsYou("h2", { source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", title: "Finn: sign in to google.com", dedupeKey: `browser-handoff:${EMMA}`,
      link: { roomId: "room:work000001", paneId: EMMA, target: "tab:page-google" } })];
    window.history.replaceState(null, "", "/?needsYou=notification%3Ah2&keep=1");
    render(<Harness />);
    await advance(300);
    expect(window.location.search).toBe("?keep=1");
    expect(calls.slice(0, 3)).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
    expect(actions).toContainEqual({ paneId: EMMA, action: "show_page", pageId: "page-google" });
    expect(actions).toContainEqual({ paneId: EMMA, action: "handoff", roomId: "room:work000001" });
    window.history.replaceState(null, "", "/");
    unregister();
  });

  it("operator 2/11 13:15 BKK: Go to pane on a card a CLI raised about a page opens the browser pane holding it, at its tab, never the CLI", async () => {
    // The Patreon card on Crypto/Max opened that CLI; the filled-in payouts page was in Crypto/Cody's browser.
    render(<Harness />);
    const unregister = registerBrowserPaneEventTarget(CODY);
    const record = needsYou("p1", { source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: `nous:pane:${EMMA}`, link: { roomId: "room:work000001", paneId: EMMA, target: "url:https://www.patreon.com/payouts" },
      payload: { browserPage: { roomId: "room:work000001", paneId: CODY, target: "tab:page-payouts" } } });
    records = [record];
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: record }));
    await advance(200);
    expect(calls).toEqual(["room room:work000001", `max ${CODY}`, `select ${CODY}`]);
    expect(actions).toContainEqual({ paneId: CODY, action: "show_page", pageId: "page-payouts" });
    expect(actions.some((action) => action.paneId === EMMA)).toBe(false);
    unregister();
  });

  it("operator 9/11 13:31 BKK: Go now asks the server where the card's page is now and lands on that browser and tab, never the CLI or a stale browser page", async () => {
    // The Iris card on the CLI Df/Iris: its tab was held by Df/Zoe; the browser page kept on raise was stale.
    render(<Harness />);
    const unregister = registerBrowserPaneEventTarget(CODY);
    const record = needsYou("iris", { link: { roomId: "room:work000001", paneId: EMMA, target: "tab:B6DF" },
      payload: { browserPage: { roomId: "room:work000001", paneId: EMMA, target: "tab:gone" } } });
    records = [record];
    place = { page: true, place: { roomId: "room:work000001", paneId: CODY, target: "tab:B6DF" }, url: "https://iris.example/verify" };
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: record }));
    await advance(200);
    expect(fetched("/notifications/notification:iris/place")).toBe(true);
    expect(calls).toEqual(["room room:work000001", `max ${CODY}`, `select ${CODY}`]);
    expect(actions).toContainEqual({ paneId: CODY, action: "show_page", pageId: "B6DF", url: "https://iris.example/verify" });
    expect(actions.some((action) => action.paneId === EMMA)).toBe(false);
    unregister();
  });

  it("nous_msg:c2e18abc: no browser holds the card's page and it has no address: Go still opens the card's own pane (no dead tab); only a gone pane says the page is no longer open", async () => {
    render(<Harness />);
    const record = needsYou("fal", { source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: `nous:pane:${EMMA}`, link: { roomId: "room:work000001", paneId: EMMA, target: "tab:82CA" } });
    records = [record];
    place = { page: true, place: null, url: null };
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: record }));
    await advance(200);
    expect(calls).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
    expect(actions.some((action) => "pageId" in action)).toBe(false);
    expect(screen.queryByText(/This page is no longer open/)).toBeNull();
    // The place route resolved it; a read or Go now answer must not reopen it.
    expect(fetched("/notifications/notification:fal/read") || fetched("/notifications/notification:fal/answer")).toBe(false);
  });

  it("nous_msg:c2e18abc: the card's page and its own pane are both gone: nothing moves and it says the page is no longer open", async () => {
    emmaClosed = true;
    render(<Harness />);
    const record = needsYou("fal2", { source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: `nous:pane:${EMMA}`, link: { roomId: "room:work000001", paneId: EMMA, target: "tab:82CA" } });
    records = [record];
    place = { page: true, place: null, url: null };
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: record }));
    await advance(200);
    expect(actions).toEqual([]);
    expect(screen.getByRole("alert").textContent).toContain("This page is no longer open");
  });

  it("operator 3/11 12:40 and 19:25 BKK: the way back names the card in his language, its question and answers at hand, the rest (3 steps, then more) on Details; the page lands on its reCAPTCHA", async () => {
    // Emergent Ventures (notification:df8dbfac3e6340b18992c6c1): Go now opened the long filled form at its top; reCAPTCHA and Submit waited at the bottom.
    announceUiLanguage("el"); announceAgentLanguage("el");
    try {
      render(<Harness />);
      const unregister = registerBrowserPaneEventTarget(CODY);
      const card = needsYou("ev1", { source: "NOUS", kind: "NEEDS_HANDS", paneId: CODY, dedupeKey: `nous:pane:${CODY}`, title: "Emergent Ventures: reCAPTCHA and Submit",
        body: "• Tick the reCAPTCHA and press Submit\n  1. one\n  2. two\n  3. three\n  4. four\n  5. five\n\nChecked first:\n- the form is filled",
        link: { roomId: "room:work000001", paneId: CODY, target: "tab:page-form" },
        payload: { ask: { question: "Tick the reCAPTCHA and press Submit", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } } } });
      const record = { ...card, payload: { ...card.payload, translated: { language: "el", from: needsYouCardTexts(card).from, title: "Emergent Ventures: reCAPTCHA και Υποβολή",
        body: "• Τσέκαρε το reCAPTCHA και πάτα Υποβολή\n  1. ένα\n  2. δύο\n  3. τρία\n  4. τέσσερα\n  5. πέντε", question: "Τσέκαρε το reCAPTCHA και πάτα Υποβολή",
        options: ["Πήγαινε τώρα", "Απέτυχε", "Χρειάζομαι οδηγίες"] } } } as SpaceNotification;
      records = [record];
      await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true, notification: record }));
      await advance(200);
      const bar = screen.getByRole("status");
      expect(screen.getByRole("button", { name: "Πίσω στο Nous" })).toBeTruthy();
      // The proofs press Back, the card, Stay and Details by role in any language (stable 3/11: a class-and-order selector hit the title).
      const roles = () => [...bar.querySelectorAll<HTMLElement>("[data-nous-focus]")].map((button) => [button.dataset.nousFocus, button.getAttribute("aria-expanded")]);
      // Closed (design §3.4): Back, the title on one line, the card's toggle and Stay.
      expect(roles()).toEqual([["back", null], ["card", "false"], ["stay", null]]);
      expect(bar.textContent).toContain("Emergent Ventures: reCAPTCHA και Υποβολή");
      expect(bar.textContent).not.toContain("Τσέκαρε το reCAPTCHA και πάτα Υποβολή");
      fireEvent.click(screen.getByRole("button", { name: "Λεπτομέρειες" }));
      expect(roles()).toEqual([["back", null], ["card", "true"], ["stay", null], ["details", "false"]]);
      expect(bar.textContent).toContain("Τσέκαρε το reCAPTCHA και πάτα Υποβολή");
      expect(bar.textContent).not.toContain("1. ένα");
      expect(bar.textContent).not.toContain("Πήγαινε τώρα");
      fireEvent.click(bar.querySelector<HTMLElement>('[data-nous-focus="details"]')!);
      expect(bar.textContent).toContain("3. τρία");
      expect(bar.textContent).not.toContain("4. τέσσερα");
      expect(bar.textContent).not.toContain("Checked first");
      fireEvent.click(screen.getByRole("button", { name: "2 ακόμη βήματα" }));
      expect(bar.textContent).toContain("5. πέντε");
      // The tab named by the card is shown, then its reCAPTCHA scrolled into view, once.
      expect(actions).toContainEqual({ paneId: CODY, action: "show_page", pageId: "page-form" });
      await advance(REVEAL_TRIES_MS[0]!);
      expect(vi.mocked(fetch).mock.calls.filter(([url]) => decodeURIComponent(String(url)).endsWith(`/panes/${CODY}/browser/pages/page-form/reveal`))).toHaveLength(1);
      await advance(REVEAL_TRIES_MS[1]!);
      expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/reveal"))).toHaveLength(1);
      // He answers from the bar the way the Needs you card does.
      fireEvent.click(screen.getByRole("button", { name: "Απέτυχε" }));
      await advance(0);
      expect(vi.mocked(fetch).mock.calls.some(([url, init]) => decodeURIComponent(String(url)).endsWith(`${record.id}/answer`) && JSON.parse(String(init?.body ?? "{}")).optionId === "o1")).toBe(true);
      unregister();
    } finally {
      announceUiLanguage("en"); announceAgentLanguage("en");
    }
  });

  it("takes a plain Browser pane's requested handoff through the pane action", async () => {
    emmaMode = "BROWSER";
    handoffStatus = "REQUESTED";
    render(<Harness />);
    const unregister = registerBrowserPaneEventTarget(EMMA);
    await takeMeThere();
    await advance(0);
    expect(actions).toEqual([{ paneId: EMMA, action: "handoff", roomId: "room:work000001" }]);
    unregister();
  });

  it("operator nous_msg:42ec5f5c: a handoff another CLI raises on the browser a visit is on still offers Go to the page, and only his click takes the pane and tab", async () => {
    // 6/11: Leo (Claude) left a visit on the PayPal browser; Kate (Gemini CLI) then asked for the code through the same handoff route, the Nous dock open.
    emmaMode = "BROWSER";
    handoffStatus = "REQUESTED";
    render(<Harness />);
    const unregister = registerBrowserPaneEventTarget(EMMA);
    await takeMeThere();
    await advance(0);
    calls.length = 0;
    actions.length = 0;
    const handoff = needsYou("h2", { source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", title: "Enter the PayPal code", dedupeKey: `browser-handoff:${EMMA}`,
      link: { roomId: "room:work000001", paneId: EMMA, target: "tab:page-paypal" }, payload: { site: "paypal.com" } });
    expect(needsYouPlace(handoff, "BROWSER")).toBe("PANE");
    await deliver(handoff);
    expect(within(peek()!).getByRole("button", { name: "Go to the page" })).toBeTruthy();
    await advance(19_000);
    expect(calls).toEqual([]);
    expect(actions).toEqual([]);
    fireEvent.click(within(peek()!).getByRole("button", { name: "Go to the page" }));
    await advance(200);
    expect(actions).toContainEqual({ paneId: EMMA, action: "handoff", roomId: "room:work000001" });
    unregister();
  });

  it("focuses the copilot answer instead of its terminal or an unrelated browser handoff", async () => {
    emmaMode = "JOB_APPLY";
    render(<Harness />);
    const answer = document.createElement("input");
    answer.setAttribute("aria-label", "Copilot answer");
    const pending = document.createElement("section");
    pending.className = "jc-pending";
    pending.append(answer);
    document.querySelector(`[data-space-pane-id="${EMMA}"]`)!.append(pending);
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true,
      notification: needsYou("question", { source: "JOB_COPILOT", kind: "QUESTION", link: { roomId: "room:work000001", paneId: EMMA, target: "question:one" } }) }));
    await advance(200);
    expect(document.activeElement).toBe(answer);
    expect(calls).not.toContain("take control");
  });

  it("reports an unavailable pane without marking its request seen", async () => {
    emmaClosed = true;
    render(<Harness />);
    await deliver(there("closed"));
    fireEvent.click(within(peek()!).getByRole("button", { name: "Go to pane" }));
    await advance(0);
    expect(screen.getByRole("alert").textContent).toContain("no longer available");
    expect(fetched("/notifications/notification:closed/read")).toBe(false);
  });

  it("operator 8/12: Go on a card whose pane closed opens that pane again and goes there", async () => {
    emmaClosed = true;
    const base = vi.mocked(fetch).getMockImplementation()!;
    const closed = pane(EMMA, "room:work000001", "Emma", { isClosed: true });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = decodeURIComponent(String(input));
      if (url.includes("includeClosed")) return Response.json({ data: [closed] });
      if (init?.method === "PATCH" && url.endsWith(`/panes/${EMMA}`)) { reopenEmma(); return Response.json({ ...closed, ...JSON.parse(String(init.body)) }); }
      return base(input, init);
    });
    render(<Harness />);
    await takeMeThere();
    await advance(500);
    const patch = vi.mocked(fetch).mock.calls.find(([url, init]) => init?.method === "PATCH" && decodeURIComponent(String(url)).endsWith(`/panes/${EMMA}`));
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ isClosed: false });
    expect(calls).toContain(`select ${EMMA}`);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Operator nous_msg:4031716d (9/11 13:29 BKK, video: Go now to a pane that was gone, 5 s later his 2FA typing in that room was cut by a jump back).
  it("a Go whose pane never comes keeps him where he is: the alert and Back to Nous, which only his click takes", async () => {
    emmaLoaded = false;
    render(<Harness />);
    await takeMeThere();
    await advance(5_100);
    expect(screen.getByRole("alert").textContent).toContain("no longer available");
    expect(calls).toEqual(["room room:work000001"]);
    await advance(60_000);
    expect(calls).toEqual(["room room:work000001"]);
    fireEvent.click(screen.getByRole("button", { name: "Back to Nous" }));
    await advance(0);
    expect(calls).toEqual(["room room:work000001", "room room:home000001", `select ${HOME_MAX}`, "dock nous"]);
  });

  it("nous_msg:1be51d08: a Go that a Space restart stopped says it is reconnecting, not gone, and goes once Space answers", async () => {
    const answer = vi.mocked(fetch).getMockImplementation()!;
    // Down, the visit bar's log line fails as every request would (13/12); /readyz keeps failing until the test reports success.
    let down = true;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/readyz") || (down && /\/focus-log|\/auth\/csrf/.test(String(input))) ? new Response(null, { status: 503 }) : answer(input, init));
    emmaLoaded = false;
    render(<Harness />);
    act(() => reportCoreApiFailure());
    await takeMeThere();
    await advance(5_100);
    expect(screen.getByRole("alert").textContent).toContain("SpaceApp is updating… reconnecting");
    expect(calls).not.toContain(`max ${EMMA}`);

    emmaLoaded = true;
    down = false;
    await act(async () => reportCoreApiSuccess());
    await advance(0);
    expect(screen.queryByText(/reconnecting/)).toBeNull();
    expect(calls).toContain(`max ${EMMA}`);
    act(() => resetCoreApiAvailability());
  });

  it("cancels delayed pane focus when the operator chooses Stay", async () => {
    render(<Harness />);
    await takeMeThere();
    fireEvent.click(screen.getByRole("button", { name: "Stay here" }));
    screen.getByLabelText("Elsewhere").focus();
    await advance(200);
    expect(document.activeElement).toBe(screen.getByLabelText("Elsewhere"));
  });

  it("drops the way back when the operator moves away themselves, giving a held browser back", async () => {
    render(<Harness />);
    await takeMeThere();
    await advance(400);
    expect(screen.getByRole("button", { name: "Back to Nous" })).toBeTruthy();
    publishBrowserPaneControl(EMMA, true);
    const unregister = registerBrowserPaneEventTarget(EMMA);
    fireEvent.click(screen.getByRole("button", { name: "Switch myself" }));
    await advance(0);
    expect(screen.queryByRole("button", { name: "Back to Nous" })).toBeNull();
    expect(actions).toEqual([{ paneId: EMMA, action: "release" }]);
    unregister();
  });

  // Stable 2026-10-24: the operator saw no banner; a request the tab could not show was lost for good. The record is the copy now.
  it("shows a request the hidden tab missed in the window once it is visible again (no toast meanwhile), never twice, and one missed while the stream was down", async () => {
    render(<Harness />);
    visibility = "hidden";
    await deliver(needsYou("m1"));
    expect(peek()).toBeNull();
    expect(peekNotificationStore().toasts).toEqual([]);
    visibility = "visible";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await advance(300);
    expect(within(peek()!).getByRole("article", { name: "Emma needs you" })).toBeTruthy();
    fireEvent.click(within(peek()!).getByRole("button", { name: "Later" }));
    await advance(0);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await advance(300);
    expect(peek()).toBeNull();
    expect(calls).toEqual([]);
    records = [needsYou("m2", { source: "MAIL_COPILOT", kind: "QUESTION", title: "Mail Copilot needs you (Mail 5)" })];
    const listeners = new Map<string, EventListener>();
    const stop = forwardNousPaneBoardEvents({ addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener), removeEventListener: (type: string) => listeners.delete(type) } as unknown as EventSource);
    await act(async () => { listeners.get("replay-complete")!(new Event("replay-complete")); });
    await advance(300);
    expect(within(peek()!).getByRole("article", { name: "Mail Copilot needs you (Mail 5)" })).toBeTruthy();
    stop();
  });

  it("a card put off with Later stays out of the window when delivery's copy of the same alert lands late; it alerting again shows it", async () => {
    // Stable 3/11 (PROVE_NOUS_FOCUS): the refresh hands a card to delivery behind a settings read, NousFocus offers it at once; Later fell between.
    render(<Harness />);
    const card = needsYou("late1");
    await deliver(card);
    await advance(300);
    fireEvent.click(within(peek()!).getByRole("button", { name: "Later" }));
    await advance(0);
    expect(peek()).toBeNull();
    await act(async () => { deliverNotifications([card], null); });
    await advance(300);
    expect(peek()).toBeNull();
    await act(async () => { deliverNotifications([{ ...card, payload: { alertAt: "2026-10-24T09:00:00.000Z" } }], null); });
    await advance(300);
    expect(within(peek()!).getByRole("article", { name: "Emma needs you" })).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("nous_msg:8596b29a: in Nous fullscreen Go opens the pane in a floating window and never leaves fullscreen; Open the pane is his click", async () => {
    nousFullscreen = true;
    const phases: string[] = [];
    const onPhase = (event: Event) => phases.push((event as CustomEvent<string>).detail);
    window.addEventListener(NOUS_FOCUS_PHASE_EVENT, onPhase);
    render(<Harness />);
    const posts = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/browser/teleport")).map(([, init]) => JSON.parse(String(init?.body)));
    // A browser pane: its live Teleport.
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true }));
    await advance(0);
    const float = screen.getByRole("dialog", { name: "Cody" });
    expect(calls).toEqual([]);
    expect(phases).toEqual([]);
    expect(posts()[0]).toMatchObject({ on: true });
    expect(within(float).getByRole("img", { name: "Live page" })).toBeTruthy();
    fireEvent.click(within(float).getByRole("button", { name: "Close" }));
    await advance(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts().at(-1)).toEqual({ on: false });
    // Any other pane: its card, and Open the pane goes there (leaving fullscreen, which Back restores).
    const card = there("float", { payload: { ask: { question: "Which colour?", options: ["Go now", "Red"], recommended: "Go now", answer: { kind: "NOUS" } } } });
    records = [card];
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: card }));
    await advance(0);
    const other = screen.getByRole("dialog", { name: "Emma" });
    expect(within(other).queryByRole("img")).toBeNull();
    expect(within(other).getByRole("button", { name: "Red" })).toBeTruthy();
    expect(fetched(`/notifications/${card.id}/answer`)).toBe(true);
    expect(calls).toEqual([]);
    fireEvent.click(within(other).getByText("Open the pane", { selector: "button" }));
    await advance(300);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(phases).toEqual(["go"]);
    expect(calls).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
    window.removeEventListener(NOUS_FOCUS_PHASE_EVENT, onPhase);
  });

  it("operator 13/12: a campaign's Review and approve (leave) goes straight to the pane from Nous fullscreen, no float", async () => {
    nousFullscreen = true;
    const card = there("leave", { payload: { ask: { question: "Approve the campaign?", options: ["Decline"], answer: { kind: "COPILOT_DECISION" } } } });
    records = [card];
    render(<Harness />);
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: card, leave: true }));
    await advance(300);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toEqual(["room room:work000001", `max ${EMMA}`, `select ${EMMA}`]);
  });

  it("5/12 nous_msg:d8ba6f30: in Nous fullscreen a card's url: page floats at that page (a new tab when none is open), never the browser's active tab", async () => {
    // Iris's dev-token card (target url:http://127.0.0.1:4940) floated the browser's GitHub tab.
    nousFullscreen = true;
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/browser/pages")
      ? Response.json(init?.method === "POST" ? { sessionId: "s1", activePageId: "page-dev", pages: [] }
        : { sessionId: "s1", activePageId: "page-github", pages: [{ pageId: "page-github", url: "https://github.com/unocss/unocss/compare", isActive: true }] })
      : base(input, init));
    const posts = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(path)).filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));
    render(<Harness />);
    const record = needsYou("dev", { link: { roomId: "room:work000001", paneId: EMMA, target: "url:http://127.0.0.1:4940" },
      payload: { browserPage: { roomId: "room:work000001", paneId: CODY, target: "url:http://127.0.0.1:4940" } } });
    records = [record];
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true, notification: record }));
    await advance(0);
    expect(screen.getByRole("dialog", { name: "Cody" })).toBeTruthy();
    expect(posts("/browser/pages")).toEqual([{ url: "http://127.0.0.1:4940", activate: true }]);
    expect(posts("/browser/teleport")[0]).toMatchObject({ on: true, pageId: "page-dev" });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Cody" })).getByRole("button", { name: "Close" }));
    await advance(0);
  });

  it("11/12: in Nous fullscreen Reopen the pane on a closed browser starts its browser at the card's page before Teleport", async () => {
    nousFullscreen = true;
    const base = vi.mocked(fetch).getMockImplementation()!;
    // Closing the pane stopped its browser: the session route answers 404 until a start.
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/browser/session") && init?.method !== "POST"
      ? Response.json({ error: "none" }, { status: 404 }) : base(input, init));
    render(<Harness />);
    const record = needsYou("discord", { link: { roomId: "room:work000001", paneId: CODY, target: "url:https://discord.com/login" } });
    records = [record];
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true, notification: record }));
    await advance(0);
    const calls = vi.mocked(fetch).mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url).replace(/^.*\/browser\//, "")}`).filter((call) => /session|teleport$/.test(call));
    expect(calls.slice(0, 3)).toEqual(["GET session", "POST session", "POST teleport"]);
    const start = vi.mocked(fetch).mock.calls.find(([url, init]) => init?.method === "POST" && String(url).endsWith("/browser/session"));
    expect(JSON.parse(String(start?.[1]?.body))).toMatchObject({ targetUrl: "https://discord.com/login" });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Cody" })).getByRole("button", { name: "Close" }));
    await advance(0);
  });

  it("operator 13/12: the Teleport window shows while its browser starts; it opens and its extra polls go out only after that, from the first frame", async () => {
    nousFullscreen = true;
    let started: (response: Response) => void = () => {};
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => !String(input).endsWith("/browser/session") ? base(input, init)
      : init?.method === "POST" ? new Promise<Response>((resolve) => { started = resolve; }) : Response.json({ error: "none" }, { status: 404 }));
    const calls = (pattern: RegExp) => vi.mocked(fetch).mock.calls.filter(([url]) => pattern.test(String(url))).length;
    render(<Harness />);
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true, float: true, url: "https://example.com/" }));
    await advance(0);
    expect(screen.getByRole("dialog", { name: "Cody" })).toBeTruthy();
    expect(calls(/\/teleport(\/frame)?/)).toBe(0);
    await act(async () => started(Response.json({ session: { status: "RUNNING" } })));
    await advance(0);
    expect(calls(/\/teleport\/frame/)).toBeGreaterThanOrEqual(LIVE_LANES);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Cody" })).getByRole("button", { name: "Close" }));
    await advance(0);
  });

  it("11/12: a closed browser whose card has no page starts as it was (no about:blank), so Teleport is not white", async () => {
    nousFullscreen = true;
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/browser/session") && init?.method !== "POST"
      ? Response.json({ error: "none" }, { status: 404 }) : base(input, init));
    render(<Harness />);
    const record = needsYou("discord", { link: { roomId: "room:work000001", paneId: CODY } });
    records = [record];
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true, notification: record }));
    await advance(0);
    const start = vi.mocked(fetch).mock.calls.find(([url, init]) => init?.method === "POST" && String(url).endsWith("/browser/session"));
    expect(JSON.parse(String(start?.[1]?.body))).toEqual({});
    fireEvent.click(within(screen.getByRole("dialog", { name: "Cody" })).getByRole("button", { name: "Close" }));
    await advance(0);
  });

  it("operator 13/12: the Teleport opens in Live mode with no other mode: all its frame polls out and every move of a drag sent with its own time", async () => {
    nousFullscreen = true;
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).endsWith("/browser/control/acquire")
      ? Response.json({ lease: { leaseId: "browser_lease:1", status: "ACTIVE" } }) : base(input, init));
    const polls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/teleport/frame")).length;
    const inputs = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/teleport/input")).map(([, init]) => JSON.parse(String(init?.body)));
    render(<Harness />);
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true }));
    await advance(0);
    const float = screen.getByRole("dialog", { name: "Cody" });
    expect(polls()).toBeGreaterThanOrEqual(LIVE_LANES);
    expect(within(float).queryByRole("switch")).toBeNull();
    const page = within(float).getByRole("img", { name: "Live page" });
    page.getBoundingClientRect = () => ({ left: 0, top: 0, width: 412, height: 800, right: 412, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(page, { clientX: 10, clientY: 100, button: 0, buttons: 1, pointerId: 1 });
    for (const x of [20, 30, 40]) fireEvent.pointerMove(page, { clientX: x, clientY: 100, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(page, { clientX: 40, clientY: 100, pointerId: 1 });
    await advance(0);
    const sent = inputs();
    expect(sent.flatMap((body) => body.inputs.map((item: { eventType: string; touchPoints: Array<{ x: number }> }) => `${item.eventType}:${item.touchPoints[0]?.x ?? ""}`)))
      .toEqual(["touchStart:10", "touchMove:20", "touchMove:30", "touchMove:40", "touchEnd:"]);
    for (const body of sent) expect(body.at).toHaveLength(body.inputs.length);
    fireEvent.click(within(float).getByRole("button", { name: "Close" }));
    await advance(0);
  });

  it("nous_msg:154cee76: the float resizes from all 8 edges and corners and its presets, keeps x/y/width/height across opens, and the page takes the stage's shape", async () => {
    window.localStorage.removeItem(FLOAT_BOUNDS_KEY);
    nousFullscreen = true;
    const observers: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { observers.push(callback); } observe() {} disconnect() {} });
    const posts = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/browser/teleport")).map(([, init]) => JSON.parse(String(init?.body)));
    const view = render(<Harness />);
    const open = async () => { await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: CODY, immediate: true })); await advance(0); return screen.getByRole("dialog", { name: "Cody" }); };
    const box = (element: HTMLElement) => ({ x: parseFloat(element.style.left), y: parseFloat(element.style.top), width: parseFloat(element.style.width), height: parseFloat(element.style.height) });
    const pull = (element: Element, from: [number, number], to: [number, number]) => {
      fireEvent.pointerDown(element, { clientX: from[0], clientY: from[1], button: 0, pointerId: 1 });
      fireEvent.pointerMove(element, { clientX: to[0], clientY: to[1], buttons: 1, pointerId: 1 });
      fireEvent.pointerUp(element, { clientX: to[0], clientY: to[1], pointerId: 1 });
    };
    const saved = () => JSON.parse(window.localStorage.getItem(FLOAT_BOUNDS_KEY) ?? "null");
    // jsdom's window is 1024x768: Normal at the bottom right, 12 px in.
    let float = await open();
    expect(box(float)).toEqual({ x: 612, y: 12, width: 400, height: 744 });
    expect(float.querySelectorAll(".nous-float-edge")).toHaveLength(8);
    const edge = (name: string) => float.querySelector(`[data-edge="${name}"]`)!;
    // Saved on every change, before the pointer lets go.
    fireEvent.pointerDown(edge("w"), { clientX: 612, clientY: 300, button: 0, pointerId: 1 });
    fireEvent.pointerMove(edge("w"), { clientX: 562, clientY: 300, buttons: 1, pointerId: 1 });
    expect(saved()).toEqual({ x: 562, y: 12, width: 450, height: 744 });
    fireEvent.pointerMove(edge("w"), { clientX: 512, clientY: 300, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(edge("w"), { clientX: 512, clientY: 300, pointerId: 1 });
    expect(box(float)).toEqual({ x: 512, y: 12, width: 500, height: 744 });
    expect(saved()).toEqual({ x: 512, y: 12, width: 500, height: 744 });
    pull(edge("nw"), [512, 12], [612, 212]);
    expect(box(float)).toEqual({ x: 612, y: 212, width: 400, height: 544 });
    // Each gesture starts where the last one left it: no jump.
    pull(float.querySelector(".nous-float-bar")!, [700, 230], [400, 130]);
    expect(box(float)).toEqual({ x: 312, y: 112, width: 400, height: 544 });
    expect(saved()).toEqual({ x: 312, y: 112, width: 400, height: 544 });
    // Never smaller than 360x320, never off screen.
    pull(edge("se"), [712, 656], [100, 100]);
    expect(box(float)).toEqual({ x: 312, y: 112, width: 360, height: 320 });
    pull(edge("e"), [672, 300], [5000, 300]);
    expect(box(float).x + box(float).width).toBe(1012);
    // The page follows the stage once the resize settles; the poll is not reopened.
    const stage = float.querySelector<HTMLElement>(".nous-teleport-page")!;
    Object.defineProperty(stage, "clientWidth", { configurable: true, value: 640 });
    Object.defineProperty(stage, "clientHeight", { configurable: true, value: 260 });
    const opened = posts().length;
    act(() => observers.forEach((callback) => callback()));
    await advance(300);
    expect(posts().slice(opened)).toEqual([{ on: true, dimensions: { width: 640, height: 260 } }]);
    // The stream reconnecting or the page resizing never moves the window.
    const chosen = box(float);
    expect(saved()).toEqual(chosen);
    // A rotate to a smaller screen shows it clamped without saving that; back to the old size it is exactly his again.
    const screenSize = (width: number, height: number) => act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
      window.dispatchEvent(new Event("resize"));
    });
    screenSize(600, 1000);
    expect(box(float)).toEqual({ x: 12, y: 112, width: 576, height: 320 });
    expect(saved()).toEqual(chosen);
    screenSize(1024, 768);
    expect(box(float)).toEqual(chosen);
    // Another pane's float opens where he left this one.
    await act(async () => requestNousFocus({ roomId: "room:work000001", paneId: EMMA, immediate: true }));
    await advance(0);
    expect(box(screen.getByRole("dialog", { name: "Emma" }))).toEqual(chosen);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Emma" })).getByRole("button", { name: "Close" }));
    await advance(0);
    float = await open();
    // Close and come back (a reload reads the same key): the same place and size.
    const before = box(float);
    fireEvent.click(within(float).getByRole("button", { name: "Close" }));
    await advance(0);
    view.unmount();
    render(<Harness />);
    float = await open();
    expect(box(float)).toEqual(before);
    fireEvent.click(within(float).getByRole("button", { name: "Full" }));
    expect(box(float)).toEqual({ x: 12, y: 12, width: 1000, height: 744 });
    expect(saved()).toEqual({ x: 12, y: 12, width: 1000, height: 744 });
    const lit = () => within(float).getAllByRole("button", { pressed: true }).map((button) => button.dataset.nousFloatSize);
    expect(lit()).toEqual(["Full"]);
    fireEvent.click(within(float).getByRole("button", { name: "Normal" }));
    expect(box(float)).toEqual({ x: 12, y: 12, width: 400, height: 744 });
    expect(lit()).toEqual(["Normal"]);    window.localStorage.removeItem(FLOAT_BOUNDS_KEY);
  });

  it("nous_msg:154cee76: saved bounds come back clamped on screen; a resize keeps the opposite edge", () => {
    const view = { width: 1024, height: 768 };
    window.localStorage.setItem(FLOAT_BOUNDS_KEY, JSON.stringify({ x: 5000, y: -50, width: 9999, height: 100 }));
    expect(readFloatBounds(view)).toEqual({ x: 12, y: 12, width: 1000, height: 320 });
    window.localStorage.setItem(FLOAT_BOUNDS_KEY, "{not json");
    expect(readFloatBounds(view)).toEqual({ x: 612, y: 12, width: 400, height: 744 });
    window.localStorage.removeItem(FLOAT_BOUNDS_KEY);
    // A phone narrower than 384 px: the screen wins over the 360 px minimum.
    expect(clampBounds({ x: 0, y: 0, width: 400, height: 400 }, { width: 360, height: 700 })).toEqual({ x: 12, y: 12, width: 336, height: 400 });
    expect(resizeBounds({ x: 300, y: 200, width: 400, height: 400 }, "n", 0, 300, view)).toEqual({ x: 300, y: 280, width: 400, height: 320 });
    expect(resizeBounds({ x: 300, y: 200, width: 400, height: 400 }, "w", -1000, 0, view)).toEqual({ x: 12, y: 200, width: 688, height: 400 });
    // Operator 13/12: the top bar is locked; Full and a drag to the top stop 12 px under it.
    expect(clampBounds({ x: 0, y: 0, width: 1920, height: 1032 }, { width: 1920, height: 1032, top: 32 })).toEqual({ x: 12, y: 44, width: 1896, height: 976 });
    expect(resizeBounds({ x: 300, y: 200, width: 400, height: 400 }, "n", 0, -1000, { width: 1920, height: 1032, top: 32 })).toEqual({ x: 300, y: 44, width: 400, height: 556 });
  });

  it("nous_msg:154cee76: the card is a compact bar above the Teleport, whose stage fills the rest of the window", () => {
    const css = readFileSync(resolve(__dirname, "../src/features/nous-focus/nous-focus.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toMatch(/\.nous-teleport \{[^}]*flex: 1 1 auto;[^}]*min-height: 0;/);
    expect(css).toMatch(/\.nous-teleport-page \{ flex: 1 1 auto; min-height: 0; height: 100%;/);
    expect(css).toMatch(/\.nous-float\.is-teleport > \.nous-focus-card \{ flex: 0 1 auto; max-height: 35%;/);
    expect(css).not.toMatch(/\.nous-float\.is-teleport \{[^}]*height: min\(/);
  });

  it("maps a click on the letterboxed teleport frame to the page's CSS pixels", () => {
    // A 412x800 page shown contained in a 400x1000 box: scale 400/412, 111.65 px bars above and below.
    expect(toPage(200, 500, { left: 0, top: 0, width: 400, height: 1000 }, { width: 412, height: 800 })).toEqual({ x: 206, y: 400 });
    expect(toPage(200, 50, { left: 0, top: 0, width: 400, height: 1000 }, { width: 412, height: 800 })).toBeNull();
    // A first screenshot labelled 412x800 whose picture is 800x400: the letterbox is the picture's, the point the page's.
    expect(toPage(200, 500, { left: 0, top: 0, width: 400, height: 1000 }, { width: 412, height: 800 }, { width: 800, height: 400 })).toEqual({ x: 206, y: 400 });
    expect(toPage(200, 300, { left: 0, top: 0, width: 400, height: 1000 }, { width: 412, height: 800 }, { width: 800, height: 400 })).toBeNull();
  });

  it("forwards the pane board's updates from the server stream", () => {
    const listeners = new Map<string, EventListener>();
    const source = { addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener), removeEventListener: (type: string) => listeners.delete(type) };
    const seen: unknown[] = [];
    const onBoard = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(NOUS_PANE_BOARD_EVENT, onBoard);
    const stop = forwardNousPaneBoardEvents(source as unknown as EventSource);
    expect([...listeners.keys()].sort()).toEqual(["NOUS_FOCUS_PREVIEW", "NOUS_PANE_BOARD_UPDATED", "NOUS_UPDATED", "replay-complete"]);
    listeners.get("NOUS_PANE_BOARD_UPDATED")!(new MessageEvent("NOUS_PANE_BOARD_UPDATED", { data: JSON.stringify({ type: "NOUS_PANE_BOARD_UPDATED", paneId: EMMA }) }));
    stop();
    window.removeEventListener(NOUS_PANE_BOARD_EVENT, onBoard);
    expect(seen).toEqual([{ paneId: EMMA }]);
    expect(listeners.size).toBe(0);
  });

  it("operator 13/12: nous-focus-preview shows the visit bar's test message over the screen; nothing moves, answers nothing, another user's is ignored", async () => {
    render(<Harness />);
    const listeners = new Map<string, EventListener>();
    const stop = forwardNousPaneBoardEvents({ addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener), removeEventListener: (type: string) => listeners.delete(type) } as unknown as EventSource);
    const send = (payload: Record<string, unknown>) => act(async () => {
      listeners.get("NOUS_FOCUS_PREVIEW")!(new MessageEvent("NOUS_FOCUS_PREVIEW", { data: JSON.stringify({ type: "NOUS_FOCUS_PREVIEW", payload }) }));
    });
    await send({ ownerUserId: "user:someone-else", notificationId: null });
    expect(screen.queryByRole("button", { name: "Back to Nous" })).toBeNull();
    await send({ ownerUserId: "user:operator", notificationId: null });
    expect(screen.getByRole("button", { name: "Back to Nous" })).toBeTruthy();
    expect(screen.getByText(/^Test message: approve the email campaign/)).toBeTruthy();
    fireEvent.click(document.querySelector<HTMLElement>("[data-nous-focus='card']")!);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.getByText("Test message: nothing was sent.")).toBeTruthy();
    expect(fetched("/answer")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Stay here" }));
    expect(screen.queryByRole("button", { name: "Back to Nous" })).toBeNull();
    // A real card as it would show there.
    records = [there("real01", { title: "A real card as it shows there" })];
    await send({ ownerUserId: "user:operator", notificationId: "notification:real01" });
    await advance(0);
    expect(screen.getByText("A real card as it shows there")).toBeTruthy();
    expect(calls).toEqual([]);
    stop();
    // Operator 13/12: every showing (with what it showed), click and outcome is a log line.
    expect(logged().map(({ event, notificationId, fields }) => [event, notificationId, fields.target ?? fields.state ?? fields.ok])).toEqual([
      ["SHOWN", "notification:focus-preview", "card"], ["CLICK", "notification:focus-preview", "card-open"], ["CLICK", "notification:focus-preview", "answer"],
      ["ANSWERED", "notification:focus-preview", true], ["CLICK", "notification:focus-preview", "stay"], ["SHOWN", "notification:real01", "card"]]);
    expect(logged()[0]!.fields).toMatchObject({ mode: "preview", title: expect.stringMatching(/^Test message/), answers: ["Approve", "Decline"], recommended: "Approve", translated: false });
  });

  it("operator 13/12: the bar speaks one language, the agents' from Settings, even with an English interface", async () => {
    announceUiLanguage("en"); announceAgentLanguage("el");
    const listeners = new Map<string, EventListener>();
    const stop = forwardNousPaneBoardEvents({ addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener), removeEventListener: (type: string) => listeners.delete(type) } as unknown as EventSource);
    try {
      render(<Harness />);
      await act(async () => {
        listeners.get("NOUS_FOCUS_PREVIEW")!(new MessageEvent("NOUS_FOCUS_PREVIEW", { data: JSON.stringify({ type: "NOUS_FOCUS_PREVIEW", payload: { ownerUserId: "user:operator", notificationId: null } }) }));
      });
      await act(async () => { await ensureUiLanguagePack("el"); });
      expect(screen.getByRole("button", { name: "Πίσω στο Nous" })).toBeTruthy();
      fireEvent.click(document.querySelector<HTMLElement>("[data-nous-focus='card']")!);
      const bar = screen.getByRole("status");
      for (const text of ["Δοκιμαστικό μήνυμα: έγκρινε", "Λεπτομέρειες", "Έγκριση", "Απόρριψη"]) expect(bar.textContent).toContain(text);
      expect(bar.textContent).not.toMatch(/Back to|Details|Test message|Approve|Decline|Read and approve/);
      expect(logged()[0]!.fields).toMatchObject({ answers: ["Έγκριση", "Απόρριψη"], language: "el" });
    } finally {
      stop();
      announceUiLanguage("en"); announceAgentLanguage("en");
    }
  });

  it("operator 13/12: a visit logs its Go, what the bar showed, the operator's Back and where it went", async () => {
    render(<Harness />);
    await takeMeThere();
    fireEvent.click(screen.getByRole("button", { name: "Back to Nous" }));
    await advance(400);
    const lines = logged();
    expect(lines.map((line) => line.event)).toEqual(["GO", "SHOWN", "CLICK", "BACK"]);
    expect(lines[0]!.fields).toMatchObject({ ok: true, mode: "visit", roomId: "room:work000001", paneId: EMMA, fromRoom: "room:home000001", fromSurface: "nous" });
    expect(lines[2]!.fields).toMatchObject({ target: "back" });
    expect(lines[3]!.fields).toMatchObject({ ok: true, fromPane: EMMA, toRoom: "room:home000001", toSurface: "nous" });
  });
});
