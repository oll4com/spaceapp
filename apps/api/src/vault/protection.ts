import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pane, VaultHostTarget } from "@space/contracts";
import type { BrowserControlActivity } from "../browser-control-activity.js";
import type { PostgresVaultRepository, VaultFillTarget } from "@space/db";
import { FENCED_SOLVERS } from "../browser-challenge-attempt.js";
import { cliBrowserBridgeTokenHeader, verifyCliBrowserBridgeToken } from "../cli-browser-bridge.js";
import type { SpaceApiConfig } from "../config.js";
import { sendApiError } from "../http-errors.js";
import { SpaceConflictError } from "@space/runtime";

// Vault protected panes (ADR-012; automatic since operator decision 2026-10-18, plan clipboard:Ml8zElMcc4Ac). Each agent or
// Nous fill protects the browser it fills: one hook fences every generic read of it, so the filled value can never be read
// back. Agents keep navigation, clicks, typing and scrolling (they return no page content); only its owner sees it (live
// view); nobody records or diagnoses it. The protection lifts by itself once the filled page is gone. A completed operator
// handoff fences the page the same way (fence-hooks.ts), and a tab that left view still holds what was typed into it, so
// only a closed tab, or the tab itself showing another document, origin or no web page, counts as gone (2026-10-19).

export type VaultProtectionStore = Pick<PostgresVaultRepository, "protectPane" | "unprotectPane" | "protectedPane">;
/** The stored fence (jsonb): the fill target, plus the agent (`cli:<session>`) that made the fill or asked for the handoff behind it, which
 *  gets masked screenshots (operator decision 2026-10-25). */
type FenceFill = VaultFillTarget & { viewer?: string };
/** A fence nobody gets a masked view of: the page shows a secret as text (an authenticator setup page, agent path otp-save). */
export const VAULT_BLIND_FENCE = "blind";
type Entry = { owner: string; fill: FenceFill | null } | null;
/** A pane's open tabs as the Browser Host lists them. */
export type VaultOpenPage = { pageId: string; isActive: boolean };
// Every fenced tab stays fenced (until 31/10 the row kept 50 earlier tabs and dropped the rest); tabs leave the list as soon as they are gone.

const CACHE_MS = 5_000;
// Viewers' frame polls ask the Browser Host about the live page at most this often (agents' calls always ask).
const RELEASE_CHECK_MS = 2_000;

/**
 * True once the page a fill (or handoff) landed in is gone: its tab is closed, or that tab shows another document, origin
 * or no web page. A tab that is only out of view still holds the value. Unknown tabs (no list) keep the fence when another
 * tab is shown. A host started before 2026-10-18 also reports PROFILE_SHARED or SECOND_TARGET, which say nothing about the page.
 */
export function vaultFillPageGone(fill: Pick<VaultFillTarget, "targetId" | "origin" | "document">, live: VaultHostTarget,
  pages?: readonly VaultOpenPage[] | null): boolean {
  if (pages) {
    const tab = pages.find((page) => page.pageId === fill.targetId);
    if (!tab) return true;
    if (!tab.isActive) return false;
  }
  if (!live.eligible) return live.reason === "NO_WEB_ORIGIN" && (Boolean(pages) || live.targetId === fill.targetId);
  if (live.targetId !== fill.targetId) return false;
  return live.origin !== fill.origin || (fill.document !== null && typeof live.document === "string" && live.document !== fill.document);
}

/** Every tab a fence covers: the latest fill or handoff page and the earlier ones still open. */
export function vaultFencedTabs(fill: VaultFillTarget): Array<Pick<VaultFillTarget, "targetId" | "origin" | "document">> {
  const { also, ...latest } = fill;
  return [latest, ...(also ?? [])];
}

/**
 * Idle bound of a Vault/MFA flow's hold on its browser: technical (a holder that stopped, a crashed CLI or an ended turn, would keep
 * the browser from every other agent for good). A holder silent this long loses the hold; its next fill takes it again.
 */
