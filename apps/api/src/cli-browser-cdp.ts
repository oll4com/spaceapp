import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { WebSocket as WsClient, type RawData, type WebSocket as WsSocket } from "ws";
import type { Pane, PaneBrowserSession } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import {
  cliBrowserBridgeEnabled,
  cliBrowserBridgeTokenHeader,
  verifyCliBrowserBridgeToken,
  type CliBrowserBridgeTokenPayload
} from "./cli-browser-bridge.js";
import type { SpaceApiConfig } from "./config.js";
import { z } from "zod";
import { recordAudit } from "./request-audit.js";
import { CHALLENGE_ATTEMPT_ACTION, pageAddress } from "./browser-challenge-attempt.js";
import { browserProfilePathForIdentity, readBrowserAccountTabIdentities } from "./browser-sessions.js";
import { ownBrowserPane, type BrowserControlActivity } from "./browser-control-activity.js";
import { isOtherAgentsBrowser } from "./pane-guards.js";
import { isT3AgentSessionId, t3AgentPrincipal } from "./t3code/agent-tokens.js";
import { harnessAgentPrincipal, isHarnessAgentSessionId } from "./harness-agent-tokens.js";
import { vaultFencedTargets } from "./vault/fence-hooks.js";
import { VAULT_FLOW_HELD, type VaultFlowBrowser, type VaultProtection } from "./vault/protection.js";

// CLI sessions run in their own network namespaces, so the managed Chrome's
// loopback DevTools port is reachable only from the API. This proxy pipes a
// pane-scoped CDP WebSocket to that port so element-level tooling (Playwright
// MCP) drives the same browser the operator sees in the pane. The live view,
// recording and operator handoff stay with Space: connections are refused and
// dropped while an operator holds the control lease.
export const cliBrowserCdpPath = "/api/cli/browser/cdp";
export const cliBrowserCdpStatusPath = "/api/cli/browser/cdp/status";
/** Operator rule 13/11 (focus-need.ts): a challenge solver run (its status on a page) is recorded, so a CAPTCHA card can show the solver failed. */
export const cliBrowserCdpChallengePath = "/api/cli/browser/cdp/challenge";

/** Application close codes mirror the HTTP status an operator would expect. */
export const cliBrowserCdpCloseCodes = Object.freeze({
  TOKEN_INVALID: 4401,
  BRIDGE_DISABLED: 4403,
  PANE_NOT_FOUND: 4404,
  BROWSER_NOT_RUNNING: 4409,
  BROWSER_CONTROL_HELD: 4423,
  // An agent's handoff (sign-in, code, CAPTCHA) waits for the operator in this browser; only the agent that asked drives it.
  BROWSER_HANDOFF_PENDING: 4425,
  // A Vault-protected browser (vault/protection.ts) has no automation endpoint.
  VAULT_PROTECTED: 4424,
  // Another agent's Vault sign-in or authenticator step holds this browser (vaultFlowStep).
  VAULT_FLOW_HELD: 4426,
  // The pane's active tab moved into another Google account's Chrome (or back); the client reconnects there.
  ACTIVE_TAB_MOVED: 4410,
  // Same profile, new Chrome/session or restored targets: rediscover them on the next connection.
  BROWSER_CHANGED: 4411,
  ENDPOINT_UNAVAILABLE: 4502
});
export type CliBrowserCdpRefusal = keyof typeof cliBrowserCdpCloseCodes;

const paneIdPattern = /^pane:[A-Za-z0-9_-]{6,80}$/;

export const browserHandoffPendingReason = "The operator is finishing a sign-in, code or CAPTCHA in this browser; wait until the handoff ends.";

/**
 * While an agent's handoff waits (or the operator works in it), any other agent is refused: the tab the operator was sent to
 * stays as they left it. shortcut: a restarted requester CLI gets a new session id and waits like the others; key it on the pane if that bites.
 */
export async function handoffHeldFrom(store: Pick<SpaceStore, "getActiveBrowserHandoffRequest">, sessionId: string, actorId: string): Promise<string | null> {
  const handoff = await store.getActiveBrowserHandoffRequest(sessionId);
  return handoff && handoff.requestedById !== actorId ? browserHandoffPendingReason : null;
}

/** Chrome writes "<port>\n<browser websocket path>" once DevTools listens on the loopback port. */
export async function readChromeAutomationEndpoint(profilePath: string): Promise<string | null> {
  try {
    const [port, path] = (await readFile(join(profilePath, "DevToolsActivePort"), "utf8")).trim().split(/\r?\n/);
    if (!port || !/^\d{2,5}$/.test(port) || !path?.startsWith("/devtools/browser/")) return null;
    return `ws://127.0.0.1:${port}${path}`;
  } catch {
    return null;
  }
}

/**
 * The Chrome profile of the pane's active tab: a tab in another Google account lives in that account's Chrome
 * (browser-sessions.ts switchPageAccount), so automation follows it there; otherwise the pane's own Chrome.
 */
export async function activeTabProfilePath(profileRoot: string, pane: Pick<Pane, "id" | "roomId">, session: PaneBrowserSession): Promise<string> {
  const active = session.pages.find((page) => page.pageId === session.activePageId) ?? session.pages.find((page) => page.isActive);
  if (!active?.account) return session.profilePath;
  const identity = (await readBrowserAccountTabIdentities(profileRoot, pane.id))[active.account.profileId];
  try {
    return identity ? browserProfilePathForIdentity(profileRoot, pane, identity) : session.profilePath;
  } catch {
    return session.profilePath;
  }
}

export interface CliBrowserCdpResolution {
  claims: CliBrowserBridgeTokenPayload;
  pane: Pane;
  session: PaneBrowserSession;
}
export interface CliBrowserCdpRefused {
  refused: CliBrowserCdpRefusal;
  reason: string;
}

export interface CliBrowserCdpProxyOptions {
  store: SpaceStore;
  config: Pick<SpaceApiConfig, "browserToolBridgeEnabled" | "internalApiToken" | "agentTokenSecret" | "browserSessionsProfileRoot">;
  isBrowserPane(pane: Pick<Pane, "mode">): boolean;
  /** Who drives each pane browser: a plain CLI pane gets only its own browser (ownBrowserPane). */
  controlActivity?: Pick<BrowserControlActivity, "agentFor">;
  assertRuntimeEnabled?(runtimeId: string): Promise<void>;
  /** The Vault fence of the pane a connection lands in (vault/protection.ts); without it no fence is checked here. */
  vaultProtection?: Pick<VaultProtection, "ownerOf" | "release"> & Partial<Pick<VaultProtection, "flowHold" | "endFlow">>;
  /** The pane browser's tabs: a Vault flow hold whose tab closed ends here, as vaultFlowStep ends it for the route steps (DEV3D-065). */
  vaultFlowBrowser?: Pick<VaultFlowBrowser, "listPages">;
  /** The document marks (createCliBrowserDocumentMarks, with the file that outlives an API restart); default: in memory only. */
  documentMarks?: CliBrowserDocumentMarks;
  onConnected?(request: FastifyRequest, resolution: CliBrowserCdpResolution): Promise<void> | void;
  /** An agent's commands on a connection, at most every 30 s: the Browser Host sees none of them (CPU plan 5.1). */
  onActivity?(resolution: CliBrowserCdpResolution): void | Promise<unknown>;
  log?: { warn(obj: unknown, msg?: string): void; info(obj: unknown, msg?: string): void };
}

export interface CliBrowserCdpProxy {
  resolve(request: FastifyRequest): Promise<CliBrowserCdpResolution | CliBrowserCdpRefused>;
  register(app: FastifyInstance, routeOptions: Record<string, unknown>): void;
  /** Drops every automation connection of a pane (but `keepCliSessionId`'s); used when an operator takes control or a handoff starts. */
  closeForPane(paneId: string, refusal: CliBrowserCdpRefusal, reason: string, keepCliSessionId?: string): number;
  connectionCount(paneId: string): number;
  /** Whether an agent session scripted or changed this document in the page's own world (a sealed fill then starts from a fresh one). */
  documentDirty(paneId: string, targetId: string, loaderId: string | null): Promise<boolean>;
  /** The CDP method that first made it dirty, for the fill's answer; null when it is clean. */
  documentDirtiedBy(paneId: string, targetId: string, loaderId: string | null): Promise<string | null>;
  /** The CDP method that latched the whole pane (every document counts scripted until its Chrome restarts), else null. */
  paneLatchedBy(paneId: string): Promise<string | null>;
  /** Plan clipboard:OdYpBa584LNU step 1: the marking method of another tab that can script this one (window.opener / open), else null. */
  openerDirtiedBy(pane: Pane, targetId: string, closeTabs?: string[]): Promise<string | null>;
}

