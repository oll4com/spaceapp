import { BROWSER_IDLE_DEFAULT_MINUTES, browserIdleMinutes, holdCodeOf, needsYouBrowserPage, resolveFreelanceCopilotPaneMetadata, type Pane, type SpaceNotification } from "@space/contracts";
import type { BrowserHostActorContext } from "@space/browser-host";
import { makeSpaceId, type SpaceStore } from "@space/runtime";
import { browserProfileLabel, type browserCensus } from "./browser-census-routes.js";
import { boundToBrowser } from "./needs-you-page-watch.js";
import { vaultFencedTargets } from "./vault/fence-hooks.js";

/**
 * Operator 5/11 14:47 BKK («κλείσε όσους browser δεν χρησιμοποιούνται»): a live pane browser with no agent or operator use for this long, and
 * nothing that keeps it, is closed by the reaper (its tabs stay in the pane's last session and come back on its next start) and costs Nous Score.
 * Operator 13/12: the owner chooses it (Settings → Rooms, panes and browsers, `browserIdle`); this is the default.
 */
export const BROWSER_IDLE_MS = BROWSER_IDLE_DEFAULT_MINUTES * 60_000;
export const BROWSER_REAP_MS = 5 * 60_000;
export const BROWSER_REAPED_ACTION = "browser.reaped";
/** A tab on a sign-in, SSO or verification page: someone may be signing in there. */
// format: url
const SIGN_IN_PAGE = /\/(?:sign[-_]?in|log[-_]?in|login|oauth2?|sso|challenge|2fa|mfa|verify)\b|accounts\.google\.com/i;
/** Panes the operator browses in himself; every other pane browser (copilots) is an agent's. */
const OPERATOR_MODES = new Set(["BROWSER", "YOUTUBE"]);

type CensusRow = Awaited<ReturnType<typeof browserCensus>>["sessions"][number];
export type BrowserRow = Pick<CensusRow, "paneId" | "roomId" | "title" | "paneName" | "mode" | "paneClosed" | "profile" | "control" | "handoff" | "fencedTabs"
  | "agent" | "startedAt" | "updatedAt" | "lastFrameAt" | "tabs"> & Partial<Pick<CensusRow, "runtimeState">>;
export interface UnusedBrowser { paneId: string; roomId: string; title: string; idleSince: string; why: string }
/** The operator's last input to a pane browser (browser-control-activity's usedAt); a view alone is no use (operator 13/12). */
type UsedAt = (paneId: string) => number | null;

const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);
const nameOf = (row: BrowserRow) => row.paneName ? `${row.paneName} (${row.title ?? row.mode ?? "browser"})` : row.title ?? row.paneId;

/**
 * When a live pane browser was last used: its start, an agent's drive or the operator's click or key with the Mouse on. Operator 13/12: being
 * on screen is no use, so neither the session's updatedAt nor a frame counts (a view sets the viewport and streams frames).
 */
export function browserLastUse(row: BrowserRow, usedAt: UsedAt): number {
  return Math.max(at(row.startedAt), at(row.agent?.drivenAt), usedAt(row.paneId) ?? 0);
}

/** In use now: an agent drives it or a control lease holds it. Kept for a task, a handoff or a sign-in is waiting, not use (Nous Score Idle open panes). */
export function browserInUse(row: BrowserRow): boolean {
  return Boolean(row.agent?.active || row.control);
}

/** What keeps a live browser open whatever its idle time, or null. */
export function browserKeptFor(row: BrowserRow, scheduled: Set<string>): string | null {
  if (row.control) return "a control lease";
  if (row.handoff) return "a handoff";
  // Operator 13/12: a Vault fence no longer keeps it (Emma's filled auth0 page kept its browser for hours); it closes once idle like any other.
  if (row.agent?.active) return "an agent driving it";
  if (scheduled.has(row.paneId)) return "a scheduled task or an open needs-you";
  if (row.tabs.some((tab) => "url" in tab && tab.url && SIGN_IN_PAGE.test(tab.url))) return "a sign-in page";
  return null;
}