export const VAULT_FLOW_IDLE_MS = 5 * 60_000;
export const VAULT_FLOW_HELD = `This browser is held by another agent's Vault sign-in or authenticator step: wait and retry. The hold ends when that agent closes the flow's tab or after ${VAULT_FLOW_IDLE_MS / 60_000} idle minutes.`;
type FlowHold = { holder: string; tab: string; at: number };
export type VaultFlowBrowser = {
  listPages?(pane: Pane): Promise<{ activePageId: string | null; pages: Array<{ pageId: string; url?: string | null; openerPageId?: string | null }> }>;
  activatePage?(pane: Pane, pageId: string, traceId: string, context?: { holderType: "AGENT"; holderId: string }): Promise<unknown>;
};

/**
 * A Vault/MFA flow holds its browser (Braintrust authenticator swap, 20/11, nous_msg:722364f3: another agent switched tabs between the
 * key's capture and the confirm). Another actor's step waits (VAULT_FLOW_HELD); the holder's step lands in the flow's own tab, brought
 * back to front when another tab became active, or follows a popup that tab opened. A closed flow tab ends the hold.
 */
export async function vaultFlowStep(protection: Pick<VaultProtection, "flowHold" | "holdFlow" | "endFlow" | "tabReadsRunning">, browser: VaultFlowBrowser, pane: Pane,
  actor: string | undefined, traceId: string, pageId?: string): Promise<void> {
  const hold = protection.flowHold(pane.id);
  if (!hold) return;
  const listed = await browser.listPages?.(pane).catch(() => null);
  if (listed && !listed.pages.some((page) => page.pageId === hold.tab)) return protection.endFlow(pane.id);
  if (hold.holder !== actor) throw new SpaceConflictError(VAULT_FLOW_HELD);
  // Operator 14/12: a subagent of the same CLI that names its own other tab works there; only calls with no tab come back to the flow's.
  if (pageId && pageId !== hold.tab) return;
  // The flow's own tab named: the caller's tab turn brings it to front (live test 14/12: activating it here met the caller's own read gate).
  if (pageId) { protection.holdFlow(pane.id, actor, pageId); return; }
  const active = listed?.pages.find((page) => page.pageId === listed.activePageId);
  const tab = active?.openerPageId === hold.tab ? active.pageId : hold.tab;
  protection.holdFlow(pane.id, actor, tab);
  if (listed && listed.activePageId !== tab) {
    if (protection.tabReadsRunning(pane.id)) throw new SpaceConflictError(TAB_GATE_BUSY);
    await browser.activatePage?.(pane, tab, traceId, { holderType: "AGENT", holderId: actor });
  }
}