function queryString(query: unknown, key: string): string | null {
  if (!query || typeof query !== "object") return null;
  const value = (query as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function headerString(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return typeof value === "string" && value.length > 0 ? value : null;
}

// ws rejects reserved codes (1004-1006) and anything outside 1000-1014 / 3000-4999.
function forwardableCloseCode(code: number): number {
  if (code === 1000 || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999)) return code;
  return 1011;
}

/** Ids at or above this value are the proxy's own commands; their replies never reach the client. */
export const cliBrowserCdpProxyIdBase = 1_000_000_000;
const pageTargetCommands = new Set(["Target.attachToTarget", "Target.activateTarget", "Target.closeTarget"]);
const targetInfoEvents = new Set(["Target.targetCreated", "Target.targetInfoChanged"]);
const targetIdEvents = new Set(["Target.targetDestroyed", "Target.targetCrashed"]);

function rawText(data: RawData): string {
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data).toString("utf8");
}

/**
 * Runs in Playwright's isolated utility world, where its snapshots and input reads run: a password field's value reads as a
 * mask there (2026-10-19). Each world has its own prototypes, so the page's own scripts still see the real value.
 */
export const cliBrowserPasswordRedaction = `(() => {
  const proto = HTMLInputElement.prototype, desc = Object.getOwnPropertyDescriptor(proto, "value");
  if (!desc || !desc.get || proto.__spacePasswordRedaction) return;
  Object.defineProperty(proto, "__spacePasswordRedaction", { value: true });
  Object.defineProperty(proto, "value", { configurable: true, enumerable: desc.enumerable, set: desc.set,
    get() { const value = desc.get.call(this); return this.type === "password" && value ? "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" : value; } });
})()`;
const playwrightUtilityWorld = "__playwright_utility_world_";

/**
 * Panes on one browser account share one Chrome, and a raw CDP connection sees every tab of it. This filter
 * hides the pages that the store lists for the other panes of that Chrome: their targets leave Target.getTargets
 * and the browser-level Target events, commands aimed at them are answered with an error, and when the client
 * auto-attaches to one the proxy resumes it (it may wait for the debugger) and detaches, so a hidden page is never
 * left paused. Once the store lists this pane's own pages, a page no live pane owns that was already open when the
 * client came (a tab of a pane long gone) is hidden the same way: Playwright's connectOverCDP waits for every page it
 * sees, and a tab blocked on a dialog or a busy script never answers (Clara/Nik 2026-10-21: initializeServer timed out).
 * Popups of this pane pass immediately. Other new tabs wait until the store lists their owner before discovery.
 */
/**
 * Which documents an agent's automation touched in the page's own world (Vault review 2026-10-22, plan clipboard:HIPO0ALNjfsP
 * step 5). A sealed fill reloads only a document a session scripted or changed in the main world (a listener or a focus trap
 * left there would see the value), so a login that lives in one document (username, Continue, password) keeps its step when
 * nothing scripted it. Fail closed: every command outside the safe list marks the document the session is on, and its whole
 * tab counts as dirty until Chrome names that document; a lookup that names none (detached session, closed connection) latches
 * the tab, never another one (target ids are never reused). A main-world init script or a non-web navigation latches the whole
 * pane. A tab that navigates away keeps its marks: Back can restore the same document from the bfcache (probe 1/12). A closed tab
 * drops them on Target.targetDestroyed, which Chrome sends only to a client that turned discovery on (Playwright does not).
 * Technical bound for memory: 5,000 documents per pane (about 1 MB); past it a new document latches its tab.
 * With `file` the marks outlive an API restart (Chrome does: plan clipboard:OdYpBa584LNU step A); a lookup still out then latches its
 * tab. Class-B log, rewritten at start and every 50,000 lines, used only in a 0700 folder this process owns (review 1/12: a test
 * harness or an agent must not rewrite it); otherwise the marks live in memory only (`persistent` false). A pane latch ends once
 * the pane's Chrome started after it (`unlatchBefore`): that Chrome's documents never saw the script.
 * shortcut: marks made before this log existed, or a line lost to a crash or a failed write, count clean after a restart; upgrade
 * to the host's `performance.timeOrigin` (older than the API start = dirty) with the next guarded Browser Host restart.
 */
export function createCliBrowserDocumentMarks(file?: string) {
  if (file) {
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const folder = statSync(dirname(file));
      if (folder.uid !== process.getuid?.() || (folder.mode & 0o077) !== 0) file = undefined;
    } catch { file = undefined; }
  }
  // Each dirty document (and a latched tab or pane) keeps the CDP method that first dirtied it, so a fill's answer can name it (28/10).
  // `quiet`: document keys and tab ids only Playwright's utility world marked; they reload their own fill but stay out of the opener check (Nous 1/12).
  const panes = new Map<string, { documents: Map<string, string>; tabs: Map<string, string>; pending: Map<string, number>; quiet: Set<string>; latched: string | null; since: number }>();
  const of = (paneId: string) => { const known = panes.get(paneId); if (known) return known; const made = { documents: new Map<string, string>(), tabs: new Map<string, string>(), pending: new Map<string, number>(), quiet: new Set<string>(), latched: null, since: 0 }; panes.set(paneId, made); return made; };
  // Tabs Chrome announced with an opener: true once any announcement gave them opener access (Nous 1/12, opener check).
  // shortcut: in memory, so after an API restart every opener link counts again; persist it in the log if that refuses real noopener tabs.
  const openerAccess = new Map<string, Map<string, boolean>>();
  let lines = 0;
  let replaying = false;
  const compact = () => {
    if (!file) return;
    const out: unknown[][] = [];
    for (const [paneId, pane] of panes) {
      for (const [key, method] of pane.documents) { const cut = key.indexOf("|"); out.push(["m", paneId, key.slice(0, cut), key.slice(cut + 1), method, ...pane.quiet.has(key) ? [1] : []]); }
      for (const [targetId, method] of pane.tabs) out.push(["m", paneId, targetId, null, method, ...pane.quiet.has(targetId) ? [1] : []]);
      for (const [targetId, count] of pane.pending) for (let i = 0; i < count; i++) out.push(["p", paneId, targetId, 1]);
      if (pane.latched !== null) out.push(["l", paneId, pane.latched, pane.since]);
    }
    try {
      writeFileSync(`${file}.tmp`, out.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
      renameSync(`${file}.tmp`, file);
      lines = out.length;
    } catch { lines = 0; /* the in-memory marks still hold; tried again after another 50,000 lines */ }
  };
  const write = (entry: unknown[]) => {
    if (!file || replaying) return;
    try { appendFileSync(file, `${JSON.stringify(entry)}\n`); } catch { /* see the shortcut above */ }
    // After the caller's change, so the snapshot holds the line that triggered it (review 1/12).
    if (++lines > 50_000) queueMicrotask(compact);
  };
  const marks = {
    /** Marks a document, or its whole tab when the document is unknown or past the bound; null when it was dirty already. */
    mark(paneId: string, targetId: string, loaderId: string | null, method = "UNKNOWN", quiet = false): "DOCUMENT" | "TARGET" | null {
      const pane = of(paneId);
      const key = `${targetId}|${loaderId}`;
      const known = pane.tabs.has(targetId) ? targetId : pane.documents.has(key) ? key : null;
      // Code in the page's own world (or an agent's world) on a mark only the utility world made: it now counts for the opener check.
      if (known && !quiet && pane.quiet.delete(known)) {
        write(["m", paneId, targetId, known === key ? loaderId : null, method]);
        (known === key ? pane.documents : pane.tabs).set(known, method);
        return null;
      }
      if (pane.latched !== null || known) return null;
      write(["m", paneId, targetId, loaderId, method, ...quiet ? [1] : []]);
      const scope = loaderId && pane.documents.size < 5_000 ? "DOCUMENT" : "TARGET";
      if (scope === "DOCUMENT") pane.documents.set(key, method); else pane.tabs.set(targetId, method);
      if (quiet) pane.quiet.add(scope === "DOCUMENT" ? key : targetId);
      return scope;
    },
    /** A lookup of this tab's document went out (1) or came back (-1). */
    pending(paneId: string, targetId: string, change: 1 | -1): void {
      const pane = of(paneId);
      const count = (pane.pending.get(targetId) ?? 0) + change;
      write(["p", paneId, targetId, change]);
      if (count > 0) pane.pending.set(targetId, count); else pane.pending.delete(targetId);
    },
    latch(paneId: string, method = "UNKNOWN", since = Date.now()): void {
      const pane = of(paneId);
      if (pane.latched === null) { write(["l", paneId, method, since]); pane.latched = method; pane.since = since; }
    },
    /** The pane's Chrome started at this time: a latch from before it covers none of its documents. */
    unlatchBefore(paneId: string, started: number): void {
      const pane = panes.get(paneId);
      if (pane?.latched != null && pane.since < started) { write(["u", paneId]); pane.latched = null; }
    },
    latchedBy(paneId: string): string | null { return panes.get(paneId)?.latched ?? null; },
    /** Chrome closed this tab: none of its documents can come back. */
    forgetTarget(targetId: string): void {
      write(["f", targetId]);
      for (const seen of openerAccess.values()) seen.delete(targetId);
      for (const pane of panes.values()) {
        // Review 1/12: a closed tab keeps one mark, because its popups lose openerId and only openerFrameId still names it.
        const by = pane.tabs.get(targetId) ?? (pane.pending.has(targetId) ? "UNKNOWN" : [...pane.documents].find(([key]) => key.startsWith(`${targetId}|`))?.[1]);
        const keys = [...pane.documents.keys()].filter((key) => key.startsWith(`${targetId}|`));
        const quiet = !pane.pending.has(targetId) && [...pane.tabs.has(targetId) ? [targetId] : [], ...keys].every((key) => pane.quiet.has(key));
        pane.pending.delete(targetId);
        for (const key of keys) { pane.documents.delete(key); pane.quiet.delete(key); }
        if (by) { pane.tabs.set(targetId, by); if (quiet) pane.quiet.add(targetId); else pane.quiet.delete(targetId); }
      }
    },
    /** Chrome announced this tab with an opener; `access` is its canAccessOpener then. */
    announced(paneId: string, targetId: string, access: boolean): void {
      const seen = openerAccess.get(paneId) ?? new Map<string, boolean>();
      openerAccess.set(paneId, seen.set(targetId, seen.get(targetId) === true || access));
    },
    /** Whether an agent connection saw this tab with opener access (undefined: it never saw the tab). */
    openedWithAccess(paneId: string, targetId: string): boolean | undefined { return openerAccess.get(paneId)?.get(targetId); },
    /** True when a fill of this document must start from a fresh one; a pane no automation touched is clean. */
    isDirty(paneId: string, targetId: string, loaderId: string | null): boolean {
      const pane = panes.get(paneId);
      return pane !== undefined && (pane.latched !== null || !loaderId || pane.tabs.has(targetId) || pane.pending.has(targetId)
        || pane.documents.has(`${targetId}|${loaderId}`));
    },
    /** Whether any tab of this pane other than this one carries a mark (or the pane is latched). */
    otherTabsTouched(paneId: string, targetId: string): boolean {
      const pane = panes.get(paneId);
      if (!pane) return false;
      return pane.latched !== null || [...pane.pending.keys()].some((id) => id !== targetId)
        || [...pane.tabs.keys(), ...pane.documents.keys()].some((key) => key !== targetId && !key.startsWith(`${targetId}|`) && !pane.quiet.has(key));
    },
    /**
     * What counts against this tab in the opener check: its pane's latch, a tab mark, a lookup out, then a document mark (that
     * document's when `loaderId` names the tab's current one, else any); marks only Playwright's utility world made never count.
     */
    touchedBy(paneId: string, targetId: string, loaderId?: string): string | null {
      const pane = panes.get(paneId);
      if (!pane) return null;
      const loud = (key: string) => !pane.quiet.has(key);
      const document = loaderId === undefined ? [...pane.documents].find(([key]) => key.startsWith(`${targetId}|`) && loud(key))?.[1]
        : loud(`${targetId}|${loaderId}`) ? pane.documents.get(`${targetId}|${loaderId}`) : undefined;
      return pane.latched ?? (loud(targetId) ? pane.tabs.get(targetId) : undefined) ?? (pane.pending.has(targetId) ? "UNKNOWN" : document ?? null);
    },
    /** The CDP method that first made this document dirty (or latched its tab or the pane), null when it is clean. */
    dirtiedBy(paneId: string, targetId: string, loaderId: string | null): string | null {
      const pane = panes.get(paneId);
      if (!pane) return null;
      return pane.latched ?? pane.tabs.get(targetId) ?? (loaderId ? pane.documents.get(`${targetId}|${loaderId}`) ?? null : "UNKNOWN_DOCUMENT");
    }
  };
  if (file) {
    let text = "";
    try { text = readFileSync(file, "utf8"); } catch { /* first start: nothing to replay */ }
    replaying = true;
    for (const line of text.split("\n")) {
      let entry: unknown;
      try { entry = JSON.parse(line); } catch { continue; } // a line a crash cut short
      if (!Array.isArray(entry) || !entry.slice(1).every((part) => part === null || typeof part === "string" || Number.isFinite(part))) continue;
      const [kind, a, b, c, d] = entry as [string, string, string, string | number | null, string];
      if (typeof a !== "string") continue;
      if (kind === "m" && typeof b === "string") marks.mark(a, b, typeof c === "string" ? c : null, d, entry[5] === 1);
      else if (kind === "p" && typeof b === "string" && (c === 1 || c === -1)) marks.pending(a, b, c);
      else if (kind === "l") marks.latch(a, typeof b === "string" ? b : "UNKNOWN", typeof c === "number" ? c : Date.now());
      else if (kind === "u") { const pane = panes.get(a); if (pane) pane.latched = null; }
      else if (kind === "f") marks.forgetTarget(a);
    }
    // The restart lost these lookups' answers: the command may have run, so the tab latches.
    for (const [paneId, pane] of panes) { for (const targetId of pane.pending.keys()) marks.mark(paneId, targetId, null); pane.pending.clear(); }
    replaying = false;
    compact();
  }
  return { ...marks, persistent: file !== undefined };
}
export type CliBrowserDocumentMarks = ReturnType<typeof createCliBrowserDocumentMarks>;