/** The live browsers nobody needs: a closed or missing pane, or its room owner's idle time (BROWSER_IDLE_MS unless set) without use and nothing that keeps it. */
export function unusedBrowsers(rows: BrowserRow[], input: { now: number; usedAt: UsedAt; scheduled: Set<string>; idleMs?: (roomId: string) => number }): UnusedBrowser[] {
  return rows.flatMap((row): UnusedBrowser[] => {
    const base = { paneId: row.paneId, roomId: row.roomId, title: nameOf(row) };
    if (row.paneClosed !== false) return [{ ...base, idleSince: row.updatedAt, why: "its pane is closed" }];
    if (browserKeptFor(row, input.scheduled)) return [];
    const last = browserLastUse(row, input.usedAt);
    const idle = input.now - last;
    return idle >= (input.idleMs?.(row.roomId) ?? BROWSER_IDLE_MS) ? [{ ...base, idleSince: new Date(last).toISOString(), why: `no agent or operator use for ${Math.floor(idle / 60_000)} min` }] : [];
  });
}

/** Pane ids an OPEN scheduled task types into: their browsers are kept. */
export async function scheduledPanes(store: Pick<SpaceStore, "dueTaskSchedules">): Promise<Set<string>> {
  const tasks = await store.dueTaskSchedules("9999-12-31T00:00:00.000Z");
  return new Set(tasks.filter((task) => task.status === "OPEN" && task.paneId).map((task) => task.paneId!));
}

/** Open needs-you cards of an owner (status NEEDS_YOU, every page). */
export type NeedsYouCards = (owner: string) => Promise<SpaceNotification[]>;

/**
 * Pane ids kept like a scheduled task's: an OPEN scheduled task types into them, or an open needs-you card waits on their browser (boundToBrowser:
 * Finn report 93971, the reaper closed the browser a needs-you sent the operator to). A needs-you list that cannot be read fails the pass, so it closes nothing.
 */
export async function heldPanes(store: Pick<SpaceStore, "dueTaskSchedules" | "listRooms">, needsYou?: NeedsYouCards): Promise<Set<string>> {
  const held = await scheduledPanes(store);
  if (!needsYou) return held;
  const owners = new Set((await store.listRooms()).flatMap((room) => room.ownerUserId ? [room.ownerUserId] : []));
  for (const owner of owners) {
    for (const card of await needsYou(owner)) {
      const paneId = needsYouBrowserPage(card)?.paneId ?? card.paneId;
      if (paneId && boundToBrowser(card, paneId)) held.add(paneId);
    }
  }
  return held;
}

/**
 * Score lever Idle open browsers (14/11: 33 reaped in 7 days, nearly all a terminal agent's "CLI Browser" or room browser left open after
 * its turn ended): a BROWSER pane is released as soon as the terminal pane that drove it last is done with it, not 30 minutes later.
 */
export const BROWSER_RELEASED_ACTION = "browser.released";
const WORK_ENDS = new Set(["TURN_END", "DONE", "FAILED"]);
/** A report that waits on the operator: its browser may be what he is asked to look at. */
const ASKS = new Set(["NEEDS_YOU", "NEEDS_DECISION", "BLOCKED", "WAITING", "QUESTION"]);
const UNSAID = new Set(["TURN_END", "HEARTBEAT", "TODO"]);

/** Whether a driver's reports (newest first) show its turn ended after its last drive: a turn end, done or failed. */
function driverTurnEnded(reports: Array<{ at: string; status: string }>, drivenAt: number): boolean {
  const newest = reports.find((report) => report.status !== "HEARTBEAT" && report.status !== "TODO");
  return Boolean(newest && at(newest.at) > drivenAt && WORK_ENDS.has(newest.status));
}

/** Whether a driver's reports (newest first) end its work after its last drive: its turn ended and its last word is no ask. */
export function driverWorkEnded(reports: Array<{ at: string; status: string }>, drivenAt: number): boolean {
  return driverTurnEnded(reports, drivenAt) && !ASKS.has(reports.find((report) => !UNSAID.has(report.status))?.status ?? "");
}