export function createVaultProtection(repository: VaultProtectionStore | null, liveTarget?: (paneId: string) => Promise<VaultHostTarget>,
  openPages?: (paneId: string) => Promise<VaultOpenPage[]>) {
  const cache = new Map<string, { entry: Entry; at: number }>();
  const checked = new Map<string, number>();
  const listeners = new Set<(paneId: string) => void>();
  const holds = new Map<string, FlowHold>();
  const gates = new Map<string, { reads: number; switches: number }>();
  const flowHold = (paneId: string): FlowHold | null => {
    const hold = holds.get(paneId);
    if (hold && Date.now() - hold.at > VAULT_FLOW_IDLE_MS) holds.delete(paneId);
    return holds.get(paneId) ?? null;
  };
  const entryOf = async (paneId: string): Promise<Entry> => {
    if (!repository) return null;
    const hit = cache.get(paneId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.entry;
    const entry = await repository.protectedPane(paneId);
    cache.set(paneId, { entry, at: Date.now() });
    return entry;
  };
  const unprotect = async (owner: string, paneId: string): Promise<boolean> => {
    const removed = repository ? await repository.unprotectPane(owner, paneId) : false;
    if (removed) cache.delete(paneId);
    return removed;
  };
  return {
    ownerOf: async (paneId: string): Promise<string | null> => (await entryOf(paneId))?.owner ?? null,
    /** Protects the pane for the page a fill is about to land in; false when another account protects it. */
    async protect(owner: string, paneId: string, target: VaultFillTarget, viewer?: string): Promise<boolean> {
      // One fence per pane: tabs it already covers stay covered next to the new page.
      const previous = (await entryOf(paneId).catch(() => null))?.fill;
      const earlier = previous ? vaultFencedTabs(previous).filter((tab) => tab.targetId !== target.targetId) : [];
      // A blind fence stays blind until it lifts: a later fill in the same browser never opens a masked view of the secret's page.
      const seer = previous?.viewer === VAULT_BLIND_FENCE ? VAULT_BLIND_FENCE : viewer;
      const fill: FenceFill = { targetId: target.targetId, origin: target.origin, document: target.document,
        ...(earlier.length ? { also: earlier } : {}), ...(seer ? { viewer: seer } : {}) };
      if (!repository || !await repository.protectPane(owner, paneId, fill)) return false;
      cache.set(paneId, { entry: { owner, fill }, at: Date.now() });
      // Open automation connections to this browser close now (the CLI CDP proxy listens).
      for (const listener of listeners) listener(paneId);
      return true;
    },
    unprotect,
    /** Lifts the protection when its filled page is gone; true when the pane is free now. Any doubt keeps it. */
    async release(paneId: string, { throttled = false }: { throttled?: boolean } = {}): Promise<boolean> {
      const entry = await entryOf(paneId);
      if (!entry) return true;
      // Protected by hand before 2026-10-18: no fill page is known, and that step no longer exists.
      if (!entry.fill) return unprotect(entry.owner, paneId);
      if (!liveTarget || (throttled && Date.now() - (checked.get(paneId) ?? 0) < RELEASE_CHECK_MS)) return false;
      checked.set(paneId, Date.now());
      const live = await liveTarget(paneId).catch(() => null);
      if (live === null) return false;
      const pages = openPages ? await openPages(paneId).catch(() => null) : null;
      const tabs = vaultFencedTabs(entry.fill);
      const left = tabs.filter((tab) => !vaultFillPageGone(tab, live, pages));
      if (!left.length) return unprotect(entry.owner, paneId);
      // Tabs that are gone leave the fence; the rest keep it.
      if (left.length < tabs.length && repository) {
        const [latest, ...also] = left;
        const fill: FenceFill = { ...latest!, ...(also.length ? { also } : {}), ...(entry.fill.viewer === VAULT_BLIND_FENCE ? { viewer: VAULT_BLIND_FENCE } : {}) };
        if (await repository.protectPane(entry.owner, paneId, fill)) cache.set(paneId, { entry: { owner: entry.owner, fill }, at: Date.now() });
      }
      return false;
    },
    /** The agent (`cli:<session>`) that made the fill or asked for the handoff behind this pane's fence, if any. */
    viewerOf: async (paneId: string): Promise<string | null> => (await entryOf(paneId))?.fill?.viewer ?? null,
    /** The tabs this pane's fence covers (none when it has no fence). */
    async fencedTargets(paneId: string): Promise<string[]> {
      const fill = (await entryOf(paneId))?.fill;
      return fill ? vaultFencedTabs(fill).map((tab) => tab.targetId) : [];
    },
    /** The pane's active tab when its fence does not cover that tab; null on any doubt (no fence, no tab list, a fenced tab). */
    async unfencedActiveTab(paneId: string): Promise<string | null> {
      const fill = (await entryOf(paneId))?.fill;
      if (!fill || !openPages) return null;
      const active = (await openPages(paneId).catch(() => null))?.find((page) => page.isActive)?.pageId;
      return active && !vaultFencedTabs(fill).some((tab) => tab.targetId === active) ? active : null;
    },
    /**
     * Tab reads and tab switches of a fenced browser exclude each other while they run (security review 13/12: a switch to the
     * filled tab mid-read, and back before the answer, read it). Check and mark are one synchronous step; null when the other runs.
     */
    tabGate(paneId: string, kind: "reads" | "switches"): (() => void) | null {
      const gate = gates.get(paneId) ?? { reads: 0, switches: 0 };
      if (gate[kind === "reads" ? "switches" : "reads"] > 0) return null;
      gate[kind] += 1;
      gates.set(paneId, gate);
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        gate[kind] -= 1;
        if (!gate.reads && !gate.switches) gates.delete(paneId);
      };
    },
    tabReadsRunning: (paneId: string): boolean => (gates.get(paneId)?.reads ?? 0) > 0,
    onProtected(listener: (paneId: string) => void): () => void { listeners.add(listener); return () => listeners.delete(listener); },
    /** The agent (`cli:<session>`) whose Vault/MFA flow holds this browser, and the flow's tab (vaultFlowStep). */
    flowHold,
    /** Starts or refreshes `holder`'s flow on `tab`; false while another agent's flow holds the browser. */
    holdFlow(paneId: string, holder: string, tab: string): boolean {
      const hold = flowHold(paneId);
      if (hold && hold.holder !== holder) return false;
      holds.set(paneId, { holder, tab, at: Date.now() });
      return true;
    },
    endFlow(paneId: string): void { holds.delete(paneId); }
  };
}
export type VaultProtection = ReturnType<typeof createVaultProtection>;

