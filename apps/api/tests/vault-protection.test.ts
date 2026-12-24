import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemorySiteSigninsRepository } from "@space/db";
import Fastify from "fastify";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { generateVaultTransportKey, newVaultHandle, openWithVaultPrivateKey, sealToVaultPublicKey, sealVaultEnvelope, vaultBase64url, vaultHostSignupRequestSchema, vaultRandomBytes, VAULT_CARD_ROLES, type Pane, type VaultHostTarget } from "@space/contracts";
import { createBrowserControlActivity } from "../src/browser-control-activity.js";
import { pageReadout } from "../src/browser-page-readout.js";
import { captureMaskedScreenshot } from "../src/browser-sessions.js";
import { issueCliBrowserBridgeToken, cliBrowserBridgeTokenHeader } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { createVaultAgent, VAULT_PANE_LATCHED_NEXT } from "../src/vault/agent.js";
import { VaultBrokerRefusedError } from "../src/vault/broker-client.js";
import { assertVaultBrowserActionAllowed, checkNamedVaultTab, createVaultProtection, registerVaultFences, vaultFillPageGone, VAULT_BLIND_FENCE, type VaultOpenPage, type VaultProtectionStore } from "../src/vault/protection.js";
import { fenceCompletedHandoff, vaultFencedTargets } from "../src/vault/fence-hooks.js";
import { registerVault, registerVaultAgentBridge, type VaultModule } from "../src/vault/wiring.js";
import { SENTINEL, enrollment, fakeRepository, itemRecord } from "./support/vault-fakes.js";

// Operator decision 2026-10-18 (plan clipboard:Ml8zElMcc4Ac): one switch lets agents and Nous use the Vault. A fill protects
// its browser by itself (no operator step), agents keep navigation, clicks and typing but never read it back, and the
// protection lifts once the filled page is gone. Synthetic values only.
const config = getApiConfig({ SPACE_LOG_LEVEL: "silent", SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "vault-protection-internal-token" });
const PROTECTED = "pane:protected01";
const OTHER = "pane:otherpane01";
const LOGIN = "https://login.example";
// The public example authenticator key (synthetic): what a setup QR carries.
const OTP_KEY = "JBSWY3DPEHPK3PXP";
const CAPTURED_KEY = "sk_test_SYNTHETIC0captured0key0value"; // gitleaks:allow (synthetic Stripe-shaped test key)
const page = (patch: Partial<VaultHostTarget> = {}): VaultHostTarget =>
  ({ eligible: true, reason: null, targetId: "target-1", frameId: "frame-1", origin: LOGIN, document: "doc-1", ...patch });

const tabs = (active: string, ...others: string[]): VaultOpenPage[] =>
  [{ pageId: active, isActive: true }, ...others.map((pageId) => ({ pageId, isActive: false }))];

function memoryProtection(live: () => VaultHostTarget = () => page(), pages?: () => VaultOpenPage[]) {
  const rows = new Map<string, { owner: string; fill: unknown }>();
  const store: VaultProtectionStore = {
    protectPane: async (owner, paneId, fill) => { if (rows.has(paneId) && rows.get(paneId)!.owner !== owner) return false; rows.set(paneId, { owner, fill }); return true; },
    unprotectPane: async (owner, paneId) => rows.get(paneId)?.owner === owner && rows.delete(paneId),
    protectedPane: async (paneId) => rows.get(paneId) ?? null
  };
  return { rows, protection: createVaultProtection(store, async () => live(), pages ? async () => pages() : undefined) };
}

async function fencedApp(user: { id: string; automationScope?: string } | null, live: { current: VaultHostTarget } = { current: page() },
  pages?: { current: VaultOpenPage[] }) {
  const app = Fastify();
  const { protection, rows } = memoryProtection(() => live.current, pages ? () => pages.current : undefined);
  app.addHook("onRequest", async (request) => { (request as { user?: unknown }).user = user ?? undefined; });
  const fencedRuns: string[][] = [];
  registerVaultFences(app, { protection, config, solverFenced: async (_request, solver, cliPaneId, browserPaneId) => { fencedRuns.push([solver, cliPaneId, browserPaneId]); } });
  for (const path of ["/api/panes/:id/browser/session", "/api/panes/:id/browser/diagnostics", "/api/panes/:id/browser/captures"]) app.get(path, async () => ({ ok: true }));
  app.post("/api/cli/browser/actions", async () => ({ ok: true }));
  // Like LIST_PAGES and CLOSE_PAGE: the pane's tabs with their addresses and titles.
  app.post("/api/cli/browser/commands", async () => ({ sessionId: "browser-session-1", activePageId: "target-2",
    pages: [{ pageId: "target-2", kind: "page", url: "https://app.example/inbox?token=synthetic", title: "Inbox", isActive: true, account: null },
      { pageId: "target-1", kind: "page", url: "https://login.example/account?step=password", title: "Sign in", isActive: false, account: null }] }));
  app.get("/api/cli/browser/cdp/status", async () => ({ ok: true }));
  await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" });
  return { app, protection, rows, live, fencedRuns };
}
const agentToken = (paneId: string) => issueCliBrowserBridgeToken(config, { roomId: "room:vaultroom1", paneId, cliSessionId: "cli_session:vault01" })!;

