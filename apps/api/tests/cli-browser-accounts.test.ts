import { mkdtemp, rm } from "node:fs/promises";
import { FREELANCE_EGRESS_ROUTES, resolveFreelanceCopilotPaneMetadata } from "@space/contracts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceConflictError } from "@space/runtime";
import { createApp } from "../src/app.js";
import { createCsrfToken, signSession } from "../src/auth.js";
import { getApiConfig } from "../src/config.js";
import type { BrowserSessionManager } from "../src/browser-sessions.js";
import { stopAllThenStart } from "../src/pane-browser-routes.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import type { CliVpnBroker, CliVpnInspectionResult } from "../src/cli-vpn.js";

describe("CLI browser bridge Google account selection", () => {
  const store = new InMemorySpaceStore();
  const admin = store.upsertUser({ id: "user:bridge-admin", email: "bridge-admin@example.test", role: "ADMIN" });
  const member = store.upsertUser({ id: "user:bridge-member", email: "bridge-member@example.test", role: "USER" });
  const stranger = store.upsertUser({ id: "user:bridge-stranger", email: "bridge-stranger@example.test", role: "ADMIN" });
  const account = store.linkGoogleAccount(admin.id, { sub: "bridge-admin", email: admin.email });
  const foreign = store.linkGoogleAccount(stranger.id, { sub: "bridge-stranger", email: stranger.email });
  const config = getApiConfig({ SPACE_BROWSER_SESSIONS_ENABLED: "true", SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "test-internal-token" });
  const session = (paneId: string, roomId: string) => ({ session: { sessionId: "browser_session:bridge", paneId, roomId, agentNumber: 1, viewport: "desktop",
    streamMode: "AUTO", resolvedStreamMode: "INTERACTIVE", controlState: "UNCONTROLLED", activePageId: null, pages: [], status: "READY",
    currentUrl: "https://www.google.com/", title: "Google", lastFrameAt: null }, frame: null, websocket: null });
  const start = vi.fn(async (input: { pane: { id: string; roomId: string } }) => session(input.pane.id, input.pane.roomId));
  const stop = vi.fn(async () => undefined);
  const adopt = vi.fn(async (): Promise<unknown> => ({ result: "NO_SIGN_IN", accountId: null }));
  const connected = { profileConfigured: true, status: "CONNECTED" as const, endpoint: "vpn.example.test:51820", dnsServers: [],
    profileFingerprint: null, relay: null, egressIpv4: "203.0.113.1", egressIpv6: null, lastHandshakeAt: null, lastVerifiedAt: null,
    lastVerificationCode: "VERIFIED" as const, updatedAt: new Date().toISOString() };
  const egress: CliVpnInspectionResult = { connection: connected, selectedRoute: "direct", directEgressIpv4: null, removedProfiles: [], disabledProfiles: [],
    profiles: { greece: connected, thailand: connected, mullvad: connected, nord: connected }, runtimes: [] };
  const inspectRuntimes = vi.fn(async () => egress);
  let app: Awaited<ReturnType<typeof createApp>>;
  let root: string;

  function fixture(owner: string | null, kind?: "AGENT_PROOF", mode: "BROWSER" | "FREELANCE_COPILOT" | "MARKETING_COPILOT" | "JOB_APPLY" = "BROWSER") {
    const room = store.createRoom({ name: "Bridge accounts", initialPaneCount: 0, ...(kind ? { kind } : {}) }, "trace", owner ?? undefined);
    const cliPane = store.createPane({ roomId: room.id, title: "Claude CLI", mode: "TERMINAL" });
    const browserPane = store.createPane({ roomId: room.id, title: "Browser", mode });
    const cli = store.createPaneCliSession({ sessionId: `cli_session:${room.id.slice(5)}`, paneId: cliPane.id, roomId: room.id, runtimeId: "cli:codex",
      providerId: "codex", agentId: "codex", modelId: null, reasoningEffort: "medium", cwd: "/opt/spaceapp/var/artifacts/cli-workspaces/test",
      status: "RUNNING", statusReason: "CLI running.", isActive: true });
    const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: cliPane.id, cliSessionId: cli.sessionId })!;
    const command = (body: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/cli/browser/commands",
      headers: { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" }, payload: { targetPaneId: browserPane.id, command: body } });
    return { room, browserPane, cli, command };
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "cli-browser-accounts-test-"));
    const manager = { startOrRestore: start, stopPane: stop, adoptPaneGoogleProfile: adopt, closeAll: async () => {},
      status: () => ({ enabled: true, statusReason: "Test", defaultUrl: "about:blank", checkedAt: new Date().toISOString() }) };
    app = await createApp({ store, browserSessionManager: manager as unknown as BrowserSessionManager,
      cliVpnBroker: { inspectRuntimes } as unknown as CliVpnBroker,
      config: { ...config, ...getApiConfig({ SPACE_BROWSER_SESSIONS_ENABLED: "true", SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "test-internal-token",
        SPACE_ARTIFACT_ROOT: `${root}/browser-evidence`, SPACE_BROWSER_SESSIONS_PROFILE_ROOT: `${root}/profiles` }) },
      auth: { sessionSecret: "test-cli-browser-accounts-secret", devLogin: false, secureCookies: false } });
  }, 30_000);
  afterAll(async () => { await app?.close(); if (root) await rm(root, { recursive: true, force: true }); }, 30_000);

  it("lists the room owner's saved Google sign-ins and reopens the pane in the chosen one", async () => {
    const { browserPane, cli, command } = fixture(admin.id);
    const listed = await command({ type: "LIST_ACCOUNTS" });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().profiles).toEqual(expect.arrayContaining([expect.objectContaining({ profileId: account.id, displayName: expect.stringMatching(/^Google account · /) })]));
    expect(JSON.stringify(listed.json())).not.toMatch(/profilePath|cookie|token/i);

    const selected = await command({ type: "SELECT_ACCOUNT", profileId: account.id });
    expect(selected.statusCode, selected.body).toBe(200);
    expect(selected.json()).toMatchObject({ selectedProfileId: account.id, session: { paneId: browserPane.id, status: "READY" } });
    const agent = { holderType: "AGENT", holderId: `cli:${cli.sessionId}` };
    expect(stop).toHaveBeenLastCalledWith(browserPane.id, expect.any(String), agent);
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ googleAccount: { ownerUserId: admin.id, accountId: account.id }, ownerAgentId: agent.holderId }), agent);
    expect((await command({ type: "LIST_ACCOUNTS" })).json().selectedProfileId).toBe(account.id);

    // Another user's account is not offered and cannot be chosen.
    expect((await command({ type: "SELECT_ACCOUNT", profileId: foreign.id })).statusCode).toBe(404);
  });

  it("lets a Freelance Copilot list and choose its accounts (operator 2026-10-18)", async () => {
    const freelance = fixture(admin.id, undefined, "FREELANCE_COPILOT");
    const listed = await freelance.command({ type: "LIST_ACCOUNTS" });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json().profiles).toEqual(expect.arrayContaining([expect.objectContaining({ profileId: account.id })]));
  });

  it("lets a Marketing Copilot choose its account (plan clipboard:NdUqdzgGp_BR), and leaves a Job Copilot's to its account menu", async () => {
    const { browserPane, cli, command } = fixture(admin.id, undefined, "MARKETING_COPILOT");
    const selected = await command({ type: "SELECT_ACCOUNT", profileId: account.id });
    expect(selected.statusCode, selected.body).toBe(200);
    expect(selected.json()).toMatchObject({ selectedProfileId: account.id, session: { paneId: browserPane.id, status: "READY" } });
    const agent = { holderType: "AGENT", holderId: `cli:${cli.sessionId}` };
    expect(stop).toHaveBeenLastCalledWith(browserPane.id, expect.any(String), agent);
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ pane: expect.objectContaining({ id: browserPane.id }),
      googleAccount: { ownerUserId: admin.id, accountId: account.id }, ownerAgentId: agent.holderId }), agent);
    expect((await command({ type: "LIST_ACCOUNTS" })).json().selectedProfileId).toBe(account.id);
    expect((await command({ type: "SELECT_ACCOUNT", profileId: foreign.id })).statusCode).toBe(404);
    // A Job Copilot's pane account is also its mail and calendar account: agents read it, the operator's account menu changes it.
    const job = fixture(admin.id, undefined, "JOB_APPLY");
    expect((await job.command({ type: "LIST_ACCOUNTS" })).statusCode).toBe(200);
    expect((await job.command({ type: "SELECT_ACCOUNT", profileId: account.id })).statusCode).toBe(409);
  });

  it("keeps a pane's network route and restarts its running browser on it (operator 31/10, plan clipboard:iLvBs5eOMZjF)", async () => {
    const { room, browserPane, cli, command } = fixture(admin.id);
    const agent = { holderType: "AGENT", holderId: `cli:${cli.sessionId}` };
    // No browser runs yet: the route is kept for the pane's next start.
    const kept = await command({ type: "SET_ROUTE", route: "greece" });
    expect(kept.statusCode, kept.body).toBe(200);
    expect(kept.json()).toMatchObject({ route: "greece", restarted: false });
    expect(store.getPaneBrowserRoute(browserPane.id)).toBe("greece");
    // A running browser restarts on the route, on the page it showed.
    store.createPaneBrowserSession({ sessionId: "browser_session:route", paneId: browserPane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1,
      profileId: `profile:${browserPane.id}`, profilePath: `/tmp/${browserPane.id}`, viewport: "desktop", targetUrl: "https://learn.nvidia.com/",
      currentUrl: "https://learn.nvidia.com/courses", title: "NVIDIA", status: "READY", isActive: true });
    const restarted = await command({ type: "SET_ROUTE", route: "direct" });
    expect(restarted.json()).toMatchObject({ route: "direct", restarted: true });
    expect(stop).toHaveBeenLastCalledWith(browserPane.id, expect.any(String), agent);
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ targetUrl: "https://learn.nvidia.com/courses", ownerAgentId: agent.holderId }), agent);
    expect((await command({ type: "SET_ROUTE", route: "moon" })).statusCode).toBe(422);
    // A Freelance Copilot's route is its Setup route; another user's room is refused.
    const freelance = fixture(admin.id, undefined, "FREELANCE_COPILOT");
    expect((await freelance.command({ type: "SET_ROUTE", route: "nord" })).json()).toMatchObject({ route: "nord" });
    expect(store.getPane(freelance.browserPane.id).freelanceCopilotMetadata?.settings.browserEgress).toBe("nord");
    expect(store.getPaneBrowserRoute(freelance.browserPane.id)).toBeNull();
    expect((await fixture(member.id).command({ type: "SET_ROUTE", route: "greece" })).statusCode).toBe(403);

    // The pane's toolbar reads and sets the same route (ADMIN only).
    const session = (role: "ADMIN" | "USER") => {
      const user = role === "ADMIN" ? admin : member;
      const signed = signSession({ id: user.id, email: user.email, role }, "test-cli-browser-accounts-secret");
      return { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! };
    };
    const url = `/api/panes/${browserPane.id}/browser/route`;
    expect((await app.inject({ method: "GET", url, headers: session("ADMIN") })).json()).toEqual({ route: "direct", routes: [...FREELANCE_EGRESS_ROUTES] });
    const put = await app.inject({ method: "PUT", url, headers: session("ADMIN"), payload: { route: "thailand" } });
    expect(put.json()).toMatchObject({ route: "thailand", restarted: true });
    expect(store.getPaneBrowserRoute(browserPane.id)).toBe("thailand");
    const own = fixture(member.id).browserPane;
    expect((await app.inject({ method: "GET", url: `/api/panes/${own.id}/browser/route`, headers: session("USER") })).statusCode).toBe(403);
  });

  it.each(["disabled", "removed", "unconfigured"] as const)("rejects a %s browser route before saving or restarting it", async (reason) => {
    const { room, browserPane, command } = fixture(admin.id);
    store.setPaneBrowserRoute(browserPane.id, "greece");
    store.createPaneBrowserSession({ sessionId: `browser_session:${browserPane.id.slice(5)}`, paneId: browserPane.id, roomId: room.id, agentNumber: 1,
      profileId: `profile:${browserPane.id}`, profilePath: `${root}/profiles/${browserPane.id}`, viewport: "desktop", status: "READY", isActive: true });
    egress.disabledProfiles = reason === "disabled" ? ["thailand"] : [];
    egress.removedProfiles = reason === "removed" ? ["thailand"] : [];
    egress.profiles.thailand = { ...connected, profileConfigured: reason !== "unconfigured" };
    stop.mockClear(); start.mockClear();
    try {
      const refused = await command({ type: "SET_ROUTE", route: "thailand" });
      expect(refused.statusCode, refused.body).toBe(409);
      const signed = signSession({ id: admin.id, email: admin.email, role: "ADMIN" }, "test-cli-browser-accounts-secret");
      const put = await app.inject({ method: "PUT", url: `/api/panes/${browserPane.id}/browser/route`,
        headers: { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! }, payload: { route: "thailand" } });
      expect(put.statusCode, put.body).toBe(409);
      expect(store.getPaneBrowserRoute(browserPane.id)).toBe("greece");
      expect(stop).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    } finally {
      egress.disabledProfiles = []; egress.removedProfiles = []; egress.profiles.thailand = connected;
    }
  });

  it("accepts a configured VPN whose passive handshake status has expired while idle", async () => {
    const { browserPane, command } = fixture(admin.id);
    egress.profiles.thailand = { ...connected, status: "ERROR", lastHandshakeAt: "2026-12-19T00:00:00.000Z" };
    try {
      const kept = await command({ type: "SET_ROUTE", route: "thailand" });
      expect(kept.statusCode, kept.body).toBe(200);
      expect(store.getPaneBrowserRoute(browserPane.id)).toBe("thailand");
    } finally { egress.profiles.thailand = connected; }
  });

  it("keeps a Freelance Copilot's Setup route when its requested exit is disabled", async () => {
    const { browserPane, command } = fixture(admin.id, undefined, "FREELANCE_COPILOT");
    const original = store.getPane(browserPane.id).freelanceCopilotMetadata;
    egress.disabledProfiles = ["thailand"];
    stop.mockClear(); start.mockClear();
    try {
      const refused = await command({ type: "SET_ROUTE", route: "thailand" });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(store.getPane(browserPane.id).freelanceCopilotMetadata).toEqual(original);
      expect(store.getPaneBrowserRoute(browserPane.id)).toBeNull();
      expect(stop).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    } finally { egress.disabledProfiles = []; }
  });

  it("can explicitly choose direct while the VPN broker is unavailable", async () => {
    const { browserPane, command } = fixture(admin.id);
    inspectRuntimes.mockRejectedValueOnce(new Error("Test broker unavailable"));
    try {
      const kept = await command({ type: "SET_ROUTE", route: "direct" });
      expect(kept.statusCode, kept.body).toBe(200);
      expect(store.getPaneBrowserRoute(browserPane.id)).toBe("direct");
    } finally { inspectRuntimes.mockReset(); inspectRuntimes.mockImplementation(async () => egress); }
  });

  it("relaunches the pane's Chrome on its page and asks its open handoff again on the new tab (operator order 20/11)", async () => {
    const { room, browserPane } = fixture(admin.id);
    const hung = store.createPaneBrowserSession({ sessionId: "browser_session:hung", agentNumber: 1, paneId: browserPane.id, roomId: room.id, profileId: "profile:hung",
      profilePath: `${root}/profiles/hung`, viewport: "desktop", targetUrl: "https://careers.example.test/", currentUrl: "https://careers.example.test/apply", status: "READY", isActive: true });
    const asked = store.createBrowserHandoffRequest({ sessionId: hung.sessionId, paneId: browserPane.id, roomId: room.id, requestedByType: "AGENT",
      requestedById: "cli:cli_session:job", reason: "Sign in to the careers site", ttlSeconds: 1800 } as never);
    stop.mockClear(); start.mockClear();
    // The real host persists the new session; the mock does the same so the handoff has a session to land on.
    start.mockImplementationOnce(async (input) => ({ ...session(input.pane.id, input.pane.roomId), session: store.createPaneBrowserSession({ sessionId: "browser_session:relaunched",
      agentNumber: 1, paneId: input.pane.id, roomId: input.pane.roomId, profileId: "profile:hung", profilePath: `${root}/profiles/hung`, viewport: "desktop", targetUrl: null, status: "READY", isActive: true }) }) as never);
    const signed = signSession({ id: admin.id, email: admin.email, role: "ADMIN" }, "test-cli-browser-accounts-secret");
    const headers = { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! };
    const put = await app.inject({ method: "PUT", url: `/api/panes/${browserPane.id}/browser/route`, headers, payload: { route: "greece" } });
    expect(put.json(), put.body).toMatchObject({ route: "greece", restarted: true });
    expect(stop).toHaveBeenCalledWith(browserPane.id, expect.any(String), expect.anything());
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ pane: expect.objectContaining({ id: browserPane.id }), viewport: "desktop", targetUrl: "https://careers.example.test/apply" }), expect.anything());
    expect(store.getActiveBrowserHandoffRequest(hung.sessionId)).toBeNull();
    expect(store.getActiveBrowserHandoffRequest("browser_session:relaunched")).toMatchObject({ paneId: browserPane.id, requestedByType: "AGENT",
      requestedById: "cli:cli_session:job", reason: "Sign in to the careers site", status: "REQUESTED" });
    expect(store.getBrowserHandoffRequest(asked.handoffRequestId)?.status).toBe("CANCELLED");
  });

  it("moves a Freelance Copilot on the same Chrome to the chosen route instead of the pane back to its route (operator 21/12)", async () => {
    const { room, browserPane } = fixture(admin.id);
    const freelance = fixture(admin.id, undefined, "FREELANCE_COPILOT");
    const setup = resolveFreelanceCopilotPaneMetadata(store.getPane(freelance.browserPane.id).freelanceCopilotMetadata);
    store.updateFreelanceCopilotMetadata(freelance.browserPane.id, { ...setup, settings: { ...setup.settings, browserEgress: "greece" } });
    const shared = `${root}/profiles/shared-account`;
    for (const pane of [browserPane, freelance.browserPane]) store.createPaneBrowserSession({ sessionId: `browser_session:shared-${pane.id.slice(5)}`, agentNumber: 1,
      paneId: pane.id, roomId: pane.id === browserPane.id ? room.id : freelance.room.id, profileId: "profile:shared", profilePath: shared, viewport: "desktop", status: "READY", isActive: true });
    stop.mockClear(); start.mockClear();
    const signed = signSession({ id: admin.id, email: admin.email, role: "ADMIN" }, "test-cli-browser-accounts-secret");
    const headers = { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! };
    const put = await app.inject({ method: "PUT", url: `/api/panes/${browserPane.id}/browser/route`, headers, payload: { route: "thailand" } });
    expect(put.json(), put.body).toMatchObject({ route: "thailand", restarted: true });
    expect(store.getPane(freelance.browserPane.id).freelanceCopilotMetadata?.settings.browserEgress).toBe("thailand");
    expect(stop).toHaveBeenCalledWith(freelance.browserPane.id, expect.any(String), expect.anything());
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ pane: expect.objectContaining({ id: freelance.browserPane.id }) }), expect.anything());
  });

  it("starts a hung Chrome again after its stop times out at the host, once the host's stop closes it (21/11, Job Copilot Andy)", async () => {
    const { room, browserPane } = fixture(admin.id);
    const hung = store.createPaneBrowserSession({ sessionId: "browser_session:hung-stop", agentNumber: 1, paneId: browserPane.id, roomId: room.id, profileId: "profile:hung-stop",
      profilePath: `${root}/profiles/hung-stop`, viewport: "desktop", targetUrl: "https://careers.example.test/", currentUrl: "https://careers.example.test/login", status: "READY", isActive: true });
    stop.mockClear(); start.mockClear();
    // The host answers 30 s in while its stop runs on to the CDP bound, then closes the session.
    stop.mockImplementationOnce(async () => {
      setTimeout(() => store.updatePaneBrowserSession(hung.sessionId, { status: "CLOSED", runtimeState: "STOPPED", isActive: false, endedAt: new Date().toISOString() }), 50);
      throw new Error("Browser host stopPane request timed out after 30000ms.");
    });
    const signed = signSession({ id: admin.id, email: admin.email, role: "ADMIN" }, "test-cli-browser-accounts-secret");
    const headers = { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! };
    const put = await app.inject({ method: "PUT", url: `/api/panes/${browserPane.id}/browser/route`, headers, payload: { route: "thailand" } });
    expect(put.json(), put.body).toMatchObject({ route: "thailand", restarted: true });
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ pane: expect.objectContaining({ id: browserPane.id }), targetUrl: "https://careers.example.test/login" }), expect.anything());
  }, 15_000);

  it("answers a relaunch the operator's control refuses at once and never reports it restarted", async () => {
    const { room, browserPane } = fixture(admin.id);
    store.createPaneBrowserSession({ sessionId: "browser_session:held", agentNumber: 1, paneId: browserPane.id, roomId: room.id, profileId: "profile:held",
      profilePath: `${root}/profiles/held`, viewport: "desktop", targetUrl: "https://careers.example.test/", status: "READY", isActive: true });
    stop.mockClear(); start.mockClear();
    stop.mockImplementationOnce(async () => { throw new SpaceConflictError("Browser control is held by operator user:1."); });
    const signed = signSession({ id: admin.id, email: admin.email, role: "ADMIN" }, "test-cli-browser-accounts-secret");
    const headers = { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! };
    const put = await app.inject({ method: "PUT", url: `/api/panes/${browserPane.id}/browser/route`, headers, payload: { route: "greece" } });
    expect(put.statusCode, put.body).toBe(409);
    expect(start).not.toHaveBeenCalled();
  });

  it("offers a self-hosted install only this server's route: the VPN routes do not exist there", async () => {
    const manager = { startOrRestore: start, stopPane: stop, adoptPaneGoogleProfile: adopt, closeAll: async () => {},
      status: () => ({ enabled: true, statusReason: "Test", defaultUrl: "about:blank", checkedAt: new Date().toISOString() }) };
    const publicApp = await createApp({ store, browserSessionManager: manager as unknown as BrowserSessionManager,
      config: { ...config, ...getApiConfig({ SPACE_BROWSER_SESSIONS_ENABLED: "true", SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "test-internal-token",
        SPACE_ARTIFACT_ROOT: `${root}/browser-evidence`, SPACE_BROWSER_SESSIONS_PROFILE_ROOT: `${root}/profiles` }), publicDistribution: true, connectorKeyFile: `${root}/connector.key` },
      auth: { sessionSecret: "test-cli-browser-accounts-secret", devLogin: false, secureCookies: false } });
    try {
      const { browserPane } = fixture(admin.id);
      const signed = signSession({ id: admin.id, email: admin.email, role: "ADMIN" }, "test-cli-browser-accounts-secret");
      const headers = { cookie: `space_session=${signed}`, "x-space-csrf-token": createCsrfToken(signed, "test-cli-browser-accounts-secret")! };
      const url = `/api/panes/${browserPane.id}/browser/route`;
      expect((await publicApp.inject({ method: "GET", url, headers })).json()).toEqual({ route: "direct", routes: ["direct"] });
      const refused = await publicApp.inject({ method: "PUT", url, headers, payload: { route: "greece" } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().message ?? refused.body).toMatch(/no VPN routes/);
      expect(store.getPaneBrowserRoute(browserPane.id)).toBeNull();
      expect((await publicApp.inject({ method: "PUT", url, headers, payload: { route: "direct" } })).statusCode).toBe(200);
    } finally { await publicApp.close(); }
  }, 30_000);

  it("requires a room owned by an ADMIN and offers no real accounts in proof rooms", async () => {
    expect((await fixture(member.id).command({ type: "LIST_ACCOUNTS" })).statusCode).toBe(403);
    const proof = fixture(admin.id, "AGENT_PROOF");
    expect((await proof.command({ type: "LIST_ACCOUNTS" })).json().profiles.filter((profile: { profileId: string }) => profile.profileId.startsWith("google_account:"))).toEqual([]);
    expect((await proof.command({ type: "SELECT_ACCOUNT", profileId: account.id })).statusCode).toBe(409);
  });
});

describe("DEV3D-019: a relaunch of several panes on one Chrome never leaves the panes it stopped closed", () => {
  it("starts every stopped pane when a later stop is refused or one start fails, then answers the first error", async () => {
    const started: string[] = [];
    const held = new SpaceConflictError("Browser control is held by operator user:1.");
    await expect(stopAllThenStart(["a", "b", "c"], async (id) => { if (id === "b") throw held; }, async (id) => { started.push(id); })).rejects.toBe(held);
    expect(started).toEqual(["a"]);
    started.length = 0;
    const broken = new Error("start a failed");
    await expect(stopAllThenStart(["a", "b"], async () => undefined, async (id) => { if (id === "a") throw broken; started.push(id); })).rejects.toBe(broken);
    expect(started).toEqual(["b"]);
    expect(await stopAllThenStart(["a", "b"], async () => undefined, async () => undefined)).toBe(2);
  });
});