export interface ReleaseDeps {
  /** The CLI pane that drove the browser last; active while it attaches or drove it in the last 10 minutes. */
  agentFor(paneId: string): { paneId: string; at: number; active: boolean } | null;
  /** The driver pane's reports, newest first; null when they cannot be read. */
  reports(driver: Pane): Promise<Array<{ at: string; status: string }> | null>;
  /** The active tab holds text someone typed into a form; true when it cannot be told. */
  typedForm(paneId: string): Promise<boolean>;
}

/**
 * The live BROWSER panes whose driver is a terminal pane (a copilot's own browser and the browsers it drives keep their sign-ins) that closed or
 * ended its work since its last drive, with no operator use since then, nothing that keeps them (browserKeptFor) and no typed form.
 * With `driver` (its own done or failed report, W47 step 3) only that pane's browsers, and its own recent drive no longer keeps them.
 */
export async function releasableBrowsers(rows: BrowserRow[], input: { store: Pick<SpaceStore, "getPane">; usedAt: UsedAt; scheduled: Set<string>; release: ReleaseDeps;
  driver?: string }) {
  const found: Array<UnusedBrowser & { driverPaneId: string }> = [];
  for (const row of rows) {
    const noted = input.release.agentFor(row.paneId);
    const own = input.driver !== undefined && noted?.paneId === input.driver;
    if (input.driver !== undefined && !own) continue;
    if (row.mode !== "BROWSER" || row.paneClosed !== false || browserKeptFor(own ? { ...row, agent: null } : row, input.scheduled)) continue;
    if (!noted || (noted.active && !own) || (input.usedAt(row.paneId) ?? 0) >= noted.at) continue;
    const driver = await Promise.resolve(input.store.getPane(noted.paneId)).catch(() => null);
    if (driver?.mode !== "TERMINAL") continue;
    const ended = driver.isClosed ? "closed" : driverWorkEnded(await input.release.reports(driver).catch(() => null) ?? [], noted.at) ? "ended its turn" : null;
    if (!ended || await input.release.typedForm(row.paneId).catch(() => true)) continue;
    found.push({ paneId: row.paneId, roomId: row.roomId, title: nameOf(row), idleSince: new Date(noted.at).toISOString(), driverPaneId: driver.id,
      why: `its driver ${driver.paneName ?? driver.title} ${ended}` });
  }
  return found;
}

/**
 * Operator 14/11 09:42 BKK (nous_msg:efbc6ddef88f4e2daebfa884: Dino/Cody and Dino/Dana showed "Browser is stopped" and "No open tabs", kept open
 * while Nous's pane checks read them OK_WORKING and WAITING_OPERATOR): an open BROWSER pane whose browser is stopped or has no tab is closed at
 * the next sweep unless a handoff, lease, Vault fence or scheduled task holds it. No pane check verdict is read.
 */
export const BROWSER_PANE_CLOSED_ACTION = "browser.pane_closed";
/** Technical bound: a pane just opened, or a browser just started or stopped, may not show its browser or first tab yet. */
export const BROWSER_START_GRACE_MS = 2 * 60_000;
type EmptyStore = Pick<SpaceStore, "listRooms" | "listPanes" | "getLatestPaneBrowserSession" | "getActiveBrowserHandoffRequest" | "getActiveBrowserControlLease">;

