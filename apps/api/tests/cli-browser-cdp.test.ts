import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { withHoldCode, type BrowserControlLease, type PaneBrowserSession } from "@space/contracts";
import { InMemorySpaceStore, SpaceConflictError, SpaceFeatureDisabledError } from "@space/runtime";
import type { PageAsk } from "../src/browser-page-readout.js";
import type { TextClassify } from "../src/text-classifier.js";
import { createApp } from "../src/app.js";
import { browserAccountTabsFile, googleBrowserProfilePathFor, type BrowserSessionManager } from "../src/browser-sessions.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import {
  cliBrowserCdpChallengePath, cliBrowserCdpCloseCodes, cliBrowserCdpPath, cliBrowserCdpProxyIdBase, cliBrowserCdpStatusPath, cliBrowserPasswordRedaction, createCliBrowserCdpTargetFilter,
  createCliBrowserCdpProxy, createCliBrowserDocumentMarks, readChromeAutomationEndpoint
} from "../src/cli-browser-cdp.js";
import { isBrowserPane } from "../src/pane-guards.js";
import { createVaultProtection } from "../src/vault/protection.js";
import { getApiConfig } from "../src/config.js";
import { registerVaultFenceHooks } from "../src/vault/fence-hooks.js";
import { fakeRepository } from "./support/vault-fakes.js";

vi.setConfig({ testTimeout: 30_000 });
const csrfHeaderName = "x-space-csrf-token";
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// Stands in for the managed Chrome: answers every CDP command with an echo result.
async function fakeChrome(answer: (message: { id: number; method: string }) => unknown = (message) => ({ echo: message.method })) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0, path: "/devtools/browser/test" });
  const received: string[] = [];
  server.on("connection", (socket) => {
    socket.on("message", (data) => {
      const text = data.toString("utf8");
      received.push(text);
      const message = JSON.parse(text) as { id: number; method: string };
      socket.send(JSON.stringify({ id: message.id, result: answer(message) }));
    });
  });
  await new Promise((resolve) => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  // WebSocketServer.close() waits for every client, so drop the proxy's upstream sockets first.
  const close = () => new Promise<void>((resolve) => {
    for (const client of server.clients) client.terminate();
    server.close(() => resolve());
  });
  return { received, port, close };
}

function fakeManager(store: InMemorySpaceStore, session: PaneBrowserSession): BrowserSessionManager {
  const response = { session, frame: null, websocket: null };
  const unused = async (): Promise<never> => { throw new Error("unused browser manager method"); };
  return {
    status: () => ({ enabled: true, statusReason: "enabled", defaultUrl: "https://example.com/", checkedAt: "2026-10-12T00:00:00.000Z" }),
    startOrRestore: async () => response,
    getActive: async () => response,
    navigate: async () => response,
    setViewport: async () => response,
    action: async () => ({ session, frame: null, text: null }),
    captureFrame: unused,
    diagnostics: vi.fn(async () => ({ sessionId: session.sessionId, events: [] })),
    stopPane: async () => undefined,
    stopRoom: async () => undefined,
    closeAll: async () => undefined,
    acquireControl: async (pane, input): Promise<BrowserControlLease> => store.createBrowserControlLease({
      sessionId: session.sessionId, paneId: pane.id, roomId: pane.roomId, holderType: input.holderType, holderId: input.holderId,
      reason: input.reason ?? null, ttlSeconds: input.ttlSeconds ?? 30
    })
  } as unknown as BrowserSessionManager;
}

async function fixture(chromePort: number, options: Pick<Parameters<typeof createApp>[0], "vault" | "browserPageClassify"> = {}) {
  const root = await mkdtemp(join(tmpdir(), "space-cli-cdp-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const profile = join(root, "profile");
  await mkdir(profile);
  await writeFile(join(profile, "DevToolsActivePort"), `${chromePort}\n/devtools/browser/test\n`, "utf8");
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true",
    SPACE_CLI_COMMAND_PATH: root,
    SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"),
    SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"),
    SPACE_BROWSER_SESSIONS_ENABLED: "true",
    SPACE_BROWSER_SESSIONS_PROFILE_ROOT: join(root, "profiles"),
    SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true",
    SPACE_INTERNAL_API_TOKEN: "internal-token-for-cdp-tests"
  });
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "CDP proxy", initialPaneCount: 0 });
  const cliPane = store.createPane({ roomId: room.id, title: "Codex CLI", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({
    paneId: cliPane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL"
  });
  const jobPane = store.createPane({ roomId: room.id, title: "Job Applications", mode: "JOB_APPLY", terminalRuntimeId: "cli:codex" });
  const session = store.createPaneBrowserSession({
    paneId: jobPane.id, roomId: room.id, agentNumber: 1, profileId: "profile:test", profilePath: profile, viewport: "desktop"
  });
  const manager = fakeManager(store, session);
  const app = await createApp({
    store,
    browserSessionManager: manager,
    config,
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false },
    ...options
  });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: cliPane.id, cliSessionId: cliSession.sessionId })!;
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  return { app, store, manager, config, room, token, cliPane, jobPane, session, cookie, csrfToken: csrf.json().csrfToken as string };
}

function closeCode(socket: WebSocket): Promise<number> {
  return new Promise((resolve) => socket.once("close", (code) => resolve(code)));
}

/** `paneId` null: no paneId query, the way a plain CLI pane's wrapper connects (the proxy picks the room's browser pane). */
async function attach(app: Awaited<ReturnType<typeof fixture>>["app"], paneId: string | null, token: string | null) {
  const messages: string[] = [];
  let closed: Promise<number> = Promise.resolve(-1);
  // injectWS supplies numeric 13; ws requires the string a real HTTP upgrade carries.
  app.server.prependOnceListener("upgrade", (request) => {
    if (typeof request.headers["sec-websocket-version"] === "number") request.headers["sec-websocket-version"] = String(request.headers["sec-websocket-version"]);
  });
  const socket = await app.injectWS(paneId ? `${cliBrowserCdpPath}?paneId=${encodeURIComponent(paneId)}` : cliBrowserCdpPath,
    { headers: token ? { [cliBrowserBridgeTokenHeader]: token } : {} },
    { onInit(ws) { closed = closeCode(ws); ws.on("message", (data) => messages.push(data.toString("utf8"))); } });
  return { socket, messages, closed };
}

async function waitFor<T>(read: () => T | undefined, label: string): Promise<T> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

