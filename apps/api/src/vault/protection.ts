import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pane, VaultHostTarget } from "@space/contracts";
import type { BrowserControlActivity } from "../browser-control-activity.js";
import type { PostgresVaultRepository, VaultFillTarget } from "@space/db";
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
  listPages?(pane: Pane): Promise<{ activePageId: string | null; pages: Array<{ pageId: string; openerPageId?: string | null }> }>;
  activatePage?(pane: Pane, pageId: string, traceId: string, context?: { holderType: "AGENT"; holderId: string }): Promise<unknown>;
};

/**
 * A Vault/MFA flow holds its browser (Braintrust authenticator swap, 20/11, nous_msg:722364f3: another agent switched tabs between the
 * key's capture and the confirm). Another actor's step waits (VAULT_FLOW_HELD); the holder's step lands in the flow's own tab, brought
 * back to front when another tab became active, or follows a popup that tab opened. A closed flow tab ends the hold.
 */
export async function vaultFlowStep(protection: Pick<VaultProtection, "flowHold" | "holdFlow" | "endFlow">, browser: VaultFlowBrowser, pane: Pane,
  actor: string | undefined, traceId: string): Promise<void> {
  const hold = protection.flowHold(pane.id);
  if (!hold) return;
  const listed = await browser.listPages?.(pane).catch(() => null);
  if (listed && !listed.pages.some((page) => page.pageId === hold.tab)) return protection.endFlow(pane.id);
  if (hold.holder !== actor) throw new SpaceConflictError(VAULT_FLOW_HELD);
  const active = listed?.pages.find((page) => page.pageId === listed.activePageId);
  const tab = active?.openerPageId === hold.tab ? active.pageId : hold.tab;
  protection.holdFlow(pane.id, actor, tab);
  if (listed && listed.activePageId !== tab) await browser.activatePage?.(pane, tab, traceId, { holderType: "AGENT", holderId: actor });
}

export function createVaultProtection(repository: VaultProtectionStore | null, liveTarget?: (paneId: string) => Promise<VaultHostTarget>,
  openPages?: (paneId: string) => Promise<VaultOpenPage[]>) {
  const cache = new Map<string, { entry: Entry; at: number }>();
  const checked = new Map<string, number>();
  const listeners = new Set<(paneId: string) => void>();
  const holds = new Map<string, FlowHold>();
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
const ownerRefused = /^\/api\/panes\/:id\/browser\/(captures|diagnostics)(\/|$)/;
const cliBrowserRoutes = new Set(["/api/cli/browser/actions", "/api/cli/browser/commands", "/api/cli/browser/cdp", "/api/cli/browser/cdp/status", "/api/cli/browser/context"]);
const interactionActions = new Set(["navigate", "click", "type", "scroll", "set_viewport", "press"]);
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
  controlActivity?: Pick<BrowserControlActivity, "agentFor"> }): void {
  const refuse = (reply: FastifyReply, code: "VAULT_PROTECTED_PANE_PRIVATE" | "VAULT_PROTECTED_SESSION_REQUIRED", message: string) =>
    sendApiError(reply, code === "VAULT_PROTECTED_PANE_PRIVATE" ? 403 : 409, code, message);
  const fencedCloses = new WeakSet<FastifyRequest>();
  app.addHook("preSerialization", async (request: FastifyRequest, _reply: FastifyReply, payload: unknown) => {
    if (!fencedCloses.has(request) || !payload || typeof payload !== "object") return payload;
    const { sessionId, activePageId, pages } = payload as { sessionId?: unknown; activePageId?: unknown; pages?: unknown };
    if (!Array.isArray(pages)) return payload;
    return { sessionId, activePageId,
      pages: pages.map((page: { pageId?: unknown; kind?: unknown; isActive?: unknown }) => ({ pageId: page?.pageId, kind: page?.kind, isActive: page?.isActive })) };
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
      const body = (request.body ?? {}) as { targetPaneId?: unknown; actions?: Array<{ targetPaneId?: unknown; action?: { type?: unknown } }> };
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
      const onlyInteraction = route === "/api/cli/browser/actions" && Array.isArray(body.actions) && body.actions.length > 0
        && body.actions.every((entry) => !protectedPanes.has(String(entry?.targetPaneId)) || interactionActions.has(String(entry?.action?.type))
          || (entry?.action?.type === "masked_screenshot" && maskedFor(String(entry?.targetPaneId))));
      if (onlyInteraction) return;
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
      if (commandType === "CLOSE_PAGE") {
        fencedCloses.add(request);
        return;
      }
      if (handoffCommands.has(String(commandType))) return;
      // A file input set writes into the page and reads nothing back (31/10: Rosterly, SuccessFactors and Workday ask for the CV
      // after the password fill): only the pane holding the fence, only its own files (browser-file-upload.ts).
      if (commandType === "UPLOAD_FILE" && body.targetPaneId === claims.paneId) return;
      let released = true;
      for (const id of protectedPanes) released = await deps.protection.release(id) && released;
      if (released) return;
      return refuse(reply, "VAULT_PROTECTED_SESSION_REQUIRED", "This page is locked for agents after a Vault fill or an operator browser handoff, so nothing typed there is read back. It unlocks when the tab shows another page (navigate or reload it); until then agents can navigate, click, type and scroll it, the pane holding the browser can upload its own files into it (space_browser_upload_file), and only that pane, the agent that made the fill, the agent that asked for the handoff or the CLI that drives that browser gets masked screenshots and the masked readout (space_browser_page_readout: path, title and the page's error or success text; no field values, DevTools or Playwright).");
    }
  });
}