/** The open BROWSER panes whose browser is stopped (its last session closed) or live with no tab, and nothing holds. */
export async function emptyBrowserPanes(rows: BrowserRow[], input: { store: EmptyStore; now: number; usedAt: UsedAt; scheduled: Set<string> }) {
  const live = new Map(rows.map((row) => [row.paneId, row]));
  const found: Array<UnusedBrowser & { live: boolean }> = [];
  for (const room of await input.store.listRooms()) {
    for (const pane of await Promise.resolve(input.store.listPanes(room.id, false)).catch((): Pane[] => [])) {
      if (pane.mode !== "BROWSER" || pane.isClosed || input.scheduled.has(pane.id)) continue;
      const row = live.get(pane.id);
      let last = Math.max(at(pane.updatedAt), input.usedAt(pane.id) ?? 0);
      if (row) {
        if (row.tabs.length > 0 || browserKeptFor(row, input.scheduled)) continue;
        last = Math.max(last, browserLastUse(row, input.usedAt));
      } else {
        const session = await Promise.resolve(input.store.getLatestPaneBrowserSession(pane.id)).catch(() => null);
        // Never started, or started since the census.
        if (!session || session.isActive) continue;
        const [handoff, lease, fence] = await Promise.all([Promise.resolve(input.store.getActiveBrowserHandoffRequest(session.sessionId)).catch(() => null),
          Promise.resolve(input.store.getActiveBrowserControlLease(session.sessionId)).catch(() => null), vaultFencedTargets(input.store, pane.id)]);
        if (handoff || lease || fence.length > 0) continue;
        last = Math.max(last, at(session.updatedAt));
      }
      if (input.now - last < BROWSER_START_GRACE_MS) continue;
      found.push({ paneId: pane.id, roomId: pane.roomId, title: pane.paneName ? `${pane.paneName} (${pane.title})` : pane.title, idleSince: new Date(last).toISOString(),
        why: row ? "its browser has no open tab" : "its browser is stopped", live: Boolean(row) });
    }
  }
  return found;
}

/**
 * Operator 14/11 09:42 BKK (room Felix opened ~25 browser panes in a day): a browser another terminal agent of the room is done with
 * (releasableBrowsers), on a pane's own profile like a new "CLI Browser", is handed to the next agent that asks for a browser instead of a new pane.
 */
export async function idleRoomBrowser(rows: BrowserRow[], roomId: string, input: Parameters<typeof releasableBrowsers>[1]): Promise<string | null> {
  return (await releasableBrowsers(rows.filter((row) => row.roomId === roomId && row.profile === "pane"), input))[0]?.paneId ?? null;
}

/**
 * Operator 14/11 10:18 BKK (nous_msg:2e8a3dac6ce0495e9b414a77: Dino/Emma's Freelance Copilot browser kept 9 tabs of finished workflows; «tabs
 * nobody uses must not stay open, only ones a Needs you waits on; a finished workflow's close at once»): a live pane browser nobody works in keeps
 * only its active tab (Chrome needs one; a handoff or Needs you shows that one), the popups it opened and its Vault-fenced tabs. Nobody works in
 * it: no control lease, and the agent that drove it last closed, ended its turn since, or waits on a handoff. Every BROWSER_TAB_TRIM_MS.
 * A browser no agent drove, or one the operator used since its agent's last drive in a Browser or YouTube pane, is his own browsing: kept.
 */
export const BROWSER_TABS_CLOSED_ACTION = "browser.tabs_closed";
/** How soon a finished run's tabs close; each pass reads the API's own records, and asks the Browser Host only to close a tab. */
export const BROWSER_TAB_TRIM_MS = 30_000;
type TrimStore = Pick<SpaceStore, "getPane" | "getActivePaneBrowserSession">;