const paneBrowserRoute = /^\/api\/panes\/:id\/browser(\/|$)/;
// The owner keeps the live view and control; recordings, captures and diagnostics stay off until the filled page is gone.
// format: url
const ownerRefused = /^\/api\/panes\/:id\/browser\/(captures|diagnostics)(\/|$)/;
const cliBrowserRoutes = new Set(["/api/cli/browser/actions", "/api/cli/browser/commands", "/api/cli/browser/cdp", "/api/cli/browser/cdp/status", "/api/cli/browser/context"]);
const interactionActions = new Set(["navigate", "click", "type", "scroll", "set_viewport", "press"]);
// Fixed reads of the active tab only (no agent code runs): open while that tab is not fenced (operator 13/12: the fence covers the
// filled tab, not the whole browser). CDP, DevTools, recordings and captures stay fenced pane-wide (code or time spans tabs).
const tabReadActions = new Set(["screenshot", "extract_text", "select_state", "select_choose"]);
const tabReadCommands = new Set(["PAGE_READOUT", "PAGE_FORMS"]);
const pageListCommands = new Set(["LIST_PAGES", "CREATE_PAGE", "ACTIVATE_PAGE", "CLOSE_PAGE"]);
export const TAB_GATE_BUSY = "A tab read or tab switch is running on this browser (Vault fence): retry once it answers.";
const TAB_LOCKED = "This page is locked for agents after a Vault fill or an operator browser handoff, so nothing typed there is read back. It unlocks when the tab shows another page (navigate or reload it) or is closed; until then agents can navigate, click, type and scroll it, open, show and close tabs (space_browser_tab_create) and read another tab once it is the active one or named by its pageId (screenshot, text, readout; no CDP or Playwright), the pane holding the browser can upload its own files into it (space_browser_upload_file), and only that pane, the agent that made the fill, the agent that asked for the handoff or the CLI that drives that browser gets masked screenshots and the masked readout (space_browser_page_readout: path, title and the page's error or success text; no field values, DevTools or Playwright).";
// A read naming its tab (pageId) is checked on that tab once the route's tab turn brought it to front (release() reads only the shown page).
const namedTabChecks = new WeakMap<FastifyRequest, () => Promise<void>>();
/** Runs the fence check of the tab a read names, after the tab turn activated it and before the read; refuses while that tab stays fenced. */
export async function checkNamedVaultTab(request: FastifyRequest): Promise<void> {
  const check = namedTabChecks.get(request);
  namedTabChecks.delete(request);
  await check?.();
}
const TAB_SWITCHED = "A fenced tab (Vault fill or browser handoff) became active during this read, so its answer is withheld. Show another tab (space_browser_tab_activate) and retry.";
// The operator handoff stays open under a fence (2026-10-22, Nous decision): a human check or CAPTCHA after a fill, before
// Submit. Its answers are handoff and lease records only, never page content; the fence holds through and after it.
const handoffCommands = new Set(["REQUEST_HANDOFF", "HANDOFF_STATUS", "CANCEL_HANDOFF", "RECLAIM_CONTROL"]);

/**
 * The fence for in-process callers that reach a browser without the HTTP routes the hook covers (the Dot gateway, the
 * internal agent route): an action that returns page content (text, a recording, a capture) is refused while the pane
 * holds a Vault fill; navigation, clicks, typing and scrolling stay open (1.1.7 review, Codex #4).
 */