describe("CLI browser CDP proxy", () => {
  it("reads Chrome's DevToolsActivePort and rejects anything else", async () => {
    const root = await mkdtemp(join(tmpdir(), "space-devtools-port-"));
    temporaryRoots.push(root);
    expect(await readChromeAutomationEndpoint(root)).toBeNull();
    await writeFile(join(root, "DevToolsActivePort"), "45677\n/devtools/browser/abc\n", "utf8");
    expect(await readChromeAutomationEndpoint(root)).toBe("ws://127.0.0.1:45677/devtools/browser/abc");
    await writeFile(join(root, "DevToolsActivePort"), "45677\n/etc/passwd\n", "utf8");
    expect(await readChromeAutomationEndpoint(root)).toBeNull();
  });

  it("pipes CDP messages to the pane browser for a valid pane token and refuses the rest", async () => {
    const chrome = await fakeChrome();
    const { app, manager, token, jobPane, cliPane, session } = await fixture(chrome.port);
    try {
      const status = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(jobPane.id)}`, headers: { [cliBrowserBridgeTokenHeader]: token } });
      expect(status.json()).toMatchObject({ ready: true, paneId: jobPane.id, sessionId: session.sessionId });

      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 7, method: "Browser.getVersion" }));
      const reply = await waitFor(() => client.messages[0], "the echoed CDP reply");
      expect(JSON.parse(reply)).toEqual({ id: 7, result: { echo: "Browser.getVersion" } });
      expect(chrome.received).toEqual([JSON.stringify({ id: 7, method: "Browser.getVersion" })]);
      // The agent's commands reach the Browser Host as one diagnostics read per 30 s, which brings an idle window back.
      client.socket.send(JSON.stringify({ id: 8, method: "Browser.getVersion" }));
      await waitFor(() => client.messages[1], "the second echoed CDP reply");
      expect(manager.diagnostics).toHaveBeenCalledTimes(1);
      expect(manager.diagnostics).toHaveBeenCalledWith(expect.objectContaining({ id: jobPane.id }), false, 1);
      client.socket.close(1000, "done");
      expect(await client.closed).toBe(1000);
      expect(await (await attach(app, jobPane.id, null)).closed).toBe(cliBrowserCdpCloseCodes.TOKEN_INVALID);
      expect(await (await attach(app, jobPane.id, `${token}x`)).closed).toBe(cliBrowserCdpCloseCodes.TOKEN_INVALID);
      expect(await (await attach(app, cliPane.id, token)).closed).toBe(cliBrowserCdpCloseCodes.PANE_NOT_FOUND);
      const unauthenticated = await app.inject({ method: "GET", url: cliBrowserCdpStatusPath });
      expect(unauthenticated.statusCode).toBe(401);
      expect(unauthenticated.json()).toMatchObject({ ready: false, reason: "TOKEN_INVALID" });
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("holds the agent's first commands until the Browser Host thawed the pane (light browser step 4: thaw-before-command)", async () => {
    const chrome = await fakeChrome();
    const { app, manager, token, jobPane, session } = await fixture(chrome.port);
    let thawed!: () => void;
    vi.mocked(manager.diagnostics!).mockImplementationOnce(() => new Promise((done) => { thawed = () => done({ sessionId: session.sessionId, events: [] }); }));
    try {
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate" }));
      await waitFor(() => (vi.mocked(manager.diagnostics!).mock.calls.length ? true : undefined), "the thawing diagnostics read");
      client.socket.send(JSON.stringify({ id: 2, method: "Input.dispatchKeyEvent" }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(chrome.received).toEqual([]);
      thawed();
      await waitFor(() => client.messages[1], "both echoed CDP replies");
      expect(chrome.received.map((raw) => JSON.parse(raw).id)).toEqual([1, 2]);
      client.socket.close(1000, "done");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("records a solver run on the CLI pane and its browser pane, without the page's query (operator rule 13/11 nous_msg:83c0acb8)", async () => {
    const chrome = await fakeChrome();
    const { app, store, token, jobPane } = await fixture(chrome.port);
    try {
      const url = `${cliBrowserCdpChallengePath}?paneId=${encodeURIComponent(jobPane.id)}`;
      const post = (payload: unknown, headers: Record<string, string> = { [cliBrowserBridgeTokenHeader]: token }) => app.inject({ method: "POST", url, headers, payload: payload as Record<string, unknown> });
      const run = { solver: "hCaptcha", status: "BLOCKED", pageId: "page-1", url: "https://signup.example.com/register?token=secret#x" };
      expect((await post(run, {})).statusCode).toBe(401);
      expect((await post({ ...run, status: "blocked; drop" })).statusCode).toBe(400);
      expect((await post(run)).json()).toEqual({ recorded: true });
      const event = await store.findLatestAuditEvent({ action: "browser.challenge.attempt", targetType: "pane", targetId: jobPane.id });
      expect(event?.metadata).toMatchObject({ solver: "hCaptcha", status: "BLOCKED", pageId: "page-1", url: "https://signup.example.com/register" });
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("sends a plain CLI pane to its room's browser pane", async () => {
    const chrome = await fakeChrome();
    const { app, store, room, token, cliPane, session } = await fixture(chrome.port);
    try {
      const browserPane = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      const browser = store.createPaneBrowserSession({ paneId: browserPane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      const status = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(cliPane.id)}`, headers: { [cliBrowserBridgeTokenHeader]: token } });
      expect(status.json()).toMatchObject({ ready: true, paneId: browserPane.id, sessionId: browser.sessionId });
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("never sends a plain CLI pane to the browser another agent of the room drives (6/11: Dana's tools drove Cody's browser)", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, room, token, cliPane, session } = await fixture(chrome.port);
    try {
      const browserPane = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      store.createPaneBrowserSession({ paneId: browserPane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      const otherPane = store.createPane({ roomId: room.id, title: "Other CLI", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
      const otherSession = store.createPaneCliSession({ paneId: otherPane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
      const otherToken = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: otherPane.id, cliSessionId: otherSession.sessionId })!;
      const driving = await attach(app, null, otherToken);
      driving.socket.send(JSON.stringify({ id: 1, method: "Browser.getVersion" }));
      await waitFor(() => driving.messages[0], "the other agent's CDP reply");
      const status = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(cliPane.id)}`, headers: { [cliBrowserBridgeTokenHeader]: token } });
      expect(status.json()).toMatchObject({ ready: false, reason: "PANE_NOT_FOUND" });
      expect(status.body).not.toContain(browserPane.id);
      const other = await app.inject({ method: "GET", url: cliBrowserCdpStatusPath, headers: { [cliBrowserBridgeTokenHeader]: otherToken } });
      expect(other.json()).toMatchObject({ ready: true, paneId: browserPane.id });
      driving.socket.close(1000, "done");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("runs each subagent's actions in its own tab and opens a new Browser pane on newPane (operator 14/12: 36 tabs from 36 subagents)", async () => {
    const chrome = await fakeChrome();
    const { app, store, manager, token, jobPane } = await fixture(chrome.port);
    try {
      const pages = ["tab-0", "tab-1", "tab-2", "tab-3", "tab-4", "tab-5"];
      let active = "tab-0";
      const ranIn: Array<[string, string]> = [];
      const tick = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
      Object.assign(manager, {
        listPages: async () => { await tick(); return { sessionId: "s", activePageId: active, pages: pages.map((pageId) => ({ pageId, isActive: pageId === active })) }; },
        activatePage: async (_pane: unknown, pageId: string) => { await tick(); active = pageId; return { sessionId: "s", activePageId: pageId, pages: [] }; }
      });
      const action = manager.action;
      manager.action = async (pane, input, traceId, context) => { const seen = active; await tick(); ranIn.push([seen, (input as { url?: string }).url ?? ""]); return action(pane, input, traceId, context); };
      const headers = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
      const replies = await Promise.all(pages.flatMap((pageId) => [1, 2, 3].map((round) => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
        payload: { pageId, actions: [{ toolId: "browser:navigate", targetPaneId: jobPane.id, action: { type: "navigate", url: `https://example.com/${pageId}/${round}` } }] } }))));
      expect(replies.map((reply) => reply.json().results[0].status)).toEqual(Array(18).fill("EXECUTED"));
      expect(ranIn).toHaveLength(18);
      expect(ranIn.filter(([tab, url]) => !url.includes(`/${tab}/`))).toEqual([]);
      const missing = await app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
        payload: { pageId: "tab-gone", actions: [{ toolId: "browser:click", targetPaneId: jobPane.id, action: { type: "click", x: 1, y: 1 } }] } });
      expect(missing.statusCode).toBe(404);

      const opened = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/api/cli/browser/session", headers, payload: { newPane: true } })));
      expect(opened.map((reply) => reply.statusCode)).toEqual([200, 200]);
      const browsers = store.listPanes(jobPane.roomId, false).filter((pane) => pane.mode === "BROWSER");
      expect(browsers).toHaveLength(2);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("places each subagent's slot in a shared Subagent Browser or a new one, logs why, and keeps tab-less calls off it (operator 14/12)", async () => {
    const chrome = await fakeChrome();
    const { app, store, manager, config, token, jobPane } = await fixture(chrome.port);
    try {
      const tabs = new Map<string, string[]>();
      // Random host latency, so slots asked together would race without the room's one-slot-at-a-time turn.
      const tick = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 5));
      const list = async (pane: { id: string }) => {
        await tick();
        const pages = tabs.get(pane.id);
        if (!pages) return Promise.reject(new Error("not running"));
        return Promise.resolve({ sessionId: "s", activePageId: pages[0]!, pages: pages.map((pageId) => ({ pageId, isActive: pageId === pages[0] })) });
      };
      const start = manager.startOrRestore.bind(manager);
      Object.assign(manager, {
        startOrRestore: async (input: Parameters<typeof manager.startOrRestore>[0], context?: Parameters<typeof manager.startOrRestore>[1]) => {
          await tick();
          if (!tabs.has(input.pane.id)) tabs.set(input.pane.id, [`${input.pane.id}#0`]);
          return start(input, context);
        },
        listPages: list,
        createPage: async (pane: { id: string }) => { await tick(); const pages = tabs.get(pane.id)!; pages.push(`${pane.id}#${pages.length}`); return list(pane); },
        activatePage: async (pane: { id: string }) => list(pane)
      });
      const headers = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
      const slots = (await Promise.all(Array.from({ length: 6 }, () => app.inject({ method: "POST", url: "/api/cli/browser/session", headers, payload: { slot: true } }))))
        .map((reply) => { expect(reply.statusCode).toBe(200); return reply.json().slot as { paneId: string; pageId: string; placement: string }; });
      expect(slots.filter((slot) => slot.placement === "browser")).toHaveLength(2);
      expect(new Set(slots.map((slot) => slot.pageId)).size).toBe(6);
      const browsers = store.listPanes(jobPane.roomId, false).filter((pane) => pane.mode === "BROWSER");
      expect(browsers.map((pane) => [pane.title, tabs.get(pane.id)?.length])).toEqual([["Subagent Browser", 3], ["Subagent Browser", 3]]);
      const placed = (await store.listAuditEvents()).filter((event) => event.action === "pane.cli.browser_slot");
      expect(placed).toHaveLength(6);
      expect(placed[0]?.metadata).toMatchObject({ placement: expect.any(String), reason: expect.any(String), tabsPerBrowser: expect.any(Number) });
      // The room's total pane cap refuses the next browser: the slot falls back to a tab in the least-used Subagent Browser.
      const createPane = store.createPane.bind(store);
      store.createPane = () => { throw withHoldCode(new SpaceConflictError(`Room ${jobPane.roomId} is capped at 3 active panes.`), "ROOM_FULL", { paneCap: 3 }); };
      const fallback = await app.inject({ method: "POST", url: "/api/cli/browser/session", headers, payload: { slot: true } });
      store.createPane = createPane;
      expect(fallback.json().slot).toMatchObject({ placement: "tab", reason: expect.stringContaining("refused") });
      expect(browsers.map((pane) => tabs.get(pane.id)?.length).sort()).toEqual([3, 4]);

      const act = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers, payload });
      const click = { toolId: "browser:click", targetPaneId: slots[0]!.paneId, action: { type: "click", x: 1, y: 1 } };
      expect((await act({ actions: [click] })).json().results[0]).toMatchObject({ status: "FAILED", statusReason: expect.stringContaining("Subagent Browser") });
      expect((await act({ pageId: slots[0]!.pageId, actions: [click] })).json().results[0].status).toBe("EXECUTED");
      const used = (await store.listAuditEvents()).find((event) => event.action === "pane.cli.browser_action.executed");
      expect(used?.metadata).toMatchObject({ pageId: slots[0]!.pageId, turnWaitMs: expect.any(Number) });

      // A plain start never takes a Subagent Browser.
      const plain = await app.inject({ method: "POST", url: "/api/cli/browser/session", headers, payload: {} });
      expect(browsers.map((pane) => pane.id)).not.toContain(plain.json().session.paneId);
      const refused = await app.inject({ method: "POST", url: "/api/cli/browser/session", headers, payload: { targetPaneId: "pane:gone" } });
      expect(refused.statusCode).toBe(404);
      const failures = async () => (await store.listAuditEvents()).filter((event) => event.action === "pane.cli.browser_request.failed");
      expect((await failures()).map((event) => event.metadata)).toEqual([expect.objectContaining({ route: "session", cliPaneId: expect.stringMatching(/^pane:/), targetPaneId: "pane:gone", reason: expect.stringContaining("pane:gone") })]);
      // A refusal sent without a throw (here the token's ended CLI session; the Vault fence hooks alike) leaves the same row.
      const ended = issueCliBrowserBridgeToken(config, { roomId: jobPane.roomId, paneId: jobPane.id, cliSessionId: "cli_session:ended0001" })!;
      expect((await app.inject({ method: "POST", url: "/api/cli/browser/commands", headers: { ...headers, [cliBrowserBridgeTokenHeader]: ended },
        payload: { targetPaneId: slots[0]!.paneId, pageId: slots[0]!.pageId, command: { type: "PAGE_READOUT" } } })).statusCode).toBe(404);
      expect((await failures()).map((event) => event.metadata).find((row) => row?.route === "commands")).toMatchObject({ route: "commands", cliSessionId: "cli_session:ended0001", code: "CLI_SESSION_NOT_FOUND",
        statusCode: 404, request: { commandType: "PAGE_READOUT" }, pageId: slots[0]!.pageId });
      // Operator goal 17/12: a full room refuses a fresh browser with the agent's ways out, not a bare cap error.
      store.createPane = () => { throw withHoldCode(new SpaceConflictError(`Room ${jobPane.roomId} is capped at 3 active panes.`), "ROOM_FULL", { paneCap: 3 }); };
      const full = await app.inject({ method: "POST", url: "/api/cli/browser/session", headers, payload: { newPane: true } });
      store.createPane = createPane;
      expect(full.statusCode).toBe(409);
      expect(full.body).toMatch(/capped at 3 active panes\. No browser pane was opened\. .*targetPaneId/);
      const command = (type: string) => app.inject({ method: "POST", url: "/api/cli/browser/commands", headers, payload: { targetPaneId: slots[0]!.paneId, command: { type } } });
      expect((await command("LIST_ARTIFACTS")).body).not.toContain("Subagent Browser");
      expect((await command("PAGE_READOUT")).body).toContain("Subagent Browser");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("keeps the Browser Host's own code in a failed action's audit, so a timeout is told from a host that is down (process audit 7/12)", async () => {
    const chrome = await fakeChrome();
    const { app, store, manager, token, jobPane } = await fixture(chrome.port);
    try {
      manager.action = async () => { throw new SpaceFeatureDisabledError("BROWSER_HOST_UNAVAILABLE", "The Browser Host is unavailable.", { hostCode: "BROWSER_HOST_TIMEOUT" }); };
      const action = await app.inject({ method: "POST", url: "/api/cli/browser/actions", headers: { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" },
        payload: { actions: [{ toolId: "browser:click", targetPaneId: jobPane.id, action: { type: "click", x: 1, y: 1 } }] } });
      expect(action.json().results[0]).toMatchObject({ status: "FAILED", statusReason: "The Browser Host is unavailable." });
      const failedAudit = (await store.listAuditEvents()).find((event) => event.action === "pane.cli.browser_action.failed");
      expect(failedAudit?.metadata).toMatchObject({ actionType: "click", reason: "The Browser Host is unavailable.", hostCode: "BROWSER_HOST_TIMEOUT" });
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("never lets a copilot reach another running copilot's own browser, and starts its own (15/11: Jack's Job Copilot drove Max's Freelance Copilot browser)", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, room, session } = await fixture(chrome.port);
    try {
      const agent = (title: string, mode: "JOB_APPLY" | "FREELANCE_COPILOT") => {
        const pane = store.createPane({ roomId: room.id, title, mode, terminalRuntimeId: "cli:codex" });
        const cli = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
        return { pane, token: issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cli.sessionId })! };
      };
      // Jack's own browser is stopped; Max's runs in the same room.
      const jack = agent("Jack", "JOB_APPLY");
      const max = agent("Max", "FREELANCE_COPILOT");
      store.createPaneBrowserSession({ paneId: max.pane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      const headers = { [cliBrowserBridgeTokenHeader]: jack.token, "content-type": "application/json" };
      const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: "POST", url, headers, payload });

      const context = await app.inject({ method: "GET", url: "/api/cli/browser/context", headers });
      expect(context.statusCode).toBe(200);
      expect(context.body).not.toContain(max.pane.id);
      expect((await post("/api/cli/browser/session", { targetPaneId: max.pane.id })).statusCode).toBe(409);
      const action = await post("/api/cli/browser/actions", { actions: [{ toolId: "browser:navigate", targetPaneId: max.pane.id, action: { type: "navigate", url: "https://example.com/" } }] });
      expect(action.json().results[0]).toMatchObject({ status: "FAILED", statusReason: expect.stringContaining("another agent's") });
      const failedAudit = (await store.listAuditEvents()).find((event) => event.action === "pane.cli.browser_action.failed");
      expect(failedAudit?.metadata).toMatchObject({ actionType: "navigate", reason: action.json().results[0].statusReason });
      expect((await post("/api/cli/browser/commands", { targetPaneId: max.pane.id, command: { type: "HANDOFF_STATUS" } })).statusCode).toBe(409);
      const status = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(max.pane.id)}`, headers });
      expect(status.json()).toMatchObject({ ready: false, reason: "PANE_NOT_FOUND" });

      // No target: Jack's own pane, not a room browser or a new "CLI Browser" pane; Max keeps its own browser.
      expect((await post("/api/cli/browser/session", {})).statusCode).toBe(200);
      expect(await store.findLatestAuditEvent({ action: "pane.cli.browser_session", targetType: "pane", targetId: jack.pane.id })).toBeTruthy();
      expect(store.listPanes(room.id, false).some((pane) => pane.title === "CLI Browser")).toBe(false);
      expect((await app.inject({ method: "GET", url: cliBrowserCdpStatusPath, headers: { [cliBrowserBridgeTokenHeader]: max.token } })).json())
        .toMatchObject({ ready: true, paneId: max.pane.id });
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("restores a copilot's own ended browser before its action, and tells an agent on a closed browser pane to open a fresh one (process audit 6/12)", async () => {
    const chrome = await fakeChrome();
    const { app, store, manager, config, room, token, session } = await fixture(chrome.port);
    try {
      const pane = store.createPane({ roomId: room.id, title: "Mia", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:codex" });
      const cli = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
      const own = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cli.sessionId })!;
      const restore = vi.spyOn(manager, "startOrRestore");
      const act = (auth: string, targetPaneId: string) => app.inject({ method: "POST", url: "/api/cli/browser/actions",
        headers: { [cliBrowserBridgeTokenHeader]: auth, "content-type": "application/json" },
        payload: { actions: [{ toolId: "browser:navigate", targetPaneId, action: { type: "navigate", url: "https://example.com/" } }] } });

      expect((await act(own, pane.id)).json().results[0]).toMatchObject({ status: "EXECUTED" });
      expect(restore).toHaveBeenCalledWith(expect.objectContaining({ pane: expect.objectContaining({ id: pane.id }) }), expect.objectContaining({ holderType: "AGENT" }));
      // Another pane's browser is never started for it: only the caller's own.
      restore.mockClear();
      await act(token, session.paneId);
      expect(restore).not.toHaveBeenCalled();

      store.updatePane(pane.id, { isClosed: true });
      for (const target of [pane.id, "pane:reaped0000"]) {
        expect((await act(token, target)).json().results[0]).toMatchObject({ status: "FAILED",
          statusReason: `Browser pane ${target} is closed; call space_browser_start without targetPaneId to open a fresh browser pane. Do not retry on ${target}.` });
      }
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("restores a copilot's own ended browser for a command, and lets an agent reopen only the pane the idle reaper closed (22/12)", async () => {
    const chrome = await fakeChrome();
    const { app, store, manager, config, room, token } = await fixture(chrome.port);
    try {
      const copilot = store.createPane({ roomId: room.id, title: "Mia", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:codex" });
      const cli = store.createPaneCliSession({ paneId: copilot.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
      const own = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: copilot.id, cliSessionId: cli.sessionId })!;
      const start = vi.fn(async (input: { pane: { id: string } }) => ({ frame: null, session: store.createPaneBrowserSession({
        paneId: input.pane.id, roomId: room.id, agentNumber: 1, profileId: "profile:own", profilePath: "/tmp/own", viewport: "desktop" }) }));
      Object.assign(manager, { startOrRestore: start, listPages: async () => ({ sessionId: "s", activePageId: "p", pages: [{ pageId: "p", isActive: true }] }) });
      const post = (auth: string, route: string, payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/cli/browser/${route}`,
        headers: { [cliBrowserBridgeTokenHeader]: auth, "content-type": "application/json" }, payload });

      // A handoff read starts no Chrome; the tab list brings the copilot's own browser back.
      expect((await post(own, "commands", { targetPaneId: copilot.id, command: { type: "HANDOFF_STATUS" } })).statusCode).toBe(404);
      expect(start).not.toHaveBeenCalled();
      expect((await post(own, "commands", { targetPaneId: copilot.id, command: { type: "LIST_PAGES" } })).statusCode).toBe(200);
      expect(start).toHaveBeenCalledTimes(1);

      const browser = store.createPane({ roomId: room.id, title: "CLI Browser", mode: "BROWSER" });
      const close = async (closedBy: string) => {
        store.updatePane(browser.id, { isClosed: true, status: "CLOSED" });
        await store.recordAuditEvent({ actorUserId: null, traceId: "trace:close", action: "pane.close", targetType: "pane", targetId: browser.id, metadata: { closedBy } });
      };
      await close("OPERATOR_UI");
      expect((await post(token, "commands", { targetPaneId: browser.id, command: { type: "PAGE_READOUT" } })).json().error.message).toContain("without targetPaneId");
      expect((await post(token, "session", { targetPaneId: browser.id })).statusCode).toBe(404);
      expect(store.getPane(browser.id).isClosed).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await close("BROWSER_REAPER");
      expect((await post(token, "commands", { targetPaneId: browser.id, command: { type: "PAGE_READOUT" } })).json().error.message).toContain(`with targetPaneId ${browser.id} to reopen it`);
      expect((await post(token, "session", { targetPaneId: browser.id })).statusCode).toBe(200);
      expect(store.getPane(browser.id).isClosed).toBe(false);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("refuses a plain CLI pane's automation while its room's browser pane holds a Vault fence, named or not (Vault review 2026-10-22)", async () => {
    const chrome = await fakeChrome();
    const repository = fakeRepository();
    const { app, store, room, token, session } = await fixture(chrome.port, { vault: { repository: repository as never } });
    try {
      const browserPane = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      store.createPaneBrowserSession({ paneId: browserPane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      // A fill fenced the room's browser pane; the plain CLI token never names it, the proxy resolves it by default.
      await (repository as unknown as { protectPane(owner: string, paneId: string, fill: unknown): Promise<boolean> })
        .protectPane("user:alice", browserPane.id, { targetId: "target-1", origin: "https://login.example", document: "doc-1" });
      const headers = { [cliBrowserBridgeTokenHeader]: token };
      // Named: the route hook refuses it (VAULT_PROTECTED_SESSION_REQUIRED); unnamed: the proxy's own check (VAULT_PROTECTED).
      for (const url of [cliBrowserCdpStatusPath, `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(browserPane.id)}`]) {
        const status = await app.inject({ method: "GET", url, headers });
        expect(status.statusCode, url).toBe(409);
        expect(status.body, url).toMatch(/VAULT_PROTECTED/);
      }
      expect((await app.inject({ method: "GET", url: cliBrowserCdpStatusPath, headers })).json()).toMatchObject({ ready: false, reason: "VAULT_PROTECTED" });
      expect(await (await attach(app, null, token)).closed).toBe(cliBrowserCdpCloseCodes.VAULT_PROTECTED);
      expect(chrome.received).toHaveLength(0);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("refuses for the opener's current document only; old documents and Playwright's utility world reload the popup instead (Nous 1/12)", async () => {
    const pages = [{ targetId: "popup", type: "page", openerId: "opener" }, { targetId: "opener", type: "page" },
      { targetId: "popup-2", type: "page", openerId: "blob-opener" }, { targetId: "blob-opener", type: "page" },
      { targetId: "popup-3", type: "page", openerId: "opener-3" }, { targetId: "opener-3", type: "page" }, { targetId: "third", type: "page", openerId: "opener-3" }];
    const chrome = await fakeChrome((message) => {
      const { method, params, sessionId } = message as { method: string; params?: { targetId?: string }; sessionId?: string };
      if (method === "Target.getTargets") return { targetInfos: pages };
      if (method === "Target.attachToTarget") return { sessionId: `s-${params?.targetId}` };
      const url = sessionId === "s-blob-opener" ? "blob:https://site.example/6f1c" : "https://site.example/";
      return method === "Page.getFrameTree" ? { frameTree: { frame: { id: "f", loaderId: "doc-now", url } } } : {};
    });
    const { app, store, config, jobPane } = await fixture(chrome.port);
    try {
      const marks = createCliBrowserDocumentMarks();
      const proxy = createCliBrowserCdpProxy({ store, config, isBrowserPane, documentMarks: marks });
      // Playwright's snapshots in the opener: no refusal, no reload of the popup (OAuth popups keep working).
      marks.mark(jobPane.id, "opener", "doc-now", "Runtime.callFunctionOn", true);
      expect(await proxy.openerDirtiedBy(jobPane, "popup")).toBeNull();
      expect(marks.isDirty(jobPane.id, "popup", "doc-p")).toBe(false);
      // Code in an older document of the opener: no refusal, but that document may have reached the popup, so it reloads.
      marks.mark(jobPane.id, "opener", "doc-old", "Runtime.evaluate");
      expect(await proxy.openerDirtiedBy(jobPane, "popup")).toBeNull();
      expect([marks.isDirty(jobPane.id, "popup", "doc-p"), marks.touchedBy(jobPane.id, "popup")]).toEqual([true, null]);
      expect(marks.isDirty(jobPane.id, "opener", "doc-now")).toBe(true);
      expect(marks.touchedBy(jobPane.id, "opener", "doc-now")).toBeNull();
      // Code in its current document refuses.
      marks.mark(jobPane.id, "opener", "doc-now", "Runtime.evaluate");
      expect(await proxy.openerDirtiedBy(jobPane, "popup")).toBe("Runtime.evaluate");
      // Review 3 (probe 1/12): an old document's code lives on in a blob: page it built (it reached the popup by window name) or in an
      // untouched tab of the group, so then the old marks refuse as before.
      marks.mark(jobPane.id, "blob-opener", "doc-old", "Runtime.evaluate");
      expect(await proxy.openerDirtiedBy(jobPane, "popup-2")).toBe("Runtime.evaluate");
      marks.mark(jobPane.id, "opener-3", "doc-old", "Runtime.callFunctionOn");
      const closeTabs: string[] = [];
      expect(await proxy.openerDirtiedBy(jobPane, "popup-3", closeTabs)).toBe("Runtime.callFunctionOn");
      expect(closeTabs).toEqual(["opener-3", "third"]);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("links only a tab Chrome created with opener access: noopener and target=_blank tabs are never refused (Nous 1/12, probe 1/12)", async () => {
    const pages = [{ targetId: "opener", type: "page" }, { targetId: "blank", type: "page", openerId: "opener", canAccessOpener: false },
      { targetId: "opener-2", type: "page" }, { targetId: "nulled", type: "page", openerId: "opener-2", canAccessOpener: false }, { targetId: "unseen", type: "page", openerId: "opener", canAccessOpener: false }];
    const chrome = await fakeChrome((message) => {
      const { method, params } = message as { method: string; params?: { targetId?: string } };
      if (method === "Target.getTargets") return { targetInfos: pages };
      if (method === "Target.attachToTarget") return { sessionId: `s-${params?.targetId}` };
      return method === "Page.getFrameTree" ? { frameTree: { frame: { id: "f", loaderId: "doc-now", url: "https://site.example/" } } } : {};
    });
    const { app, store, config, jobPane } = await fixture(chrome.port);
    try {
      const marks = createCliBrowserDocumentMarks();
      const proxy = createCliBrowserCdpProxy({ store, config, isBrowserPane, documentMarks: marks });
      const filter = createCliBrowserCdpTargetFilter(() => undefined, { paneId: jobPane.id, marks });
      const announce = (method: string, targetId: string, canAccessOpener: boolean) => filter.fromChrome(JSON.stringify({ method,
        params: { targetInfo: { targetId, type: "page", url: "", openerId: targetId === "nulled" ? "opener-2" : "opener", canAccessOpener } } }));
      // Probe 1/12: Chrome names the opener of every new tab, noopener ones included; canAccessOpener at creation tells them apart
      // (a popup whose opener was nulled later still answers its opener's handle, and was created with access).
      announce("Target.targetCreated", "blank", false);
      announce("Target.targetInfoChanged", "blank", false);
      announce("Target.targetCreated", "nulled", true);
      announce("Target.targetInfoChanged", "nulled", false);
      marks.mark(jobPane.id, "opener", "doc-now", "Runtime.evaluate");
      marks.mark(jobPane.id, "opener-2", "doc-now", "Runtime.callFunctionOn");
      expect(await proxy.openerDirtiedBy(jobPane, "blank")).toBeNull();
      expect(marks.isDirty(jobPane.id, "blank", "doc-b")).toBe(false);
      // A tab no agent connection saw being created counts as linked. The refusal names every other live tab of the group to close
      // (Nous 1/12 (3)): a touched tab may have put code into the untouched ones too.
      const closeTabs: string[] = [];
      expect(await proxy.openerDirtiedBy(jobPane, "unseen", closeTabs)).toBe("Runtime.evaluate");
      expect(closeTabs).toEqual(["opener"]);
      expect(await proxy.openerDirtiedBy(jobPane, "nulled")).toBe("Runtime.callFunctionOn");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("names a touched tab that can script the fill's tab through window.opener, and asks Chrome only when another tab is touched (plan clipboard:OdYpBa584LNU step 1)", async () => {
    const pages = [{ targetId: "fill", type: "page", openerId: "opener", canAccessOpener: true }, { targetId: "opener", type: "page" }, { targetId: "other", type: "page" },
      { targetId: "popup-of-fill", type: "page", openerId: "fill", canAccessOpener: true }, { targetId: "dropped", type: "page", openerId: "fill", canAccessOpener: false },
      // Probe 1/12: once its opener closed a popup keeps only openerFrameId, the opener's frame (a top frame's id is its tab's).
      { targetId: "orphan", type: "page", openerFrameId: "closed" }, { targetId: "lone", type: "page", openerFrameId: "closed-2" },
      { targetId: "sibling", type: "page", openerFrameId: "closed-2" }, { targetId: "unknown-opener", type: "page", openerFrameId: "iframe-of-closed" }];
    const chrome = await fakeChrome((message) => message.method === "Target.getTargets" ? { targetInfos: pages } : {});
    const { app, store, config, jobPane } = await fixture(chrome.port);
    try {
      const marks = createCliBrowserDocumentMarks();
      const proxy = createCliBrowserCdpProxy({ store, config, isBrowserPane, documentMarks: marks });
      const asked = () => chrome.received.filter((text) => text.includes("Target.getTargets")).length;
      marks.mark(jobPane.id, "fill", "doc-1", "Runtime.evaluate");
      expect(await proxy.openerDirtiedBy(jobPane, "fill")).toBeNull();
      expect(asked()).toBe(0);
      marks.mark(jobPane.id, "other", "doc-2", "Runtime.evaluate");
      expect(await proxy.openerDirtiedBy(jobPane, "fill")).toBeNull();
      expect(asked()).toBe(1);
      // Probe 1/12: after `w.opener = null` Chrome says canAccessOpener false, yet the opener still reaches the popup.
      marks.mark(jobPane.id, "dropped", "doc-3", "DOM.setAttributeValue");
      expect(marks.isDirty(jobPane.id, "fill", "doc-9")).toBe(false);
      expect(await proxy.openerDirtiedBy(jobPane, "fill")).toBe("DOM.setAttributeValue");
      // Its code may be in the group's windows: each of their next fills reloads, also once the touched tab closed.
      expect(["fill", "opener", "popup-of-fill"].map((id) => marks.isDirty(jobPane.id, id, "doc-9"))).toEqual([true, true, true]);
      expect(marks.isDirty(jobPane.id, "other", "doc-9")).toBe(false);
      // Either direction, across the group: a popup reaches the tab that opened it through window.opener.
      expect(await proxy.openerDirtiedBy(jobPane, "popup-of-fill")).not.toBeNull();
      // A touched opener that closed reaches nothing any more: the fill goes on and reloads its tab, unless a sibling it may have scripted lives.
      marks.mark(jobPane.id, "closed", "doc-4", "Runtime.callFunctionOn"); marks.forgetTarget("closed");
      expect(marks.isDirty(jobPane.id, "orphan", "doc-9")).toBe(false);
      expect(await proxy.openerDirtiedBy(jobPane, "orphan")).toBeNull();
      expect(marks.isDirty(jobPane.id, "orphan", "doc-9")).toBe(true);
      marks.mark(jobPane.id, "closed-2", "doc-5", "Runtime.evaluate"); marks.forgetTarget("closed-2");
      expect(await proxy.openerDirtiedBy(jobPane, "lone")).toBe("Runtime.evaluate");
      expect(marks.isDirty(jobPane.id, "sibling", "doc-9")).toBe(true);
      // An opener frame no listed tab is, and no mark names, counts as touched: here too only a reload.
      expect(await proxy.openerDirtiedBy(jobPane, "unknown-opener")).toBeNull();
      expect(marks.isDirty(jobPane.id, "unknown-opener", "doc-9")).toBe(true);
      // Review 1/12: a fill tab Chrome does not list refuses.
      expect(await proxy.openerDirtiedBy(jobPane, "unlisted")).toBe("UNKNOWN");
      expect(marks.isDirty(jobPane.id, "unlisted", "doc-9")).toBe(true);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("closes a connection whose pane a Vault fence covered while the proxy was still resolving it (review 1/12)", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, room, token, session } = await fixture(chrome.port);
    const bare = Fastify();
    try {
      const browserPane = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      store.createPaneBrowserSession({ paneId: browserPane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      // The first check passes; the fence goes up before the socket is tracked, so closeForPane could not see it.
      const owners: Array<string | null> = [null, "user:alice"];
      const proxy = createCliBrowserCdpProxy({ store, config, isBrowserPane,
        vaultProtection: { ownerOf: async () => owners.length ? owners.shift()! : "user:alice", release: async () => false } });
      await bare.register(websocket);
      proxy.register(bare, {});
      await bare.ready();
      expect(await (await attach(bare as never, browserPane.id, token)).closed).toBe(cliBrowserCdpCloseCodes.VAULT_PROTECTED);
      expect(owners).toEqual([]);
      expect(chrome.received).toHaveLength(0);
    } finally {
      await bare.close();
      await app.close();
      await chrome.close();
    }
  });

  it("DEV3D-065: another agent's Vault flow hold refuses the connection only while the flow's tab is open; a closed flow tab ends it", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, room, token, session } = await fixture(chrome.port);
    try {
      const browserPane = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
      store.createPaneBrowserSession({ paneId: browserPane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      const protection = createVaultProtection(null);
      protection.holdFlow(browserPane.id, "cli:cli_session:other01", "tab-flow");
      let pages = [{ pageId: "tab-flow" }, { pageId: "tab-other" }];
      const proxy = createCliBrowserCdpProxy({ store, config, isBrowserPane, vaultProtection: protection,
        vaultFlowBrowser: { listPages: async () => ({ activePageId: "tab-other", pages }) } });
      const request = { headers: { [cliBrowserBridgeTokenHeader]: token }, query: { paneId: browserPane.id } } as never;
      expect(await proxy.resolve(request)).toMatchObject({ refused: "VAULT_FLOW_HELD" });
      pages = [{ pageId: "tab-other" }];
      expect(await proxy.resolve(request)).not.toMatchObject({ refused: "VAULT_FLOW_HELD" });
      expect(protection.flowHold(browserPane.id)).toBeNull();
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("keeps the document marks across an API restart; a lookup the restart cut short latches its tab (plan clipboard:OdYpBa584LNU step A)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "space-doc-marks-"));
    try {
      const file = join(dir, "marks.jsonl");
      const before = createCliBrowserDocumentMarks(file);
      before.mark("pane:a", "t1", "doc-1", "Runtime.evaluate");
      before.mark("pane:a", "t2", null, "DOM.setAttributeValue");
      before.latch("pane:b", "Page.addScriptToEvaluateOnNewDocument");
      before.mark("pane:a", "t3", "doc-3", "Runtime.evaluate");
      before.forgetTarget("t3");
      before.pending("pane:a", "t4", 1);
      before.pending("pane:a", "t5", 1); before.pending("pane:a", "t5", -1);
      before.mark("pane:q", "tq", "doc-q", "Runtime.callFunctionOn", true);
      await writeFile(file, '["m","pane:a","t1"', { flag: "a" }); // a crash cut the last line short
      const after = createCliBrowserDocumentMarks(file);
      expect(after.dirtiedBy("pane:a", "t1", "doc-1")).toBe("Runtime.evaluate");
      expect(after.isDirty("pane:a", "t1", "doc-2")).toBe(false);
      expect(after.dirtiedBy("pane:a", "t2", "doc-9")).toBe("DOM.setAttributeValue");
      expect(after.dirtiedBy("pane:b", "t9", "doc-1")).toBe("Page.addScriptToEvaluateOnNewDocument");
      expect(after.dirtiedBy("pane:a", "t3", "doc-new")).toBe("Runtime.evaluate");
      expect(after.dirtiedBy("pane:a", "t4", "doc-4")).toBe("UNKNOWN");
      expect(after.isDirty("pane:a", "t5", "doc-5")).toBe(false);
      // A mark only Playwright's utility world made stays out of the opener check after a restart too (Nous 1/12).
      expect([after.dirtiedBy("pane:q", "tq", "doc-q"), after.touchedBy("pane:q", "tq")]).toEqual(["Runtime.callFunctionOn", null]);
      // The second start reads the compacted log the first one wrote, and a clean document stays clean.
      const again = createCliBrowserDocumentMarks(file);
      expect(["t1", "t2", "t4"].map((target) => again.isDirty("pane:a", target, "doc-1"))).toEqual([true, true, true]);
      expect(again.isDirty("pane:c", "t1", "doc-1")).toBe(false);
      expect(again.persistent).toBe(true);
      // Review 1/12: the line that triggers a compaction is in the snapshot; a pane latch and its end outlive the restart too.
      again.latch("pane:d", "Page.setDocumentContent", 1_000);
      for (let i = 0; i < 25_000; i++) { again.pending("pane:a", "busy", 1); again.pending("pane:a", "busy", -1); }
      again.mark("pane:a", "t6", "doc-6", "Runtime.evaluate");
      await Promise.resolve();
      expect((await readFile(file, "utf8")).split("\n").length).toBeLessThan(20);
      const compacted = createCliBrowserDocumentMarks(file);
      expect([compacted.isDirty("pane:a", "t6", "doc-6"), compacted.latchedBy("pane:d")]).toEqual([true, "Page.setDocumentContent"]);
      compacted.unlatchBefore("pane:d", 999);
      expect(compacted.latchedBy("pane:d")).toBe("Page.setDocumentContent");
      compacted.unlatchBefore("pane:d", 1_001);
      expect(createCliBrowserDocumentMarks(file).latchedBy("pane:d")).toBeNull();
      // A folder others can write (an agent, a test harness under another user) is never used: the marks stay in memory.
      const shared = join(dir, "shared");
      await mkdir(shared, { mode: 0o777 });
      await chmod(shared, 0o777);
      const memoryOnly = createCliBrowserDocumentMarks(join(shared, "marks.jsonl"));
      memoryOnly.mark("pane:a", "t1", "doc-1");
      expect(memoryOnly.persistent).toBe(false);
      await expect(readFile(join(shared, "marks.jsonl"), "utf8")).rejects.toThrow();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it("ends a pane latch once the pane's Chrome started after it (review 1/12: a persisted latch would otherwise never end)", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, jobPane } = await fixture(chrome.port);
    try {
      const marks = createCliBrowserDocumentMarks();
      const proxy = createCliBrowserCdpProxy({ store, config, isBrowserPane, documentMarks: marks });
      marks.latch(jobPane.id, "Page.setDocumentContent", Date.now() + 60_000);
      expect(await proxy.documentDirty(jobPane.id, "t1", "doc-1")).toBe(true);
      marks.unlatchBefore(jobPane.id, Number.MAX_SAFE_INTEGER);
      marks.latch(jobPane.id, "Page.setDocumentContent", 0);
      expect(await proxy.documentDirtiedBy(jobPane.id, "t1", "doc-1")).toBeNull();
      expect(await proxy.documentDirty(jobPane.id, "t1", "doc-1")).toBe(false);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("marks a document for code in any isolated world; only Playwright's utility world stays out of the opener check (Nous 1/12)", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Array<Record<string, unknown>> = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:iso", marks });
    const chrome = (message: Record<string, unknown>) => filter.fromChrome(JSON.stringify(message));
    const client = (message: Record<string, unknown>) => filter.fromClient(JSON.stringify(message));
    const answer = (loaderId: string) => { for (const message of sent.splice(0)) if (message.method === "Page.getFrameTree") chrome({ id: message.id, result: { frameTree: { frame: { id: "f", loaderId } } } }); };
    for (const [session, target] of [["s1", "t1"], ["s2", "t2"]]) chrome({ method: "Target.attachedToTarget", params: { sessionId: session, targetInfo: { targetId: target, type: "page" } } });
    // Probe 1/12: code in an isolated world kept reading the field after the fence closed the socket, so a snapshot marks its document too.
    chrome({ method: "Runtime.executionContextCreated", params: { context: { id: 2, name: "__playwright_utility_world_g1", uniqueId: "u-2", auxData: { isDefault: false } } }, sessionId: "s1" });
    client({ id: 1, method: "Runtime.callFunctionOn", params: { functionDeclaration: "() => 1", executionContextId: 2 }, sessionId: "s1" });
    answer("doc-1");
    expect([marks.dirtiedBy("pane:iso", "t1", "doc-1"), marks.touchedBy("pane:iso", "t1"), marks.otherTabsTouched("pane:iso", "t2")]).toEqual(["Runtime.callFunctionOn", null, false]);
    // A world the agent named itself counts like the page's own world.
    client({ id: 2, method: "Page.createIsolatedWorld", params: { frameId: "f", worldName: "agent" }, sessionId: "s2" });
    chrome({ id: 2, result: { executionContextId: 7 }, sessionId: "s2" });
    chrome({ method: "Runtime.executionContextCreated", params: { context: { id: 7, name: "agent", uniqueId: "u-7", auxData: { isDefault: false } } }, sessionId: "s2" });
    client({ id: 3, method: "Runtime.evaluate", params: { expression: "1", contextId: 7 }, sessionId: "s2" });
    answer("doc-2");
    expect([marks.touchedBy("pane:iso", "t2"), marks.otherTabsTouched("pane:iso", "t1")]).toEqual(["Runtime.evaluate", true]);
    // The page's own world on a document only the utility world touched: now it counts for the opener check.
    client({ id: 4, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: "s1" });
    answer("doc-1");
    expect(marks.touchedBy("pane:iso", "t1", "doc-1")).toBe("Runtime.evaluate");
    // Review 3: Chrome reads only the context field a method defines, so another field naming the utility world proves nothing.
    for (const [id, method, params] of [[7, "Runtime.evaluate", { expression: "1", executionContextId: 2 }], [8, "Runtime.compileScript", { expression: "1", contextId: 2, persistScript: true }],
      [9, "Runtime.evaluate", { expression: "1", contextId: 2, uniqueContextId: "u-other" }]] as const) {
      client({ id, method, params, sessionId: "s1" });
      answer(`doc-${id}`);
      expect(marks.touchedBy("pane:iso", "t1", `doc-${id}`), method).toBe(method);
    }
    client({ id: 10, method: "Runtime.evaluate", params: { expression: "1", uniqueContextId: "u-2" }, sessionId: "s1" });
    answer("doc-10");
    expect([marks.isDirty("pane:iso", "t1", "doc-10"), marks.touchedBy("pane:iso", "t1", "doc-10")]).toEqual([true, null]);
    // An init script with code in a named world runs again in the reloaded document: it latches the pane; Playwright's empty one does not.
    client({ id: 5, method: "Page.addScriptToEvaluateOnNewDocument", params: { source: "", worldName: "__playwright_utility_world_g1" }, sessionId: "s1" });
    expect(marks.latchedBy("pane:iso")).toBeNull();
    client({ id: 6, method: "Page.addScriptToEvaluateOnNewDocument", params: { source: "setInterval(read)", worldName: "__playwright_utility_world_g1" }, sessionId: "s1" });
    expect(marks.latchedBy("pane:iso")).toBe("Page.addScriptToEvaluateOnNewDocument");
  });

  it("latches the tab when the lookups before and after a command name different documents (probe 1/12, plan clipboard:OdYpBa584LNU step 4)", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Array<Record<string, unknown>> = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:nav", marks });
    const answer = (index: number, loaderId: string) => filter.fromChrome(JSON.stringify({ id: sent.filter((m) => m.method === "Page.getFrameTree")[index]!.id, result: { frameTree: { frame: { id: "f", loaderId } } } }));
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s1", targetInfo: { targetId: "t1", type: "page" } } }));
    for (const [index, before, afterward] of [[0, "doc-1", "doc-1"], [2, "doc-2", "doc-3"]] as const) {
      const decision = filter.fromClient(JSON.stringify({ id: index + 1, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: "s1" }));
      expect(decision.forward && sent.filter((m) => m.method === "Page.getFrameTree")).toHaveLength(index + 1);
      if (decision.forward) decision.after?.();
      answer(index, before); answer(index + 1, afterward);
      // The same document both times marks it alone; two documents leave the one the command ran in unknown, so the tab latches.
      expect([marks.isDirty("pane:nav", "t1", before), marks.isDirty("pane:nav", "t1", "doc-4")]).toEqual([true, index > 0]);
    }
  });

  it("marks the documents a session scripts or changes in the page's own world, and leaves clicks, typing, screenshots and http(s) navigation clean (Vault review 2026-10-22)", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Array<Record<string, unknown>> = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:browser1", marks });
    const client = (message: Record<string, unknown>) => filter.fromClient(JSON.stringify(message));
    const chrome = (message: Record<string, unknown>) => filter.fromChrome(JSON.stringify(message));
    // The proxy answers its own Page.getFrameTree with the current document, as Chrome would.
    const answerFrameTree = (loaderId: string) => {
      const asked = sent.filter((message) => message.method === "Page.getFrameTree").at(-1)!;
      expect(chrome({ id: asked.id, result: { frameTree: { frame: { id: "frame-1", loaderId } } } })).toBeNull();
    };
    chrome({ method: "Target.attachedToTarget", params: { sessionId: "s1", targetInfo: { targetId: "t1", type: "page" }, waitingForDebugger: false } });
    chrome({ method: "Runtime.executionContextCreated", params: { context: { id: 1, name: "", auxData: { isDefault: true, frameId: "frame-1" } } }, sessionId: "s1" });
    chrome({ method: "Runtime.executionContextCreated", params: { context: { id: 2, name: "__playwright_utility_world__", uniqueId: "u-2", auxData: { isDefault: false, frameId: "frame-1" } } }, sessionId: "s1" });
    // Playwright's clicks: Input, Accessibility, screenshots, http(s) navigation (its snapshots mark quietly since Nous 1/12, tested apart).
    for (const message of [
      { id: 3, method: "Input.dispatchMouseEvent", params: { type: "mousePressed", x: 1, y: 1 }, sessionId: "s1" },
      { id: 4, method: "Input.insertText", params: { text: "x" }, sessionId: "s1" },
      { id: 5, method: "Accessibility.getFullAXTree", params: {}, sessionId: "s1" },
      { id: 6, method: "Page.captureScreenshot", params: {}, sessionId: "s1" },
      { id: 7, method: "Page.navigate", params: { url: "https://login.example/" }, sessionId: "s1" },
      { id: 8, method: "Page.addScriptToEvaluateOnNewDocument", params: { source: "", worldName: "__playwright_utility_world__" }, sessionId: "s1" },
      { id: 9, method: "DOM.getDocument", params: {}, sessionId: "s1" },
      { id: 10, method: "Target.setAutoAttach", params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: true } }
    ]) expect(client(message).forward, message.method).toBe(true);
    expect(sent.filter((message) => message.method === "Page.getFrameTree")).toHaveLength(0);
    expect(marks.isDirty("pane:browser1", "t1", "loader-1")).toBe(false);
    // Code in the page's own world (no context, or the default one) marks the document the session is on; later documents stay clean.
    expect(client({ id: 11, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: "s1" }).forward).toBe(true);
    answerFrameTree("loader-1");
    expect(marks.isDirty("pane:browser1", "t1", "loader-1")).toBe(true);
    expect(marks.isDirty("pane:browser1", "t1", "loader-2")).toBe(false);
    expect(marks.isDirty("pane:browser1", "t2", "loader-1")).toBe(false);
    expect(marks.isDirty("pane:other", "t1", "loader-1")).toBe(false);
    // A DOM change, a call in the default world, code in a world the agent named itself (Nous 1/12): the same.
    client({ id: 12, method: "DOM.setAttributeValue", params: { nodeId: 1, name: "x", value: "y" }, sessionId: "s1" });
    answerFrameTree("loader-2");
    expect(marks.isDirty("pane:browser1", "t1", "loader-2")).toBe(true);
    client({ id: 13, method: "Page.createIsolatedWorld", params: { frameId: "frame-1", worldName: "mine" }, sessionId: "s1" });
    expect(chrome({ id: 13, result: { executionContextId: 9 }, sessionId: "s1" })).not.toBeNull();
    client({ id: 14, method: "Runtime.evaluate", params: { expression: "1", contextId: 9 }, sessionId: "s1" });
    answerFrameTree("loader-3");
    client({ id: 15, method: "Runtime.callFunctionOn", params: { functionDeclaration: "() => 1", executionContextId: 1 }, sessionId: "s1" });
    answerFrameTree("loader-3");
    expect(marks.isDirty("pane:browser1", "t1", "loader-3")).toBe(true);
    expect(sent.filter((message) => message.method === "Page.getFrameTree")).toHaveLength(4);
    // A Vault fill's answer names the command that first dirtied each document (28/10: Job Copilot sign-ups after browser_evaluate).
    expect(marks.dirtiedBy("pane:browser1", "t1", "loader-1")).toBe("Runtime.evaluate");
    expect(marks.dirtiedBy("pane:browser1", "t1", "loader-2")).toBe("DOM.setAttributeValue");
    expect(marks.dirtiedBy("pane:browser1", "t1", "loader-3")).toBe("Runtime.evaluate");
    expect(marks.dirtiedBy("pane:browser1", "t1", "loader-9")).toBeNull();
    expect(marks.dirtiedBy("pane:browser1", "t1", null)).toBe("UNKNOWN_DOCUMENT");
    expect(marks.dirtiedBy("pane:other", "t1", "loader-1")).toBeNull();
    // An unknown document fails closed; an authorized main-world init script or non-web navigation latches the pane.
    expect(marks.isDirty("pane:browser1", "t1", null)).toBe(true);
    const latched = createCliBrowserDocumentMarks();
    const second = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "pane:browser2", marks: latched });
    second.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s9", targetInfo: { targetId: "own", type: "page" } } }));
    second.fromClient(JSON.stringify({ id: 1, method: "Page.addScriptToEvaluateOnNewDocument", params: { source: "" }, sessionId: "s9" }));
    expect(latched.isDirty("pane:browser2", "any", "loader-9")).toBe(true);
    expect(latched.dirtiedBy("pane:browser2", "any", "loader-9")).toBe("Page.addScriptToEvaluateOnNewDocument");
    const navigated = createCliBrowserDocumentMarks();
    const third = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "pane:browser3", marks: navigated });
    third.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s9", targetInfo: { targetId: "own", type: "page" } } }));
    third.fromClient(JSON.stringify({ id: 1, method: "Page.navigate", params: { url: "javascript:void 0" }, sessionId: "s9" }));
    expect(navigated.isDirty("pane:browser3", "any", "loader-9")).toBe(true);
    // Probe 2/12: a service or shared worker's code outlives the page's reload, so a call there latches the pane; a dedicated worker's dies with its page.
    for (const [type, latches] of [["service_worker", true], ["shared_worker", true], ["worker", false]] as const) {
      const workerMarks = createCliBrowserDocumentMarks();
      const onDirty = vi.fn();
      const worker = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "pane:browser4", marks: workerMarks, onDirty });
      worker.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s9", targetInfo: { targetId: "own", type: "page" } } }));
      worker.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-w", targetInfo: { targetId: "w", type } }, sessionId: "s9" }));
      worker.fromClient(JSON.stringify({ id: 1, method: "Runtime.enable", params: {}, sessionId: "s-w" }));
      expect(workerMarks.latchedBy("pane:browser4")).toBeNull();
      worker.fromClient(JSON.stringify({ id: 2, method: "Runtime.evaluate", params: { expression: "self.x = 1" }, sessionId: "s-w" }));
      expect(workerMarks.latchedBy("pane:browser4")).toBe(latches ? "Runtime.evaluate" : null);
      // 8/12 Vendora: the latch's log line names the child's type and its parent's, so the next latch can be traced.
      if (latches) expect(onDirty).toHaveBeenCalledWith(expect.objectContaining({ scope: "PANE", sessionType: type, parentType: "page", explicit: false }));
    }
    // Review 2 (1/12): an explicit attach, a dedicated worker under a shared one, or a non-flat session's message latch or are refused.
    for (const path of ["explicit", "nested", "non-flat"] as const) {
      const pathMarks = createCliBrowserDocumentMarks();
      const filter = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "pane:browser5", marks: pathMarks });
      const event = (sessionId: string, type: string, parentId: string) => filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId, targetInfo: { targetId: `t-${sessionId}`, type } }, sessionId: parentId }));
      filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s9", targetInfo: { targetId: "own", type: "page" } } }));
      if (path === "explicit") {
        filter.fromClient(JSON.stringify({ id: 1, method: "Target.attachToTarget", params: { targetId: "t-s-x" }, sessionId: "s9" }));
        event("s-x", "iframe", "s9");
        filter.fromChrome(JSON.stringify({ id: 1, result: { sessionId: "s-x" }, sessionId: "s9" }));
      } else if (path === "nested") { event("s-shared", "shared_worker", "s9"); event("s-x", "worker", "s-shared"); }
      const decision = filter.fromClient(JSON.stringify(path === "non-flat"
        ? { id: 2, method: "Target.sendMessageToTarget", params: { sessionId: "inner", message: "{}" }, sessionId: "s9" }
        : { id: 2, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: "s-x" }));
      expect([decision.forward, pathMarks.latchedBy("pane:browser5")]).toEqual(path === "non-flat" ? [false, null] : [true, "Runtime.evaluate"]);
    }
    const unknownSession = createCliBrowserDocumentMarks();
    const fourth = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "pane:browser4", marks: unknownSession });
    expect(fourth.fromClient(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: "never-attached" })).forward).toBe(false);
    expect(unknownSession.isDirty("pane:browser4", "any", "loader-9")).toBe(false);
    // Browser-level commands name no document.
    expect(createCliBrowserDocumentMarks().isDirty("pane:none", "t", "l")).toBe(false);
  });

  it("leaves the document clean after a file upload, so the Vault fill that follows types without a reload (31/10: a CV before the password)", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Array<Record<string, unknown>> = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:browser1", marks });
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s1", targetInfo: { targetId: "t1", type: "page" }, waitingForDebugger: false } }));
    expect(filter.fromClient(JSON.stringify({ id: 1, method: "DOM.setFileInputFiles", params: { files: ["/var/lib/spaceapp-user/agent-workspace/cv.pdf"], backendNodeId: 7 }, sessionId: "s1" })).forward).toBe(true);
    expect(sent.filter((message) => message.method === "Page.getFrameTree")).toHaveLength(0);
    expect(marks.isDirty("pane:browser1", "t1", "loader-1")).toBe(false);
    // Any other DOM change still marks it.
    filter.fromClient(JSON.stringify({ id: 2, method: "DOM.setNodeValue", params: { nodeId: 7, value: "x" }, sessionId: "s1" }));
    expect(sent.filter((message) => message.method === "Page.getFrameTree")).toHaveLength(1);
  });

  it("marks Playwright calls on observed utility-world objects quietly, while unknown and main-world objects count fully (Nous 1/12)", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Array<Record<string, unknown>> = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:browser1", marks });
    const client = (message: Record<string, unknown>) => filter.fromClient(JSON.stringify(message));
    const chrome = (message: Record<string, unknown>) => filter.fromChrome(JSON.stringify(message));
    for (const session of ["s1", "s2"]) {
      chrome({ method: "Target.attachedToTarget", params: { sessionId: session, targetInfo: { targetId: session, type: "page" } } });
      chrome({ method: "Runtime.executionContextCreated", params: { context: { id: 2, uniqueId: `${session}-utility`, name: "__playwright_utility_world__", auxData: { isDefault: false } } }, sessionId: session });
    }
    // Real Playwright evaluates its utility script in a known isolated world, then calls it by objectId only.
    client({ id: 1, method: "Runtime.evaluate", params: { expression: "({})", contextId: 2 }, sessionId: "s1" });
    chrome({ id: 1, result: { result: { type: "object", objectId: "utility" } }, sessionId: "s1" });
    client({ id: 2, method: "Runtime.callFunctionOn", params: { objectId: "utility", functionDeclaration: "function() { return {}; }" }, sessionId: "s1" });
    chrome({ id: 2, result: { result: { type: "object", objectId: "element" } }, sessionId: "s1" });
    client({ id: 3, method: "Runtime.callFunctionOn", params: { objectId: "element", functionDeclaration: "function() { return 1; }" }, sessionId: "s1" });
    // Space's challenge helpers resolve a node explicitly into a world the proxy saw this session create.
    client({ id: 7, method: "DOM.resolveNode", params: { backendNodeId: 8, executionContextId: 2 }, sessionId: "s1" });
    chrome({ id: 7, result: { object: { type: "object", objectId: "resolved-isolated" } }, sessionId: "s1" });
    client({ id: 8, method: "Runtime.callFunctionOn", params: { objectId: "resolved-isolated" }, sessionId: "s1" });
    // Each settle answers the lookups out with a new document, so every check reads the marks of its own command alone.
    let documents = 0;
    const settle = () => {
      const loaderId = `doc-${++documents}`;
      for (const message of sent.splice(0)) if (message.method === "Page.getFrameTree") chrome({ id: message.id, result: { frameTree: { frame: { id: "f", loaderId } } } });
      return loaderId;
    };
    const quiet = settle();
    expect([marks.isDirty("pane:browser1", "s1", quiet), marks.touchedBy("pane:browser1", "s1", quiet)]).toEqual([true, null]);
    const expectDirty = (params: Record<string, unknown>, sessionId = "s1") => {
      settle();
      client({ id: 20, method: "Runtime.callFunctionOn", params, sessionId });
      expect(marks.touchedBy("pane:browser1", sessionId, settle())).toBe("Runtime.callFunctionOn");
    };
    // Never infer a context from the opaque objectId, another session, arguments or an extra context hint.
    expectDirty({ objectId: "utility" }, "s2");
    expectDirty({ objectId: "unseen.2.1", executionContextId: 2, arguments: [{ objectId: "utility" }] });
    client({ id: 4, method: "Runtime.evaluate", params: { expression: "({})", contextId: 1 }, sessionId: "s1" });
    chrome({ id: 4, result: { result: { type: "object", objectId: "main" } }, sessionId: "s1" });
    expectDirty({ objectId: "main" });
    client({ id: 9, method: "DOM.resolveNode", params: { backendNodeId: 8 }, sessionId: "s1" });
    chrome({ id: 9, result: { object: { objectId: "resolved-main" } }, sessionId: "s1" });
    expectDirty({ objectId: "resolved-main" });
    // Released objects, destroyed contexts, navigation and detach must not leave reusable safe handles.
    client({ id: 5, method: "Runtime.releaseObject", params: { objectId: "element" }, sessionId: "s1" });
    expectDirty({ objectId: "element" });
    client({ id: 6, method: "Runtime.evaluate", params: { contextId: 2, expression: "({})" }, sessionId: "s1" });
    chrome({ method: "Runtime.executionContextDestroyed", params: { executionContextId: 2, executionContextUniqueId: "s1-utility" }, sessionId: "s1" });
    chrome({ id: 6, result: { result: { objectId: "late" } }, sessionId: "s1" });
    expectDirty({ objectId: "utility" });
    expectDirty({ objectId: "late" });
    expectDirty({ executionContextId: 2 });
    expectDirty({ uniqueContextId: "s1-utility" });
    chrome({ method: "Runtime.executionContextsCleared", params: {}, sessionId: "s2" });
    expectDirty({ executionContextId: 2 }, "s2");
    chrome({ method: "Runtime.executionContextCreated", params: { context: { id: 3, name: "utility", auxData: { isDefault: false } } }, sessionId: "s2" });
    chrome({ method: "Target.detachedFromTarget", params: { sessionId: "s2" } });
    expect(client({ id: 21, method: "Runtime.callFunctionOn", params: { executionContextId: 3 }, sessionId: "s2" }).forward).toBe(false);
    expect(marks.dirtiedBy("pane:browser1", "any", "later-document")).toBeNull();
  });

  it("rejects foreign, detached and unobserved CDP sessions before they can latch another pane's fresh documents", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:mine", marks });
    filter.setOwnPages(["mine"]);
    filter.setForeignPages(["foreign"]);
    const event = (sessionId: string, targetId: string) => JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId, targetInfo: { targetId, type: "page" } } });
    expect(filter.fromChrome(event("s-mine", "mine"))).not.toBeNull();
    expect(filter.fromChrome(event("s-foreign", "foreign"))).toBeNull();
    filter.fromChrome(JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "s-mine" } }));
    sent.length = 0;
    for (const sessionId of ["s-foreign", "s-mine", "another-connections-session"]) {
      const decision = filter.fromClient(JSON.stringify({ id: 1, method: "Runtime.callFunctionOn", params: { objectId: "stale-or-foreign" }, sessionId }));
      expect(decision.forward, sessionId).toBe(false);
      expect(JSON.parse((decision as { reply: string }).reply)).toMatchObject({ id: 1, sessionId, error: { code: -32000 } });
    }
    expect(sent).toEqual([]);
    expect(marks.dirtiedBy("pane:mine", "brand-new-tab", "brand-new-loader")).toBeNull();
    // A second pane's legitimate session still marks only that pane, even when it uses the same Chrome.
    const otherSent: Record<string, unknown>[] = [];
    const other = createCliBrowserCdpTargetFilter((message) => otherSent.push(message), { paneId: "pane:other", marks });
    other.setOwnPages(["foreign"]);
    other.fromChrome(event("s-foreign", "foreign"));
    expect(other.fromClient(JSON.stringify({ id: 2, method: "Runtime.callFunctionOn", params: { objectId: "main-world" }, sessionId: "s-foreign" })).forward).toBe(true);
    other.fromChrome(JSON.stringify({ id: otherSent.at(-1)!.id, result: { frameTree: { frame: { loaderId: "other-loader" } } } }));
    expect(marks.dirtiedBy("pane:other", "foreign", "other-loader")).toBe("Runtime.callFunctionOn");
    expect(marks.dirtiedBy("pane:mine", "brand-new-tab", "brand-new-loader")).toBeNull();
  });

  it("filters browser-session discovery and waits for ownership of new tabs instead of adopting a sibling pane's auto-attach", () => {
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message));
    filter.setOwnPages(["mine"]);
    filter.setForeignPages(["foreign"]);
    filter.fromClient(JSON.stringify({ id: 1, method: "Target.attachToBrowserTarget" }));
    filter.fromChrome(JSON.stringify({ id: 1, result: { sessionId: "browser" } }));
    expect(filter.fromClient(JSON.stringify({ id: 2, method: "Target.getTargets", sessionId: "browser" })).forward).toBe(true);
    const listed = JSON.parse(filter.fromChrome(JSON.stringify({ id: 2, result: { targetInfos: ["mine", "foreign"].map((targetId) => ({ targetId, type: "page" })) }, sessionId: "browser" }))!);
    expect(listed.result.targetInfos).toEqual([{ targetId: "mine", type: "page" }]);
    // Probe 1/12 (plan clipboard:OdYpBa584LNU step 3): a page session's own discovery names other tabs too; those events stay hidden.
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "page", targetInfo: { targetId: "mine", type: "page" }, waitingForDebugger: false } }));
    const info = (method: string, targetId: string) => JSON.stringify({ method, params: { targetInfo: { targetId, type: "page", url: "https://other.example/", title: "Other" } }, sessionId: "page" });
    expect([info("Target.targetCreated", "foreign"), info("Target.targetInfoChanged", "foreign")].map((event) => filter.fromChrome(event))).toEqual([null, null]);
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "foreign" }, sessionId: "page" }))).toBeNull();
    expect(filter.fromChrome(info("Target.targetCreated", "mine"))).not.toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "new-session", targetInfo: { targetId: "unclaimed", type: "page" }, waitingForDebugger: true } }))).toBeNull();
    expect(sent).toMatchObject([{ method: "Runtime.runIfWaitingForDebugger", sessionId: "new-session" }, { method: "Target.detachFromTarget" }]);
    // A Space-created tab is rediscovered once the store confirms this pane owns it.
    expect(filter.setOwnPages(["mine", "unclaimed"])).toBe(true);
  });

  it("scopes nested CDP targets to their owning page and drops hidden session events before exposing contexts", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:mine", marks });
    filter.setOwnPages(["mine"]);
    filter.setForeignPages(["foreign"]);
    const attached = (sessionId: string, targetId: string, parent?: string, type = "page") => JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId, targetInfo: { targetId, type } }, ...(parent ? { sessionId: parent } : {}) });
    filter.fromChrome(attached("s-mine", "mine"));
    expect(filter.fromChrome(attached("s-foreign", "foreign", "s-mine"))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Runtime.executionContextCreated", sessionId: "s-foreign", params: { context: { id: 2, name: "__playwright_utility_world__", auxData: { isDefault: false } } } }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-worker", targetInfo: { targetId: "worker", type: "worker" }, waitingForDebugger: true }, sessionId: "s-foreign" }))).toBeNull();
    expect(sent).toContainEqual(expect.objectContaining({ method: "Runtime.runIfWaitingForDebugger", sessionId: "s-worker" }));
    expect(filter.fromChrome(attached("s-frame", "frame", "s-mine", "iframe"))).not.toBeNull();
    sent.length = 0;
    expect(filter.fromClient(JSON.stringify({ id: 1, method: "Runtime.callFunctionOn", params: { objectId: "main-frame-object" }, sessionId: "s-frame" })).forward).toBe(true);
    expect(sent).toMatchObject([{ method: "Page.getFrameTree", sessionId: "s-mine" }]);
    filter.fromChrome(JSON.stringify({ id: sent[0]!.id, result: { frameTree: { frame: { loaderId: "top-loader" } } } }));
    expect(marks.dirtiedBy("pane:mine", "mine", "top-loader")).toBe("Runtime.callFunctionOn");
    expect(marks.dirtiedBy("pane:mine", "new-tab", "new-loader")).toBeNull();
  });

  it.each(["detach", "foreign", "destroy"])("latches only its own tab on a late document lookup after %s, never every future tab", (change) => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:mine", marks });
    filter.setOwnPages(["mine"]);
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-mine", targetInfo: { targetId: "mine", type: "page" } } }));
    filter.fromClient(JSON.stringify({ id: 1, method: "Runtime.callFunctionOn", params: { objectId: "untrusted" }, sessionId: "s-mine" }));
    if (change === "detach") filter.fromChrome(JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "s-mine" } }));
    else if (change === "foreign") filter.setForeignPages(["mine"]);
    else filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "mine" } }));
    filter.fromChrome(JSON.stringify({ id: sent[0]!.id, error: { code: -32001, message: "Session with given id not found" } }));
    expect(marks.dirtiedBy("pane:mine", "fresh-tab", "fresh-loader")).toBeNull();
    // The command may have run before the change: its own tab stays dirty (a detached tab is still open).
    expect(marks.dirtiedBy("pane:mine", "mine", "fresh-loader")).toBe(change === "destroy" ? "UNKNOWN" : "Runtime.callFunctionOn");
  });

  it("keeps a tab's marks when it navigates away, detaches or crashes, and collapses them into one tab mark only when Chrome closes the tab", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:mine", marks });
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-a", targetInfo: { targetId: "tab-a", type: "page" } } }));
    const dirty = (id: number, method: string, loaderId: string) => {
      filter.fromClient(JSON.stringify({ id, method, params: method === "Runtime.evaluate" ? { expression: "1" } : { objectId: "opaque" }, sessionId: "s-a" }));
      filter.fromChrome(JSON.stringify({ id: sent.at(-1)!.id, result: { frameTree: { frame: { loaderId } } } }));
    };
    dirty(1, "Runtime.evaluate", "loader-1");
    for (let n = 2; n <= 7; n++) dirty(n, "Runtime.callFunctionOn", `loader-${n}`);
    // Back can restore loader-1 from the bfcache under 6 newer documents (probe 1/12): it stays dirty, and nothing latched.
    expect(marks.dirtiedBy("pane:mine", "tab-a", "loader-1")).toBe("Runtime.evaluate");
    expect(marks.isDirty("pane:mine", "tab-a", "never-seen")).toBe(false);
    // Navigation, a detached session or a crashed renderer leaves the tab, and its bfcache, open.
    filter.fromChrome(JSON.stringify({ method: "Page.frameNavigated", params: { frame: { id: "tab-a", loaderId: "loader-8" } }, sessionId: "s-a" }));
    filter.fromChrome(JSON.stringify({ method: "Runtime.executionContextsCleared", params: {}, sessionId: "s-a" }));
    filter.fromChrome(JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "s-a" } }));
    filter.fromChrome(JSON.stringify({ method: "Target.targetCrashed", params: { targetId: "tab-a", status: "crashed", errorCode: 1 } }));
    expect(marks.isDirty("pane:mine", "tab-a", "loader-1")).toBe(true);
    // Target ids are never reused: a closed tab's documents collapse into one tab mark in every pane (its popups' fills read it).
    marks.mark("pane:other", "tab-a", "loader-x", "Runtime.evaluate");
    filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "tab-a" } }));
    expect(marks.touchedBy("pane:mine", "tab-a")).toBe("Runtime.evaluate");
    expect(marks.touchedBy("pane:other", "tab-a")).toBe("Runtime.evaluate");
    expect(marks.touchedBy("pane:third", "tab-a")).toBeNull();
  });

  it("keeps a tab dirty while its document lookup is out, and latches it when the connection closes first", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Record<string, unknown>[] = [];
    const onDirty = vi.fn();
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:mine", marks, onDirty });
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-a", targetInfo: { targetId: "tab-a", type: "page" } } }));
    filter.fromClient(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "1" }, sessionId: "s-a" }));
    // The command may have run already (a busy page delays the answer): a fill asking now reloads, whatever document it sees.
    expect(marks.isDirty("pane:mine", "tab-a", "loader-1")).toBe(true);
    // The client cannot use the lookup's id, so Chrome's answer to its own getFrameTree cannot settle the lookup (review 1/12).
    expect(filter.fromClient(JSON.stringify({ id: sent.at(-1)!.id, method: "Page.getFrameTree", sessionId: "s-a" }))).toMatchObject({ forward: false });
    expect(filter.fromClient(JSON.stringify({ id: Number(sent.at(-1)!.id) + 1, sessionId: "s-a" }))).toMatchObject({ forward: false });
    filter.fromChrome(JSON.stringify({ id: sent.at(-1)!.id, result: { frameTree: { frame: { loaderId: "loader-1" } } } }));
    expect(marks.isDirty("pane:mine", "tab-a", "loader-2")).toBe(false);
    filter.fromClient(JSON.stringify({ id: 2, method: "Runtime.evaluate", params: { expression: "2" }, sessionId: "s-a" }));
    filter.close();
    expect(marks.dirtiedBy("pane:mine", "tab-a", "loader-2")).toBe("Runtime.evaluate");
    expect(marks.isDirty("pane:mine", "tab-b", "loader-1")).toBe(false);
    expect(onDirty.mock.calls.map(([source]) => source.scope)).toEqual(["DOCUMENT", "TARGET"]);
  });

  it("latches only the tab whose new document no longer fits the pane's 5,000, and a closed tab frees its room", () => {
    const marks = createCliBrowserDocumentMarks();
    for (let n = 0; n < 5_000; n++) marks.mark("pane:mine", `tab-${n % 2}`, `loader-${n}`, "Runtime.evaluate");
    expect(marks.mark("pane:mine", "tab-1", "loader-4999", "DOM.focus")).toBeNull();
    expect(marks.mark("pane:mine", "tab-1", "loader-new", "DOM.setAttributeValue")).toBe("TARGET");
    expect(marks.dirtiedBy("pane:mine", "tab-1", "never-seen")).toBe("DOM.setAttributeValue");
    expect(marks.isDirty("pane:mine", "tab-2", "fresh")).toBe(false);
    expect(marks.latchedBy("pane:mine")).toBeNull();
    marks.forgetTarget("tab-0");
    expect(marks.mark("pane:mine", "tab-2", "fresh", "Runtime.evaluate")).toBe("DOCUMENT");
  });

  it("collapses a destroyed target into one tab mark across panes, even a hidden one, and keeps sibling marks and pane latches", () => {
    const marks = createCliBrowserDocumentMarks();
    const filter = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "observer", marks });
    filter.setForeignPages(["closed"]);
    for (const pane of ["first", "second", "latched"]) {
      marks.mark(pane, "closed", "old", "Runtime.evaluate");
      marks.mark(pane, "sibling", "old", "DOM.setAttributeValue");
    }
    marks.latch("latched", "Page.addScriptToEvaluateOnNewDocument");
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "closed" } }))).toBeNull();
    for (const pane of ["first", "second"]) {
      // Review 1/12: one tab mark stays, for the openerFrameId of its popups.
      expect(marks.dirtiedBy(pane, "closed", "new")).toBe("Runtime.evaluate");
      expect(marks.dirtiedBy(pane, "sibling", "old")).toBe("DOM.setAttributeValue");
    }
    expect(marks.isDirty("latched", "closed", "old")).toBe(true);
    expect(marks.latchedBy("latched")).toBe("Page.addScriptToEvaluateOnNewDocument");
  });

  it.each(["init", "non-web"])("preserves the %s pane latch after its target is destroyed", (cause) => {
    const marks = createCliBrowserDocumentMarks();
    const filter = createCliBrowserCdpTargetFilter(() => undefined, { paneId: "pane", marks });
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "session", targetInfo: { targetId: "tab", type: "page" } } }));
    const method = cause === "init" ? "Page.addScriptToEvaluateOnNewDocument" : "Page.navigate";
    filter.fromClient(JSON.stringify({ id: 1, method, params: cause === "non-web" ? { url: "javascript:void 0" } : {}, sessionId: "session" }));
    filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "tab" } }));
    expect(marks.isDirty("pane", "another-tab", "new-loader")).toBe(true);
    expect(marks.dirtiedBy("pane", "another-tab", "new-loader")).toBe(method);
  });

  it("reports only caller metadata when its own page becomes dirty or latches, once per mark", () => {
    const marks = createCliBrowserDocumentMarks();
    const sent: Record<string, unknown>[] = [];
    const onDirty = vi.fn();
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message), { paneId: "pane:mine", marks, onDirty });
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-mine", targetInfo: { targetId: "mine", type: "page" } } }));
    for (let id = 1; id <= 2; id++) {
      filter.fromClient(JSON.stringify({ id, method: "Runtime.callFunctionOn", params: { objectId: "opaque", functionDeclaration: "private page code" }, sessionId: "s-mine" }));
      filter.fromChrome(JSON.stringify({ id: sent.at(-1)!.id, result: { frameTree: { frame: { loaderId: "loader" } } } }));
    }
    filter.fromClient(JSON.stringify({ id: 3, method: "Page.addScriptToEvaluateOnNewDocument", params: { source: "private init code" }, sessionId: "s-mine" }));
    expect(onDirty.mock.calls).toEqual([
      [{ method: "Runtime.callFunctionOn", sessionId: "s-mine", targetId: "mine", loaderId: "loader", scope: "DOCUMENT" }],
      [{ method: "Page.addScriptToEvaluateOnNewDocument", sessionId: "s-mine", targetId: "mine", loaderId: null, scope: "PANE",
        sessionType: "page", parentType: null, explicit: false }]
    ]);
  });

  it("lets an open T3 Code pane drive its room's pane browser under its T3 principal", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, room, jobPane, session } = await fixture(chrome.port);
    try {
      const t3Pane = store.createPane({ roomId: room.id, title: "T3 Code", mode: "T3CODE" });
      const t3Token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: t3Pane.id, cliSessionId: `t3code:${t3Pane.id}` })!;
      const status = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(jobPane.id)}`, headers: { [cliBrowserBridgeTokenHeader]: t3Token } });
      expect(status.json()).toMatchObject({ ready: true, paneId: jobPane.id, sessionId: session.sessionId });
      const client = await attach(app, jobPane.id, t3Token);
      client.socket.send(JSON.stringify({ id: 3, method: "Browser.getVersion" }));
      expect(JSON.parse(await waitFor(() => client.messages[0], "the echoed CDP reply"))).toEqual({ id: 3, result: { echo: "Browser.getVersion" } });
      client.socket.close(1000, "done");
      expect(await client.closed).toBe(1000);
      store.updatePane(t3Pane.id, { isClosed: true });
      expect(await (await attach(app, jobPane.id, t3Token)).closed).toBe(cliBrowserCdpCloseCodes.TOKEN_INVALID);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("hides the pages of other panes that share the Chrome and never leaves them paused", () => {
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message));
    filter.setForeignPages(["other-page"]);
    const page = (targetId: string) => ({ targetId, type: "page", url: "https://jobs.example/" });
    // Target.getTargets: only this pane's (and unowned) pages come back.
    expect(filter.fromClient(JSON.stringify({ id: 5, method: "Target.getTargets", params: {} }))).toEqual({ forward: true });
    const listed = JSON.parse(filter.fromChrome(JSON.stringify({ id: 5, result: { targetInfos: [page("mine"), page("other-page"), { targetId: "sw", type: "service_worker" }] } }))!);
    expect(listed.result.targetInfos.map((info: { targetId: string }) => info.targetId)).toEqual(["mine", "sw"]);
    // Commands aimed at another pane's page are answered locally.
    const refused = filter.fromClient(JSON.stringify({ id: 6, method: "Target.attachToTarget", params: { targetId: "other-page", flatten: true } }));
    expect(refused.forward).toBe(false);
    expect(JSON.parse((refused as { reply: string }).reply)).toMatchObject({ id: 6, error: { code: -32000 } });
    expect(filter.fromClient(JSON.stringify({ id: 7, method: "Target.activateTarget", params: { targetId: "mine" } }))).toEqual({ forward: true });
    // An auto-attach to another pane's page is hidden, resumed and detached by the proxy.
    expect(filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-other", targetInfo: page("other-page"), waitingForDebugger: true } }))).toBeNull();
    expect(sent).toEqual([
      { id: cliBrowserCdpProxyIdBase + 1, method: "Runtime.runIfWaitingForDebugger", params: {}, sessionId: "s-other" },
      { id: cliBrowserCdpProxyIdBase + 2, method: "Target.detachFromTarget", params: { sessionId: "s-other" } }
    ]);
    expect(filter.fromChrome(JSON.stringify({ id: cliBrowserCdpProxyIdBase + 1, result: {} }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "s-other" } }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetCreated", params: { targetInfo: page("other-page") } }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "other-page" } }))).toBeNull();
    // This pane's pages, child-session events and ordinary replies pass through untouched.
    const own = JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-mine", targetInfo: page("mine"), waitingForDebugger: true } });
    expect(filter.fromChrome(own)).toBe(own);
    const child = JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-frame", targetInfo: { targetId: "own-frame", type: "iframe" } }, sessionId: "s-mine" });
    expect(filter.fromChrome(child)).toBe(child);
    const ordinary = JSON.stringify({ id: 9, result: { data: "x" } });
    expect(filter.fromChrome(ordinary)).toBe(ordinary);
  });

  it("hides tabs no live pane owns that were open before the client came, so a stuck one cannot hang Playwright (Clara/Nik 2026-10-21)", () => {
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message));
    const page = (targetId: string) => ({ targetId, type: "page", url: "https://programs.example/registration" });
    // A pane whose page list is unknown keeps today's behaviour: unowned tabs pass.
    expect(filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-0", targetInfo: page("legacy"), waitingForDebugger: false } }))).not.toBeNull();
    filter.setOwnPages(["mine"]);
    // Chrome a3140720 held the pane's NVIDIA form and tabs of panes long gone; one blocked on a dialog never answers Page.enable.
    expect(filter.fromClient(JSON.stringify({ id: 5, method: "Target.getTargets", params: {} }))).toEqual({ forward: true });
    const listed = JSON.parse(filter.fromChrome(JSON.stringify({ id: 5, result: { targetInfos: [page("mine"), page("orphan"), { targetId: "sw", type: "service_worker" }] } }))!);
    expect(listed.result.targetInfos.map((info: { targetId: string }) => info.targetId)).toEqual(["mine", "sw"]);
    // Auto-attach to an orphan already open: hidden and detached, never left paused, its later events dropped.
    expect(filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-orphan", targetInfo: page("orphan"), waitingForDebugger: false } }))).toBeNull();
    expect(sent).toEqual([{ id: cliBrowserCdpProxyIdBase + 1, method: "Target.detachFromTarget", params: { sessionId: "s-orphan" } }]);
    expect(filter.fromChrome(JSON.stringify({ method: "Target.detachedFromTarget", params: { sessionId: "s-orphan" } }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetInfoChanged", params: { targetInfo: page("orphan") } }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetDestroyed", params: { targetId: "orphan" } }))).toBeNull();
    const refused = filter.fromClient(JSON.stringify({ id: 6, method: "Target.attachToTarget", params: { targetId: "orphan", flatten: true } }));
    expect(refused.forward).toBe(false);
    // The pane's own tab and a tab opened while connected (a popup, a new page: Chrome holds it for the debugger) still pass.
    const own = JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-mine", targetInfo: page("mine"), waitingForDebugger: false } });
    expect(filter.fromChrome(own)).toBe(own);
    const popup = JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-popup", targetInfo: { ...page("popup"), openerId: "mine" }, waitingForDebugger: true } });
    expect(filter.fromChrome(popup)).toBe(popup);
    expect(filter.fromClient(JSON.stringify({ id: 7, method: "Target.getTargets", params: {} }))).toEqual({ forward: true });
    const later = JSON.parse(filter.fromChrome(JSON.stringify({ id: 7, result: { targetInfos: [page("mine"), page("popup"), page("orphan")] } }))!);
    expect(later.result.targetInfos.map((info: { targetId: string }) => info.targetId)).toEqual(["mine", "popup"]);
    expect(sent).toHaveLength(1);
  });

  it("reads the pane's own tabs from the store before Chrome answers, and hides the rest of the shared Chrome", async () => {
    const page = (targetId: string) => ({ targetId, type: "page", url: "https://example.com/", attached: false, browserContextId: "ctx" });
    const chrome = await fakeChrome((message) => message.method === "Target.getTargets"
      ? { targetInfos: [page("mine"), page("orphan-with-dialog")] } : { echo: message.method });
    const { app, store, token, jobPane, session } = await fixture(chrome.port);
    try {
      store.updatePaneBrowserSession(session.sessionId, { pages: [{ pageId: "mine", kind: "PAGE", url: "https://example.com/", title: "Registration", isActive: true, openerPageId: null, canGoBack: false, canGoForward: false }] });
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Target.getTargets", params: {} }));
      const reply = await waitFor(() => client.messages.find((text) => JSON.parse(text).id === 1), "the target list");
      expect(JSON.parse(reply).result.targetInfos.map((info: { targetId: string }) => info.targetId)).toEqual(["mine"]);
      client.socket.close(1000, "done");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("masks password values in Playwright's utility world before the client can use it, and leaves the page's own world alone", () => {
    const sent: Record<string, unknown>[] = [];
    const filter = createCliBrowserCdpTargetFilter((message) => sent.push(message));
    filter.fromChrome(JSON.stringify({ method: "Target.attachedToTarget", params: { sessionId: "s-mine", targetInfo: { targetId: "mine", type: "page" } } }));
    const created = (name: string, id: number) => JSON.stringify({ method: "Runtime.executionContextCreated",
      params: { context: { id, origin: "https://login.example", name, uniqueId: `u-${id}`, auxData: { frameId: "frame-1", isDefault: name === "" } } }, sessionId: "s-mine" });
    const utility = created("__playwright_utility_world_page@1", 7);
    expect(filter.fromChrome(utility)).toBe(utility);
    expect(sent).toEqual([{ id: cliBrowserCdpProxyIdBase + 1, method: "Runtime.evaluate",
      params: { expression: cliBrowserPasswordRedaction, contextId: 7, returnByValue: true, silent: true }, sessionId: "s-mine" }]);
    // Older Playwright names the world without a page id; the page's main world and other worlds get nothing.
    expect(filter.fromChrome(created("__playwright_utility_world__", 8))).not.toBeNull();
    for (const name of ["", "extension-world"]) expect(filter.fromChrome(created(name, 9))).not.toBeNull();
    expect(sent.map((message) => (message.params as { contextId: number }).contextId)).toEqual([7, 8]);
    // The proxy's own reply never reaches the client.
    expect(filter.fromChrome(JSON.stringify({ id: cliBrowserCdpProxyIdBase + 1, result: { result: { type: "undefined" } } }))).toBeNull();

    // In a world like Chrome's: password fields read as a mask, other fields and writes are untouched, and a second run is a no-op.
    const world = createContext({});
    runInContext(`globalThis.HTMLInputElement = class { constructor(type, value) { this.type = type; this.raw = value; }
      get value() { return this.raw; } set value(next) { this.raw = next; } }`, world);
    runInContext(cliBrowserPasswordRedaction, world);
    runInContext(cliBrowserPasswordRedaction, world);
    expect(runInContext(`const secret = new HTMLInputElement("password", "synthetic-value"), empty = new HTMLInputElement("password", ""),
      text = new HTMLInputElement("text", "hello"); secret.value = "next-synthetic";
      JSON.stringify([secret.value, secret.raw, empty.value, text.value])`, world))
      .toBe(JSON.stringify(["\u2022".repeat(8), "next-synthetic", "", "hello"]));
  });

  it("hides every tab another pane's Vault fence covers, whichever Chrome the store lists it in", async () => {
    const chrome = await fakeChrome();
    const { app, store, room, token, jobPane, session } = await fixture(chrome.port);
    try {
      // The filled pane runs on another Chrome profile and the store does not list the tab (a handoff page, a stale list).
      const filled = store.createPane({ roomId: room.id, title: "Freelance", mode: "BROWSER" });
      store.createPaneBrowserSession({ paneId: filled.id, roomId: room.id, agentNumber: 2, profileId: "profile:filled", profilePath: `${session.profilePath}-filled`, viewport: "desktop" });
      registerVaultFenceHooks(store, { fenceHandoff: async () => undefined, fencedTargets: async (paneId) => paneId === filled.id ? ["fenced-tab"] : [] });
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Target.attachToTarget", params: { targetId: "fenced-tab", flatten: true } }));
      client.socket.send(JSON.stringify({ id: 2, method: "Browser.getVersion" }));
      await waitFor(() => (client.messages.length >= 2 ? true : undefined), "both replies");
      expect(JSON.parse(client.messages.find((text) => JSON.parse(text).id === 1)!)).toMatchObject({ id: 1, error: { code: -32000 } });
      expect(chrome.received).toEqual([JSON.stringify({ id: 2, method: "Browser.getVersion" })]);
      client.socket.close(1000, "done");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("refuses commands for another pane's page of the same Chrome before they reach the browser", async () => {
    const chrome = await fakeChrome();
    const { app, store, room, token, jobPane, session } = await fixture(chrome.port);
    try {
      const otherPane = store.createPane({ roomId: room.id, title: "Browser 2", mode: "BROWSER" });
      const other = store.createPaneBrowserSession({ paneId: otherPane.id, roomId: room.id, agentNumber: 2, profileId: "profile:test", profilePath: session.profilePath, viewport: "desktop" });
      store.updatePaneBrowserSession(other.sessionId, { pages: [{ pageId: "other-page", kind: "PAGE", url: "https://jobs.example/", title: "Other", isActive: true, openerPageId: null, canGoBack: false, canGoForward: false }] });
      // A pane whose own Chrome is another one may keep a tab in this Chrome's account.
      const andy = store.createPane({ roomId: room.id, title: "Andy", mode: "MARKETING_COPILOT" });
      const andySession = store.createPaneBrowserSession({ paneId: andy.id, roomId: room.id, agentNumber: 3, profileId: "profile:andy", profilePath: `${session.profilePath}-andy`, viewport: "desktop" });
      store.updatePaneBrowserSession(andySession.sessionId, { pages: [{ pageId: "andy-account-tab", kind: "PAGE", url: "https://mail.example/", title: "Mail", isActive: true, openerPageId: null, canGoBack: false, canGoForward: false, account: { profileId: "google_account:test", label: null } }] });
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Target.attachToTarget", params: { targetId: "other-page", flatten: true } }));
      client.socket.send(JSON.stringify({ id: 3, method: "Target.attachToTarget", params: { targetId: "andy-account-tab", flatten: true } }));
      client.socket.send(JSON.stringify({ id: 2, method: "Browser.getVersion" }));
      await waitFor(() => (client.messages.length >= 3 ? true : undefined), "every reply");
      expect(JSON.parse(client.messages.find((text) => JSON.parse(text).id === 1)!)).toMatchObject({ id: 1, error: { code: -32000 } });
      expect(JSON.parse(client.messages.find((text) => JSON.parse(text).id === 3)!)).toMatchObject({ id: 3, error: { code: -32000 } });
      expect(chrome.received).toEqual([JSON.stringify({ id: 2, method: "Browser.getVersion" })]);
      client.socket.close(1000, "done");
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("follows the active tab into another Google account's Chrome and reconnects when it moves back", async () => {
    const home = await fakeChrome();
    const main = await fakeChrome();
    const { app, store, config, token, jobPane, session } = await fixture(home.port);
    try {
      // The pane's tab of the main account lives in that account's Chrome (browser-sessions.ts switchPageAccount).
      const identity = { googleAccount: { ownerUserId: "user:operator", accountId: "google_account:main" } };
      const mainProfile = googleBrowserProfilePathFor(config.browserSessionsProfileRoot, identity.googleAccount.ownerUserId, identity.googleAccount.accountId);
      await mkdir(mainProfile, { recursive: true });
      await writeFile(join(mainProfile, "DevToolsActivePort"), `${main.port}\n/devtools/browser/test\n`, "utf8");
      const tabsFile = browserAccountTabsFile(config.browserSessionsProfileRoot, jobPane.id);
      await mkdir(join(tabsFile, ".."), { recursive: true });
      await writeFile(tabsFile, JSON.stringify({ version: 1, accounts: { "google_account:main": identity } }), "utf8");
      const tab = (pageId: string, isActive: boolean, account: { profileId: string; label: string } | null) =>
        ({ pageId, kind: "PAGE" as const, url: "https://x.com/compose/post", title: pageId, isActive, openerPageId: null, canGoBack: false, canGoForward: false, account });
      store.updatePaneBrowserSession(session.sessionId, {
        pages: [tab("linkedin", false, null), tab("x-main", true, { profileId: "google_account:main", label: "space_mailbox_2@gmail.com" })],
        activePageId: "x-main"
      });

      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Browser.getVersion" }));
      await waitFor(() => client.messages[0], "the main account Chrome's reply");
      expect(main.received).toEqual([JSON.stringify({ id: 1, method: "Browser.getVersion" })]);
      expect(home.received).toEqual([]);

      // The operator or agent brings the pane's own tab back to the front: the client is closed and reconnects at home.
      store.updatePaneBrowserSession(session.sessionId, { pages: [tab("linkedin", true, null), tab("x-main", false, { profileId: "google_account:main", label: "space_mailbox_2@gmail.com" })], activePageId: "linkedin" });
      expect(await client.closed).toBe(cliBrowserCdpCloseCodes.ACTIVE_TAB_MOVED);
      const again = await attach(app, jobPane.id, token);
      again.socket.send(JSON.stringify({ id: 2, method: "Browser.getVersion" }));
      await waitFor(() => again.messages[0], "the pane's own Chrome's reply");
      expect(home.received).toEqual([JSON.stringify({ id: 2, method: "Browser.getVersion" })]);
      again.socket.close(1000, "done");
    } finally {
      await app.close();
      await home.close();
      await main.close();
    }
  });

  it("disconnects an old Chrome when the same profile publishes a new endpoint, then resolves the replacement", async () => {
    const old = await fakeChrome(() => ({ targetInfos: [{ type: "page", targetId: "blank", url: "about:blank" }] }));
    const replacement = await fakeChrome(() => ({ targetInfos: [{ type: "page", targetId: "restored", url: "https://jobs.example/" }] }));
    const { app, token, jobPane, session } = await fixture(old.port);
    try {
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Target.getTargets" }));
      expect(JSON.parse(await waitFor(() => client.messages[0], "old targets")).result.targetInfos[0].targetId).toBe("blank");
      // The old socket remains healthy: only the profile's endpoint changes during restoration.
      await writeFile(join(session.profilePath, "DevToolsActivePort"), `${replacement.port}\n/devtools/browser/test\n`);
      await waitFor(() => client.socket.readyState === 3 ? true : undefined, "old Chrome disconnect");
      expect(await client.closed).toBe(cliBrowserCdpCloseCodes.BROWSER_CHANGED);
      const again = await attach(app, jobPane.id, token);
      again.socket.send(JSON.stringify({ id: 2, method: "Target.getTargets" }));
      expect(JSON.parse(await waitFor(() => again.messages[0], "replacement targets")).result.targetInfos[0].targetId).toBe("restored");
      expect(old.received).toHaveLength(1);
      again.socket.close();
    } finally {
      await app.close();
      await old.close();
      await replacement.close();
    }
  });

  it("reconnects discovery when a restored target hidden during attachment becomes owned by the pane", async () => {
    const chrome = await fakeChrome(() => ({ targetInfos: [{ type: "page", targetId: "restored", url: "https://jobs.example/" }] }));
    const { app, store, token, jobPane, session } = await fixture(chrome.port);
    const page = (pageId: string) => ({ pageId, kind: "PAGE" as const, url: "https://jobs.example/", title: "Form", isActive: true,
      openerPageId: null, canGoBack: false, canGoForward: false });
    try {
      store.updatePaneBrowserSession(session.sessionId, { pages: [page("before-restart")], activePageId: "before-restart" });
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Target.getTargets" }));
      expect(JSON.parse(await waitFor(() => client.messages[0], "initial hidden targets")).result.targetInfos).toEqual([]);
      // Same session and Chrome endpoint; the host has now published its restored page inventory.
      store.updatePaneBrowserSession(session.sessionId, { pages: [page("restored")], activePageId: "restored" });
      await waitFor(() => client.socket.readyState === 3 ? true : undefined, "discovery reconnect");
      expect(await client.closed).toBe(cliBrowserCdpCloseCodes.BROWSER_CHANGED);
      const again = await attach(app, jobPane.id, token);
      again.socket.send(JSON.stringify({ id: 2, method: "Target.getTargets" }));
      expect(JSON.parse(await waitFor(() => again.messages[0], "restored targets")).result.targetInfos[0].targetId).toBe("restored");
      again.socket.close();
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it.each(["replaced", "closed", "endpoint missing"])("drops a stale attachment when the session is %s", async (change) => {
    const chrome = await fakeChrome();
    const { app, store, room, token, jobPane, session } = await fixture(chrome.port);
    try {
      const client = await attach(app, jobPane.id, token);
      client.socket.send(JSON.stringify({ id: 1, method: "Browser.getVersion" }));
      await waitFor(() => client.messages[0], "initial attachment");
      if (change === "endpoint missing") await rm(join(session.profilePath, "DevToolsActivePort"));
      else {
        store.updatePaneBrowserSession(session.sessionId, { isActive: false, status: "CLOSED" });
        if (change === "replaced") store.createPaneBrowserSession({ paneId: jobPane.id, roomId: room.id, agentNumber: 1,
          profileId: session.profileId, profilePath: session.profilePath, viewport: "desktop" });
      }
      await waitFor(() => client.socket.readyState === 3 ? true : undefined, "stale attachment disconnect");
      expect(await client.closed).toBe(change === "closed" ? cliBrowserCdpCloseCodes.BROWSER_NOT_RUNNING : cliBrowserCdpCloseCodes.BROWSER_CHANGED);
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  it("locks the browser to the agent whose handoff waits: others are dropped and refused until it ends (operator nous_msg:4b36b80e)", async () => {
    const chrome = await fakeChrome();
    const { app, store, config, room, token, jobPane } = await fixture(chrome.port);
    try {
      // 6/11: Dino/Max navigated the browser of Dino/Kate's PayPal code handoff and the code was lost. Max is another CLI pane in the room.
      const maxPane = store.createPane({ roomId: room.id, title: "Max", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
      const otherSession = store.createPaneCliSession({
        paneId: maxPane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL"
      });
      const otherToken = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: maxPane.id, cliSessionId: otherSession.sessionId })!;
      const command = (as: string, type: string, extra: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/api/cli/browser/commands",
        headers: { [cliBrowserBridgeTokenHeader]: as, "content-type": "application/json" }, payload: { targetPaneId: jobPane.id, command: { type, ...extra } } });
      const status = async (as: string) => (await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(jobPane.id)}`,
        headers: { [cliBrowserBridgeTokenHeader]: as } })).json();
      const requester = await attach(app, jobPane.id, token);
      const other = await attach(app, jobPane.id, otherToken);
      await waitFor(() => (requester.socket.readyState === requester.socket.OPEN && other.socket.readyState === other.socket.OPEN) || undefined, "both attached");

      expect((await command(token, "REQUEST_HANDOFF", { kind: "CAPTCHA", reason: "Human check before Sign up", purpose: "create the synthetic account" })).statusCode).toBe(200);
      expect(await other.closed).toBe(cliBrowserCdpCloseCodes.BROWSER_HANDOFF_PENDING);
      expect(requester.socket.readyState).toBe(requester.socket.OPEN);
      expect(await (await attach(app, jobPane.id, otherToken)).closed).toBe(cliBrowserCdpCloseCodes.BROWSER_HANDOFF_PENDING);
      expect(await status(otherToken)).toMatchObject({ ready: false, reason: "BROWSER_HANDOFF_PENDING" });
      expect(await status(token)).toMatchObject({ ready: true });
      // The others may read, never change the operator's tab; the requester keeps its handoff tools.
      expect((await command(otherToken, "CREATE_PAGE", { url: "https://example.com/" })).statusCode).toBe(409);
      expect((await command(otherToken, "CLOSE_PAGE", { pageId: "page:paypal" })).statusCode).toBe(409);
      expect((await command(otherToken, "HANDOFF_STATUS")).statusCode).toBe(200);
      const action = await app.inject({ method: "POST", url: "/api/cli/browser/actions", headers: { [cliBrowserBridgeTokenHeader]: otherToken, "content-type": "application/json" },
        payload: { actions: [{ toolId: "browser:navigate", targetPaneId: jobPane.id, action: { type: "navigate", url: "https://example.com/" } }] } });
      expect(action.json().results[0]).toMatchObject({ status: "FAILED", statusReason: expect.stringContaining("handoff") });
      expect((await command(otherToken, "CANCEL_HANDOFF")).json()).toMatchObject({ cancelled: false });

      expect((await command(token, "CANCEL_HANDOFF")).json()).toMatchObject({ cancelled: true });
      expect(await status(otherToken)).toMatchObject({ ready: true });
      requester.socket.close();
    } finally {
      await app.close();
      await chrome.close();
    }
  });

  // Operator nous_msg:243370cb (7/11 20:27 WIB): "Solve the check on hub.upcloud.com" reached the operator for an e-mailed code.
  const handoffOnPage = async (page: { host: string; url?: string; text: string; widget: boolean; kinds?: string[] },
    ask: { kind: string; reason: string; triedStored?: boolean; mailboxRead?: boolean; currentUrl?: string; ran?: string; asks?: PageAsk } = { kind: "CAPTCHA", reason: "hub.upcloud.com: solve the check to continue" }) => {
    const chrome = await fakeChrome((message) => ({ "Target.attachToTarget": { sessionId: "s1" }, "Page.getFrameTree": { frameTree: { frame: { id: "f1" } } },
      "Page.createIsolatedWorld": { executionContextId: 1 }, "Runtime.evaluate": { result: { value: page } } } as Record<string, unknown>)[message.method] ?? {});
    const { app, store, room, token, jobPane, session } = await fixture(chrome.port, { browserPageClassify: (async () => ask.asks ? { kind: ask.asks, confidence: 0.95 } : null) as unknown as TextClassify });
    try {
      store.updatePaneBrowserSession(session.sessionId, { currentUrl: ask.currentUrl ?? `https://${page.host}/verify`, activePageId: "p1", pages: [{ pageId: "p1", kind: "PAGE", url: `https://${page.host}/verify`,
        title: "UpCloud", isActive: true, openerPageId: null, canGoBack: false, canGoForward: false }] });
      if (ask.ran) store.recordAuditEvent({ actorUserId: null, traceId: "req:solver-first", action: "browser.challenge.attempt", targetType: "pane", targetId: jobPane.id,
        metadata: { solver: ask.ran, status: "UNSUPPORTED_CHALLENGE", pageId: "p1", url: `https://${page.host}/verify` } });
      const reply = await app.inject({ method: "POST", url: "/api/cli/browser/commands", headers: { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" },
        payload: { targetPaneId: jobPane.id, command: { type: "REQUEST_HANDOFF", kind: ask.kind, reason: ask.reason, purpose: "create the synthetic account", ...(ask.triedStored ? { triedStored: true } : {}), ...(ask.mailboxRead ? { mailboxRead: true } : {}) } } });
      return { reply: reply.json(), handoffs: await store.listBrowserHandoffRequests(room.id),
        raised: (await store.listEvents(room.id)).filter((event) => event.type === "BROWSER_HANDOFF_REQUESTED") };
    } finally {
      await app.close();
      await chrome.close();
    }
  };

  // nous_msg:2b5890bf (5/12 20:24 WIB): Leo's SaaSHub hCaptcha handoff reached the operator with only a Cloudflare run on that tab.
  it("answers a CAPTCHA handoff with the page's own solver to run first and raises nothing (SaaSHub hCaptcha)", async () => {
    const { reply, handoffs, raised } = await handoffOnPage({ host: "www.saashub.com", url: "https://www.saashub.com/register", widget: true, kinds: ["hcaptcha"],
      text: "Register\nEmail\nPassword\nRegister" }, { kind: "CAPTCHA", reason: "SaaSHub: image puzzle on the Register page, solve it and click Register.", ran: "Cloudflare" });
    expect(reply).toMatchObject({ status: "RUN_SOLVER_FIRST", tool: "space_browser_hcaptcha", message: expect.stringContaining("run space_browser_hcaptcha on this page first") });
    expect(handoffs).toEqual([]);
    expect(raised).toEqual([]);
  });

  it("sends an e-mailed code page back to the agent with the mail route: no hands item (UpCloud)", async () => {
    const page = { host: "hub.upcloud.com", widget: false,
      text: "Verify your email\nWe have sent a verification code to a•••@example.invalid. Enter the code below to continue.\nVerification code\nResend code" };
    const ask = { kind: "MFA", reason: "hub.upcloud.com: solve the check to continue", triedStored: true };
    const { reply, handoffs, raised } = await handoffOnPage(page, { ...ask, asks: "MAIL_CODE" });
    expect(reply).toMatchObject({ status: "MAIL_CODE", message: expect.stringContaining("space_mail_search from:upcloud.com") });
    expect(handoffs).toEqual([]);
    expect(raised).toEqual([]);
    // The agent read the mailbox and no code came, or nobody could say what the page asks for: the operator's.
    expect((await handoffOnPage(page, { ...ask, asks: "MAIL_CODE", mailboxRead: true })).handoffs).toHaveLength(1);
    expect((await handoffOnPage(page, ask)).handoffs).toHaveLength(1);
  });

  // 19/11 Braintrust (browser_handoff:tFFAGPQrr8bX): the tab had moved into another account's browser, the session still read google.com, and
  // the sign-in form's "Email" label under the 2-step dialog made the guard ask for a mailed code.
  it("hands an authenticator code to the operator, naming the live page's site and the app (Braintrust)", async () => {
    const { reply, handoffs } = await handoffOnPage({ host: "app.usebraintrust.com", url: "https://app.usebraintrust.com/auth/login/", widget: false,
      text: "Sign in\nEmail\nPassword\n2-step authentication\nEnter the 6-digit code generated by your authenticator app.\nUse backup code instead\nCancel\nVerify" },
    { kind: "MFA", reason: "Braintrust: one code from your phone.", triedStored: true, currentUrl: "https://www.google.com/", asks: "DEVICE_CODE" });
    expect(reply.handoff?.reason).toMatch(/^MFA: \[site:usebraintrust\.com\] The page asks for the code from your authenticator app or MFA device\. Braintrust: one code/);
    expect(reply.handoff.reason).not.toContain("google.com");
    expect(handoffs).toHaveLength(1);
  });

  // Operator 30/11 00:06: AWS asked for the code of an MFA device; the guard read "Enter the code" as a mailed code and refused the handoff.
  it("hands an AWS MFA-device code to the operator, never sends it to the mailbox", async () => {
    const { reply, handoffs } = await handoffOnPage({ host: "us-east-2.signin.aws.amazon.com", url: "https://us-east-2.signin.aws.amazon.com/oauth", widget: false,
      text: "Multi-factor authentication\nYour account is secured using multi-factor authentication (MFA). To finish signing in, enter the code from your MFA device.\nMFA code\nSubmit" },
    { kind: "MFA", reason: "AWS root sign-in: the code from the phone's authenticator.", triedStored: true, asks: "DEVICE_CODE" });
    expect(reply.status).not.toBe("MAIL_CODE");
    expect(reply.handoff?.reason).toContain("The page asks for the code from your authenticator app or MFA device. AWS root sign-in");
    expect(handoffs).toHaveLength(1);
  });

  it("hands a real Turnstile check, or one the page does not name, to the operator once a solver ran on it", async () => {
    const page = { host: "hub.upcloud.com", widget: true,
      text: "hub.upcloud.com\nVerify you are human by completing the action below.\nhub.upcloud.com needs to review the security of your connection before proceeding." };
    const ask = { kind: "CAPTCHA", reason: "hub.upcloud.com: solve the check to continue" };
    expect((await handoffOnPage({ ...page, kinds: ["turnstile"] }, ask)).reply).toMatchObject({ status: "RUN_SOLVER_FIRST", tool: "space_browser_cloudflare" });
    expect((await handoffOnPage({ ...page, kinds: [] }, ask)).reply).toMatchObject({ status: "RUN_SOLVER_FIRST", message: expect.stringContaining("the one for the check it shows") });
    expect((await handoffOnPage({ ...page, kinds: [] }, { ...ask, ran: "Slider CAPTCHA" })).handoffs).toHaveLength(1);
    const { reply, handoffs, raised } = await handoffOnPage({ ...page, kinds: ["turnstile"] }, { ...ask, ran: "Cloudflare" });
    expect(reply.handoff).toMatchObject({ status: "REQUESTED", reason: expect.stringMatching(/^CAPTCHA: /) });
    expect(handoffs).toHaveLength(1);
    expect(raised).toHaveLength(1);
  });

  it("drops and refuses automation while an operator holds browser control", async () => {
    const chrome = await fakeChrome();
    const { app, store, token, jobPane, cookie, csrfToken } = await fixture(chrome.port);
    try {
      const client = await attach(app, jobPane.id, token);
      const acquire = await app.inject({
        method: "POST",
        url: `/api/panes/${encodeURIComponent(jobPane.id)}/browser/control/acquire`,
        headers: { cookie, [csrfHeaderName]: csrfToken },
        payload: { holderType: "OPERATOR", holderId: "user:operator", reason: "CAPTCHA handoff" }
      });
      expect(acquire.statusCode).toBe(200);
      expect(await client.closed).toBe(cliBrowserCdpCloseCodes.BROWSER_CONTROL_HELD);
      expect(await (await attach(app, jobPane.id, token)).closed).toBe(cliBrowserCdpCloseCodes.BROWSER_CONTROL_HELD);
      const held = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(jobPane.id)}`, headers: { [cliBrowserBridgeTokenHeader]: token } });
      expect(held.json()).toMatchObject({ ready: false, reason: "BROWSER_CONTROL_HELD" });

      const lease = acquire.json().lease as BrowserControlLease;
      store.updateBrowserControlLease(lease.leaseId, { status: "RELEASED" });
      const released = await app.inject({ method: "GET", url: `${cliBrowserCdpStatusPath}?paneId=${encodeURIComponent(jobPane.id)}`, headers: { [cliBrowserBridgeTokenHeader]: token } });
      expect(released.json()).toMatchObject({ ready: true });
    } finally {
      await app.close();
      await chrome.close();
    }
  });
});