/** The tabs to close in each live browser nobody works in (see BROWSER_TABS_CLOSED_ACTION). */
export async function idleTabs(rows: BrowserRow[], input: { store: TrimStore; usedAt: UsedAt; release: ReleaseDeps }) {
  const found: Array<UnusedBrowser & { pageIds: string[] }> = [];
  for (const row of rows) {
    // closePage starts a Chrome that is not running, so only a running one is trimmed.
    if (row.paneClosed !== false || row.runtimeState !== "READY" || row.control || row.tabs.length < 2) continue;
    const noted = input.release.agentFor(row.paneId);
    if (!noted || (OPERATOR_MODES.has(row.mode ?? "") && (input.usedAt(row.paneId) ?? 0) >= noted.at)) continue;
    const driver = await Promise.resolve(input.store.getPane(noted.paneId)).catch(() => null);
    const why = row.handoff ? "a handoff waits on its active tab" : !driver || driver.isClosed ? "its driver closed"
      : driverTurnEnded(await input.release.reports(driver).catch(() => null) ?? [], noted.at) ? `its driver ${driver.paneName ?? driver.title} ended its turn` : null;
    if (!why) continue;
    const session = await Promise.resolve(input.store.getActivePaneBrowserSession(row.paneId)).catch(() => null);
    const pages = session?.pages ?? [];
    const active = new Set(pages.filter((page) => page.isActive).map((page) => page.pageId));
    // A popup in front (Google "Verify it's you") reports back to the tab that opened it: its openers stay (engproj:SiTKcbN6fj7O).
    const openerOf = new Map(pages.map((page) => [page.pageId, page.openerPageId]));
    const kept = new Set(active);
    for (const id of active) for (let opener = openerOf.get(id); opener && !kept.has(opener); opener = openerOf.get(opener)) kept.add(opener);
    // Census rows show a Vault-fenced tab without its id, so only unfenced tabs are candidates.
    const unfenced = new Set(row.tabs.flatMap((tab) => "pageId" in tab && tab.pageId ? [tab.pageId] : []));
    const pageIds = active.size === 0 ? [] : pages
      .filter((page) => unfenced.has(page.pageId) && !kept.has(page.pageId) && !(page.openerPageId && active.has(page.openerPageId))).map((page) => page.pageId);
    if (pageIds.length) found.push({ paneId: row.paneId, roomId: row.roomId, title: nameOf(row), idleSince: new Date(noted.at).toISOString(), why, pageIds });
  }
  return found;
}

/** The owner's "Close unused browsers and CLI panes after" in ms (browserIdle; 15 min when unset or unreadable): browsers here, operator-prompted CLI panes in Nous. */
export const ownerIdleMs = async (store: Pick<SpaceStore, "getUserSettings">, owner: string | null): Promise<number> =>
  browserIdleMinutes(owner ? await Promise.resolve().then(() => store.getUserSettings(owner)).catch(() => null) : null) * 60_000;
type ReaperStore = Pick<SpaceStore, "dueTaskSchedules" | "getRoom" | "recordAuditEvent" | "getUserSettings"> & EmptyStore & TrimStore;

/**
 * Every BROWSER_REAP_MS: closes the unused browsers (stopPane keeps their tabs for the next start) and audits each as BROWSER_REAPED_ACTION,
 * then the ones their terminal driver is done with (releasableBrowsers) as BROWSER_RELEASED_ACTION. One unused past its owner's idle time stays reaped,
 * unless that time is under the default and its driver is done or its copilot run worked within the default.
 * With closePane (only where browsers run), a BROWSER pane whose browser it stops closes too, and so does every emptyBrowserPanes pane.
 * With closeTab and release, every BROWSER_TAB_TRIM_MS the idleTabs are closed and audited as BROWSER_TABS_CLOSED_ACTION.
 */