export async function assertVaultBrowserActionAllowed(protection: Pick<VaultProtection, "ownerOf" | "release">, paneId: string, actionType: string): Promise<void> {
  if (interactionActions.has(actionType) || !await protection.ownerOf(paneId) || await protection.release(paneId)) return;
  throw new SpaceConflictError("This page is locked after a Vault fill or a browser handoff: until the tab shows another page (navigate or reload it), it can only be navigated, clicked, typed into and scrolled.");
}

export function registerVaultFences(app: FastifyInstance, deps: { protection: VaultProtection; config: Pick<SpaceApiConfig, "internalApiToken" | "agentTokenSecret">;
  /** Who drives each pane browser: its driving CLI pane gets the masked view too. */
  controlActivity?: Pick<BrowserControlActivity, "agentFor">;
  /** Records a solver command the fence refused before it ran, on the CLI pane and the browser pane (focus-need.ts reads it). */
  solverFenced?(request: FastifyRequest, solver: string, cliPaneId: string, browserPaneId: string): Promise<void> }): void {
  const refuse = (reply: FastifyReply, code: "VAULT_PROTECTED_PANE_PRIVATE" | "VAULT_PROTECTED_SESSION_REQUIRED", message: string) =>
    sendApiError(reply, code === "VAULT_PROTECTED_PANE_PRIVATE" ? 403 : 409, code, message);
  // Tab lists under a fence: the fenced tabs keep only id, kind and state, never their addresses or titles.
  const fencedLists = new WeakMap<FastifyRequest, Set<string>>();
  // Tab reads let through on an unfenced active tab: that tab must still be active, and unfenced, once the read ran.
  const tabReads = new WeakMap<FastifyRequest, Map<string, string>>();
  const heldGates = new WeakMap<FastifyRequest, Array<() => void>>();
  const releaseGates = async (request: FastifyRequest) => { for (const release of heldGates.get(request) ?? []) release(); };
  app.addHook("onResponse", releaseGates);
  /** Takes the gate on every pane, all or none (no await inside). */
  const takeGates = (request: FastifyRequest, reply: FastifyReply, panes: Iterable<string>, kind: "reads" | "switches"): boolean => {
    const taken: Array<() => void> = [];
    for (const paneId of panes) {
      const release = deps.protection.tabGate(paneId, kind);
      if (!release) { for (const undo of taken) undo(); return false; }
      taken.push(release);
    }
    heldGates.set(request, [...(heldGates.get(request) ?? []), ...taken]);
    // An aborted request may skip onResponse; the socket's close always comes.
    reply.raw.once("close", () => { for (const release of taken) release(); });
    return true;
  };
  app.addHook("preSerialization", async (request: FastifyRequest, _reply: FastifyReply, payload: unknown) => {
    const fenced = fencedLists.get(request);
    if (!fenced || !payload || typeof payload !== "object") return payload;
    const { sessionId, activePageId, pages } = payload as { sessionId?: unknown; activePageId?: unknown; pages?: unknown };
    return { sessionId, activePageId, pages: (Array.isArray(pages) ? pages : []).map((page: { pageId?: unknown; kind?: unknown; isActive?: unknown }) =>
      fenced.has(String(page?.pageId)) ? { pageId: page?.pageId, kind: page?.kind, isActive: page?.isActive } : page) };
  });
  app.addHook("onSend", async (request: FastifyRequest, reply: FastifyReply, payload: unknown) => {
    const reads = tabReads.get(request);
    if (!reads || reply.statusCode >= 400) return payload;
    // A fence the read's own check lifted whole leaves no fenced tab (live test 14/12: unfencedActiveTab answers null then).
    for (const [paneId, tab] of reads) if (namedTabChecks.has(request) || (await deps.protection.ownerOf(paneId) && await deps.protection.unfencedActiveTab(paneId) !== tab)) {
      reply.code(409).header("content-type", "application/json; charset=utf-8");
      return JSON.stringify({ error: { code: "VAULT_PROTECTED_SESSION_REQUIRED", message: TAB_SWITCHED, requestId: request.requestIdForSpace } });
    }
    return payload;
  });
  // preHandler: the session user is known (onRequest auth ran) and bodies are parsed; WebSocket upgrades pass here too.
  app.addHook("preHandler", async (request: FastifyRequest, reply: FastifyReply) => {
    const route = request.routeOptions.url ?? "";
    if (paneBrowserRoute.test(route)) {
      const paneId = (request.params as { id?: unknown } | undefined)?.id;
      if (typeof paneId !== "string") return;
      const owner = await deps.protection.ownerOf(paneId);
      if (!owner) return;
      const ownerView = request.user?.id === owner && !request.user?.automationScope && !ownerRefused.test(route);
      if (ownerView || await deps.protection.release(paneId, { throttled: true })) return;
      if (request.user?.id !== owner || request.user?.automationScope) return refuse(reply, "VAULT_PROTECTED_PANE_PRIVATE", "This browser is private while it holds a Vault fill.");
      return refuse(reply, "VAULT_PROTECTED_PANE_PRIVATE", "Recordings and diagnostics are off while this browser holds a Vault fill.");
    }
    if (cliBrowserRoutes.has(route)) {
      const token = request.headers[cliBrowserBridgeTokenHeader] ?? (request.query as { token?: unknown } | undefined)?.token;
      const claims = verifyCliBrowserBridgeToken(deps.config, typeof token === "string" ? token : null);
      if (!claims) return;
      // Every pane the request can reach: the token's own pane and any browser pane it names.
      const body = (request.body ?? {}) as { targetPaneId?: unknown; pageId?: unknown; actions?: Array<{ targetPaneId?: unknown; action?: { type?: unknown } }> };
      const named = [claims.paneId, (request.query as { paneId?: unknown } | undefined)?.paneId, body.targetPaneId, ...(body.actions ?? []).map((entry) => entry?.targetPaneId)]
        .filter((id): id is string => typeof id === "string");
      const protectedPanes = new Set<string>();
      for (const id of new Set(named)) if (await deps.protection.ownerOf(id)) protectedPanes.add(id);
      if (protectedPanes.size === 0) return;
      // Actions that return no page content stay open, so a login can go on (Next, Sign in, a mail code, Verify) while the
      // fill is in the page; the pane that holds the fence also gets masked screenshots of it (fields drawn as dots), never
      // another pane (2026-10-19, Nous decision on the Railteko report), except the fence's viewer: the agent that asked for the
      // handoff behind it (operator decision 2026-10-25), or the CLI that made the fill into a browser pane it drives (13/11), and the
      // CLI pane that drives that browser now (13/11 Nous, plan clipboard:R4ypY6u56pAb: a Nous fill or a resumed session left it blind).
      const viewers = new Map<string, string | null>();
      for (const id of protectedPanes) viewers.set(id, await deps.protection.viewerOf(id));
      const maskedFor = (paneId: string) => viewers.get(paneId) !== VAULT_BLIND_FENCE && (paneId === claims.paneId || viewers.get(paneId) === `cli:${claims.cliSessionId}`
        || deps.controlActivity?.agentFor(paneId)?.paneId === claims.paneId);
      const freeTabs = new Map<string, string | null>();
      // Operator 14/12: subagents sharing a browser each read their own tab (pageId), whichever tab is in front now.
      const pageId = typeof body.pageId === "string" ? body.pageId : null;
      for (const id of protectedPanes) freeTabs.set(id, pageId ?? await deps.protection.unfencedActiveTab(id));
      const readOn = new Map<string, string>();
      const admitReads = (): boolean => {
        if (!takeGates(request, reply, readOn.keys(), "reads")) return false;
        tabReads.set(request, readOn);
        if (pageId) namedTabChecks.set(request, async () => {
          for (const [id, tab] of readOn) {
            if (!(await deps.protection.fencedTargets(id)).includes(tab)) continue;
            // The tab is in front now, so release() reads its page: one gone since the fill leaves the fence.
            if (await deps.protection.release(id) || !(await deps.protection.fencedTargets(id)).includes(tab)) continue;
            throw new SpaceConflictError(TAB_LOCKED);
          }
        });
        return true;
      };
      const tabRead = (paneId: string, read: boolean) => {
        const tab = read ? freeTabs.get(paneId) : null;
        if (tab) readOn.set(paneId, tab);
        return Boolean(tab);
      };
      const onlyInteraction = route === "/api/cli/browser/actions" && Array.isArray(body.actions) && body.actions.length > 0
        && body.actions.every((entry) => !protectedPanes.has(String(entry?.targetPaneId)) || interactionActions.has(String(entry?.action?.type))
          || (entry?.action?.type === "masked_screenshot" && maskedFor(String(entry?.targetPaneId)))
          || tabRead(String(entry?.targetPaneId), tabReadActions.has(String(entry?.action?.type))));
      if (onlyInteraction) {
        if (!readOn.size) return;
        if (!admitReads()) return refuse(reply, "VAULT_PROTECTED_SESSION_REQUIRED", TAB_GATE_BUSY);
        return;
      }
      // Closing a tab stays open, so an agent is never stuck behind the tab that holds the fence; its answer keeps only the
      // remaining tab ids (preSerialization below), never their addresses or titles.
      const commandType = route === "/api/cli/browser/commands" ? (body as { command?: { type?: unknown } }).command?.type : undefined;
      // Fixed Microsoft text CAPTCHA: only a cropped, masked image and status;
      // same viewers as masked_screenshot. No arbitrary selectors or page reads.
      if (commandType === "TEXT_CAPTCHA" && [...protectedPanes].every(id => id === body.targetPaneId && maskedFor(id))) return;
      // Fixed Alibaba slider (operator 13/11): a drag that returns only a status, open like click to every pane that may act.
      if (commandType === "SLIDER_CAPTCHA" && [...protectedPanes].every(id => id === body.targetPaneId)) return;
      // Fixed NetEase audio CAPTCHA (operator 16/11): types digits it heard and returns only a status, open like the slider.
      if (commandType === "AUDIO_CAPTCHA" && [...protectedPanes].every(id => id === body.targetPaneId)) return;
      // The masked readout (path, title, visible messages; never a field), so no step after a fill is taken blind (7/11 Oracle): same viewers.
      if (commandType === "PAGE_READOUT" && [...protectedPanes].every(id => id === body.targetPaneId && maskedFor(id))) return;
      if (tabReadCommands.has(String(commandType)) && [...protectedPanes].every(id => id === body.targetPaneId && tabRead(id, true))) {
        if (!admitReads()) return refuse(reply, "VAULT_PROTECTED_SESSION_REQUIRED", TAB_GATE_BUSY);
        return;
      }
      // Tab management stays open, so an agent works in another tab while the filled one stays open (operator 13/12).
      if (pageListCommands.has(String(commandType))) {
        const fenced = new Set<string>();
        for (const id of protectedPanes) for (const tab of await deps.protection.fencedTargets(id)) fenced.add(tab);
        if (commandType !== "LIST_PAGES" && !takeGates(request, reply, protectedPanes, "switches")) return refuse(reply, "VAULT_PROTECTED_SESSION_REQUIRED", TAB_GATE_BUSY);
        fencedLists.set(request, fenced);
        return;
      }
      if (handoffCommands.has(String(commandType))) return;
      // A file input set writes into the page and reads nothing back (31/10: Rosterly, SuccessFactors and Workday ask for the CV
      // after the password fill): only the pane holding the fence, only its own files (browser-file-upload.ts).
      if (commandType === "UPLOAD_FILE" && body.targetPaneId === claims.paneId) return;
      let released = true;
      for (const id of protectedPanes) released = await deps.protection.release(id) && released;
      if (released) return;
      // 14/12 DestockPlus: without this record the CAPTCHA card waits on a solver run the fence never lets happen.
      const solver = FENCED_SOLVERS[String(commandType)];
      if (solver && typeof body.targetPaneId === "string") {
        await deps.solverFenced?.(request, solver, claims.paneId, body.targetPaneId).catch((error) => request.log.warn({ err: error }, "A fenced solver run could not be recorded."));
      }
      return refuse(reply, "VAULT_PROTECTED_SESSION_REQUIRED", TAB_LOCKED);
    }
  });
}