// Commands that run or change nothing in the page's own world. Everything else marks the document (fail closed).
// DOM.setFileInputFiles (31/10) runs no agent code: like typing, it sets a value and the page's own listeners see the change.
const SAFE_CDP_DOMAINS = ["Input.", "Accessibility.", "Emulation.", "Network.", "Target.", "Browser.", "Log.", "Security.", "Inspector.", "Console.", "IO.", "Overlay.",
  "Performance.", "Storage.", "DOMStorage.", "IndexedDB.", "CacheStorage.", "Schema.", "SystemInfo.", "Tracing."];
const SAFE_CDP_METHODS = new Set([
  "Page.enable", "Page.disable", "Page.getFrameTree", "Page.getLayoutMetrics", "Page.getNavigationHistory", "Page.navigateToHistoryEntry", "Page.reload", "Page.stopLoading",
  "Page.bringToFront", "Page.captureScreenshot", "Page.captureSnapshot", "Page.createIsolatedWorld", "Page.setLifecycleEventsEnabled", "Page.handleJavaScriptDialog", "Page.close",
  "Page.setInterceptFileChooserDialog", "Page.setDownloadBehavior", "Page.getResourceTree", "Page.printToPDF",
  "Runtime.enable", "Runtime.disable", "Runtime.addBinding", "Runtime.removeBinding", "Runtime.runIfWaitingForDebugger", "Runtime.releaseObject", "Runtime.releaseObjectGroup",
  "Runtime.discardConsoleEntries", "Runtime.getProperties", "Runtime.awaitPromise", "Runtime.setAsyncCallStackDepth", "Runtime.getHeapUsage", "Runtime.getIsolateId",
  "DOM.enable", "DOM.disable", "DOM.getDocument", "DOM.getFlattenedDocument", "DOM.querySelector", "DOM.querySelectorAll", "DOM.describeNode", "DOM.getBoxModel", "DOM.getContentQuads",
  "DOM.getNodeForLocation", "DOM.getOuterHTML", "DOM.getAttributes", "DOM.requestNode", "DOM.requestChildNodes", "DOM.resolveNode", "DOM.scrollIntoViewIfNeeded", "DOM.focus",
  "DOM.getFrameOwner", "DOM.pushNodesByBackendIdsToFrontend", "DOM.setFileInputFiles", "CSS.enable", "CSS.disable", "CSS.getComputedStyleForNode", "CSS.getMatchedStylesForNode", "CSS.getInlineStylesForNode"
]);
/** Code runs where these say: safe only in an isolated world this session made or saw created. */
const CONTEXT_CDP_METHODS = new Set(["Runtime.evaluate", "Runtime.callFunctionOn", "Runtime.compileScript", "Runtime.runScript"]);
const isUtilityWorld = (name: unknown) => typeof name === "string" && name.startsWith(playwrightUtilityWorld);

type DocumentMarkSource = { method: string; sessionId: string; targetId: string; loaderId: string | null; scope: "DOCUMENT" | "TARGET" | "PANE";
  sessionType?: string | null; parentType?: string | null; explicit?: boolean };