export function startBrowserReaper(deps: { store: ReaperStore; census(): Promise<{ sessions: BrowserRow[] }>; usedAt: UsedAt; release?: ReleaseDeps;
  stopPane(paneId: string, traceId: string): Promise<void>; closePane?(paneId: string, traceId: string): Promise<void>; warn(error: unknown, paneId?: string): void;
  closeTab?(pane: Pane, pageId: string, traceId: string): Promise<void>; now?: () => number;
  /** A copilot run's last event on its own pane while the run goes on (W52: 42 of 47 Job Copilot reaps fell inside a RUNNING run, searching between drives). */
  workedAt?(paneId: string): number | null; needsYou?: NeedsYouCards }) {
  const held = () => heldPanes(deps.store, deps.needsYou);
  const close = async (browser: UnusedBrowser & { driverPaneId?: string }, action: string, how: { stop: boolean; pane: boolean }) => {
    const traceId = makeSpaceId("trace");
    // No actor: like closing the pane, the reaper outranks a stale lease (a live one keeps the browser above).
    if (how.stop) try { await deps.stopPane(browser.paneId, traceId); } catch (error) { deps.warn(error, browser.paneId); return; }
    const paneClosed = how.pane && deps.closePane
      ? await deps.closePane(browser.paneId, traceId).then(() => true, (error: unknown) => { deps.warn(error, browser.paneId); return false; }) : false;
    if (!how.stop && !paneClosed) return;
    const ownerUserId = await Promise.resolve(deps.store.getRoom(browser.roomId)).then((room) => room.ownerUserId ?? null).catch(() => null);
    await Promise.resolve(deps.store.recordAuditEvent({ actorUserId: null, traceId, action, targetType: "pane", targetId: browser.paneId,
      metadata: { ownerUserId, roomId: browser.roomId, title: browser.title, idleSince: browser.idleSince, why: browser.why, driverPaneId: browser.driverPaneId, paneClosed } }))
      .catch((error: unknown) => deps.warn(error, browser.paneId));
  };
  const sweep = async () => {
    const rows = (await deps.census()).sessions;
    const scheduled = await held();
    const now = (deps.now ?? Date.now)();
    const browserPanes = new Set(rows.filter((row) => row.mode === "BROWSER" && row.paneClosed === false).map((row) => row.paneId));
    const idleByRoom = new Map<string, number>();
    for (const roomId of new Set(rows.map((row) => row.roomId))) {
      const room = await Promise.resolve().then(() => deps.store.getRoom(roomId)).catch(() => null);
      idleByRoom.set(roomId, await ownerIdleMs(deps.store, room?.ownerUserId ?? null));
    }
    const used: UsedAt = (paneId) => Math.max(deps.usedAt(paneId) ?? 0, deps.workedAt?.(paneId) ?? 0) || null;
    const unused = unusedBrowsers(rows, { now, usedAt: used, scheduled, idleMs: (roomId) => idleByRoom.get(roomId) ?? BROWSER_IDLE_MS });
    // An owner's idle time under the default ends before a done driver's release (10 min after its drive) or between a running run's steps:
    // such a browser closes on that time all the same, but is charged only once unused past the default.
    const openPanes = new Set(rows.filter((row) => row.paneClosed === false).map((row) => row.paneId));
    const early = unused.filter((browser) => openPanes.has(browser.paneId) && now - at(browser.idleSince) < BROWSER_IDLE_MS);
    const reaped = new Set(unused.filter((browser) => !early.includes(browser)).map((browser) => browser.paneId));
    const released: Array<UnusedBrowser & { driverPaneId?: string }> = deps.release
      ? await releasableBrowsers(rows.filter((row) => !reaped.has(row.paneId)), { store: deps.store, usedAt: deps.usedAt, scheduled, release: deps.release }) : [];
    released.push(...early.filter((browser) => now - (deps.workedAt?.(browser.paneId) ?? 0) < BROWSER_IDLE_MS)
      .map((browser) => ({ ...browser, why: `${browser.why} in a running copilot run` })));
    const free = new Set(released.map((browser) => browser.paneId));
    for (const browser of unused) if (!free.has(browser.paneId)) await close(browser, BROWSER_REAPED_ACTION, { stop: true, pane: browserPanes.has(browser.paneId) });
    for (const browser of released) await close(browser, BROWSER_RELEASED_ACTION, { stop: true, pane: browserPanes.has(browser.paneId) });
    if (!deps.closePane) return;
    for (const pane of await emptyBrowserPanes(rows, { store: deps.store, now, usedAt: deps.usedAt, scheduled })) {
      await close(pane, BROWSER_PANE_CLOSED_ACTION, { stop: pane.live, pane: true });
    }
  };
  const trim = async () => {
    if (!deps.closeTab || !deps.release) return;
    for (const browser of await idleTabs((await deps.census()).sessions, { store: deps.store, usedAt: deps.usedAt, release: deps.release })) {
      const traceId = makeSpaceId("trace");
      const pane = await Promise.resolve(deps.store.getPane(browser.paneId)).catch(() => null);
      let closed = 0;
      for (const pageId of pane ? browser.pageIds : []) {
        await deps.closeTab(pane!, pageId, traceId).then(() => { closed += 1; }, (error: unknown) => deps.warn(error, browser.paneId));
      }
      if (!closed) continue;
      const ownerUserId = await Promise.resolve(deps.store.getRoom(browser.roomId)).then((room) => room.ownerUserId ?? null).catch(() => null);
      await Promise.resolve(deps.store.recordAuditEvent({ actorUserId: null, traceId, action: BROWSER_TABS_CLOSED_ACTION, targetType: "pane", targetId: browser.paneId,
        metadata: { ownerUserId, roomId: browser.roomId, title: browser.title, why: browser.why, closed } })).catch((error: unknown) => deps.warn(error, browser.paneId));
    }
  };
  /** A terminal pane reported done or failed: the browsers it drove last are released now, not at the next sweep 10 minutes after its drive. */
  const releaseFor = async (driverPaneId: string) => {
    if (!deps.release) return;
    const rows = (await deps.census()).sessions;
    const released = await releasableBrowsers(rows, { store: deps.store, usedAt: deps.usedAt, scheduled: await held(), release: deps.release, driver: driverPaneId });
    for (const browser of released) await close(browser, BROWSER_RELEASED_ACTION, { stop: true, pane: true });
  };
  /** A copilot's run ended at `since`: its own browser stops (the pane stays) when neither its agent nor the operator used it since, nothing keeps it and no form holds typed text. */
  const releaseOwn = async (paneId: string, since: number, why: string) => {
    if (!deps.release) return;
    const row = (await deps.census()).sessions.find((entry) => entry.paneId === paneId && entry.paneClosed === false);
    if (!row || browserKeptFor({ ...row, agent: null }, await held())) return;
    if (Math.max(at(row.agent?.drivenAt), deps.usedAt(paneId) ?? 0) >= since || await deps.release.typedForm(paneId).catch(() => true)) return;
    await close({ paneId, roomId: row.roomId, title: nameOf(row), idleSince: new Date(since).toISOString(), why }, BROWSER_RELEASED_ACTION, { stop: true, pane: false });
  };
  // One pass at a time: a slow Browser Host never stacks passes.
  let trimming: Promise<void> | null = null;
  const trimTimer = setInterval(() => { trimming ??= trim().catch((error: unknown) => deps.warn(error)).finally(() => { trimming = null; }); }, BROWSER_TAB_TRIM_MS);
  trimTimer.unref();
  const timer = setInterval(() => void sweep().catch((error: unknown) => deps.warn(error)), BROWSER_REAP_MS);
  timer.unref();
  return { sweep, trim, releaseFor, releaseOwn, stop: () => { clearInterval(timer); clearInterval(trimTimer); } };
}