describe("Vault protected browser", () => {
  it("is private to its owner while it holds a fill, with no recordings or diagnostics", async () => {
    for (const [user, expected] of [[{ id: "user:bob" }, 403], [{ id: "user:alice", automationScope: "MEDIA_CAPTURE" }, 403], [null, 403]] as const) {
      const { app } = await fencedApp(user as never);
      expect((await app.inject({ url: `/api/panes/${PROTECTED}/browser/session` })).statusCode).toBe(expected);
      await app.close();
    }
    const { app, live } = await fencedApp({ id: "user:alice" });
    expect((await app.inject({ url: `/api/panes/${PROTECTED}/browser/session` })).statusCode).toBe(200);
    expect((await app.inject({ url: `/api/panes/${PROTECTED}/browser/diagnostics` })).json().error.code).toBe("VAULT_PROTECTED_PANE_PRIVATE");
    expect((await app.inject({ url: `/api/panes/${PROTECTED}/browser/captures` })).statusCode).toBe(403);
    expect((await app.inject({ url: `/api/panes/${OTHER}/browser/diagnostics` })).statusCode).toBe(200);
    // A new document: the filled page is gone and everything comes back (viewer checks run at most every 2 s).
    live.current = page({ document: "doc-2" });
    await new Promise((resolve) => setTimeout(resolve, 2_050));
    expect((await app.inject({ url: `/api/panes/${PROTECTED}/browser/diagnostics` })).statusCode).toBe(200);
    await app.close();
  });

  it("leaves agents navigation, clicks, typing and scrolling, refuses every read, and frees the browser once the page is gone", async () => {
    const { app, rows, live } = await fencedApp(null);
    const headers = { [cliBrowserBridgeTokenHeader]: agentToken(OTHER), "content-type": "application/json" };
    const action = (type: string, targetPaneId = PROTECTED) => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId, action: { type, url: "https://login.example" } }] } });
    for (const type of ["navigate", "click", "type", "scroll", "set_viewport"]) expect((await action(type)).statusCode, type).toBe(200);
    for (const type of ["extract_text", "screenshot", "diagnostics", "record"]) expect((await action(type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    expect((await action("extract_text", OTHER)).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/cli/browser/commands", headers, payload: { targetPaneId: PROTECTED, command: "LIST_PAGES" } })).statusCode).toBe(409);
    expect((await app.inject({ url: `/api/cli/browser/cdp/status?paneId=${PROTECTED}`, headers })).statusCode).toBe(409);
    // A CLI whose own pane is the filled browser gets no CDP either.
    expect((await app.inject({ url: "/api/cli/browser/cdp/status", headers: { [cliBrowserBridgeTokenHeader]: agentToken(PROTECTED) } })).statusCode).toBe(409);
    // Same document after a same-page navigation (a fragment, pushState): still fenced.
    live.current = page();
    expect((await action("extract_text")).statusCode).toBe(409);
    live.current = page({ document: "doc-2" });
    expect((await action("extract_text")).statusCode).toBe(200);
    expect(rows.has(PROTECTED)).toBe(false);
    expect((await app.inject({ url: `/api/cli/browser/cdp/status?paneId=${PROTECTED}`, headers })).statusCode).toBe(200);
    await app.close();
  });

  it("fences in-process callers the same way: the Dot gateway and the internal agent route read nothing from a filled browser (1.1.7 review)", async () => {
    const live = { current: page() };
    const { protection } = memoryProtection(() => live.current);
    await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" });
    for (const type of ["navigate", "click", "type", "scroll", "set_viewport", "press"]) await expect(assertVaultBrowserActionAllowed(protection, PROTECTED, type), type).resolves.toBeUndefined();
    for (const type of ["extract_text", "screenshot", "record", "diagnostics"]) await expect(assertVaultBrowserActionAllowed(protection, PROTECTED, type), type).rejects.toThrow(/locked after a Vault fill or a browser handoff/);
    await expect(assertVaultBrowserActionAllowed(protection, OTHER, "record")).resolves.toBeUndefined();
    // Once the filled page is gone, reads are allowed again.
    live.current = page({ document: "doc-2" });
    await expect(assertVaultBrowserActionAllowed(protection, PROTECTED, "record")).resolves.toBeUndefined();
  });

  it("lets the pane that holds the fence finish the page: keys and masked screenshots, nothing else (2026-10-19)", async () => {
    const { app } = await fencedApp(null);
    const own = { [cliBrowserBridgeTokenHeader]: agentToken(PROTECTED), "content-type": "application/json" };
    const other = { [cliBrowserBridgeTokenHeader]: agentToken(OTHER), "content-type": "application/json" };
    const action = (headers: Record<string, string>, type: string, extra: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type, ...extra } }] } });
    // Type the mail code, press Enter or Tab to Verify: open to every pane that may act, like click and type.
    expect((await action(own, "type", { text: "123456" })).statusCode).toBe(200);
    for (const key of ["Enter", "Tab", "Shift+Tab"]) expect((await action(own, "press", { key })).statusCode, key).toBe(200);
    expect((await action(other, "press", { key: "Enter" })).statusCode).toBe(200);
    // The masked screenshot: only the fenced pane's own CLI.
    expect((await action(own, "masked_screenshot")).statusCode).toBe(200);
    expect((await action(other, "masked_screenshot")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    // Plain screenshots, page text, recordings, capture jobs and CDP stay refused, also for the own pane.
    for (const type of ["screenshot", "extract_text", "record", "diagnostics"]) expect((await action(own, type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    expect((await app.inject({ method: "POST", url: "/api/cli/browser/commands", headers: own, payload: { targetPaneId: PROTECTED, command: { type: "START_CAPTURE", kind: "SCREENSHOT" } } })).statusCode).toBe(409);
    expect((await app.inject({ url: "/api/cli/browser/cdp/status", headers: own })).statusCode).toBe(409);
    await app.close();
  });

  it("lets the pane holding the fence upload its own file into the page, nobody else, and reads nothing back (31/10: a CV after the Vault password)", async () => {
    const { app, rows } = await fencedApp(null);
    const command = (paneId: string, type: string, extra: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/api/cli/browser/commands",
      headers: { [cliBrowserBridgeTokenHeader]: agentToken(paneId), "content-type": "application/json" }, payload: { targetPaneId: PROTECTED, command: { type, ...extra } } });
    const upload = { paths: ["/var/lib/spaceapp-user/agent-workspace/cv.pdf"] };
    expect((await command(PROTECTED, "UPLOAD_FILE", upload)).statusCode).toBe(200);
    expect((await command(OTHER, "UPLOAD_FILE", upload)).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    // The masked readout (7/11 Oracle: no blind Sign In after a fill): the pane holding the fence only.
    expect((await command(PROTECTED, "PAGE_READOUT")).statusCode).toBe(200);
    expect((await command(OTHER, "PAGE_READOUT")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    // The Alibaba slider answers a status only, like a click (13/11): open to every pane that may act.
    for (const pane of [PROTECTED, OTHER]) expect((await command(pane, "SLIDER_CAPTCHA")).statusCode, pane).toBe(200);
    // So does the NetEase audio CAPTCHA (16/11): digits in, a status out.
    for (const pane of [PROTECTED, OTHER]) expect((await command(pane, "AUDIO_CAPTCHA")).statusCode, pane).toBe(200);
    // Every read stays refused for the pane holding the fence too (including PAGE_FORMS), and the fence is still there.
    for (const type of ["DEVTOOLS", "START_CAPTURE", "PAGE_FORMS"]) expect((await command(PROTECTED, type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    expect((await app.inject({ url: "/api/cli/browser/cdp/status", headers: { [cliBrowserBridgeTokenHeader]: agentToken(PROTECTED) } })).statusCode).toBe(409);
    expect(rows.get(PROTECTED)?.fill).toEqual({ targetId: "target-1", origin: LOGIN, document: "doc-1" });
    await app.close();
  });

  it("gives the agent that asked for a handoff masked screenshots of the page the operator left, nothing else (2026-10-25)", async () => {
    const { app, protection, fencedRuns } = await fencedApp(null);
    // A completed handoff fences the page with its requester (fence-hooks.ts); other agents keep no view of it.
    await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" }, "cli:cli_session:asker01");
    const headers = (cliSessionId: string) => ({ [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: "room:vaultroom1", paneId: OTHER, cliSessionId })!,
      "content-type": "application/json" });
    const action = (cliSessionId: string, type: string) => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers: headers(cliSessionId),
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type } }] } });
    expect(await protection.viewerOf(PROTECTED)).toBe("cli:cli_session:asker01");
    expect((await action("cli_session:asker01", "masked_screenshot")).statusCode).toBe(200);
    expect((await action("cli_session:other002", "masked_screenshot")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    const captcha = (cliSessionId: string) => app.inject({ method: "POST", url: "/api/cli/browser/commands", headers: headers(cliSessionId),
      payload: { targetPaneId: PROTECTED, command: { type: "TEXT_CAPTCHA", action: "inspect" } } });
    expect((await captcha("cli_session:asker01")).statusCode).toBe(200);
    expect((await captcha("cli_session:other002")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    // 14/12 DestockPlus: only the refused run is recorded (FENCED), so Nous can raise the CAPTCHA card the fence leaves to the operator.
    expect(fencedRuns).toEqual([["Text CAPTCHA", OTHER, PROTECTED]]);
    for (const type of ["screenshot", "extract_text", "record"]) expect((await action("cli_session:asker01", type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    await app.close();
  });

  it("lets an agent hand a filled page to the operator (a CAPTCHA before Submit) and keeps the fence through it (2026-10-22)", async () => {
    const { app, rows } = await fencedApp(null);
    const headers = { [cliBrowserBridgeTokenHeader]: agentToken(OTHER), "content-type": "application/json" };
    const command = (type: string, extra: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/api/cli/browser/commands", headers,
      payload: { targetPaneId: PROTECTED, command: { type, ...extra } } });
    expect((await command("REQUEST_HANDOFF", { kind: "CAPTCHA", reason: "Human check before Sign up", purpose: "create the synthetic account" })).statusCode).toBe(200);
    for (const type of ["HANDOFF_STATUS", "CANCEL_HANDOFF", "RECLAIM_CONTROL"]) expect((await command(type)).statusCode, type).toBe(200);
    // Everything that reads the page stays refused, and the fence is still there.
    for (const type of ["START_CAPTURE", "DEVTOOLS"]) expect((await command(type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    expect((await app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type: "extract_text" } }] } })).statusCode).toBe(409);
    expect(rows.get(PROTECTED)).toEqual({ owner: "user:alice", fill: { targetId: "target-1", origin: LOGIN, document: "doc-1" } });
    await app.close();
  });

  it("knows when the filled page is gone, also from a Browser Host started before document ids", () => {
    const fill = { targetId: "target-1", origin: LOGIN, document: "doc-1" };
    expect(vaultFillPageGone(fill, page())).toBe(false);
    expect(vaultFillPageGone(fill, page({ document: "doc-2" }))).toBe(true);
    expect(vaultFillPageGone(fill, page({ origin: "https://app.example" }))).toBe(true);
    // Another tab in view: the filled tab still holds the value, closed is gone (2026-10-19). Without the tab list, any doubt keeps it.
    expect(vaultFillPageGone(fill, page({ targetId: "target-2" }))).toBe(false);
    expect(vaultFillPageGone(fill, page({ targetId: "target-2" }), tabs("target-2", "target-1"))).toBe(false);
    expect(vaultFillPageGone(fill, page({ targetId: "target-2", document: "doc-9" }), tabs("target-2"))).toBe(true);
    expect(vaultFillPageGone(fill, page({ document: "doc-2" }), tabs("target-1", "target-2"))).toBe(true);
    const blank = page({ eligible: false, reason: "NO_WEB_ORIGIN", targetId: null, frameId: null, origin: null });
    expect(vaultFillPageGone(fill, blank, tabs("target-1"))).toBe(true);
    expect(vaultFillPageGone(fill, blank, tabs("target-2", "target-1"))).toBe(false);
    expect(vaultFillPageGone(fill, blank)).toBe(false);
    // An older host: no document id, and refusals about the Chrome say nothing about the page.
    expect(vaultFillPageGone(fill, page({ document: undefined }))).toBe(false);
    expect(vaultFillPageGone(fill, page({ eligible: false, reason: "PROFILE_SHARED", targetId: null, frameId: null, origin: null }))).toBe(false);
  });

  it("keeps the fence while the filled tab is only out of view, reads only the other tab, lets agents close it, and lifts once it is closed", async () => {
    const live = { current: page() };
    const pages = { current: tabs("target-1") };
    const { app, rows, protection } = await fencedApp(null, live, pages);
    const headers = { [cliBrowserBridgeTokenHeader]: agentToken(OTHER), "content-type": "application/json" };
    const read = () => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type: "extract_text" } }] } });
    const command = (type: string, extra: Record<string, unknown> = {}) => app.inject({ method: "POST", url: "/api/cli/browser/commands", headers,
      payload: { targetPaneId: PROTECTED, command: { type, ...extra } } });
    // The filled tab is active: no read, and tab answers name it by id only.
    expect((await read()).statusCode).toBe(409);
    expect((await command("PAGE_READOUT")).statusCode).toBe(409);
    expect((await command("CREATE_PAGE", { url: "https://app.example/" })).statusCode).toBe(200);
    // The agent shows the second tab (operator 13/12): the fence covers only the filled tab, so fixed reads of this one are open.
    live.current = page({ targetId: "target-2", origin: "https://app.example", document: "doc-9" });
    pages.current = tabs("target-2", "target-1");
    expect((await read()).statusCode).toBe(200);
    for (const type of ["PAGE_READOUT", "PAGE_FORMS"]) expect((await command(type)).statusCode, type).toBe(200);
    for (const type of ["record", "diagnostics"]) expect((await app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type } }] } })).statusCode, type).toBe(409);
    for (const type of ["DEVTOOLS", "START_CAPTURE"]) expect((await command(type)).statusCode, type).toBe(409);
    expect((await app.inject({ url: `/api/cli/browser/cdp/status?paneId=${PROTECTED}`, headers })).statusCode).toBe(409);
    expect(rows.has(PROTECTED)).toBe(true);
    // Tab answers keep an unfenced tab whole and cut a fenced one to id, kind and state.
    const listed = await command("LIST_PAGES");
    expect(listed.json().pages).toEqual([expect.objectContaining({ pageId: "target-2", url: "https://app.example/inbox?token=synthetic" }), { pageId: "target-1", kind: "page", isActive: false }]);
    expect(listed.body).not.toContain("login.example");
    for (const type of ["LIST_PAGES", "ACTIVATE_PAGE"]) expect((await command(type, { pageId: "target-2" })).statusCode, type).toBe(200);
    // A read during which the filled tab became active again is withheld.
    let calls = 0;
    pages.current = undefined as never;
    Object.defineProperty(pages, "current", { configurable: true, get: () => (calls++ === 0 ? tabs("target-2", "target-1") : tabs("target-1", "target-2")) });
    expect((await read()).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    Object.defineProperty(pages, "current", { configurable: true, writable: true, value: tabs("target-2", "target-1") });
    // Reads and tab switches exclude each other while they run (security review 13/12: a switch to the filled tab and back mid-read).
    const read1 = protection.tabGate(PROTECTED, "reads")!;
    for (const type of ["ACTIVATE_PAGE", "CREATE_PAGE", "CLOSE_PAGE"]) expect((await command(type, { pageId: "target-1" })).json().error.message, type).toMatch(/tab read or tab switch is running/);
    expect((await command("LIST_PAGES")).statusCode).toBe(200);
    read1();
    const switch1 = protection.tabGate(PROTECTED, "switches")!;
    expect((await read()).json().error.message).toMatch(/tab read or tab switch is running/);
    switch1();
    expect((await read()).statusCode).toBe(200);
    expect(protection.tabReadsRunning(PROTECTED)).toBe(false);
    // Closing a tab stays open.
    const closed = await command("CLOSE_PAGE", { pageId: "target-1" });
    expect(closed.statusCode).toBe(200);
    expect(closed.json().activePageId).toBe("target-2");
    expect(rows.has(PROTECTED)).toBe(true);
    pages.current = tabs("target-2");
    expect((await read()).statusCode).toBe(200);
    // The next call a fence would refuse lifts it (an open tab read does not look).
    expect((await app.inject({ url: `/api/cli/browser/cdp/status?paneId=${PROTECTED}`, headers })).statusCode).toBe(200);
    expect(rows.has(PROTECTED)).toBe(false);
    // Unfenced panes keep the full answer.
    expect((await app.inject({ method: "POST", url: "/api/cli/browser/commands", headers, payload: { targetPaneId: PROTECTED, command: { type: "CLOSE_PAGE", pageId: "target-2" } } })).json().pages[0].url)
      .toBe("https://app.example/inbox?token=synthetic");
    await app.close();
  });

  it("reads a subagent's own tab named by pageId in a shared browser after fills, and checks a fenced one once the tab turn shows it (operator 14/12)", async () => {
    // Two subagents filled target-1 and target-2 of one Subagent Browser; target-3 holds no fill. Each tab keeps its own page.
    const docs: Record<string, { origin: string; document: string }> = { "target-1": { origin: LOGIN, document: "doc-1" },
      "target-2": { origin: LOGIN, document: "doc-2" }, "target-3": { origin: "https://app.example", document: "doc-3" } };
    let active = "target-1";
    const { protection, rows } = memoryProtection(() => page({ targetId: active, ...docs[active] }),
      () => tabs(active, ...Object.keys(docs).filter((id) => id !== active)));
    await protection.protect("user:alice", PROTECTED, { targetId: "target-2", origin: LOGIN, document: "doc-2" });
    await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" });
    const app = Fastify();
    registerVaultFences(app, { protection, config });
    let runCheck = true;
    let showDuringRead: string | null = null;
    // Like the bridge routes: the tab turn activates the named tab, then the fence checks it before the read.
    app.post("/api/cli/browser/actions", async (request, reply) => {
      const pageId = (request.body as { pageId?: string }).pageId;
      if (pageId) active = pageId;
      try { if (runCheck) await checkNamedVaultTab(request); } catch (error) { return reply.code(409).send({ error: { message: (error as Error).message } }); }
      const text = `page of ${active}`;
      if (showDuringRead) active = showDuringRead;
      return { text };
    });
    const headers = { [cliBrowserBridgeTokenHeader]: agentToken(OTHER), "content-type": "application/json" };
    const read = (pageId?: string) => app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { ...(pageId ? { pageId } : {}), actions: [{ targetPaneId: PROTECTED, action: { type: "extract_text" } }] } });
    // The unfenced tab reads while a fenced one is in front (16/12 live test: every shared-browser read was refused).
    expect((await read("target-3")).json()).toEqual({ text: "page of target-3" });
    // Without a pageId only the shown tab counts; a fenced tab named while it still holds its fill stays locked.
    active = "target-1";
    expect((await read()).statusCode).toBe(409);
    expect((await read("target-2")).json().error.message).toMatch(/locked for agents after a Vault fill/);
    // target-2 signed in (a new document): named by its subagent, it leaves the fence; target-1 stays fenced.
    docs["target-2"] = { origin: LOGIN, document: "doc-2b" };
    active = "target-1";
    expect((await read("target-2")).json()).toEqual({ text: "page of target-2" });
    expect(await protection.fencedTargets(PROTECTED)).toEqual(["target-1"]);
    expect((await read("target-1")).statusCode).toBe(409);
    // A route that skipped the check never sends the answer of a named tab.
    runCheck = false;
    expect((await read("target-3")).statusCode).toBe(409);
    runCheck = true;
    // The operator showing the fenced tab during the read withholds the answer.
    showDuringRead = "target-1";
    expect((await read("target-3")).json().error.message).toMatch(/became active during this read/);
    showDuringRead = null;
    // The last fenced tab moved on: its read lifts the whole fence and is answered (live test 14/12: withheld as "became active").
    docs["target-1"] = { origin: LOGIN, document: "doc-1b" };
    active = "target-3";
    expect((await read("target-1")).json()).toEqual({ text: "page of target-1" });
    expect(rows.has(PROTECTED)).toBe(false);
    await app.close();
  });

  it("covers every filled or handed-off tab of a pane and lets each go once it is gone", async () => {
    const live = { current: page() };
    const pages = { current: tabs("target-1") };
    const { protection, rows } = memoryProtection(() => live.current, () => pages.current);
    expect(await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" })).toBe(true);
    expect(await protection.protect("user:alice", PROTECTED, { targetId: "target-2", origin: "https://app.example", document: "doc-5" })).toBe(true);
    // A new fill of the same tab replaces its entry instead of adding one.
    expect(await protection.protect("user:alice", PROTECTED, { targetId: "target-2", origin: "https://app.example", document: "doc-6" })).toBe(true);
    expect(await protection.fencedTargets(PROTECTED)).toEqual(["target-2", "target-1"]);
    expect(await protection.fencedTargets(OTHER)).toEqual([]);
    // target-2 moved on to another document, target-1 is still open in the background.
    live.current = page({ targetId: "target-2", origin: "https://app.example", document: "doc-7" });
    pages.current = tabs("target-2", "target-1");
    expect(await protection.release(PROTECTED)).toBe(false);
    expect(rows.get(PROTECTED)!.fill).toEqual({ targetId: "target-1", origin: LOGIN, document: "doc-1" });
    expect(await protection.fencedTargets(PROTECTED)).toEqual(["target-1"]);
    pages.current = tabs("target-2");
    expect(await protection.release(PROTECTED)).toBe(true);
    expect(rows.has(PROTECTED)).toBe(false);
  });

  it("fences a completed handoff's page for the room owner and reports fenced tabs to the CDP proxy", async () => {
    const app = Fastify();
    const live = { current: page({ targetId: "handoff-tab", origin: "https://signup.example", document: "doc-h" }) };
    const store = {
      upsertUser: async (user: never) => user,
      getPane: async (paneId: string) => ({ id: paneId, roomId: "room:vaultroom1" }) as Pane,
      getRoom: async () => ({ ownerUserId: "user:alice" }),
      listPanes: async () => []
    };
    const vault = registerVault(app, { config: { databaseUrl: null, instance: "dev", internalApiToken: config.internalApiToken }, auth: { sessionSecret: "vault-protection-session-secret" },
      store, routeOptions: {}, overrides: { repository: fakeRepository() as never },
      browser: { vaultTarget: async () => live.current, listPages: async () => ({ pages: tabs("handoff-tab") }) } });
    await fenceCompletedHandoff(store, PROTECTED);
    expect(await vault.protection.ownerOf(PROTECTED)).toBe("user:alice");
    expect(await vaultFencedTargets(store, PROTECTED)).toEqual(["handoff-tab"]);
    expect(await vaultFencedTargets(store, OTHER)).toEqual([]);
    // A handoff on a page a fill already fenced (a CAPTCHA before Submit) keeps that fence when it completes.
    await vault.protection.protect("user:alice", OTHER, { targetId: "handoff-tab", origin: "https://signup.example", document: "doc-h" });
    await fenceCompletedHandoff(store, OTHER);
    expect(await vaultFencedTargets(store, OTHER)).toEqual(["handoff-tab"]);
    await vault.protection.unprotect("user:alice", OTHER);
    // No web page in view: nothing to fence, and the handoff still completes.
    live.current = page({ eligible: false, reason: "NO_WEB_ORIGIN", targetId: null, frameId: null, origin: null, document: null });
    await fenceCompletedHandoff(store, OTHER);
    expect(await vault.protection.ownerOf(OTHER)).toBeNull();
    // A store the Vault never saw (another app, a test) has no hooks.
    expect(await vaultFencedTargets({}, PROTECTED)).toEqual([]);
    await expect(fenceCompletedHandoff({}, PROTECTED)).resolves.toBeUndefined();
    await app.close();
  });

  it("frees a browser protected by hand before the change, and tells listeners when a fill protects one", async () => {
    const { protection, rows } = memoryProtection();
    rows.set(OTHER, { owner: "user:alice", fill: null });
    expect(await protection.release(OTHER)).toBe(true);
    expect(rows.has(OTHER)).toBe(false);
    const closed = vi.fn();
    protection.onProtected(closed);
    expect(await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: null })).toBe(true);
    expect(closed).toHaveBeenCalledWith(PROTECTED);
    expect(await protection.protect("user:bob", PROTECTED, { targetId: "target-1", origin: LOGIN, document: null })).toBe(false);
    expect(await protection.ownerOf(PROTECTED)).toBe("user:alice");
  });

  it("gives the CLI that drives the fenced browser pane the masked view, never the filled value, and a CLI that does not drive it nothing (13/11 Nous, plan clipboard:R4ypY6u56pAb)", async () => {
    // A fence that names no viewer (a Nous fill, a handoff Nous asked for, this pane's earlier CLI session): only its driver is known.
    const { protection } = memoryProtection();
    await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" });
    const activity = createBrowserControlActivity();
    activity.noteAgent(PROTECTED, "pane:cliterminal1");
    // The fenced page, a real DOM: the secret in a password box, the same box shown as text, a text area and an editable area.
    const dom = new JSDOM(`<!doctype html><title>Sign In</title><h1>Sign in</h1><form><input type="email" value="alice@example.com">
      <input type="password" value="${SENTINEL}"><input type="text" value="${SENTINEL}"><textarea>${SENTINEL}</textarea><div contenteditable="true">${SENTINEL}</div></form>
      <div role="alert">Invalid username or password.</div>`, { runScripts: "outside-only", url: `${LOGIN}/signin` });
    const window = dom.window;
    window.Element.prototype.getBoundingClientRect = () => ({ width: 120, height: 24 }) as DOMRect;
    Object.defineProperty(window.HTMLElement.prototype, "innerText", { get(this: HTMLElement) { return this.textContent; } });
    // jsdom has constructed sheets but no adoptedStyleSheets: mirror them into a <style> so its computed style sees the mask.
    let adopted: CSSStyleSheet[] = [];
    const mirror = window.document.head.appendChild(window.document.createElement("style"));
    Object.defineProperty(window.document, "adoptedStyleSheets", { get: () => adopted, set(sheets: CSSStyleSheet[]) {
      adopted = sheets; mirror.textContent = sheets.map((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n")).join("\n");
    } });
    // What a shot draws: the page's text, with each field's text as dots where the page's style hides it (-webkit-text-security).
    const draw = () => [window.document.title, ...[...window.document.querySelectorAll<HTMLElement>("h1,[role=alert],input,textarea,[contenteditable]")].map((el) => {
      const text = "value" in el ? String((el as HTMLInputElement).value) : el.textContent ?? "";
      return window.getComputedStyle(el).getPropertyValue("-webkit-text-security") === "disc" ? "•".repeat(text.length) : text;
    })].join("\n");
    expect(draw()).toContain(SENTINEL);
    const cdp = { close: () => undefined, async send(method: string, params: Record<string, unknown> = {}) {
      if (method === "Target.attachToTarget") return { sessionId: "s1" };
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame-1" } } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: 7 };
      if (method === "Runtime.evaluate") return { result: { value: window.eval(String(params.expression)) } };
      if (method === "Page.captureScreenshot") return { data: Buffer.from(draw()).toString("base64") };
      return {};
    } };
    const profile = await mkdtemp(join(tmpdir(), "space-fence-driver-"));
    await writeFile(join(profile, "DevToolsActivePort"), "9222\n/devtools/browser/fake\n");
    // The real hook in front of the real masked screenshot and masked readout.
    const fences = Fastify();
    registerVaultFences(fences, { protection, config, controlActivity: activity });
    fences.post("/api/cli/browser/actions", async () => ({ shot: Buffer.from(await captureMaskedScreenshot(cdp.send as never), "base64").toString() }));
    fences.post("/api/cli/browser/commands", async () => pageReadout({ config: { browserSessionsProfileRoot: profile },
      pane: { id: PROTECTED, roomId: "room:vaultroom1" } as never, session: { activePageId: "target-1", pages: [{ pageId: "target-1" }], profilePath: profile } as never }, async () => cdp as never));
    const as = (paneId: string, cliSessionId: string) => ({ [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: "room:vaultroom1", paneId, cliSessionId })!,
      "content-type": "application/json" });
    const action = (headers: Record<string, string>, type: string) => fences.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type } }] } });
    const readout = (headers: Record<string, string>) => fences.inject({ method: "POST", url: "/api/cli/browser/commands", headers,
      payload: { targetPaneId: PROTECTED, command: { type: "PAGE_READOUT" } } });
    try {
      // (1) The driving CLI (a later session of the pane that drives it) sees the page and the site's error, never the filled value.
      const driver = as("pane:cliterminal1", "cli_session:resumed05");
      const shot = await action(driver, "masked_screenshot");
      expect(shot.statusCode).toBe(200);
      expect(shot.body).toContain("Invalid username or password.");
      const read = await readout(driver);
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({ host: "login.example", path: "/signin", title: "Sign In", messages: expect.arrayContaining(["Invalid username or password."]) });
      expect(shot.body + read.body).not.toContain(SENTINEL);
      expect(window.document.getElementById("__space_vault_mask")).toBeNull();
      // Only masked: every read that could carry the value stays refused to the driver too.
      for (const type of ["screenshot", "extract_text", "record", "diagnostics"]) expect((await action(driver, type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
      // (2) A CLI that does not drive the fenced pane gets nothing; nor does any CLI once another pane drives it.
      for (const other of [as("pane:cliterminal2", "cli_session:other003"), as(OTHER, "cli_session:other002")]) {
        expect((await action(other, "masked_screenshot")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
        expect((await readout(other)).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
      }
      activity.noteAgent(PROTECTED, "pane:cliterminal2");
      expect((await action(driver, "masked_screenshot")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
      expect((await readout(driver)).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    } finally {
      await fences.close();
      await rm(profile, { recursive: true });
    }
  });
});

describe("Vault blind fence (authenticator setup page, nous_msg:cb10eefe6cc544e7af63ff64)", () => {
  it("gives no pane a masked view of a page whose setup QR was read, and stays blind through a later fill on it", async () => {
    const { protection, rows } = memoryProtection();
    await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" }, VAULT_BLIND_FENCE);
    const activity = createBrowserControlActivity();
    activity.noteAgent(PROTECTED, "pane:cliterminal1");
    const fences = Fastify();
    registerVaultFences(fences, { protection, config, controlActivity: activity });
    fences.post("/api/cli/browser/actions", async () => ({ ok: true }));
    fences.post("/api/cli/browser/commands", async () => ({ ok: true }));
    const as = (paneId: string) => ({ [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: "room:vaultroom1", paneId, cliSessionId: "cli_session:vault01" })!,
      "content-type": "application/json" });
    try {
      // The driving CLI, the fence's own pane, anyone: no masked screenshot, no readout. Clicks and typing stay.
      for (const paneId of ["pane:cliterminal1", PROTECTED, OTHER]) {
        expect((await fences.inject({ method: "POST", url: "/api/cli/browser/actions", headers: as(paneId), payload: { actions: [{ targetPaneId: PROTECTED, action: { type: "masked_screenshot" } }] } })).json().error.code, paneId).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
        expect((await fences.inject({ method: "POST", url: "/api/cli/browser/commands", headers: as(paneId), payload: { targetPaneId: PROTECTED, command: { type: "PAGE_READOUT" } } })).json().error.code, paneId).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
      }
      expect((await fences.inject({ method: "POST", url: "/api/cli/browser/actions", headers: as("pane:cliterminal1"), payload: { actions: [{ targetPaneId: PROTECTED, action: { type: "click" } }] } })).statusCode).toBe(200);
      // The code fill that confirms the enrolment names a viewer: the page still shows the key, so the fence stays blind.
      await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" }, "cli:cli_session:vault01");
      expect(rows.get(PROTECTED)!.fill.viewer).toBe(VAULT_BLIND_FENCE);
    } finally { await fences.close(); }
  });
});

describe("Vault fill path for agents and Nous", () => {
  async function bridgeApp(options: { access?: boolean; origin?: string; approvalMode?: "ASSIST" | "FULL"; agentUse?: boolean; grants?: string[][];
    hostStatus?: "FILLED" | "SUBMITTED" | "BLOCKED"; signup?: (request: { certificate: unknown }) => { status: "FILLED" | "BLOCKED"; reason: string | null }; delegation?: false; autoGrantRefusal?: string;
    /** What the Browser Host reports with the status (hosts since 2026-10-22): a value entered the page; the document the fill ran in. */
    hostTyped?: boolean; hostDocument?: string;
    /** The CDP proxy's document marks: whether an agent session scripted the document (absent: the host reloads every time). */
    documentDirty?: (paneId: string, targetId: string, document: string | null) => boolean;
    documentDirtiedBy?: (paneId: string, targetId: string, document: string | null) => string | null;
    paneLatchedBy?: (paneId: string) => Promise<string | null>;
    /** The CDP proxy's opener check (plan clipboard:OdYpBa584LNU step 1). */
    openerDirtiedBy?: (pane: Pane, targetId: string, closeTabs?: string[]) => Promise<string | null>;
    /** Whether the host says it takes freshDocument (default: when the marks are given); an older host never gets the field. */
    hostAcceptsFresh?: boolean;
    /** Whether the host says it takes a generate policy (queue item 37: after its guarded restart). */
    hostTakesPolicy?: boolean;
    /** The item is a payment card (plan clipboard:qf0P640vyLp2); hostCards: the host fills cards. */
    card?: boolean; hostCards?: boolean;
    /** The host reads a setup QR (mode OTP_QR, nous_msg:cb10eefe6cc544e7af63ff64); otpQrStatus: what it answers. */
    hostOtpQr?: boolean; otpQrStatus?: "SAVED" | "BLOCKED";
    /** The host reads a key off the page (mode KEY_CAPTURE, operator 18/12); keyCaptureStatus: what it answers. */
    hostKeyCapture?: boolean; keyCaptureStatus?: "SAVED" | "BLOCKED";
    /** The browser's tabs (the flow hold, nous_msg:722364f3); absent: the browser lists none. */
    tabs?: { activePageId: string; pages: Array<{ pageId: string; isActive: boolean; url?: string }> } } = {}) {
    const repository = fakeRepository();
    const { body } = await enrollment((await generateVaultTransportKey()).publicKey, "user:alice");
    const { sealedServerShare: _sealed, ...rest } = body;
    await repository.enroll("user:alice", { ...rest, serverShareEnvelope: await sealVaultEnvelope(vaultRandomBytes(32), vaultRandomBytes(32), { ownerUserId: "user:alice", vaultId: body.vaultId, keyVersion: 1, purpose: "SERVER_SHARE" }) });
    if (options.access !== false) await repository.enableAgentAccess("user:alice");
    const inbox = await generateVaultTransportKey();
    await repository.setInbox("user:alice", { publicKey: vaultBase64url.encode(inbox.publicKey), privateKeyEnvelope: {} });
    const record = await itemRecord("user:alice", body.vaultId);
    const kind = options.card ? { origins: [], fieldRoles: [...VAULT_CARD_ROLES], card: { brand: "VISA", last4: "4242" } } : { origins: [LOGIN] };
    await repository.saveItem("user:alice", { ...record, metadata: { ...record.metadata, ...kind, policy: { ...record.metadata.policy, agentUse: options.agentUse ?? true } } });
    const handle = record.metadata.id;
    const delegated = options.card ? { origins: [], fields: [...VAULT_CARD_ROLES], submit: false } : { origins: [LOGIN], fields: ["USERNAME", "PASSWORD"], submit: true };
    if (options.delegation !== false) await repository.createDelegation("user:alice", { keyEnvelope: { sealed: "key" },
      fillEnvelopes: { [handle]: Object.fromEntries(delegated.fields.filter((field) => field !== "USERNAME").map((field) => [field, { sealed: "field" }])) },
      certificate: { claims: { generation: 1, vaultId: body.vaultId, items: [{ handle, ...delegated, approvalMode: options.approvalMode ?? "FULL" }] } } });
    for (const sites of options.grants ?? []) {
      await repository.addSignupGrant("user:alice", { claims: { grantId: newVaultHandle("vault_grant"), ownerUserId: "user:alice", sites, dailyCap: 3, issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString() } });
    }
    const { protection, rows } = memoryProtection();
    const issueUse = vi.fn(async () => ({ capability: { claims: "signed by the broker" } }));
    const signupAutoGrant = vi.fn(async () => {
      if (options.autoGrantRefusal) throw new VaultBrokerRefusedError(options.autoGrantRefusal);
      return { certificate: { claims: "minted by the broker" } };
    });
    const fenceAtRead: Array<{ viewer?: string } | undefined> = [];
    const sealed = { v: 1, alg: "X25519-HKDF-A256GCM", purpose: "TRANSPORT", keyVersion: 1, epk: "E".repeat(43), nonce: "N".repeat(16), ct: "C".repeat(40) };
    const vaultFill = vi.fn(async (_pane: unknown, request: { mode: string; certificate?: unknown }) => {
      // Like the real Browser Host: a SIGNUP request with any key its strict schema does not know is refused (the certificate is the broker's to check).
      const { certificate: _certificate, ...signup } = request;
      if (request.mode === "SIGNUP" && !vaultHostSignupRequestSchema.omit({ certificate: true }).safeParse(signup).success) {
        return { status: "BLOCKED" as const, reason: "BAD_REQUEST", sealedGenerated: null };
      }
      // Like the real host's OTP_QR: the page's key sealed to the inbox, nothing else.
      if (request.mode === "OTP_QR") {
        const qr = request as unknown as { inboxPublicKey: string; ownerUserId: string; vaultId: string };
        return options.otpQrStatus === "BLOCKED" ? { status: "BLOCKED" as const, reason: "QR_NOT_FOUND", sealedGenerated: null }
          : { status: "SAVED" as const, reason: null, sealedGenerated: await sealToVaultPublicKey(vaultBase64url.decode(qr.inboxPublicKey), new TextEncoder().encode(OTP_KEY), { ownerUserId: qr.ownerUserId, vaultId: qr.vaultId, keyVersion: 1 }) };
      }
      // Like the real host's KEY_CAPTURE: the page's key sealed to the API's one-time reply key; `fenceAtRead`: the pane's fence then.
      if (request.mode === "KEY_CAPTURE") {
        const capture = request as unknown as { replyPublicKey: string; ownerUserId: string; vaultId: string };
        fenceAtRead.push(rows.get(PROTECTED)?.fill as { viewer?: string } | undefined);
        return options.keyCaptureStatus === "BLOCKED" ? { status: "BLOCKED" as const, reason: "KEY_NOT_FOUND", sealedGenerated: null }
          : { status: "SAVED" as const, reason: null, sealedGenerated: await sealToVaultPublicKey(vaultBase64url.decode(capture.replyPublicKey), new TextEncoder().encode(CAPTURED_KEY), { ownerUserId: capture.ownerUserId, vaultId: capture.vaultId, keyVersion: 1 }) };
      }
      const reported = { ...(options.hostTyped !== undefined ? { typed: options.hostTyped } : {}), ...(options.hostDocument ? { document: options.hostDocument } : {}) };
      if (request.mode === "SIGNUP" && options.signup) { const answer = options.signup(request as { certificate: unknown }); return { ...answer, sealedGenerated: answer.status === "FILLED" ? sealed : null, ...reported }; }
      const status = options.hostStatus ?? "FILLED";
      return { status, reason: status === "FILLED" ? null : "FIELD_NOT_FOUND", sealedGenerated: status === "FILLED" && (request.mode === "GENERATE" || request.mode === "SIGNUP") ? sealed : null, ...reported };
    });
    const vaultTarget = vi.fn(async () => page({ origin: options.origin ?? LOGIN, ...((options.hostAcceptsFresh ?? Boolean(options.documentDirty)) ? { freshDocument: true } : {}),
      ...(options.hostTakesPolicy ? { generatePolicy: true } : {}), ...(options.hostCards ? { cards: true } : {}), ...(options.hostOtpQr ? { otpQr: true } : {}), ...(options.hostKeyCapture ? { keyCapture: true } : {}) }));
    const tabsState = options.tabs;
    const activatePage = vi.fn(async (_pane: Pane, pageId: string) => { tabsState!.activePageId = pageId; });
    const browserTabs = tabsState ? { listPages: async () => tabsState, activatePage } : {};
    const panes = [{ id: "pane:cliterminal1", roomId: "room:vaultroom1", mode: "TERMINAL", isClosed: false }, { id: PROTECTED, roomId: "room:vaultroom1", mode: "BROWSER", isClosed: false },
      { id: OTHER, roomId: "room:vaultroom1", mode: "BROWSER", isClosed: false }, { id: "pane:bobsbrowser", roomId: "room:vaultroom1", mode: "BROWSER", isClosed: false }] as Pane[];
    const siteSignins = new InMemorySiteSigninsRepository();
    // The connector seal, reversible here so a test can read what was kept.
    const crypto = { seal: (value: string, context: string) => `${context}|${value}`, open: (sealedValue: string, context: string) => sealedValue.slice(context.length + 1) };
    const agent = createVaultAgent({ siteSignins, paneAccount: async () => "google:synthetic", repository, crypto: crypto as never, broker: { issueUse, signupAutoGrant } as never, protection, browser: { vaultTarget, vaultFill, ...browserTabs }, listPanes: async () => panes,
      paneOwner: async (paneId) => paneId === "pane:bobsbrowser" ? "user:bob" : "user:alice", documentDirty: options.documentDirty, documentDirtiedBy: options.documentDirtiedBy, paneLatchedBy: options.paneLatchedBy, openerDirtiedBy: options.openerDirtiedBy });
    const vault = { repository, protection, broker: { issueUse }, agent } as unknown as VaultModule;
    const app = Fastify();
    registerVaultAgentBridge(app, vault, { store: { getRoom: () => ({ ownerUserId: "user:alice" }) }, requireBridge: async () => ({ claims: { roomId: "room:vaultroom1", paneId: "pane:cliterminal1", cliSessionId: "cli_session:vault01" } }) });
    const post = (path: string, payload: unknown) => app.inject({ method: "POST", url: `/api/cli/space-vault/${path}`, payload: payload as never });
    const fill = (patch: Record<string, unknown> = {}) => post("fill", { handle, fields: ["PASSWORD"], ...patch });
    const generate = (purpose: "NEW_ACCOUNT" | "CHANGE_PASSWORD") => post("generate-fill",
      purpose === "CHANGE_PASSWORD" ? { purpose, handle, roles: ["NEW_PASSWORD", "CONFIRM_PASSWORD"] } : { purpose, label: "Synthetic new", username: "synthetic@example.com" });
    const audits = async () => (await repository.listAudit("user:alice", { limit: 50 })).map((entry) => entry.event);
    return { app, post, fill, generate, siteSignins, fenceAtRead, protection, issueUse, signupAutoGrant, vaultFill, vaultTarget, activatePage, audits, repository, rows, sealed, handle, inbox, vault, vaultId: body.vaultId };
  }

  it("refuses a password reset while the stored sign-in works, unless the operator's order is passed (nous_msg:fe72e061)", async () => {
    const changed = await bridgeApp({ grants: [[LOGIN]], hostTakesPolicy: true });
    try {
      const reset = (patch: Record<string, unknown> = {}) => changed.post("generate-fill", { purpose: "CHANGE_PASSWORD", handle: changed.handle, ...patch });
      // A SUCCESS in the last 30 days: refused with Space's sentence, and the host never asked.
      await changed.siteSignins.record("user:alice", { site: LOGIN, accountLabel: "main", outcome: "SUCCESS", method: "VAULT_LOGIN" }, "cli:test");
      const refused = (await reset()).json();
      expect(refused).toMatchObject({ status: "BLOCKED", reason: "SIGNIN_WORKS" });
      expect(refused.message).toMatch(/^Stored sign-in works \(SUCCESS \d{4}-\d{2}-\d{2}, method VAULT_LOGIN\)\. Sign in with it; a reset needs the operator's explicit order\.$/);
      expect(changed.vaultFill).not.toHaveBeenCalled();
      // The operator's order goes ahead and is audited, in the Vault audit and in the site's record.
      expect((await reset({ operatorOrder: "nous_msg:fe72e061203043b6af2039e9" })).json()).toMatchObject({ status: "FILLED", reason: "OPERATOR_ORDER" });
      expect(await changed.audits()).toContainEqual(expect.objectContaining({ action: "GENERATE", result: "FILLED", reason: "OPERATOR_ORDER" }));
      expect((await changed.siteSignins.get("user:alice", LOGIN))!.history.map((event) => event.reason))
        .toContain("Password reset on the operator's order nous_msg:fe72e061203043b6af2039e9");
    } finally { await changed.app.close(); }
  });

  it("lets a sign-up on another subdomain's store past a sibling store's working sign-in, and refuses one for the same store (GoAffPro 30/11)", async () => {
    const STORE = "https://store-b.login.example";
    const other = await bridgeApp({ grants: [[STORE]], origin: STORE, hostTakesPolicy: true });
    try {
      // The domain's record holds the working login of https://login.example (the fixture item's only origin).
      await other.siteSignins.record("user:alice", { site: LOGIN, accountLabel: "main", outcome: "SUCCESS", method: "VAULT_LOGIN", vaultHandle: other.handle }, "cli:test");
      expect((await other.generate("NEW_ACCOUNT")).json()).toMatchObject({ status: "FILLED" });
      // The new store's reset lands in its own record; the sibling's record and its login handle stay as they were.
      expect((await other.siteSignins.get("user:alice", STORE, "store-b.login.example"))!.history.map((event) => event.outcome)).toEqual(["CHANGED"]);
      expect(await other.siteSignins.get("user:alice", LOGIN)).toMatchObject({ vaultHandle: other.handle, successCount: 1 });
      // That store's own working sign-in refuses another sign-up there.
      await other.siteSignins.record("user:alice", { site: STORE, accountLabel: "store-b.login.example", outcome: "SUCCESS", method: "VAULT_LOGIN" }, "cli:test");
      expect((await other.generate("NEW_ACCOUNT")).json()).toMatchObject({ status: "BLOCKED", reason: "SIGNIN_WORKS" });
    } finally { await other.app.close(); }
    // A sign-up on the stored login's own host stays refused.
    const same = await bridgeApp({ grants: [[LOGIN]], hostTakesPolicy: true });
    try {
      await same.siteSignins.record("user:alice", { site: LOGIN, accountLabel: "main", outcome: "SUCCESS", method: "VAULT_LOGIN", vaultHandle: same.handle }, "cli:test");
      expect((await same.generate("NEW_ACCOUNT")).json()).toMatchObject({ status: "BLOCKED", reason: "SIGNIN_WORKS" });
      expect(same.vaultFill).not.toHaveBeenCalled();
    } finally { await same.app.close(); }
  });

  it("keeps each SuccessFactors company's sign-in apart by the live page's company (ČSOB and Allianz, 23/12)", async () => {
    const SF = "https://career5.successfactors.eu";
    const at = (query: string, origin = SF) => bridgeApp({ grants: [[SF]], origin, hostTakesPolicy: true,
      tabs: { activePageId: "target-1", pages: [{ pageId: "target-1", isActive: true, url: `${SF}/career${query}` }] } });
    /** The domain record holds another company's working login, whose label names that company. */
    const allianz = async (app: Awaited<ReturnType<typeof at>>, label = "Allianz careers (SuccessFactors AZGROUPPROD)") => {
      await app.repository.addPending("user:alice", { id: newVaultHandle("vault_pending"), kind: "NEW_ACCOUNT", handle: "vault_item:allianz", label, origin: SF,
        sealedUsername: null, sealedPassword: null, paneId: null, createdAt: new Date().toISOString(), loginPage: null } as never);
      await app.siteSignins.record("user:alice", { site: SF, accountLabel: "main", outcome: "SUCCESS", method: "VAULT_LOGIN", vaultHandle: "vault_item:allianz" }, "cli:test");
    };
    const works = { status: "BLOCKED", reason: "SIGNIN_WORKS" };
    const other = await at("?company=C0016941732P&lang=en");
    try {
      await allianz(other);
      const created = (await other.generate("NEW_ACCOUNT")).json();
      expect(created).toMatchObject({ status: "FILLED" });
      expect(created.next).toContain('accountLabel "C0016941732P"');
      expect((await other.siteSignins.get("user:alice", SF, "C0016941732P"))!.history.map((event) => event.outcome)).toEqual(["CHANGED"]);
      expect(await other.siteSignins.get("user:alice", SF)).toMatchObject({ vaultHandle: "vault_item:allianz", successCount: 1 });
      // Once its own sign-in works, that company is refused too.
      await other.siteSignins.record("user:alice", { site: SF, accountLabel: "C0016941732P", outcome: "SUCCESS" }, "cli:test");
      expect((await other.generate("NEW_ACCOUNT")).json()).toMatchObject(works);
    } finally { await other.app.close(); }
    // The same company (any case), no company, and a tab that is on another origin than the fill: the domain record refuses.
    for (const [query, origin] of [["?company=azgroupprod", SF], ["", SF], ["?company=C0016941732P", "https://career2.successfactors.eu"]] as const) {
      const same = await at(query, origin);
      try {
        await allianz(same);
        if (origin !== SF) await same.siteSignins.record("user:alice", { site: SF, accountLabel: new URL(origin).host, outcome: "SUCCESS", method: "VAULT_LOGIN" }, "cli:test");
        expect((await same.generate("NEW_ACCOUNT")).json(), query).toMatchObject(works);
        expect(same.vaultFill).not.toHaveBeenCalled();
      } finally { await same.app.close(); }
    }
    // An older record whose login's label lacks the id: its notes name the company, or it counts as another company's (Nous's decision 23/12).
    for (const [notes, answer] of [["Allianz candidate account, company=AZGROUPPROD", works], [undefined, { status: "FILLED" }]] as const) {
      const legacy = await at("?company=AZGROUPPROD");
      try {
        await allianz(legacy, "Allianz careers");
        if (notes) await legacy.siteSignins.record("user:alice", { site: SF, accountLabel: "main", outcome: "CHANGED", notes }, "cli:test");
        expect((await legacy.generate("NEW_ACCOUNT")).json(), notes).toMatchObject(answer);
      } finally { await legacy.app.close(); }
    }
    // An unusual tab address falls back to the domain record instead of failing the call.
    const odd = await bridgeApp({ grants: [[SF]], origin: SF, hostTakesPolicy: true, tabs: { activePageId: "target-1", pages: [{ pageId: "target-1", isActive: true, url: "not a url" }] } });
    try {
      await allianz(odd);
      expect((await odd.generate("NEW_ACCOUNT")).json()).toMatchObject(works);
    } finally { await odd.app.close(); }
    // An unknown main login that does not work is no reason to keep the company out of its own record.
    const failed = await at("?company=C0016941732P");
    try {
      await failed.siteSignins.record("user:alice", { site: SF, accountLabel: "main", outcome: "FAILURE", method: "VAULT_LOGIN" }, "cli:test");
      expect((await failed.generate("NEW_ACCOUNT")).json()).toMatchObject({ status: "FILLED" });
      expect((await failed.siteSignins.list("user:alice")).map((row) => row.accountLabel)).toContain("C0016941732P");
    } finally { await failed.app.close(); }
    // 24/12: a main record whose login left the Vault counts as another company's, unless its notes name this one.
    for (const [query, answer] of [["?company=C0016941732P", { status: "FILLED" }], ["?company=AZGROUPPROD", works]] as const) {
      const gone = await at(query);
      try {
        await gone.siteSignins.record("user:alice", { site: SF, accountLabel: "main", outcome: "SUCCESS", method: "VAULT_LOGIN", vaultHandle: "vault_item:gone", notes: "Allianz AZGROUPPROD" }, "cli:test");
        expect((await gone.generate("NEW_ACCOUNT")).json(), query).toMatchObject(answer);
      } finally { await gone.app.close(); }
    }
    // A working main record without a Vault login (SSO) keeps guarding.
    const unknown = await at("?company=C0016941732P");
    try {
      await unknown.siteSignins.record("user:alice", { site: SF, accountLabel: "main", outcome: "SUCCESS", method: "VAULT_LOGIN" }, "cli:test");
      expect((await unknown.generate("NEW_ACCOUNT")).json()).toMatchObject(works);
    } finally { await unknown.app.close(); }
  });

  it("still refuses a password change on a company's page while the domain's or the company's sign-in works", async () => {
    const SF = "https://career5.successfactors.eu";
    for (const accountLabel of ["main", "C0016941732P"]) {
      const app = await bridgeApp({ origin: SF, hostStatus: "SUBMITTED", hostTakesPolicy: true, tabs: { activePageId: "target-1", pages: [{ pageId: "target-1", isActive: true, url: `${SF}/career?company=C0016941732P` }] } });
      try {
        const claims = (await app.repository.getActiveDelegation("user:alice"))!.certificate.claims;
        claims.items[0]!.origins.push(SF);
        await app.siteSignins.record("user:alice", { site: SF, accountLabel, outcome: "SUCCESS", method: "VAULT_LOGIN", vaultHandle: app.handle }, "cli:test");
        expect((await app.generate("CHANGE_PASSWORD")).json(), accountLabel).toMatchObject({ status: "BLOCKED", reason: "SIGNIN_WORKS" });
        // A submitted fill there is an attempt on the record that guards the page.
        expect((await app.fill({ submit: true })).json(), accountLabel).toMatchObject({ status: "SUBMITTED" });
        expect((await app.siteSignins.get("user:alice", SF, accountLabel))!.pendingAttempt, accountLabel).toMatchObject({ vaultHandle: app.handle });
      } finally { await app.app.close(); }
    }
  });

  it("records a submitted Vault login as pending, without claiming sign-in success", async () => {
    const {app, fill, siteSignins, handle} = await bridgeApp({hostStatus: "SUBMITTED"});
    try {
      expect((await fill({submit:true})).json()).toMatchObject({status:"SUBMITTED"});
      const signin = await siteSignins.get("user:alice", LOGIN);
      expect(signin).toMatchObject({method:"VAULT_LOGIN",successCount:0,lastSuccessAt:null,pendingAttempt:{vaultHandle:handle,browserProfileId:"google:synthetic"}});
    } finally {await app.close();}
  });

  it("fills with no approval and no hourly limit, protecting the room's browser for the filled page", async () => {
    const { app, fill, issueUse, vaultFill, rows, audits } = await bridgeApp({ approvalMode: "ASSIST" });
    for (let index = 0; index < 8; index += 1) expect((await fill({ submit: true })).json()).toMatchObject({ status: "FILLED" });
    expect(issueUse).toHaveBeenCalledWith(expect.objectContaining({ paneId: PROTECTED, targetId: "target-1", frameId: "frame-1", origin: LOGIN, fields: ["PASSWORD"], submit: true, epoch: 1 }));
    expect(vaultFill).toHaveBeenCalledWith(expect.objectContaining({ id: PROTECTED }), expect.objectContaining({ mode: "FILL", keyEnvelope: { sealed: "key" } }), expect.any(String));
    expect(rows.get(PROTECTED)).toEqual({ owner: "user:alice", fill: { targetId: "target-1", origin: LOGIN, document: "doc-1", viewer: "cli:cli_session:vault01" } });
    expect((await audits())[0]).toMatchObject({ actor: "AGENT", action: "FILL", result: "FILLED", paneId: "pane:cliterminal1" });
    await app.close();
  });

  it("gives the CLI that filled the browser pane it drives the masked view of that page, nothing unmasked, and no other pane anything (13/11 Felix/Hugo)", async () => {
    const { fill, vault, app, rows, audits } = await bridgeApp();
    const answer = await fill({ submit: false });
    expect(answer.json()).toMatchObject({ status: "FILLED" });
    // The same fence the bridge just set, behind the real hook: the terminal pane filled PROTECTED, the room browser it drives.
    const fences = Fastify();
    registerVaultFences(fences, { protection: vault.protection, config });
    fences.post("/api/cli/browser/actions", async () => ({ ok: true }));
    fences.post("/api/cli/browser/commands", async () => ({ ok: true }));
    const as = (paneId: string, cliSessionId: string) => ({ [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: "room:vaultroom1", paneId, cliSessionId })!,
      "content-type": "application/json" });
    const filler = as("pane:cliterminal1", "cli_session:vault01");
    const action = (headers: Record<string, string>, type: string) => fences.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type } }] } });
    const readout = (headers: Record<string, string>) => fences.inject({ method: "POST", url: "/api/cli/browser/commands", headers,
      payload: { targetPaneId: PROTECTED, command: { type: "PAGE_READOUT" } } });
    // (a) The filling CLI gets the masked screenshot and the masked readout of the page it filled.
    expect((await action(filler, "masked_screenshot")).statusCode).toBe(200);
    expect((await readout(filler)).statusCode).toBe(200);
    // (b) Only masked: every read that could carry the filled value stays refused for it too, and no answer carries the value.
    for (const type of ["screenshot", "extract_text", "record", "diagnostics"]) expect((await action(filler, type)).json().error.code, type).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    expect(answer.body + JSON.stringify(rows.get(PROTECTED)) + JSON.stringify(await audits())).not.toContain(SENTINEL);
    // (c) By the viewer alone, any other pane or another CLI session in the same pane gets nothing (clicks stay open to it); the CLI pane
    // that drives the browser gets the masked view by the driver rule (the "drives the fenced browser pane" case).
    for (const other of [as(OTHER, "cli_session:other002"), as("pane:cliterminal2", "cli_session:other003"), as("pane:cliterminal1", "cli_session:later04")]) {
      expect((await action(other, "click")).statusCode).toBe(200);
      expect((await action(other, "masked_screenshot")).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
      expect((await readout(other)).json().error.code).toBe("VAULT_PROTECTED_SESSION_REQUIRED");
    }
    await fences.close();
    await app.close();
  });

  it("fills a card at any clean https checkout, never submitting, fenced and audited with where (plan clipboard:qf0P640vyLp2)", async () => {
    const checkout = "https://checkout.shop.example";
    const shop = await bridgeApp({ card: true, hostCards: true, origin: checkout });
    try {
      const answer = await shop.post("card-fill", { handle: shop.handle });
      expect(answer.json()).toEqual({ status: "FILLED", auditId: expect.stringMatching(/^vault_audit:/), reason: null });
      expect(shop.issueUse).toHaveBeenCalledWith(expect.objectContaining({ handle: shop.handle, origin: checkout, fields: [...VAULT_CARD_ROLES], submit: false, paneId: PROTECTED }));
      expect(shop.issueUse.mock.calls[0]![0]).not.toHaveProperty("generate");
      expect(shop.vaultFill).toHaveBeenCalledWith(expect.objectContaining({ id: PROTECTED }), expect.objectContaining({ mode: "CARD", fieldEnvelopes: expect.objectContaining({ CARD_NUMBER: { sealed: "field" } }) }), expect.any(String));
      expect((await shop.audits())[0]).toMatchObject({ actor: "AGENT", action: "FILL", result: "FILLED", itemId: shop.handle, origin: checkout, paneId: "pane:cliterminal1" });
      expect(shop.rows.get(PROTECTED)).toMatchObject({ owner: "user:alice", fill: { origin: checkout } });
      // The list names the card by brand and last four only; a site filter still lists it.
      expect((await shop.post("list", { site: "checkout.shop.example" })).json().items).toEqual([{ handle: shop.handle, label: "Synthetic", origins: [], fields: [...VAULT_CARD_ROLES], card: "VISA ••4242" }]);
      // A login fill with the card's handle asks for fields the card does not hold.
      expect((await shop.fill()).json()).toMatchObject({ status: "BLOCKED", reason: "NOT_DELEGATED" });
      expect(answer.body + JSON.stringify(await shop.audits())).not.toContain(SENTINEL);
    } finally { await shop.app.close(); }
    // An older host, a page that is not clean https, a login's handle: refused before the broker is asked, nothing fenced.
    for (const [options, status, reason] of [[{ card: true, origin: checkout }, "BLOCKED", "CARD_NEEDS_HOST_RESTART"],
      [{ card: true, hostCards: true, origin: "http://shop.example" }, "ORIGIN_MISMATCH", "CARD_NEEDS_HTTPS"], [{ card: true, hostCards: true, origin: "https://10.0.0.1" }, "ORIGIN_MISMATCH", "CARD_NEEDS_HTTPS"],
      [{ hostCards: true }, "BLOCKED", "NOT_A_CARD"], [{ card: true, hostCards: true, agentUse: false, origin: checkout }, "BLOCKED", "NOT_DELEGATED"]] as const) {
      const refused = await bridgeApp(options);
      try {
        expect((await refused.post("card-fill", { handle: refused.handle })).json(), reason).toMatchObject({ status, reason });
        expect(refused.issueUse).not.toHaveBeenCalled();
        expect(refused.vaultFill).not.toHaveBeenCalled();
        expect(refused.rows.size).toBe(0);
      } finally { await refused.app.close(); }
    }
  });

  it("refuses while agent access is off, at another origin, for a hidden item or another owner's browser, before the broker is asked", async () => {
    for (const [options, patch, status, reason] of [[{ access: false }, {}, "BLOCKED", "AGENT_ACCESS_OFF"], [{ origin: "https://evil.example" }, {}, "ORIGIN_MISMATCH", "ORIGIN_NOT_DELEGATED"],
      [{ agentUse: false }, {}, "BLOCKED", "NOT_DELEGATED"], [{}, { targetPaneId: "pane:bobsbrowser" }, "BLOCKED", "NO_BROWSER"],
      [{}, { targetPaneId: "pane:cliterminal1" }, "BLOCKED", "NO_BROWSER"]] as const) {
      const { app, fill, issueUse, audits, rows } = await bridgeApp(options);
      expect((await fill(patch)).json().status).toBe(status);
      expect((await audits())[0]).toMatchObject({ reason });
      expect(issueUse).not.toHaveBeenCalled();
      expect(rows.size).toBe(0);
      await app.close();
    }
  });

  it("fills the named browser pane, and leaves a browser unprotected when the fill typed nothing", async () => {
    const named = await bridgeApp();
    expect((await named.fill({ targetPaneId: OTHER })).json().status).toBe("FILLED");
    expect(named.vaultFill).toHaveBeenCalledWith(expect.objectContaining({ id: OTHER }), expect.anything(), expect.any(String));
    await named.app.close();
    const failed = await bridgeApp({ hostStatus: "BLOCKED" });
    expect((await failed.fill()).json().status).toBe("BLOCKED");
    expect(failed.rows.size).toBe(0);
    await failed.app.close();
  });

  it("keeps the fence when the host typed before it failed, and follows the document the host reloaded into (Vault review 2026-10-22)", async () => {
    // A failed fill whose scrub may not have reached the value: the browser stays fenced; the agent's answer stays the fixed shape.
    const typed = await bridgeApp({ hostStatus: "BLOCKED", hostTyped: true });
    expect((await typed.fill()).json()).toEqual({ status: "BLOCKED", auditId: expect.stringMatching(/^vault_audit:/), reason: "FIELD_NOT_FOUND" });
    expect(typed.rows.get(PROTECTED)).toMatchObject({ owner: "user:alice", fill: { targetId: "target-1", origin: LOGIN } });
    await typed.app.close();
    // The host reloads the page before typing: the fence moves to that document instead of lifting on the next release check.
    const reloaded = await bridgeApp({ hostDocument: "doc-2" });
    expect((await reloaded.fill()).json().status).toBe("FILLED");
    expect(reloaded.rows.get(PROTECTED)).toEqual({ owner: "user:alice", fill: { targetId: "target-1", origin: LOGIN, document: "doc-2", viewer: "cli:cli_session:vault01" } });
    await reloaded.app.close();
    // NEW_ACCOUNT through the sign-up path reports the same way.
    const signup = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "BLOCKED", reason: "FOCUS_LOST" }), hostTyped: true });
    expect((await signup.generate("NEW_ACCOUNT")).json().status).toBe("BLOCKED");
    expect(signup.rows.get(PROTECTED)).toBeDefined();
    await signup.app.close();
  });

  it("lets an agent close the named opener after a refused fill while earlier secrets stay fenced (Nous 1/12)", async () => {
    let closed = false;
    const locked = await bridgeApp({ documentDirty: () => true, openerDirtiedBy: async (_pane, _targetId, closeTabs) => {
      if (closed) return null;
      closeTabs?.push("target-9");
      return "Runtime.evaluate";
    } });
    registerVaultFences(locked.app, { protection: locked.vault.protection, config });
    locked.app.post("/api/cli/browser/actions", async () => ({ ok: true }));
    locked.app.post("/api/cli/browser/commands", async (request) => {
      const { command } = request.body as { command: { type: string; pageId: string } };
      if (command.type === "CLOSE_PAGE" && command.pageId === "target-9") closed = true;
      return { activePageId: "target-1", pages: [{ pageId: "target-1", kind: "page", isActive: true, url: LOGIN, title: SENTINEL }] };
    });
    const earlier = { targetId: "target-0", origin: LOGIN, document: "doc-0", viewer: VAULT_BLIND_FENCE };
    locked.rows.set(PROTECTED, { owner: "user:alice", fill: earlier });
    const headers = { [cliBrowserBridgeTokenHeader]: agentToken("pane:cliterminal1") };
    const read = () => locked.app.inject({ method: "POST", url: "/api/cli/browser/actions", headers,
      payload: { actions: [{ targetPaneId: PROTECTED, action: { type: "extract_text" } }] } });
    try {
      const refused = (await locked.fill()).json();
      expect(refused).toMatchObject({ status: "BLOCKED", reason: "OPENER_TAB_SCRIPTED", dirtiedBy: "Runtime.evaluate", closeTabs: ["target-9"] });
      expect(refused.next).toContain("space_browser_tab_close");
      expect(locked.vaultFill).not.toHaveBeenCalled();
      expect(await locked.vault.protection.fencedTargets(PROTECTED)).toContain("target-0");
      expect(await locked.vault.protection.viewerOf(PROTECTED)).toBe(VAULT_BLIND_FENCE);
      expect((await read()).statusCode).toBe(409);
      const answer = await locked.app.inject({ method: "POST", url: "/api/cli/browser/commands", headers,
        payload: { targetPaneId: PROTECTED, command: { type: "CLOSE_PAGE", pageId: refused.closeTabs[0] } } });
      expect(answer.statusCode).toBe(200);
      expect(closed).toBe(true);
      expect(answer.json()).toEqual({ activePageId: "target-1", pages: [{ pageId: "target-1", kind: "page", isActive: true }] });
      expect(answer.body).not.toContain(SENTINEL);
      expect((await read()).statusCode).toBe(409);
      expect((await locked.fill()).json()).toMatchObject({ status: "FILLED" });
      expect(locked.vaultFill.mock.calls[0]![1]).toMatchObject({ freshDocument: true });
      expect(await locked.vault.protection.fencedTargets(PROTECTED)).toContain("target-0");
    } finally { await locked.app.close(); }
  });

  it("tells the host whether the document needs a reload from the CDP proxy's marks, and passes the host's reason to the agent (Vault review 2026-10-22)", async () => {
    // No marks known (no proxy): the request carries no freshDocument, so the host reloads (its safe default).
    const unknown = await bridgeApp();
    await unknown.fill();
    expect(unknown.vaultFill.mock.calls[0]![1]).not.toHaveProperty("freshDocument");
    await unknown.app.close();
    // A host from before the field (its target does not say it takes it) never gets it: its strict schema would refuse the fill.
    const older = await bridgeApp({ documentDirty: () => false, hostAcceptsFresh: false });
    await older.fill();
    expect(older.vaultFill.mock.calls[0]![1]).not.toHaveProperty("freshDocument");
    await older.app.close();
    // The proxy knows the document: clean means no reload, dirty means a fresh document first; sign-ups say it the same way.
    const asked: Array<[string, string, string | null]> = [];
    const clean = await bridgeApp({ documentDirty: (...args) => { asked.push(args); return false; } });
    await clean.fill();
    expect(asked).toEqual([[PROTECTED, "target-1", "doc-1"]]);
    expect(clean.vaultFill.mock.calls[0]![1]).toMatchObject({ mode: "FILL", freshDocument: false });
    expect((await clean.fill()).json()).not.toHaveProperty("reloaded");
    await clean.app.close();
    // Step 1 (probe 1/12: a script in the opener read a same-origin popup's password, also after the popup reloaded): no fill, the fence lifts.
    const asks: string[] = [];
    const opened = await bridgeApp({ documentDirty: () => false, openerDirtiedBy: async (pane, targetId) => { asks.push(`${pane.id} ${targetId} ${opened.rows.has(PROTECTED)}`); return "Runtime.evaluate"; } });
    expect((await opened.fill()).json()).toMatchObject({ status: "BLOCKED", reason: "OPENER_TAB_SCRIPTED", dirtiedBy: "Runtime.evaluate" });
    expect(asks).toEqual([`${PROTECTED} target-1 true`]);
    expect(opened.vaultFill).not.toHaveBeenCalled();
    expect(opened.rows.has(PROTECTED)).toBe(false);
    await opened.app.close();
    const unsure = await bridgeApp({ documentDirty: () => false, openerDirtiedBy: async () => { throw new Error("Chrome did not answer"); } });
    expect((await unsure.fill()).json()).toMatchObject({ status: "BLOCKED", reason: "OPENER_TAB_SCRIPTED" });
    await unsure.app.close();
    const alone = await bridgeApp({ documentDirty: () => false, openerDirtiedBy: async () => null });
    expect((await alone.fill()).json()).toMatchObject({ status: "FILLED" });
    await alone.app.close();
    // Plan clipboard:OdYpBa584LNU step B: the marks are read only once the fence is up (it closes the agent's CDP sockets first).
    const fencedFirst: boolean[] = [];
    const ordered = await bridgeApp({ documentDirty: () => { fencedFirst.push(ordered.rows.has(PROTECTED)); return false; } });
    await ordered.fill();
    expect(fencedFirst).toEqual([true]);
    await ordered.app.close();
    // R20-7 (30/10 13:15 BKK, Allianz: FILLED, nothing said, the reload had emptied every other field): a fill after a reload says so and why.
    const reloadedFill = await bridgeApp({ documentDirty: () => true, documentDirtiedBy: () => "Page.captureScreenshot" });
    expect((await reloadedFill.fill()).json()).toMatchObject({ reloaded: true, dirtiedBy: "Page.captureScreenshot" });
    await reloadedFill.app.close();
    const dirty = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "BLOCKED", reason: "FIELD_NOT_FOUND_AFTER_RELOAD" }), documentDirty: () => true });
    expect((await dirty.generate("NEW_ACCOUNT")).json()).toEqual({ status: "BLOCKED", auditId: expect.stringMatching(/^vault_audit:/), reason: "FIELD_NOT_FOUND_AFTER_RELOAD" });
    expect(dirty.vaultFill.mock.calls[0]![1]).toMatchObject({ mode: "SIGNUP", freshDocument: true });
    await dirty.app.close();
    // 28/10 (Workday and amazon.jobs sign-ups lost their step to the reload): the answer names the command that dirtied the page.
    const named = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "BLOCKED", reason: "FIELD_NOT_FOUND_AFTER_RELOAD" }), documentDirty: () => true,
      documentDirtiedBy: () => "Runtime.callFunctionOn" });
    expect((await named.generate("NEW_ACCOUNT")).json()).toEqual({ status: "BLOCKED", auditId: expect.stringMatching(/^vault_audit:/), reason: "FIELD_NOT_FOUND_AFTER_RELOAD",
      dirtiedBy: "Runtime.callFunctionOn" });
    await named.app.close();
    // 8/12 Vendora: a latched pane makes every page dirty, so a form_submit page refuses; the answer says only a browser restart helps.
    const resubmit = (latch: string | null) => bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "BLOCKED", reason: "RELOAD_WOULD_RESUBMIT" }), documentDirty: () => true,
      documentDirtiedBy: () => "Runtime.evaluate", paneLatchedBy: async () => latch });
    const latched = await resubmit("Runtime.evaluate");
    expect((await latched.generate("NEW_ACCOUNT")).json()).toEqual({ status: "BLOCKED", auditId: expect.stringMatching(/^vault_audit:/), reason: "RELOAD_WOULD_RESUBMIT",
      dirtiedBy: "Runtime.evaluate", next: VAULT_PANE_LATCHED_NEXT });
    await latched.app.close();
    const page = await resubmit(null);
    expect((await page.generate("NEW_ACCOUNT")).json()).not.toHaveProperty("next");
    await page.app.close();
  });

  it("passes a site's stated password rules only to a host that takes them; an older host stops the call with the reason (queue item 37)", async () => {
    const policy = { minLength: 8, maxLength: 18, symbols: "NONE" };
    const older = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "FILLED", reason: null }) });
    expect((await older.post("generate-fill", { purpose: "NEW_ACCOUNT", label: "Synthetic SuccessFactors", policy })).json())
      .toEqual({ status: "BLOCKED", auditId: expect.stringMatching(/^vault_audit:/), reason: "POLICY_NEEDS_HOST_RESTART" });
    expect(older.vaultFill).not.toHaveBeenCalled();
    // Without a policy the older host works as before.
    expect((await older.generate("NEW_ACCOUNT")).json().status).toBe("FILLED");
    expect(older.vaultFill.mock.calls[0]![1]).not.toHaveProperty("policy");
    await older.app.close();
    const restarted = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "FILLED", reason: null }), hostTakesPolicy: true });
    expect((await restarted.post("generate-fill", { purpose: "NEW_ACCOUNT", label: "Synthetic SuccessFactors", policy })).json().status).toBe("FILLED");
    expect(restarted.vaultFill.mock.calls[0]![1]).toMatchObject({ mode: "SIGNUP", policy });
    // 7/11 Oracle: a second password set at the same site waits until the first was filled and read back, and RESET_WAIT_MS.
    expect((await restarted.post("generate-fill", { purpose: "CHANGE_PASSWORD", handle: restarted.handle, policy: { maxLength: 16 } })).json())
      .toEqual({ status: "BLOCKED", auditId: expect.stringMatching(/^vault_audit:/), reason: "RESET_PENDING" });
    // A policy that names an impossible length never reaches the host.
    await restarted.post("generate-fill", { purpose: "NEW_ACCOUNT", label: "x", policy: { minLength: 20, maxLength: 10 } });
    expect(restarted.vaultFill).toHaveBeenCalledTimes(1);
    await restarted.app.close();
    const changed = await bridgeApp({ grants: [[LOGIN]], hostTakesPolicy: true });
    expect((await changed.post("generate-fill", { purpose: "CHANGE_PASSWORD", handle: changed.handle, policy: { maxLength: 16 } })).json().status).toBe("FILLED");
    expect(changed.vaultFill.mock.calls[0]![1]).toMatchObject({ mode: "GENERATE", policy: { maxLength: 16 } });
    await changed.app.close();
  });

  it("NEW_ACCOUNT runs under the site's signed grant, else one the broker mints from the delegation, through the Browser Host, into the inbox", async () => {
    const none = await bridgeApp({ grants: [["https://other.example"]], delegation: false });
    expect((await none.generate("NEW_ACCOUNT")).json().status).toBe("BLOCKED");
    expect((await none.audits())[0]).toMatchObject({ action: "GENERATE", result: "BLOCKED", reason: "NO_SIGNUP_GRANT" });
    expect(none.vaultFill).not.toHaveBeenCalled();
    await none.app.close();
    const capped = await bridgeApp({ autoGrantRefusal: "DAILY_CAP" });
    expect((await capped.generate("NEW_ACCOUNT")).json().status).toBe("RATE_LIMITED");
    expect((await capped.audits())[0]).toMatchObject({ action: "GENERATE", result: "RATE_LIMITED", reason: "DAILY_CAP" });
    expect(capped.vaultFill).not.toHaveBeenCalled();
    expect(capped.rows.size).toBe(0);
    await capped.app.close();
    const minted = await bridgeApp({ grants: [["https://other.example"]], signup: () => ({ status: "FILLED", reason: null }) });
    expect((await minted.generate("NEW_ACCOUNT")).json().status).toBe("FILLED");
    expect(minted.signupAutoGrant).toHaveBeenCalledWith({ ownerUserId: "user:alice", vaultId: minted.vaultId, certificate: expect.objectContaining({ claims: expect.objectContaining({ generation: 1 }) }), origin: LOGIN });
    expect(minted.vaultFill).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ mode: "SIGNUP", certificate: { claims: "minted by the broker" }, origin: LOGIN }), expect.any(String));
    const [created] = await minted.repository.listPending("user:alice");
    expect(created).toEqual(expect.objectContaining({ kind: "NEW_ACCOUNT", label: "Synthetic new", origin: LOGIN, sealedPassword: minted.sealed }));
    // The audit names the item the generated password becomes, so the dock's Activity can show which login it was.
    expect((await minted.audits())[0]).toMatchObject({ action: "GENERATE", result: "FILLED", itemId: created.handle });
    await minted.app.close();
    const granted = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "FILLED", reason: null }) });
    expect((await granted.generate("NEW_ACCOUNT")).json().status).toBe("FILLED");
    expect(granted.signupAutoGrant).not.toHaveBeenCalled();
    expect(granted.vaultFill).toHaveBeenLastCalledWith(expect.objectContaining({ id: PROTECTED }), expect.objectContaining({ mode: "SIGNUP", origin: LOGIN, targetId: "target-1", frameId: "frame-1", paneId: PROTECTED }), expect.any(String));
    expect(await granted.repository.listPending("user:alice")).toEqual([expect.objectContaining({ kind: "NEW_ACCOUNT", label: "Synthetic new", origin: LOGIN, sealedPassword: granted.sealed, paneId: PROTECTED })]);
    expect(granted.rows.has(PROTECTED)).toBe(true);
    await granted.app.close();
  });

  it("13/11 DCM: a retried sign-up waits for no reset and changes its own login instead of making a second item", async () => {
    const retry = await bridgeApp({ grants: [[LOGIN]], signup: () => ({ status: "FILLED", reason: null }) });
    expect((await retry.generate("NEW_ACCOUNT")).json().status).toBe("FILLED");
    expect((await retry.generate("NEW_ACCOUNT")).json().status).toBe("FILLED");
    const [first, second] = await retry.repository.listPending("user:alice");
    expect(first).toMatchObject({ kind: "NEW_ACCOUNT", origin: LOGIN });
    expect(second).toMatchObject({ kind: "CHANGE_PASSWORD", handle: first!.handle, origin: LOGIN });
    // A real reset at the site still waits (7/11 Oracle); another label is another account.
    expect((await retry.generate("CHANGE_PASSWORD")).json().reason).toBe("RESET_PENDING");
    expect((await retry.post("generate-fill", { purpose: "NEW_ACCOUNT", label: "Other account" })).json().reason).toBe("RESET_PENDING");
    await retry.app.close();
  });

  it("generates a changed password into the operator's inbox", async () => {
    const { app, generate, issueUse, vaultFill, repository, sealed, handle } = await bridgeApp();
    expect((await generate("CHANGE_PASSWORD")).json().status).toBe("FILLED");
    expect(issueUse).toHaveBeenCalledWith(expect.objectContaining({ fields: ["PASSWORD"], generate: { roles: ["NEW_PASSWORD", "CONFIRM_PASSWORD"], inboxPublicKey: expect.any(String) } }));
    expect(vaultFill).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mode: "GENERATE" }), expect.any(String));
    expect(await repository.listPending("user:alice")).toEqual([expect.objectContaining({ kind: "CHANGE_PASSWORD", handle, origin: LOGIN, sealedPassword: sealed, paneId: PROTECTED })]);
    await app.close();
  });

  it("saves a login an agent created sealed to the operator's inbox, and lists, reports and audits handles only", async () => {
    const { app, post, repository, inbox, handle, vaultId } = await bridgeApp();
    const saved = await post("save", { site: "https://shop.example/register?step=2", username: "synthetic@example.com", password: SENTINEL, label: "Synthetic shop" });
    expect(saved.json()).toEqual({ status: "SAVED", auditId: expect.stringMatching(/^vault_audit:/), reason: null });
    const [pending] = await repository.listPending("user:alice");
    expect(pending).toMatchObject({ kind: "NEW_ACCOUNT", label: "Synthetic shop", origin: "https://shop.example", paneId: "pane:cliterminal1" });
    expect((await repository.listAudit("user:alice", { limit: 1 }))[0]!.event).toMatchObject({ action: "ITEM_SAVE", result: "SAVED", itemId: pending!.handle });
    expect(JSON.stringify(pending)).not.toContain(SENTINEL);
    const open = async (envelope: unknown) => new TextDecoder().decode(await openWithVaultPrivateKey(inbox.privateKey, inbox.publicKey, envelope, { ownerUserId: "user:alice", vaultId, keyVersion: 1 }));
    expect(await open(pending!.sealedPassword)).toBe(SENTINEL);
    expect(await open(pending!.sealedUsername)).toBe("synthetic@example.com");
    expect((await post("save", { site: "https://shop.example", username: "only-a-name", label: "No password" })).json().status).toBe("SAVED");
    expect((await repository.listPending("user:alice"))[1]).toMatchObject({ sealedPassword: null });
    // This delegation carries no inbox key (signed before 2026-10-20), so the saved logins join only the next one; no answer
    // counts them as waiting for the operator (31/10).
    expect((await post("list", {})).json()).toEqual({ status: "LISTED", auditId: expect.any(String), items: [{ handle, label: "Synthetic", origins: [LOGIN], fields: ["USERNAME", "PASSWORD"] }] });
    expect((await post("status", {})).json()).toEqual({ status: "LISTED", auditId: expect.any(String), agentAccess: true, delegatedItems: 1 });
    const audit = (await post("audit", { limit: 5 })).json();
    expect(audit.entries.map((entry: { action: string; result: string }) => `${entry.action}:${entry.result}`)).toEqual(["AGENT_LIST:LISTED", "AGENT_LIST:LISTED", "ITEM_SAVE:SAVED", "ITEM_SAVE:SAVED"]);
    expect(JSON.stringify(audit)).not.toContain(SENTINEL);
    await app.close();
  });

  it("sets a saved login's login page by handle on its own site or registrable domain only, with no unlock, and lists it (nous_msg:cc5aba71)", async () => {
    const { app, post, repository, handle } = await bridgeApp();
    const before = await repository.getItem("user:alice", handle);
    expect((await post("save", { handle, loginPage: `${LOGIN}/portal-gui/login` })).json()).toMatchObject({ status: "SAVED", reason: null });
    const after = await repository.getItem("user:alice", handle);
    expect(after!.metadata.loginPage).toBe(`${LOGIN}/portal-gui/login`);
    expect({ dek: after!.dekEnvelope, fields: after!.fields }).toEqual({ dek: before!.dekEnvelope, fields: before!.fields });
    expect((await post("list", {})).json().items).toEqual([expect.objectContaining({ handle, loginPage: `${LOGIN}/portal-gui/login` })]);
    // 10/12 Canislog: another host of the same registrable domain is accepted (it fills there already); another site is refused, naming both.
    expect((await post("save", { handle, loginPage: "https://app.login.example/signin" })).json()).toMatchObject({ status: "SAVED", reason: null });
    expect((await repository.getItem("user:alice", handle))!.metadata.loginPage).toBe("https://app.login.example/signin");
    const other = (await post("save", { handle, loginPage: "https://app.login-eu.example/login" })).json();
    expect(other).toMatchObject({ status: "BLOCKED", reason: "LOGIN_PAGE_OTHER_SITE" });
    expect(other.message).toContain("https://app.login-eu.example");
    expect(other.message).toContain(LOGIN);
    expect(other.next).toContain("Vault dock");
    expect((await repository.getItem("user:alice", handle))!.metadata.loginPage).toBe("https://app.login.example/signin");
    expect((await post("save", { handle, loginPage: "not a page" })).json()).toMatchObject({ status: "BLOCKED", reason: "LOGIN_PAGE_OFF_SITE" });
    const audit = (await post("audit", { limit: 3 })).json().entries;
    expect(audit.map((entry: { reason: string | null }) => entry.reason)).toContain("LOGIN_PAGE_OTHER_SITE");
    expect((await post("save", { handle: newVaultHandle("vault_item"), loginPage: `${LOGIN}/login` })).json()).toMatchObject({ status: "BLOCKED", reason: "ITEM_NOT_FOUND" });
    expect((await post("save", { handle, loginPage: null })).json().status).toBe("SAVED");
    expect((await post("list", {})).json().items[0]).not.toHaveProperty("loginPage");
    // A new login carries its login page to the pending record the dock files.
    expect((await post("save", { site: "https://shop.example", username: "synthetic@example.com", label: "Shop", loginPage: "https://shop.example/login" })).json().status).toBe("SAVED");
    expect((await repository.listPending("user:alice"))[0]).toMatchObject({ origin: "https://shop.example", loginPage: "https://shop.example/login" });
    await app.close();
  });

  it("holds the browser for the flow's agent from the key capture to the confirm: another agent's fill waits, the holder's lands in the flow's tab (nous_msg:722364f3)", async () => {
    const tabs = { activePageId: "target-1", pages: [{ pageId: "target-1", isActive: true }] };
    const { app, post, fill, handle, vault, vaultFill, activatePage } = await bridgeApp({ hostOtpQr: true, tabs });
    try {
      expect((await post("otp-save", { handle, targetPaneId: PROTECTED })).json()).toMatchObject({ status: "SAVED" });
      expect(vault.protection.flowHold(PROTECTED)).toMatchObject({ holder: "cli:cli_session:vault01", tab: "target-1" });
      // Another agent opened a tab in the same browser and it came to front (Hugo's Y Combinator tab).
      tabs.pages.push({ pageId: "target-yc", isActive: false });
      tabs.activePageId = "target-yc";
      vaultFill.mockClear();
      expect(await vault.agent.call({ owner: "user:alice", paneId: "pane:cliterminal1", roomId: "room:vaultroom1", path: "fill", body: { handle, fields: ["PASSWORD"], targetPaneId: PROTECTED },
        traceId: "trace-hugo", viewer: "cli:cli_session:hugo01" })).toMatchObject({ status: "BLOCKED", reason: "BROWSER_HELD_BY_FLOW" });
      expect(vaultFill).not.toHaveBeenCalled();
      // The holder's confirm fill: the flow's tab comes back to front before the host types.
      expect((await fill({ targetPaneId: PROTECTED })).json()).toMatchObject({ status: "FILLED" });
      expect(activatePage).toHaveBeenCalledWith(expect.objectContaining({ id: PROTECTED }), "target-1", expect.any(String), { holderType: "AGENT", holderId: "cli:cli_session:vault01" });
      expect(activatePage.mock.invocationCallOrder[0]).toBeLessThan(vaultFill.mock.invocationCallOrder[0]!);
      // The flow's tab closed: the hold ends.
      tabs.pages = [{ pageId: "target-yc", isActive: true }];
      tabs.activePageId = "target-yc";
      expect((await vault.agent.call({ owner: "user:alice", paneId: "pane:cliterminal1", roomId: "room:vaultroom1", path: "fill", body: { handle, fields: ["PASSWORD"], targetPaneId: PROTECTED },
        traceId: "trace-hugo", viewer: "cli:cli_session:hugo01" })).reason).not.toBe("BROWSER_HELD_BY_FLOW");
    } finally { await app.close(); }
  });

  it("sets an existing login's authenticator from the setup QR in its page: the key is only sealed to the inbox, never in the answer, the audit or a view (nous_msg:cb10eefe6cc544e7af63ff64)", async () => {
    const { app, post, repository, inbox, handle, vaultId, vaultFill, rows } = await bridgeApp({ hostOtpQr: true });
    try {
      const saved = await post("otp-save", { handle, targetPaneId: PROTECTED });
      // 5bc4e6665c: SAVED says the swap is not done yet (the strict result schema answered 500 without `next`).
      expect(saved.json()).toEqual({ status: "SAVED", auditId: expect.stringMatching(/^vault_audit:/), reason: null, next: expect.stringContaining("Not done yet") });
      expect(saved.body).not.toContain(OTP_KEY);
      expect(vaultFill).toHaveBeenCalledWith(expect.objectContaining({ id: PROTECTED }), expect.objectContaining({ mode: "OTP_QR", origin: LOGIN, inboxPublicKey: expect.any(String) }), expect.any(String));
      const [pending] = await repository.listPending("user:alice");
      expect(pending).toMatchObject({ kind: "SET_OTP", handle, origin: LOGIN, sealedUsername: null, sealedPassword: null, paneId: PROTECTED });
      expect(JSON.stringify(pending)).not.toContain(OTP_KEY);
      expect(new TextDecoder().decode(await openWithVaultPrivateKey(inbox.privateKey, inbox.publicKey, pending!.sealedOtp, { ownerUserId: "user:alice", vaultId, keyVersion: 1 }))).toBe(OTP_KEY);
      const [audit] = await repository.listAudit("user:alice", { limit: 1 });
      expect(audit!.event).toMatchObject({ actor: "AGENT", action: "ITEM_SAVE", result: "SAVED", itemId: handle });
      expect(JSON.stringify(audit)).not.toContain(OTP_KEY);
      // The setup page shows the key as text: its fence lets no pane see it, not even masked.
      expect(rows.get(PROTECTED)!.fill.viewer).toBe(VAULT_BLIND_FENCE);
      // Another item's site, an unknown handle: refused before the host reads anything.
      vaultFill.mockClear();
      expect((await post("otp-save", { handle: newVaultHandle("vault_item"), targetPaneId: PROTECTED })).json()).toMatchObject({ status: "BLOCKED", reason: "ITEM_NOT_FOUND" });
      expect(vaultFill).not.toHaveBeenCalled();
    } finally { await app.close(); }
    for (const [options, expected] of [[{}, { status: "BLOCKED", reason: "OTP_QR_NEEDS_HOST_RESTART" }], [{ hostOtpQr: true, origin: "https://evil.example" }, { status: "ORIGIN_MISMATCH", reason: "ORIGIN_NOT_ITEM" }],
      [{ hostOtpQr: true, otpQrStatus: "BLOCKED" }, { status: "BLOCKED", reason: "QR_NOT_FOUND", next: expect.stringContaining("call save_totp_from_qr again") }], [{ hostOtpQr: true, access: false }, { status: "BLOCKED" }]] as const) {
      const other = await bridgeApp(options);
      try {
        expect((await other.post("otp-save", { handle: other.handle, targetPaneId: PROTECTED })).json()).toMatchObject(expected);
        expect(await other.repository.listPending("user:alice")).toEqual([]);
      } finally { await other.app.close(); }
    }
  });

  it("keeps a key a page shows once, read by the host behind a blind fence, also on a page fenced already: never in an answer, the audit or a view (operator 18/12, Stripe)", async () => {
    const { app, post, repository, vaultFill, rows, fenceAtRead, protection } = await bridgeApp({ hostKeyCapture: true });
    try {
      // The page is fenced already (a Vault fill signed in): the agent sees it masked only, and the capture still reads it.
      await protection.protect("user:alice", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" }, "cli:cli_session:vault01");
      const saved = await post("key-capture", { label: "Stripe secret key", near: "Secret key", targetPaneId: PROTECTED });
      expect(saved.json()).toEqual({ status: "SAVED", auditId: expect.stringMatching(/^vault_audit:/), reason: null, id: expect.stringMatching(/^vault_key:/) });
      expect(saved.body).not.toContain(CAPTURED_KEY);
      expect(vaultFill).toHaveBeenCalledWith(expect.objectContaining({ id: PROTECTED }), expect.objectContaining({ mode: "KEY_CAPTURE", origin: LOGIN, near: "Secret key", replyPublicKey: expect.any(String) }), expect.any(String));
      // The fence: blind (no masked view for any pane) before the host read the page, and after.
      expect(fenceAtRead).toEqual([expect.objectContaining({ viewer: VAULT_BLIND_FENCE })]);
      expect(rows.get(PROTECTED)!.fill).toMatchObject({ viewer: VAULT_BLIND_FENCE });
      // Kept for every agent, saved by the calling pane; only the connector seal holds the value.
      const [key] = await repository.listHandoffKeys("user:alice");
      expect(key).toMatchObject({ id: saved.json().id, label: "Stripe secret key", kept: true, expiresAt: null, savedBy: "pane:cliterminal1", hasValue: true });
      const taken = await repository.takeHandoffKey("user:alice", key!.id, "pane:cliterminal1");
      expect(taken!.valueSealed.endsWith(`|${CAPTURED_KEY}`)).toBe(true);
      const [audit] = await repository.listAudit("user:alice", { limit: 1 });
      expect(audit!.event).toMatchObject({ actor: "AGENT", action: "KEY_HANDOFF", result: "SAVED", origin: LOGIN });
      expect(JSON.stringify(audit)).not.toContain(CAPTURED_KEY);
      // Neither or both of selector and near: refused before the host reads anything.
      vaultFill.mockClear();
      for (const body of [{ label: "x" }, { label: "x", near: "a", selector: "#k" }]) expect((await post("key-capture", { ...body, targetPaneId: PROTECTED })).statusCode).toBeGreaterThanOrEqual(400);
      expect(vaultFill).not.toHaveBeenCalled();
    } finally { await app.close(); }
    // Another owner's fence is never taken over; an older host, a key not found and agent access off keep nothing.
    const elsewhere = await bridgeApp({ hostKeyCapture: true });
    try {
      await elsewhere.protection.protect("user:bob", PROTECTED, { targetId: "target-1", origin: LOGIN, document: "doc-1" }, "cli:cli_session:bob01");
      expect((await elsewhere.post("key-capture", { label: "x", near: "Secret key", targetPaneId: PROTECTED })).json()).toMatchObject({ status: "BLOCKED", reason: "PANE_PROTECTED_ELSEWHERE" });
      expect(elsewhere.vaultFill).not.toHaveBeenCalled();
    } finally { await elsewhere.app.close(); }
    for (const [options, expected] of [[{}, { status: "BLOCKED", reason: "KEY_CAPTURE_NEEDS_HOST_RESTART" }], [{ hostKeyCapture: true, keyCaptureStatus: "BLOCKED" }, { status: "BLOCKED", reason: "KEY_NOT_FOUND" }],
      [{ hostKeyCapture: true, access: false }, { status: "BLOCKED" }]] as const) {
      const other = await bridgeApp(options);
      try {
        expect((await other.post("key-capture", { label: "x", selector: "#key", targetPaneId: PROTECTED })).json()).toMatchObject(expected);
        expect(await other.repository.listHandoffKeys("user:alice")).toEqual([]);
      } finally { await other.app.close(); }
    }
  });

  it("gives Nous the same fill, list and save as the agents, by pane and handle only", async () => {
    const { createNousTools } = await import("../src/nous/tools.js");
    const { vault, vaultFill, rows, handle, app } = await bridgeApp();
    const room = { id: "room:vaultroom1", name: "Work" };
    const browser = { id: PROTECTED, roomId: room.id, paneName: "Login browser", title: "Login browser", mode: "BROWSER", isClosed: false };
    const tools = createNousTools({ rooms: async (owner: string) => owner === "user:alice" ? [room] : [], listPanes: async () => [browser], vault } as never);
    const ctx = { owner: "user:alice", turnId: "t", callId: "c", traceId: "trace" };
    const filled = await tools.execute("space_vault_fill", { room: "Work", pane: "Login browser", handle, fields: ["PASSWORD"], submit: true }, ctx);
    expect(filled).toMatchObject({ ok: true });
    expect(JSON.parse(filled.result)).toEqual({ status: "FILLED", auditId: expect.any(String), reason: null });
    expect(vaultFill).toHaveBeenCalledWith(expect.objectContaining({ id: PROTECTED }), expect.objectContaining({ mode: "FILL" }), "trace");
    expect(rows.has(PROTECTED)).toBe(true);
    expect(JSON.parse((await tools.execute("space_vault_list", {}, ctx)).result).items).toEqual([expect.objectContaining({ handle })]);
    const saved = await tools.execute("space_vault_save", { site: "https://shop.example", username: "nous@example.com", password: SENTINEL, label: "Shop" }, ctx);
    expect(JSON.parse(saved.result).status).toBe("SAVED");
    expect(saved.display).not.toContain(SENTINEL);
    // Another owner reaches neither the room nor the Vault; a value, URL or selector is not an argument.
    expect((await tools.execute("space_vault_fill", { room: "Work", pane: "Login browser", handle, fields: ["PASSWORD"] }, { ...ctx, owner: "user:bob" })).ok).toBe(false);
    expect((await tools.execute("space_vault_fill", { room: "Work", pane: "Login browser", handle, fields: ["PASSWORD"], url: "https://example.com" }, ctx)).result).toContain("Invalid arguments");
    expect((await tools.execute("space_vault_fill", { room: "Work", pane: "Login browser", handle, fields: ["USERNAME", "OTP"] }, ctx)).result).toContain("Invalid arguments");
    // fields ["OTP"] is the agents' totp-fill (Vault Authenticator, plan clipboard:3aH7Gpr9F-yJ): the code is typed from the item's key.
    const call = vi.fn(async () => ({ status: "FILLED", auditId: "a", reason: null }));
    const otpTools = createNousTools({ rooms: async () => [room], listPanes: async () => [browser], vault: { agent: { call } } } as never);
    expect((await otpTools.execute("space_vault_fill", { room: "Work", pane: "Login browser", handle, fields: ["OTP"], submit: true }, ctx)).ok).toBe(true);
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ path: "totp-fill", paneId: PROTECTED, body: { handle, submit: true, targetPaneId: PROTECTED } }));
    await app.close();
  });
});