export function createCliBrowserCdpTargetFilter(sendToChrome: (message: Record<string, unknown>) => void, documents?: {
  paneId: string; marks: CliBrowserDocumentMarks; onDirty?(source: DocumentMarkSource): void;
}) {
  let foreign = new Set<string>();
  let own = new Set<string>();
  // Pages Chrome created while this client is connected, and pages this filter hid (their ids, for id-only events).
  const opened = new Set<string>();
  const hiddenPages = new Set<string>();
  let nextId = cliBrowserCdpProxyIdBase;
  const getTargetsIds = new Set<string>();
  const hiddenSessions = new Set<string>();
  // Document marks: which session drives which target, the isolated worlds each session knows, and the replies to wait for.
  const sessionTargets = new Map<string, string>();
  const sessionParents = new Map<string, string>();
  const pageSessions = new Set<string>();
  const sessionTypes = new Map<string, string>();
  const explicitSessions = new Set<string>();
  const browserSessions = new Set<string>();
  const isolated = new Map<string, { ids: Set<number>; unique: Set<string>; objects: Set<string> }>();
  // Playwright calls its utility script by objectId, without a context id. Trust only handles returned by Chrome from
  // code in a world this session made or saw; object ids are opaque and never evidence of their own context.
  const objectRequests = new Set<string>();
  const requestKey = (session: string, id: number) => `${session}|${id}`;
  const forgetObjectRequests = (session: string) => { for (const key of objectRequests) if (key.startsWith(`${session}|`)) objectRequests.delete(key); };
  const worldRequests = new Map<string, string>();
  const attachRequests = new Map<string, { targetId: string | null; parent?: string }>();
  const proxyReplies = new Map<number, (message: { result?: Record<string, unknown> }) => void>();
  const worldsOf = (session: string) => { const known = isolated.get(session); if (known) return known; const made = { ids: new Set<number>(), unique: new Set<string>(), objects: new Set<string>() }; isolated.set(session, made); return made; };
  // Nous 1/12 (probe: an isolated world's code outlived the fence and read the field): code in Playwright's utility world marks its document
  // quietly ("isolated", out of the opener check); code in any other world, the agent's own included, marks it like the page's own world.
  const classify = (method: string, params: Record<string, unknown>, session: string | undefined): "safe" | "isolated" | "dirty" | "latch" => {
    if (typeof session !== "string") return "safe";
    if (CONTEXT_CDP_METHODS.has(method)) {
      const worlds = isolated.get(session);
      if (method === "Runtime.callFunctionOn" && typeof params.objectId === "string") return worlds?.objects.has(params.objectId) ? "isolated" : "dirty";
      // Review 3/12: Chrome reads only the fields a method defines, and without one runs in the main world; every one given must be the utility world's.
      const id = method === "Runtime.evaluate" ? params.contextId : params.executionContextId;
      const unique = method === "Runtime.evaluate" || method === "Runtime.callFunctionOn" ? params.uniqueContextId : undefined;
      const given = [id, unique].filter((value) => value !== undefined);
      return given.length > 0 && given.every((value) => typeof value === "number" ? worlds?.ids.has(value) : typeof value === "string" && worlds?.unique.has(value)) ? "isolated" : "dirty";
    }
    // A named world's init script with code runs again in the reloaded document; Playwright sends only empty ones there.
    if (method === "Page.addScriptToEvaluateOnNewDocument") return typeof params.worldName === "string" && params.worldName.length > 0 && !String(params.source ?? "").trim() ? "safe" : "latch";
    if (method === "Page.navigate") { const url = String(params.url ?? ""); return /^https?:\/\//i.test(url) || url === "about:blank" ? "safe" : "latch"; }
    if (method === "Page.setDocumentContent") return "latch";
    return SAFE_CDP_METHODS.has(method) || SAFE_CDP_DOMAINS.some((domain) => method.startsWith(domain)) ? "safe" : "dirty";
  };
  /** Looks the document up before the command; the returned lookup goes out after it is forwarded. */
  const markDocument = (session: string, method: string, quiet = false): (() => void) | undefined => {
    if (!documents) return;
    const pageSession = owningPageSession(session);
    const targetId = pageSession && sessionTargets.get(pageSession);
    if (!pageSession || !targetId) return;
    let first: string | null | undefined;
    const lookup = () => {
      const id = ++nextId;
      // Review 1/12: the command may already have run, so its tab stays dirty while the lookup is out (a busy page delays it).
      documents.marks.pending(documents.paneId, targetId, 1);
      proxyReplies.set(id, (reply) => {
        documents.marks.pending(documents.paneId, targetId, -1);
        // After a detach, a foreign switch or a close the answer names no document: this tab latches, never an unrelated new one.
        const live = !blockedSession(session) && owningPageSession(session) === pageSession && sessionTargets.get(pageSession) === targetId;
        const frame = live ? (reply.result as { frameTree?: { frame?: { loaderId?: unknown } } } | undefined)?.frameTree?.frame : undefined;
        const answer = typeof frame?.loaderId === "string" ? frame.loaderId.slice(0, 128) : null;
        // Probe 1/12 (step 4): a page's own navigation can commit between a lookup and the command, so answers that differ latch the tab.
        const loaderId = first === undefined || first === answer ? answer : null;
        first = answer;
        const scope = documents.marks.mark(documents.paneId, targetId, loaderId, method, quiet);
        if (scope) documents.onDirty?.({ method, sessionId: session, targetId, loaderId, scope });
      });
      sendToChrome({ id, method: "Page.getFrameTree", params: {}, sessionId: pageSession });
    };
    lookup();
    return lookup;
  };
  const isForeignPage = (info: unknown): boolean => {
    const target = info as { type?: unknown; targetId?: unknown } | null;
    if (target?.type !== "page" || typeof target.targetId !== "string") return false;
    const id = target.targetId;
    const hidden = foreign.has(id) || (own.size > 0 && !own.has(id) && !opened.has(id));
    if (hidden) hiddenPages.add(id);
    return hidden;
  };
  const isHiddenId = (id: string) => foreign.has(id) || (hiddenPages.has(id) && !own.has(id) && !opened.has(id));
  const owningPageSession = (session: string): string | null => {
    const seen = new Set<string>();
    for (let current: string | undefined = session; current && !seen.has(current); current = sessionParents.get(current)) {
      seen.add(current);
      if (pageSessions.has(current)) return current;
    }
    return null;
  };
  const blockedSession = (session: string): boolean => {
    if (hiddenSessions.has(session) || (!sessionTargets.has(session) && !browserSessions.has(session))) return true;
    const page = owningPageSession(session);
    return page !== null && isHiddenId(sessionTargets.get(page)!);
  };
  const forgetSession = (session: string) => {
    for (const [child, parent] of sessionParents) if (parent === session) forgetSession(child);
    isolated.delete(session); forgetObjectRequests(session); sessionTargets.delete(session);
    sessionParents.delete(session); pageSessions.delete(session); browserSessions.delete(session); sessionTypes.delete(session); explicitSessions.delete(session);
  };
  const refusedCommand = (id: unknown, session?: string) => ({ forward: false as const, reply: JSON.stringify({ id,
    ...(session ? { sessionId: session } : {}), error: { code: -32000, message: "This CDP session or page is not available to this pane; reconnect or open tabs through Space (space_browser_tab_create)." } }) });
  const proxyCommand = (method: string, params: Record<string, unknown>, sessionId?: string) =>
    sendToChrome({ id: ++nextId, method, params, ...(sessionId ? { sessionId } : {}) });
  return {
    setForeignPages(pageIds: Iterable<string>) { foreign = new Set(pageIds); },
    /** A previously hidden target needs fresh discovery: changing this set cannot replay its lost attach events. */
    setOwnPages(pageIds: Iterable<string>): boolean {
      const next = new Set(pageIds);
      const needsDiscovery = [...next].some((id) => hiddenPages.has(id) && !own.has(id) && !opened.has(id) && !foreign.has(id));
      own = next;
      return needsDiscovery;
    },
    /** The connection closed: a lookup Chrome can no longer answer latches its tab, naming the command. */
    close(): void { for (const waiting of proxyReplies.values()) waiting({}); proxyReplies.clear(); },
    /** A client command: forward (returns the frame) or answer it locally (returns a reply for the client). */
    fromClient(text: string): { forward: true; after?: () => void } | { forward: false; reply: string } {
      let message: { id?: unknown; method?: unknown; params?: { targetId?: unknown }; sessionId?: unknown };
      try { message = JSON.parse(text); } catch { return { forward: true }; }
      // Ids above the base are the proxy's own: Chrome's answer to a client command there would settle a document lookup (review 1/12).
      if (typeof message.id === "number" && message.id > cliBrowserCdpProxyIdBase) return refusedCommand(message.id, typeof message.sessionId === "string" ? message.sessionId : undefined);
      if (typeof message.method !== "string") return { forward: true };
      const params = (message.params ?? {}) as Record<string, unknown>;
      const session = typeof message.sessionId === "string" ? message.sessionId : undefined;
      // Browser-wide auto-attach also sees other panes. Refuse their sessions, and stale/unknown ids, before classifying
      // commands: forwarding first would let them change a foreign page and a failed lookup could latch this entire pane.
      if (session && blockedSession(session)) return refusedCommand(message.id, session);
      // Review 2 (1/12, probe): a non-flat session's commands ride inside this one, where no filter reads them.
      if (message.method === "Target.sendMessageToTarget") return refusedCommand(message.id, session);
      if (pageTargetCommands.has(message.method) && typeof params.targetId === "string" && isHiddenId(params.targetId)) return refusedCommand(message.id, session);
      let verdict = classify(message.method, params, session);
      // Probe 2/12: code run in a service or shared worker outlives the page's reload (its fetch handler served the next document), so it latches the pane.
      // Review 2 (1/12): only a frame or dedicated worker auto-attached under a page or frame session marks that page's document.
      const parent = session && sessionParents.get(session);
      if (verdict === "dirty" && session && !pageSessions.has(session) && !(["iframe", "worker"].includes(sessionTypes.get(session) ?? "") && !explicitSessions.has(session)
        && parent && (pageSessions.has(parent) || sessionTypes.get(parent) === "iframe"))) verdict = "latch";
      if (session && verdict !== "safe" && !owningPageSession(session)) return refusedCommand(message.id, session);
      if (typeof message.id === "number") {
        const key = requestKey(session ?? "", message.id);
        if (message.method === "Target.attachToTarget" && typeof params.targetId === "string") attachRequests.set(key, { targetId: params.targetId, parent: session });
        if (message.method === "Target.attachToBrowserTarget") attachRequests.set(key, { targetId: null });
      }
      let after: (() => void) | undefined;
      if (documents) {
        if (typeof message.id === "number" && session && message.method === "Page.createIsolatedWorld" && isUtilityWorld(params.worldName)) worldRequests.set(requestKey(session, message.id), session);
        if (session && typeof message.id === "number" && ((verdict === "isolated" && (message.method === "Runtime.evaluate" || message.method === "Runtime.callFunctionOn"))
          || (message.method === "DOM.resolveNode" && typeof params.executionContextId === "number" && isolated.get(session)?.ids.has(params.executionContextId)))) {
          objectRequests.add(requestKey(session, message.id));
        }
        if (session && message.method === "Runtime.releaseObject" && typeof params.objectId === "string") isolated.get(session)?.objects.delete(params.objectId);
        if (session && message.method === "Runtime.releaseObjectGroup") { isolated.get(session)?.objects.clear(); forgetObjectRequests(session); }
        if (verdict === "latch" && session) {
          const targetId = sessionTargets.get(owningPageSession(session)!)!;
          const previous = documents.marks.latchedBy(documents.paneId);
          documents.marks.latch(documents.paneId, message.method);
          // 8/12 Vendora: which child latched (worker type, explicit attach) was not in the log; the next latch says.
          if (!previous) documents.onDirty?.({ method: message.method, sessionId: session, targetId, loaderId: null, scope: "PANE",
            sessionType: sessionTypes.get(session) ?? null, parentType: parent ? pageSessions.has(parent) ? "page" : sessionTypes.get(parent) ?? null : null, explicit: explicitSessions.has(session) });
        }
        else if ((verdict === "dirty" || verdict === "isolated") && session) after = markDocument(session, message.method, verdict === "isolated");
      }
      if (message.method === "Target.getTargets" && typeof message.id === "number") getTargetsIds.add(requestKey(session ?? "", message.id));
      return after ? { forward: true, after } : { forward: true };
    },
    /** A Chrome frame: the text to send to the client, or null to drop it. */
    fromChrome(text: string): string | null {
      let outer: { id?: number; sessionId?: string; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown> };
      try { outer = JSON.parse(text); } catch { return text; }
      if (typeof outer.id === "number" && outer.id > cliBrowserCdpProxyIdBase) {
        const waiting = proxyReplies.get(outer.id);
        proxyReplies.delete(outer.id);
        waiting?.(outer);
        return null;
      }
      if (outer.method === "Target.targetDestroyed" && typeof outer.params?.targetId === "string") {
        documents?.marks.forgetTarget(outer.params.targetId);
        for (const [session, target] of sessionTargets) if (target === outer.params.targetId) forgetSession(session);
        opened.delete(outer.params.targetId);
      }
      if (typeof outer.sessionId === "string" && blockedSession(outer.sessionId)) {
        // Even a hidden parent's late auto-attach must be released, never left waiting for the debugger.
        if (outer.method === "Target.attachedToTarget" && typeof outer.params?.sessionId === "string") {
          hiddenSessions.add(outer.params.sessionId);
          if (outer.params.waitingForDebugger === true) proxyCommand("Runtime.runIfWaitingForDebugger", {}, outer.params.sessionId);
          proxyCommand("Target.detachFromTarget", { sessionId: outer.params.sessionId });
        }
        return null;
      }
      if (typeof outer.id === "number") {
        const id = outer.id;
        if (objectRequests.size > 0) {
          try {
            const message = JSON.parse(text) as { sessionId?: unknown; result?: { result?: { objectId?: unknown }; object?: { objectId?: unknown }; exceptionDetails?: unknown } };
            if (typeof message.sessionId === "string" && objectRequests.delete(requestKey(message.sessionId, id)) && !message.result?.exceptionDetails) {
              const objectId = message.result?.result?.objectId ?? message.result?.object?.objectId;
              if (typeof objectId === "string") isolated.get(message.sessionId)?.objects.add(objectId);
            }
          } catch { /* not a reply this filter reads */ }
        }
        const key = requestKey(outer.sessionId ?? "", id);
        const world = worldRequests.get(key);
        const attaching = attachRequests.get(key);
        if (world !== undefined || attaching !== undefined) {
          worldRequests.delete(key); attachRequests.delete(key);
          try {
            const message = JSON.parse(text) as { result?: { executionContextId?: unknown; sessionId?: unknown } };
            if (world !== undefined && typeof message.result?.executionContextId === "number") worldsOf(world).ids.add(message.result.executionContextId);
            if (attaching !== undefined && typeof message.result?.sessionId === "string") {
              const session = message.result.sessionId;
              if (attaching.targetId === null) browserSessions.add(session);
              else {
                sessionTargets.set(session, attaching.targetId);
                if (attaching.parent) { sessionParents.set(session, attaching.parent); explicitSessions.add(session); }
                // Page.attach replies may precede their target event. Only listed pages can authorize this shortcut.
                if (own.has(attaching.targetId) || opened.has(attaching.targetId)) pageSessions.add(session);
              }
            }
          } catch { /* not a reply this filter reads */ }
          return text;
        }
        if (!getTargetsIds.delete(key)) return text;
        try {
          const message = JSON.parse(text) as { result?: { targetInfos?: unknown[] } };
          if (!Array.isArray(message.result?.targetInfos)) return text;
          return JSON.stringify({ ...message, result: { ...message.result, targetInfos: message.result.targetInfos.filter((info) => !isForeignPage(info)) } });
        } catch { return text; }
      }
      if (outer.method === "Runtime.executionContextCreated") {
        // The mask goes in before the client learns of the world, so Chrome runs it ahead of the client's first call there.
        try {
          const event = JSON.parse(text) as { method?: unknown; params?: { context?: { id?: unknown; name?: unknown; uniqueId?: unknown; auxData?: { isDefault?: unknown } } }; sessionId?: unknown };
          const context = event.params?.context;
          const session = typeof event.sessionId === "string" ? event.sessionId : undefined;
          if (event.method === "Runtime.executionContextCreated" && typeof context?.id === "number" && typeof context.name === "string"
            && context.name.startsWith(playwrightUtilityWorld)) {
            proxyCommand("Runtime.evaluate", { expression: cliBrowserPasswordRedaction, contextId: context.id, returnByValue: true, silent: true }, session);
          }
          // Only Playwright's utility world stays quiet for the document marks; code in any other world counts as the page's own (Nous 1/12).
          if (session && typeof context?.id === "number" && context.auxData?.isDefault === false && isUtilityWorld(context.name)) {
            const worlds = worldsOf(session);
            worlds.ids.add(context.id);
            if (typeof context.uniqueId === "string") worlds.unique.add(context.uniqueId);
          }
        } catch { /* not a frame this filter reads */ }
        return text;
      }
      if (outer.method === "Runtime.executionContextDestroyed" || outer.method === "Runtime.executionContextsCleared") {
        try {
          const event = JSON.parse(text) as { method?: string; sessionId?: string; params?: { executionContextId?: number; executionContextUniqueId?: string } };
          if (event.sessionId) {
            const worlds = isolated.get(event.sessionId);
            // Invalidate pending replies too: a late handle from the old document must never become trusted again.
            forgetObjectRequests(event.sessionId);
            if (event.method === "Runtime.executionContextsCleared") isolated.delete(event.sessionId);
            else if (worlds) {
              if (event.params?.executionContextId !== undefined) worlds.ids.delete(event.params.executionContextId);
              if (event.params?.executionContextUniqueId !== undefined) worlds.unique.delete(event.params.executionContextUniqueId);
              else worlds.unique.clear();
              worlds.objects.clear();
            }
          }
        } catch { /* not a frame this filter reads */ }
        return text;
      }
      if (!outer.method?.startsWith("Target.")) return text;
      let event: { method: string; params?: Record<string, unknown>; sessionId?: unknown };
      try { event = JSON.parse(text); } catch { return text; }
      const params = event.params ?? {};
      const attachedId = (params.targetInfo as { targetId?: unknown } | undefined)?.targetId;
      if (event.method === "Target.attachedToTarget" && typeof params.sessionId === "string" && typeof attachedId === "string") {
        const opener = (params.targetInfo as { openerId?: unknown }).openerId;
        if (params.waitingForDebugger === true && !foreign.has(attachedId) && (own.has(attachedId)
          || (typeof opener === "string" && (own.has(opener) || opened.has(opener)) && !isHiddenId(opener)))) opened.add(attachedId);
        // Apply ownership to nested attaches too. A parent session never authorizes another pane's page.
        if (isForeignPage(params.targetInfo)) {
          hiddenSessions.add(params.sessionId);
          if (params.waitingForDebugger === true) proxyCommand("Runtime.runIfWaitingForDebugger", {}, params.sessionId);
          proxyCommand("Target.detachFromTarget", { sessionId: params.sessionId }, typeof event.sessionId === "string" ? event.sessionId : undefined);
          return null;
        }
        sessionTargets.set(params.sessionId, attachedId);
        const type = (params.targetInfo as { type?: unknown }).type;
        if (typeof type === "string") sessionTypes.set(params.sessionId, type);
        if (typeof event.sessionId === "string") sessionParents.set(params.sessionId, event.sessionId);
        if ((params.targetInfo as { type?: unknown }).type === "page") pageSessions.add(params.sessionId);
      }
      if (event.method === "Target.detachedFromTarget" && typeof params.sessionId === "string") {
        forgetSession(params.sessionId);
        if (hiddenSessions.delete(params.sessionId)) return null;
      }
      // A page session may turn discovery on too (probe 1/12, plan clipboard:OdYpBa584LNU step 3): its events are filtered the same way.
      if (targetInfoEvents.has(event.method) && isForeignPage(params.targetInfo)) return null;
      const info = params.targetInfo as { targetId?: unknown; type?: unknown; openerId?: unknown; canAccessOpener?: unknown } | undefined;
      if (documents && (targetInfoEvents.has(event.method) || event.method === "Target.attachedToTarget") && info?.type === "page"
        && typeof info.targetId === "string" && typeof info.openerId === "string") documents.marks.announced(documents.paneId, info.targetId, info.canAccessOpener === true);
      if (targetIdEvents.has(event.method) && typeof params.targetId === "string" && isHiddenId(params.targetId)) return null;
      return text;
    }
  };
}

/**
 * Page ids the store lists for the other panes whose browser session uses the connected Chrome profile, plus every tab a
 * Vault fence of another pane covers (a fill or a completed handoff), wherever it lives.
 */
async function foreignPageIds(store: SpaceStore, paneId: string, profilePath: string): Promise<string[]> {
  const sessions = (await store.listActivePaneBrowserSessions()).filter((session) => session.paneId !== paneId);
  // A pane's tab in another Google account lives in that account's Chrome, which may be this pane's own.
  const listed = sessions
    .flatMap((session) => (session.pages ?? []).filter((page) => session.profilePath === profilePath || page.account))
    .map((page) => page.pageId);
  const fenced = await Promise.all([...new Set(sessions.map((session) => session.paneId))].map((id) => vaultFencedTargets(store, id)));
  return [...listed, ...fenced.flat()];
}

const challengeAttemptSchema = z.object({ solver: z.string().trim().min(1).max(60), status: z.string().trim().regex(/^[A-Z_]{2,60}$/),
  pageId: z.string().min(1).max(200).nullable(), url: z.string().max(2000).nullable() }).strict();

export function createCliBrowserCdpProxy(options: CliBrowserCdpProxyOptions): CliBrowserCdpProxy {
  const profileRoot = options.config.browserSessionsProfileRoot;
  const connections = new Map<string, Set<WsSocket>>();
  const socketCliSession = new WeakMap<WsSocket, string>();
  const marks = options.documentMarks ?? createCliBrowserDocumentMarks();
  // Chrome writes DevToolsActivePort when it starts. Only a pane on one Chrome: an account tab's Chrome may be older (shortcut:
  // such a pane keeps its latch, as before step A until the API restarted; upgrade by checking each of its Chromes).
  const expireLatch = async (paneId: string) => {
    if (marks.latchedBy(paneId) === null) return;
    const session = await Promise.resolve(options.store.getActivePaneBrowserSession(paneId)).catch(() => null);
    if (!session || session.pages.some((page) => page.account)) return;
    const started = (await stat(join(session.profilePath, "DevToolsActivePort")).catch(() => null))?.mtimeMs;
    if (started) marks.unlatchBefore(paneId, started);
  };

  async function resolve(request: FastifyRequest): Promise<CliBrowserCdpResolution | CliBrowserCdpRefused> {
    if (!cliBrowserBridgeEnabled(options.config)) {
      return { refused: "BRIDGE_DISABLED", reason: "Space CLI browser bridge is disabled." };
    }
    const token = headerString(request.headers[cliBrowserBridgeTokenHeader]) ?? queryString(request.query, "token");
    let claims = verifyCliBrowserBridgeToken(options.config, token);
    if (!claims) return { refused: "TOKEN_INVALID", reason: "CLI browser bridge token is missing, invalid, or expired." };
    if (isT3AgentSessionId(claims.cliSessionId)) {
      // A T3 Code agent acts for its open T3 pane (t3code/agent-tokens.ts).
      if (!await t3AgentPrincipal(options.store, claims)) {
        return { refused: "TOKEN_INVALID", reason: "The T3 Code pane for this browser bridge token is closed or was not found." };
      }
    } else if (isHarnessAgentSessionId(claims.cliSessionId)) {
      // A Harness agent acts for its open Harness pane (harness-agent-tokens.ts).
      if (!await harnessAgentPrincipal(options.store, claims)) {
        return { refused: "TOKEN_INVALID", reason: "The Harness pane for this browser bridge token is closed or was not found." };
      }
    } else {
      const cliSession = await options.store.getPaneCliSession(claims.cliSessionId);
      // A moved pane keeps its running CLI session; the token then acts in the pane's current room.
      if (!cliSession || cliSession.paneId !== claims.paneId) {
        return { refused: "TOKEN_INVALID", reason: "CLI session for browser bridge token was not found." };
      }
      claims = { ...claims, roomId: cliSession.roomId };
      if (!cliSession.isActive || cliSession.status === "EXITED" || cliSession.status === "ERROR" || cliSession.purpose !== "NORMAL") {
        return { refused: "BROWSER_NOT_RUNNING", reason: "CLI session for browser bridge token is not active." };
      }
      try {
        await options.assertRuntimeEnabled?.(cliSession.runtimeId);
      } catch {
        return { refused: "BRIDGE_DISABLED", reason: "CLI runtime is disabled." };
      }
    }
    const requestedPaneId = queryString(request.query, "paneId");
    if (requestedPaneId && !paneIdPattern.test(requestedPaneId)) {
      return { refused: "PANE_NOT_FOUND", reason: "Browser pane id is invalid." };
    }
    const paneId = requestedPaneId ?? claims.paneId;
    let pane: Pane;
    try {
      pane = await options.store.getPane(paneId);
    } catch {
      return { refused: "PANE_NOT_FOUND", reason: "Browser pane was not found." };
    }
    // A plain CLI pane (the wrapper sends its own id) drives its own browser pane, the one space_browser_start uses; never another agent's.
    if (pane.id === claims.paneId && !options.isBrowserPane(pane)) {
      const own = ownBrowserPane(await options.store.listPanes(claims.roomId, false, true), claims.paneId, options.controlActivity);
      if (!own) return { refused: "PANE_NOT_FOUND", reason: "This pane has no browser of its own and the room's browsers are other agents': start yours with space_browser_start." };
      pane = own;
    }
    if (pane.roomId !== claims.roomId || pane.isClosed || !options.isBrowserPane(pane)) {
      return { refused: "PANE_NOT_FOUND", reason: "Browser pane was not found in the CLI session room." };
    }
    if (await isOtherAgentsBrowser(options.store, pane, claims.paneId)) {
      return { refused: "PANE_NOT_FOUND", reason: "That browser is another running agent's own pane browser: start yours with space_browser_start without targetPaneId." };
    }
    // The fence is checked on the pane the connection lands in: the route hook sees only the ids a request names, never the
    // room's default browser pane a plain CLI token drives (Vault review 2026-10-22).
    if (options.vaultProtection && await options.vaultProtection.ownerOf(pane.id) && !(await options.vaultProtection.release(pane.id))) {
      return { refused: "VAULT_PROTECTED", reason: "This browser holds a Vault fill: no automation until it shows the next page." };
    }
    const flow = options.vaultProtection?.flowHold?.(pane.id);
    if (flow && flow.holder !== `cli:${claims.cliSessionId}`) {
      const listed = await options.vaultFlowBrowser?.listPages?.(pane).catch(() => null);
      if (!listed || listed.pages.some((page) => page.pageId === flow.tab) || !options.vaultProtection?.endFlow) return { refused: "VAULT_FLOW_HELD", reason: VAULT_FLOW_HELD };
      options.vaultProtection.endFlow(pane.id);
    }
    const session = await options.store.getActivePaneBrowserSession(pane.id);
    if (!session || !session.isActive || session.status === "CLOSED" || session.status === "ERROR") {
      return { refused: "BROWSER_NOT_RUNNING", reason: "The managed browser of this pane is not running." };
    }
    const lease = await options.store.getActiveBrowserControlLease(session.sessionId);
    if (lease) {
      return { refused: "BROWSER_CONTROL_HELD", reason: "An operator holds browser control; wait for the handoff to finish." };
    }
    const handoffHeld = await handoffHeldFrom(options.store, session.sessionId, `cli:${claims.cliSessionId}`);
    if (handoffHeld) return { refused: "BROWSER_HANDOFF_PENDING", reason: handoffHeld };
    return { claims, pane, session };
  }

  function track(paneId: string, socket: WsSocket): () => void {
    const bucket = connections.get(paneId) ?? new Set<WsSocket>();
    bucket.add(socket);
    connections.set(paneId, bucket);
    return () => {
      bucket.delete(socket);
      if (bucket.size === 0) connections.delete(paneId);
    };
  }

  async function handle(socket: WsSocket, request: FastifyRequest): Promise<void> {
    // Playwright sends its first CDP commands as soon as the socket opens, so
    // buffer client frames before any await; nothing may be lost or reordered.
    const pending: Array<{ data: RawData; isBinary: boolean }> = [];
    let upstream: WsClient | null = null;
    let clientClosed = false;
    // The pane is known only after resolve(); the first client frames are buffered until Chrome answers, after resolve().
    let paneId: string | null = null;
    let principal: CliBrowserBridgeTokenPayload | null = null;
    let resolved: CliBrowserCdpResolution | null = null;
    let activityAt = 0;
    let thawing = false;
    const filter = createCliBrowserCdpTargetFilter((message) => {
      if (upstream && upstream.readyState === upstream.OPEN) upstream.send(JSON.stringify(message));
    }, { get paneId() { return paneId ?? ""; }, marks,
      // Metadata only: enough to attribute a future mark without logging code, object handles, URLs or page contents.
      // Info, not warn: every agent script marks its document (476 warn lines/24 h on stable 6/12); the line stays for attribution.
      onDirty: (source) => options.log?.info({ event: "cli_browser.document_dirty", paneId, cliPaneId: principal?.paneId,
        cliSessionId: principal?.cliSessionId, ...source }, "CLI browser document marked dirty.") });
    const forward = (data: RawData, isBinary: boolean) => {
      // A closing socket (the Vault fence closes it before a fill) forwards nothing: ws keeps emitting until the client's close frame, up to 30 s.
      if (!upstream || socket.readyState !== socket.OPEN) return;
      if (thawing) { pending.push({ data, isBinary }); return; }
      if (resolved && Date.now() - activityAt >= 30_000) {
        activityAt = Date.now();
        const use = options.onActivity?.(resolved);
        // An idle pane's pages may be frozen (browser-sessions.ts): this frame and the ones after it wait, in order, for the
        // thaw. Technical bound 5 s: a stuck host must not stall the agent; a frozen page still answers CDP, only its scripts wait.
        if (use instanceof Promise) {
          thawing = true;
          pending.push({ data, isBinary });
          void Promise.race([use.catch(() => undefined), new Promise((done) => setTimeout(done, 5_000).unref())]).then(() => {
            thawing = false;
            if (upstream && upstream.readyState === upstream.OPEN) for (const message of pending.splice(0)) forward(message.data, message.isBinary);
          });
          return;
        }
      }
      let after: (() => void) | undefined;
      if (!isBinary) {
        const decision = filter.fromClient(rawText(data));
        if (!decision.forward) {
          if (socket.readyState === socket.OPEN) socket.send(decision.reply);
          return;
        }
        after = decision.after;
      }
      upstream.send(data, { binary: isBinary });
      after?.();
    };
    socket.on("message", (data, isBinary) => {
      // A refused client may keep sending until its close frame: nothing of it is kept.
      if (socket.readyState !== socket.OPEN) return;
      if (upstream && upstream.readyState === upstream.OPEN) forward(data, isBinary);
      else pending.push({ data, isBinary });
    });
    socket.once("close", () => { clientClosed = true; });

    const resolution = await resolve(request);
    if ("refused" in resolution) {
      socket.close(cliBrowserCdpCloseCodes[resolution.refused], resolution.reason.slice(0, 120));
      return;
    }
    // Tracked before any further await so an operator taking control meanwhile
    // can drop this socket; the lease is re-read afterwards to close the gap.
    paneId = resolution.pane.id;
    principal = resolution.claims;
    resolved = resolution;
    socketCliSession.set(socket, resolution.claims.cliSessionId);
    const untrack = track(resolution.pane.id, socket);
    const profilePath = await activeTabProfilePath(profileRoot, resolution.pane, resolution.session);
    const endpoint = await readChromeAutomationEndpoint(profilePath);
    const lease = await options.store.getActiveBrowserControlLease(resolution.session.sessionId);
    // Review 1/12: a fence raised while resolve() awaited missed this untracked socket; checked again now that closeForPane sees it.
    const fenced = options.vaultProtection && await options.vaultProtection.ownerOf(resolution.pane.id) && !(await options.vaultProtection.release(resolution.pane.id));
    if (!endpoint || lease || clientClosed || fenced) {
      untrack();
      if (fenced) socket.close(cliBrowserCdpCloseCodes.VAULT_PROTECTED, "This browser holds a Vault fill: no automation until it shows the next page.");
      else if (lease) socket.close(cliBrowserCdpCloseCodes.BROWSER_CONTROL_HELD, "An operator holds browser control; wait for the handoff to finish.");
      else if (!endpoint) socket.close(cliBrowserCdpCloseCodes.ENDPOINT_UNAVAILABLE, "Browser automation endpoint is unavailable.");
      return;
    }
    const refreshPages = async (session: PaneBrowserSession) => {
      filter.setForeignPages(await foreignPageIds(options.store, resolution.pane.id, profilePath));
      return filter.setOwnPages(session.pages.map((page) => page.pageId));
    };
    try {
      await refreshPages(resolution.session);
    } catch {
      untrack();
      socket.close(cliBrowserCdpCloseCodes.ENDPOINT_UNAVAILABLE, "Browser automation state is unavailable; reconnect.");
      return;
    }
    const refreshConnection = async () => {
      const session = await options.store.getActivePaneBrowserSession(resolution.pane.id);
      if (!session || !session.isActive || session.status === "CLOSED" || session.status === "ERROR") {
        finish(cliBrowserCdpCloseCodes.BROWSER_NOT_RUNNING, "The pane browser stopped; reconnect after it starts.");
      } else if (session.sessionId !== resolution.session.sessionId) {
        finish(cliBrowserCdpCloseCodes.BROWSER_CHANGED, "The pane browser session changed; reconnect to its current Chrome.");
      } else if (await activeTabProfilePath(profileRoot, resolution.pane, session) !== profilePath) {
        finish(cliBrowserCdpCloseCodes.ACTIVE_TAB_MOVED, "The active tab moved into another Google account's browser.");
      } else if (await readChromeAutomationEndpoint(profilePath) !== endpoint) {
        finish(cliBrowserCdpCloseCodes.BROWSER_CHANGED, "The pane Chrome endpoint changed; reconnect to its current browser.");
      } else if (await refreshPages(session)) {
        finish(cliBrowserCdpCloseCodes.BROWSER_CHANGED, "The pane's restored tabs need fresh discovery; reconnect to its browser.");
      }
    };
    // Reuse the existing cadence, with no overlapping reads. A host restart may keep the profile path and stored
    // session id while replacing Chrome's endpoint or targets. Never splice a new upstream into old CDP sessions:
    // closing invalidates Playwright's cached backend, so its next tool call resolves and discovers the live browser.
    let settled = false;
    let refreshing = false;
    const refresher = setInterval(() => {
      if (settled || refreshing) return;
      refreshing = true;
      void refreshConnection().catch(() => finish(cliBrowserCdpCloseCodes.ENDPOINT_UNAVAILABLE, "Browser automation state is unavailable; reconnect."))
        .finally(() => { refreshing = false; });
    }, 3_000);
    refresher.unref();
    // CDP responses (snapshots, screenshots) are large; the client side keeps the server limit.
    const chrome = new WsClient(endpoint, { perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
    upstream = chrome;
    const finish = (code: number, reason: string) => {
      if (settled) return;
      settled = true;
      clearInterval(refresher);
      untrack();
      filter.close();
      if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) socket.close(forwardableCloseCode(code), reason.slice(0, 120));
      if (chrome.readyState === chrome.OPEN) chrome.close(1000, "space proxy closed");
      else if (chrome.readyState === chrome.CONNECTING) chrome.terminate();
    };
    chrome.once("open", () => {
      for (const message of pending.splice(0)) forward(message.data, message.isBinary);
    });
    chrome.on("message", (data, isBinary) => {
      if (socket.readyState !== socket.OPEN) return;
      if (isBinary) { socket.send(data, { binary: true }); return; }
      const text = filter.fromChrome(rawText(data));
      if (text !== null) socket.send(text);
    });
    chrome.on("close", (code, reason) => finish(code, reason.toString("utf8") || "browser closed the automation connection"));
    chrome.on("error", (error) => {
      options.log?.warn({ err: error, paneId: resolution.pane.id }, "CLI browser CDP upstream failed");
      finish(cliBrowserCdpCloseCodes.ENDPOINT_UNAVAILABLE, "Browser automation endpoint failed.");
    });
    socket.on("close", () => finish(1000, "client closed"));
    socket.on("error", () => finish(1011, "client failed"));
    try {
      await options.onConnected?.(request, resolution);
    } catch (error) {
      options.log?.warn({ err: error, paneId: resolution.pane.id }, "CLI browser CDP audit failed");
    }
  }

  return {
    resolve,
    register(app, routeOptions) {
      app.get(cliBrowserCdpPath, { ...routeOptions, websocket: true }, (socket, request) => {
        void handle(socket as unknown as WsSocket, request).catch((error) => {
          options.log?.warn({ err: error }, "CLI browser CDP proxy failed");
          try { socket.close(1011, "proxy failure"); } catch { /* already closed */ }
        });
      });
      app.get(cliBrowserCdpStatusPath, routeOptions, async (request, reply) => {
        const resolution = await resolve(request);
        if ("refused" in resolution) {
          if (resolution.refused === "TOKEN_INVALID") reply.code(401);
          if (resolution.refused === "VAULT_PROTECTED") reply.code(409);
          return { ready: false, reason: resolution.refused, detail: resolution.reason, paneId: null, sessionId: null };
        }
        return { ready: true, reason: null, detail: null, paneId: resolution.pane.id, sessionId: resolution.session.sessionId };
      });
      app.post(cliBrowserCdpChallengePath, routeOptions, async (request, reply) => {
        const resolution = await resolve(request);
        if ("refused" in resolution) return reply.code(resolution.refused === "TOKEN_INVALID" ? 401 : 409).send({ recorded: false, reason: resolution.refused });
        const body = challengeAttemptSchema.safeParse(request.body);
        if (!body.success) return reply.code(400).send({ recorded: false, reason: "INVALID_BODY" });
        for (const paneId of new Set([resolution.claims.paneId, resolution.pane.id])) {
          await recordAudit(options.store, request, { action: CHALLENGE_ATTEMPT_ACTION, targetType: "pane", targetId: paneId, metadata: { ...body.data, url: pageAddress(body.data.url) } });
        }
        return { recorded: true };
      });
    },
    closeForPane(paneId, refusal, reason, keepCliSessionId) {
      const bucket = connections.get(paneId);
      if (!bucket) return 0;
      const sockets = [...bucket].filter((socket) => !keepCliSessionId || socketCliSession.get(socket) !== keepCliSessionId);
      for (const socket of sockets) {
        try { socket.close(cliBrowserCdpCloseCodes[refusal], reason.slice(0, 120)); } catch { /* already closed */ }
      }
      return sockets.length;
    },
    connectionCount(paneId) {
      return connections.get(paneId)?.size ?? 0;
    },
    documentDirty: async (paneId, targetId, loaderId) => { await expireLatch(paneId); return marks.isDirty(paneId, targetId, loaderId); },
    documentDirtiedBy: async (paneId, targetId, loaderId) => { await expireLatch(paneId); return marks.dirtiedBy(paneId, targetId, loaderId); },
    paneLatchedBy: async (paneId) => { await expireLatch(paneId); return marks.latchedBy(paneId); },
    // Probe 1/12: a script in tab A reads a same-origin popup B it opened, even after B reloads, so B's own marks are not enough.
    async openerDirtiedBy(pane, targetId, closeTabs) {
      await expireLatch(pane.id);
      if (!marks.otherTabsTouched(pane.id, targetId)) return null;
      const session = await options.store.getActivePaneBrowserSession(pane.id);
      const endpoint = session && await readChromeAutomationEndpoint(await activeTabProfilePath(profileRoot, pane, session));
      if (!endpoint) return "UNKNOWN";
      const chrome = await chromeConnection(endpoint);
      try {
        const listed = (await chrome.send("Target.getTargets")).targetInfos;
        if (!Array.isArray(listed)) throw new Error("Target.getTargets named no targets.");
        const targets = listed as Array<{ targetId: string; type?: string; openerId?: string; openerFrameId?: string; canAccessOpener?: boolean }>;
        // Review 1/12: a fill tab Chrome does not list (another Chrome answered) has an unknown group.
        if (!targets.some((info) => info.targetId === targetId)) { marks.mark(pane.id, targetId, null, "OPENER_TAB_SCRIPTED"); return "UNKNOWN"; }
        const links = new Map<string, string[]>();
        for (const info of targets) {
          // Not canAccessOpener: after `w.opener = null` Chrome reports false while the opener still holds w (probe 1/12).
          // Once the opener closes Chrome drops openerId; openerFrameId still names its frame, a top frame's id being its tab's (probe 1/12).
          const opener = info.openerId ?? info.openerFrameId;
          if (info.type !== "page" || typeof opener !== "string") continue;
          // Nous 1/12 (probe: Chrome names the opener of noopener and target=_blank tabs too, without access; a popup whose opener was
          // nulled later was created with it and still answers the handle): a tab seen created without access is not linked.
          if (info.canAccessOpener !== true && marks.openedWithAccess(pane.id, info.targetId) === false) continue;
          links.set(info.targetId, [...links.get(info.targetId) ?? [], opener]);
          links.set(opener, [...links.get(opener) ?? [], info.targetId]);
        }
        const group = [targetId];
        for (const id of group) for (const next of links.get(id) ?? []) if (!group.includes(next)) group.push(next);
        const live = new Set(targets.map((info) => info.targetId));
        // The document a live tab shows now; null when Chrome does not say (then any of its marks counts).
        const current = async (id: string) => {
          try {
            const { sessionId } = await chrome.send("Target.attachToTarget", { targetId: id, flatten: true });
            const frame = (await chrome.send("Page.getFrameTree", {}, String(sessionId))).frameTree as { frame?: { loaderId?: unknown; url?: unknown } } | undefined;
            return { loaderId: typeof frame?.frame?.loaderId === "string" ? frame.frame.loaderId : null, url: typeof frame?.frame?.url === "string" ? frame.frame.url : "" };
          } catch { return { loaderId: null, url: "" }; }
        };
        let by: string | null = null;
        let stale: string | null = null;
        // Review 3/12 (probe: a blob: page an old document built, and an untouched tab, reached the popup by window name): old code may live on there.
        let reaches = false;
        for (const id of group.slice(1)) {
          // An opener no listed tab is: closed, or a frame of a tab (closed too, or openerId would name it). Unknown counts as touched.
          if (!live.has(id)) { by ??= marks.touchedBy(pane.id, id) ?? "UNKNOWN"; continue; }
          const old = marks.touchedBy(pane.id, id);
          if (!old) { reaches = true; continue; }
          // Nous 1/12: only the tab's current document refuses (an OAuth popup's opener scripted before it opened the popup does not).
          const shown = await current(id);
          const now = shown.loaderId ? marks.touchedBy(pane.id, id, shown.loaderId) : old;
          if (now) by ??= now;
          else { stale ??= old; if (!/^https?:/.test(shown.url)) reaches = true; }
        }
        if (stale && reaches) by ??= stale;
        // Review 1/12: the touched tab may have put code into the others' windows, so once it closes their next fill reloads.
        if (by) for (const id of group) marks.mark(pane.id, id, null, "OPENER_TAB_SCRIPTED");
        // An older document may have put code into this window before it went: the fill reloads its tab, quietly (no refusal later).
        else if (stale !== null) marks.mark(pane.id, targetId, null, "OPENER_TAB_SCRIPTED", true);
        // A closed one reaches nothing any more: the fill reloads its tab, and refuses only while another tab of the group lives.
        if (by && !group.slice(1).some((id) => live.has(id))) return null;
        // Untouched siblings may hold code from the marked tab too, so recovery closes every other live tab in the group.
        if (by) closeTabs?.push(...group.slice(1).filter((id) => live.has(id)));
        return by;
      } finally { chrome.close(); }
    }
  };
}

/** A short CDP connection of the API's own (the agents' sockets are closed by the fence by then); each step gives up after 5 s. */
async function chromeConnection(endpoint: string) {
  const chrome = new WsClient(endpoint, { perMessageDeflate: false });
  const waits = new Map<number, (reply: { result?: Record<string, unknown> }) => void>();
  let next = 0;
  chrome.on("error", () => undefined);
  chrome.on("message", (data) => {
    try { const reply = JSON.parse(rawText(data)) as { id?: unknown; result?: Record<string, unknown> }; if (typeof reply.id === "number") waits.get(reply.id)?.(reply); } catch { /* not a reply */ }
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { chrome.terminate(); reject(new Error("Chrome did not answer in 5 s.")); }, 5_000);
    chrome.once("open", () => { clearTimeout(timer); resolve(); });
    chrome.once("close", () => { clearTimeout(timer); reject(new Error("Chrome closed the connection.")); });
  });
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { waits.delete(id); reject(new Error(`${method} got no answer in 5 s.`)); }, 5_000);
    waits.set(id, (reply) => { clearTimeout(timer); waits.delete(id); if (reply.result) resolve(reply.result); else reject(new Error(`${method} failed.`)); });
    chrome.send(JSON.stringify({ id, method, params, ...sessionId ? { sessionId } : {} }), (error) => { if (error) { clearTimeout(timer); waits.delete(id); reject(error); } });
  });
  return { send, close: () => chrome.terminate() };
}