/** Manager calls that are the operator using the pane (input, navigation, tabs, control, a start); resizes and reads are not. */
// Operator 13/12: only the Mouse (control) and what it sends count; startOrRestore and the rest run when a pane is merely shown.
const OPERATOR_USE = new Set(["action", "input", "acquireControl"]);
/** Calls that start or reattach the pane's Chrome, so an agent browser can refuse them. */
const OPERATOR_FIRST = new Set([...OPERATOR_USE, "startOrRestore", "navigate", "createPage", "activatePage", "closePage", "listPages", "setViewport", "setStreamMode", "getActive"]);

export const refusalOf = (error: unknown): "ROUTE" | "CAPACITY" | null => {
  const text = error instanceof Error ? error.message : "";
  // shortcut: the Browser Host sends no hold code yet, only this text; delete this test after the planned restart that ships the bridge.
  if (holdCodeOf(error) === "BROWSER_ROUTE" || /^BROWSER_ROUTE: another pane uses this browser account/.test(text)) return "ROUTE";
  // The host's SpaceFeatureDisabledError carries errorCode: "No Xvfb display is available" was never read as capacity before 13/11.
  const code = (error as { code?: unknown; errorCode?: unknown } | null);
  return code?.code === "BROWSER_SESSION_CAPACITY" || code?.errorCode === "BROWSER_SESSION_CAPACITY" ? "CAPACITY" : null;
};

type FirstStore = Pick<SpaceStore, "getPane" | "getPaneBrowserRoute" | "getLatestPaneBrowserSession" | "recordAuditEvent">;

/**
 * Operator 5/11 14:47 BKK (Browser pane:-YBf7fytrApP refused 07:03-07:49 UTC with BROWSER_ROUTE: Freelance Copilot 19 held its Google account's
 * Chrome on another route): the operator's own browser use is never refused by an agent browser. When a call of his is refused for another
 * pane's route on the same account, the agent browsers on that account with another route are closed; when the browser limit is reached, the
 * least recently used agent browser is. Then the call runs once more. His own other panes are never closed for it.
 */
export function operatorFirstBrowsers<M extends object>(manager: M, deps: { store: FirstStore; census(): Promise<{ sessions: BrowserRow[] }>; usedAt: UsedAt;
  noteUse(paneId: string): void; warn(error: unknown): void }): M {
  const routeOf = async (pane: Pane | null) => {
    if (!pane) return null;
    if (pane.mode === "FREELANCE_COPILOT") { const route = resolveFreelanceCopilotPaneMetadata(pane.freelanceCopilotMetadata).settings.browserEgress; return route === "direct" ? null : route; }
    return Promise.resolve(deps.store.getPaneBrowserRoute(pane.id)).catch(() => null);
  };
  const agentBrowser = (row: BrowserRow) => !OPERATOR_MODES.has(row.mode ?? "") || at(row.agent?.drivenAt) > (deps.usedAt(row.paneId) ?? 0);
  async function yieldTo(pane: Pane, refusal: "ROUTE" | "CAPACITY", traceId: string): Promise<string[]> {
    const rows = (await deps.census()).sessions.filter((row) => row.paneId !== pane.id && row.control?.holderType !== "OPERATOR" && agentBrowser(row));
    let victims: BrowserRow[];
    if (refusal === "ROUTE") {
      const latest = await Promise.resolve(deps.store.getLatestPaneBrowserSession(pane.id)).catch(() => null);
      const mine = await routeOf(pane);
      const profile = latest ? browserProfileLabel(latest.profilePath) : null;
      victims = [];
      for (const row of rows.filter((entry) => entry.profile === profile)) {
        const route = await routeOf(await Promise.resolve(deps.store.getPane(row.paneId)).catch(() => null));
        if (route !== null && route !== mine) victims.push(row);
      }
    } else victims = rows.sort((a, b) => browserLastUse(a, deps.usedAt) - browserLastUse(b, deps.usedAt)).slice(0, 1);
    for (const victim of victims) {
      await (manager as unknown as { stopPane(paneId: string, traceId?: string): Promise<void> }).stopPane(victim.paneId, traceId);
      await Promise.resolve(deps.store.recordAuditEvent({ actorUserId: null, traceId, action: "browser.yielded_to_operator", targetType: "pane", targetId: victim.paneId,
        metadata: { operatorPaneId: pane.id, refusal, title: nameOf(victim) } })).catch((error: unknown) => deps.warn(error));
    }
    return victims.map((victim) => victim.paneId);
  }
  return new Proxy(manager, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== "function" || typeof prop !== "string" || !OPERATOR_FIRST.has(prop)) return value;
      return async (...args: unknown[]) => {
        const actor = args.findLast((arg): arg is BrowserHostActorContext => !!arg && typeof arg === "object" && "holderType" in arg);
        const first = args[0] as { pane?: Pane } & Partial<Pane> | undefined;
        const pane = (prop === "startOrRestore" ? first?.pane : first?.mode ? first as Pane : undefined) ?? null;
        const operator = actor?.holderType === "OPERATOR" && String(actor.holderId).startsWith("user:") && pane !== null;
        if (operator && OPERATOR_USE.has(prop)) deps.noteUse(pane.id);
        try { return await (value as (...rest: unknown[]) => Promise<unknown>).apply(target, args); }
        catch (error) {
          const refusal = operator ? refusalOf(error) : null;
          if (!refusal || !(await yieldTo(pane!, refusal, makeSpaceId("trace")).catch((cause: unknown) => { deps.warn(cause); return []; })).length) throw error;
          return (value as (...rest: unknown[]) => Promise<unknown>).apply(target, args);
        }
      };
    }
  });
}
