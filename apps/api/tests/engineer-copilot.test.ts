// SpaceApp Engineer Copilot service and routes (plan clipboard:Gi_zzOto4H1X S3): a duplicate submit returns duplicateOf; the lease runs many
// projects at once (operator 5/12 nous_msg:b777c810: 10+ in parallel) and skips held areas for the next project; expired leases go back to READY
// and BLOCKED after the third; the model pin refuses Sonnet, Sol and Flash and allows Astra only while Claude is shut; protected code waits for the operator.
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryEngineerCopilotRepository } from "@space/db";
import { InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { engineerCopilotPaneMetadataSchema, engineerProjectSubmitSchema, type EngineerEvent, type EngineerProject, type EngineerProjectSubmit, type Pane } from "@space/contracts";
import { createEngineerCopilotService } from "../src/engineer-copilot/service.js";
import { registerEngineerCopilotRoutes } from "../src/engineer-copilot/routes.js";
import Fastify from "fastify";
import { engineerModelAllowed } from "../src/engineer-copilot/model-pin.js";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { submitReady } from "./support/engineer-ready.js";

vi.setConfig({ testTimeout: 30_000 });
const OWNER = "user:operator";
const OPUS = { parallelLimit: 10, model: "claude:opus", claudeShut: false };
const brief = (title: string, areas: string[] = [], extra: Partial<EngineerProjectSubmit> = {}) => ({ kind: "FIX", title, brief: `Fix ${title}.`, source: "NOUS", areas, ...extra });

function fixture() {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Engineer", initialPaneCount: 0 });
  const lead = store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" });
  let clock = Date.parse("2026-12-05T10:00:00Z");
  const repository = new InMemoryEngineerCopilotRepository(() => new Date(clock).toISOString());
  const service = createEngineerCopilotService({ repository, store });
  const worker = (projectId: string) => store.updateEngineerCopilotMetadata(store.createPane({ roomId: room.id, title: "Engineer worker", mode: "TERMINAL", terminalRuntimeId: "cli:claude" }).id,
    engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId }));
  return { store, lead, service, repository, worker, tick: (minutes: number) => { clock += minutes * 60_000; } };
}

describe("Engineer Copilot service", () => {
  it("returns duplicateOf for a second submit with the same key and triages a project without areas", async () => {
    const { service, lead, tick } = fixture();
    const first = await service.submit(OWNER, brief("Queue timeout", [], { sourceRef: "nous_msg:abc" }));
    expect(first).toMatchObject({ duplicateOf: null, project: { status: "QUEUED" } });
    tick(1);
    expect(await service.submit(OWNER, brief("Queue timeout again", [], { sourceRef: "nous_msg:abc" }))).toMatchObject({ duplicateOf: first.project.id });
    expect((await service.events(OWNER, { projectId: first.project.id })).map((event) => event.type).sort()).toEqual(["DUPLICATE", "SUBMITTED"]);
    await expect(service.submit(OWNER, brief("Queue timeout on Astra", [], { sourceRef: "nous_msg:abc", model: "gpt-6-astra" }))).rejects.toThrow("set gpt-6-astra on it with space_engineer_triage");
    expect((await service.submit(OWNER, brief("Has areas", ["docs/**"]))).project.status).toBe("QUEUED");
    // 23/12 (152 of 251 cancelled projects were duplicates or already done): nothing leaves QUEUED without the lead's check.
    await expect(service.triage(OWNER, lead, first.project.id, { areas: ["scripts/space-queue*"] })).rejects.toThrow("needs your duplicate check");
    await expect(service.setStatus(OWNER, first.project.id, "READY", { role: "LEAD", paneId: lead.id }, "go")).rejects.toThrow("triage it with your duplicate check");
    expect((await service.triage(OWNER, lead, first.project.id, { areas: ["scripts/space-queue*"], check: { outcome: "NEW", evidence: "Not on dev.", compared: [] } })).status).toBe("READY");
  });

  it("23/12: a project of the same order is read before NEW, and a duplicate or finished one closes with its proof", async () => {
    const { service, lead } = fixture();
    const submit = async (title: string, extra = {}) => (await service.submit(OWNER, brief(title, ["docs/**"], extra))).project;
    const first = await submit("Queue bound", { planId: "clipboard:abc", dedupeKey: "a" });
    const second = await submit("Raise the queue bound", { planId: "clipboard:abc", dedupeKey: "b" });
    expect((await service.similar(OWNER, second))[0]).toMatchObject({ id: first.id, sameOrder: true });
    const fresh = (compared: string[]) => service.triage(OWNER, lead, second.id, { check: { outcome: "NEW", evidence: "Another step of the plan.", compared } });
    await expect(fresh([])).rejects.toThrow(first.id);
    await expect(service.triage(OWNER, lead, second.id, { check: { outcome: "DUPLICATE_OF", evidence: "Itself.", projectId: second.id } })).rejects.toThrow("duplicate of itself");
    expect((await fresh([first.id])).status).toBe("READY");
    const third = await submit("Queue bound again"), done = await submit("Old fix");
    expect((await service.triage(OWNER, lead, third.id, { check: { outcome: "DUPLICATE_OF", evidence: "Same bound.", projectId: first.id } })).status).toBe("CANCELLED");
    expect((await service.events(OWNER, { projectId: first.id, types: ["DUPLICATE"] }))[0]?.payload).toMatchObject({ duplicateId: third.id });
    expect((await service.triage(OWNER, lead, done.id, { check: { outcome: "ALREADY_DONE", evidence: "On dev since 1a2b3c." } })).status).toBe("CANCELLED");
  });

  it("leases ten at once, skips a held area for the next project, and stops at the parallel limit", async () => {
    const { service, tick } = fixture();
    await submitReady(service, OWNER, brief("Web shell", ["apps/web/src/features/docks/**"], { priority: 1 }));
    tick(1);
    await submitReady(service, OWNER, brief("Web dock button", ["apps/web/src/features/docks/DockBar.tsx"], { priority: 1 }));
    for (let index = 0; index < 11; index += 1) { tick(1); await submitReady(service, OWNER, brief(`Area ${index}`, [`packages/area-${index}/**`])); }
    const leased: string[] = [];
    for (;;) { const { project, reason } = await service.lease(OWNER, OPUS); if (!project) { expect(reason).toMatch(/10 projects run, the parallel limit is 10/); break; } leased.push(project.title); }
    expect(leased).toHaveLength(10);
    expect(leased[0]).toBe("Web shell");
    expect(leased).not.toContain("Web dock button");
    expect(leased[1]).toBe("Area 0");
    expect((await service.lease(OWNER, { ...OPUS, parallelLimit: 40 })).project?.title).toBe("Area 9");
  });

  it("sends an expired lease back to READY and blocks the project after the third", async () => {
    const { service, tick } = fixture();
    const { project } = await submitReady(service, OWNER, brief("Flaky", ["apps/api/src/flaky.ts"]));
    for (const expected of ["READY", "READY", "BLOCKED"]) {
      expect((await service.lease(OWNER, OPUS)).project?.id).toBe(project.id);
      tick(31);
      await service.expireLeases();
      expect((await service.project(OWNER, project.id)).status).toBe(expected);
    }
    expect((await service.project(OWNER, project.id)).attempts).toBe(3);
    expect((await service.events(OWNER, { projectId: project.id, types: ["LEASE_EXPIRED"] }))).toHaveLength(3);
  });

  it("pins the model: Opus always, Astra only while Claude is shut, never Sonnet, Sol or Flash", async () => {
    for (const model of ["claude:opus", "claude-opus-5-5"]) expect(engineerModelAllowed(model, false)).toBe(true);
    for (const model of ["claude:sonnet", "claude-sonnet-5-5", "claude:haiku", "gpt-6-sol", "gemini-3.8-flash", "gemini-4-neon", null]) {
      expect(engineerModelAllowed(model, false)).toBe(false);
      expect(engineerModelAllowed(model, true)).toBe(false);
    }
    expect(engineerModelAllowed("gpt-6-astra", false)).toBe(false);
    expect(engineerModelAllowed("gpt-6-astra", true)).toBe(true);
    const { service } = fixture();
    await submitReady(service, OWNER, brief("Any", ["docs/x.md"]));
    expect(await service.lease(OWNER, { ...OPUS, model: "claude:sonnet" })).toMatchObject({ project: null, reason: expect.stringMatching(/refused/) });
    expect((await service.lease(OWNER, { ...OPUS, model: "gpt-6-astra", claudeShut: true })).project?.title).toBe("Any");
  });

  it("holds a project that touches protected code until the operator releases it", async () => {
    const { service, lead } = fixture();
    const { project } = await submitReady(service, OWNER, brief("Room switch", ["apps/web/src/features/pane-card/PaneCard.tsx"]));
    expect(project).toMatchObject({ status: "NEEDS_DECISION", blockedReason: expect.stringMatching(/User-Protected Code/) });
    expect((await service.lease(OWNER, OPUS)).project).toBeNull();
    await expect(service.setStatus(OWNER, project.id, "READY", { role: "LEAD", paneId: lead.id }, "go")).rejects.toThrow(/operator approves/);
    expect((await service.setStatus(OWNER, project.id, "READY", { role: "OPERATOR", paneId: null }, "approved")).status).toBe("READY");
  });

  it("releases a protected project when the warm allowance is on", async () => {
    const { service, lead } = fixture();
    const { project } = await submitReady(service, OWNER, brief("Warm fix", ["apps/web/src/features/pane-card/PaneCard.tsx"]));
    expect(project.status).toBe("NEEDS_DECISION");
    // Lead without warmAllowance still fails.
    await expect(service.setStatus(OWNER, project.id, "READY", { role: "LEAD", paneId: lead.id }, "go")).rejects.toThrow(/operator approves/);
    // Lead with warmAllowance succeeds.
    const released = await service.setStatus(OWNER, project.id, "READY", { role: "LEAD", paneId: null, warmAllowance: true }, "Warm approved");
    expect(released.status).toBe("READY");
  });

  it("runs a worker's own project: start, heartbeat, tickets, a held area, questions and done", async () => {
    const { service, worker, lead } = fixture();
    const { project } = await submitReady(service, OWNER, brief("Queue verify", ["scripts/space-queue*"]));
    const other = (await submitReady(service, OWNER, brief("Docs", ["docs/agents/**"]))).project;
    await service.lease(OWNER, OPUS);
    await service.lease(OWNER, OPUS);
    const pane = worker(project.id);
    expect((await service.next(OWNER, pane)).project).toMatchObject({ status: "RUNNING", paneId: pane.id });
    expect((await service.heartbeat(OWNER, pane, "tests")).project.leaseUntil).toBeTruthy();
    expect((await service.report(OWNER, pane, { message: "submitted", ticket: "q-20261205-1000-aaaa" })).project).toMatchObject({ status: "WAITING_QUEUE", tickets: ["q-20261205-1000-aaaa"] });
    expect((await service.report(OWNER, pane, { message: "again", ticket: "q-20261205-1100-bbbb" })).project.tickets).toHaveLength(2);
    expect(await service.widenAreas(OWNER, pane, ["docs/agents/engineer-copilot.md"])).toMatchObject({ granted: false, heldBy: other.id });
    await expect(service.widenAreas(OWNER, pane, ["apps/web/src/App.tsx"])).rejects.toThrow(/User-Protected Code/);
    expect((await service.report(OWNER, pane, { message: "waiting on docs lock", status: "BLOCKED" })).project.status).toBe("BLOCKED");
    await expect(service.heartbeat(OWNER, pane, null)).rejects.toThrow(/no longer holds/);
    const holder = (await submitReady(service, OWNER, brief("Queue script", ["scripts/space-queue.mjs"]))).project;
    expect((await service.lease(OWNER, OPUS)).project?.id).toBe(holder.id);
    await expect(service.report(OWNER, pane, { message: "resume", status: "RUNNING" })).rejects.toThrow(new RegExp(`still held by ${holder.id}`));
    await service.setStatus(OWNER, holder.id, "CANCELLED", { role: "LEAD", paneId: lead.id }, "done elsewhere");
    expect((await service.report(OWNER, pane, { message: "lock free, resuming", status: "RUNNING" })).project).toMatchObject({ status: "RUNNING", paneId: pane.id });
    expect((await service.heartbeat(OWNER, pane, "resumed")).project.leaseUntil).toBeTruthy();
    const { question } = await service.ask(OWNER, pane, "Which guard?");
    expect((await service.answer(OWNER, question.id, "record-retention", { role: "LEAD", paneId: lead.id })).answer).toMatchObject({ projectId: project.id, type: "ANSWER" });
    expect((await service.report(OWNER, pane, { message: "deployed", status: "DONE" })).project.status).toBe("DONE");
    await expect(service.heartbeat(OWNER, pane, null)).rejects.toThrow(/no longer holds/);
    await expect(service.next(OWNER, lead)).rejects.toThrow(/worker pane/);
    expect((await service.remember(OWNER, { kind: "LESSON", key: null, text: "Queue verify needs hz", area: "scripts/**", tags: [], pinned: false }, "AGENT", project.id)).projectId).toBe(project.id);
  });

  it("hands a worker's project to its quota successor, whose next then runs it (13/12 engproj:WcKqrCAp-Kwo)", async () => {
    const { service, worker, store } = fixture();
    const { project } = await submitReady(service, OWNER, brief("Nous app WireGuard", ["apps/api/src/nous/**"]));
    await service.lease(OWNER, OPUS);
    const bob = worker(project.id);
    await service.next(OWNER, bob);
    const finn = store.createPane({ roomId: bob.roomId, title: "Finn", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
    await expect(service.handOver(OWNER, project.id, finn.id, bob.id)).rejects.toThrow(/not held by/);
    expect((await service.handOver(OWNER, project.id, bob.id, finn.id)).project).toMatchObject({ status: "RUNNING", paneId: finn.id });
    const successor = store.getPane(finn.id);
    expect(successor.engineerCopilotMetadata).toMatchObject({ role: "WORKER", projectId: project.id });
    expect((await service.next(OWNER, successor)).project).toMatchObject({ status: "RUNNING", paneId: finn.id });
    await expect(service.heartbeat(OWNER, bob, null)).rejects.toThrow(/no longer holds/);
  });

  it("resumes a NEEDS_DECISION project once its question is answered, and lets its worker report DONE from there", async () => {
    const { service, repository, worker, lead, tick } = fixture();
    const { project } = await submitReady(service, OWNER, brief("Azure tools", ["apps/api/src/azure/**"]));
    await service.lease(OWNER, OPUS);
    const pane = worker(project.id);
    await service.next(OWNER, pane);
    const { question } = await service.ask(OWNER, pane, "Promote or hotfix?");
    expect((await service.report(OWNER, pane, { message: "needs the operator", status: "NEEDS_DECISION" })).project.status).toBe("NEEDS_DECISION");
    await expect(service.report(OWNER, pane, { message: "done", status: "DONE" })).rejects.toThrow(/waits for an answer/);
    await expect(service.heartbeat(OWNER, pane, null)).rejects.toThrow(/no longer holds/);
    await service.answer(OWNER, question.id, "Promote dev", { role: "LEAD", paneId: lead.id });
    expect(await service.project(OWNER, project.id)).toMatchObject({ status: "RUNNING", paneId: pane.id });
    expect((await service.heartbeat(OWNER, pane, "resumed")).project.leaseUntil).toBeTruthy();
    // An answer recorded while the project stayed NEEDS_DECISION (before this fix): the worker's DONE goes through.
    tick(1);
    const second = await service.ask(OWNER, pane, "Close it?");
    await service.report(OWNER, pane, { message: "asking", status: "NEEDS_DECISION" });
    await repository.createEvent({ ownerUserId: OWNER, projectId: project.id, paneId: lead.id, type: "ANSWER", message: "yes", payload: { questionId: second.question.id } });
    expect((await service.report(OWNER, pane, { message: "verified on stable", status: "DONE" })).project.status).toBe("DONE");
    // 12/12 engproj:5I3PzLegJzHT: NEEDS_DECISION reported with no question at all has nothing to wait for, so its worker may leave it.
    const third = (await submitReady(service, OWNER, brief("Telemetry check", ["apps/api/src/telemetry/**"]))).project;
    await service.lease(OWNER, OPUS);
    const thirdPane = worker(third.id);
    await service.next(OWNER, thirdPane);
    await service.report(OWNER, thirdPane, { message: "Opt-in or opt-out?", status: "NEEDS_DECISION" });
    expect((await service.report(OWNER, thirdPane, { message: "Nous said opt-in; done", status: "DONE" })).project.status).toBe("DONE");
    // 12/12 engproj:RGtKGPebBicr: an answered project whose area another project leased meanwhile may end, not resume.
    const fourth = (await submitReady(service, OWNER, brief("Billing", ["apps/api/src/billing/**"]))).project;
    await service.lease(OWNER, OPUS);
    const fourthPane = worker(fourth.id);
    await service.next(OWNER, fourthPane);
    const fourthAsk = await service.ask(OWNER, fourthPane, "Ship?");
    await service.report(OWNER, fourthPane, { message: "asking", status: "NEEDS_DECISION" });
    const overlap = (await submitReady(service, OWNER, brief("Billing tools", ["apps/api/src/billing/tools.ts"]))).project;
    expect((await service.lease(OWNER, OPUS)).project?.id).toBe(overlap.id);
    await service.answer(OWNER, fourthAsk.question.id, "yes", { role: "LEAD", paneId: lead.id });
    expect((await service.project(OWNER, fourth.id)).status).toBe("NEEDS_DECISION");
    await expect(service.report(OWNER, fourthPane, { message: "resume", status: "RUNNING" })).rejects.toThrow(new RegExp(`still held by ${overlap.id}`));
    expect((await service.report(OWNER, fourthPane, { message: "deployed", status: "DONE" })).project.status).toBe("DONE");
    // A protected-code hold has no worker pane: an answer leaves it for the operator.
    const held = (await submitReady(service, OWNER, brief("Warm", ["apps/web/src/App.tsx"]))).project;
    const ask = await repository.createEvent({ ownerUserId: OWNER, projectId: held.id, paneId: null, type: "QUESTION", message: "May I?", payload: {} });
    await service.answer(OWNER, ask.id, "no", { role: "LEAD", paneId: lead.id });
    expect((await service.project(OWNER, held.id)).status).toBe("NEEDS_DECISION");
  });
});

describe("Engineer Copilot routes", () => {
  const roots: string[] = [];
  afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

  it("serves the lead pane to its owner and the agent tools to the lead and its workers only", async () => {
    const root = await mkdtemp(join(tmpdir(), "space-engineer-")); roots.push(root);
    await writeFile(join(root, "codex-vscode-parity"), "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(join(root, "codex-vscode-parity"), 0o755);
    const config = getApiConfig({ SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
      SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-engineer-tests", SPACE_ARTIFACT_ROOT: root, SPACE_LOG_LEVEL: "silent" });
    const store = new InMemorySpaceStore();
    const app = await createApp({ store, config, eventBus: new SpaceEventBus(), jobApplyMailTriage: false, marketingCopilotScheduler: false, securityCopilotWatch: false, monitoringCopilotWatch: false,
      auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
    try {
      const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
      const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
      const headers = { cookie, "x-space-csrf-token": (await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } })).json().csrfToken as string };
      const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Engineer", initialPaneCount: 0 } })).json();
      const lead = store.createPane({ roomId: room.id, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" });
      const bridgeOf = (paneId: string) => {
        const session = store.createPaneCliSession({ paneId, roomId: room.id, runtimeId: "cli:claude", providerId: "claude", agentId: "claude", status: "RUNNING", purpose: "NORMAL" });
        return { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: room.id, paneId, cliSessionId: session.sessionId })! };
      };
      const url = `/api/panes/${encodeURIComponent(lead.id)}/engineer-copilot`;

      expect((await app.inject({ method: "GET", url: `${url}/state` })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${url}/state`, headers })).json()).toMatchObject({ metadata: { role: "LEAD", settings: { parallelLimit: 10 } }, projects: [] });
      expect((await app.inject({ method: "PUT", url: `${url}/settings`, headers, payload: { paused: false, parallelLimit: 25 } })).json().metadata.settings.parallelLimit).toBe(25);
      const submitted = await app.inject({ method: "POST", url: `${url}/projects`, headers, payload: brief("Route project", ["docs/**"]) });
      expect(submitted.json()).toMatchObject({ duplicateOf: null, project: { source: "OPERATOR", status: "QUEUED" } });
      const projectId = submitted.json().project.id as string;

      const leadBridge = bridgeOf(lead.id);
      expect((await app.inject({ method: "GET", url: "/api/cli/engineer-copilot/projects", headers: leadBridge })).json().projects).toHaveLength(1);
      expect((await app.inject({ method: "POST", url: "/api/cli/engineer-copilot/next", headers: leadBridge, payload: {} })).statusCode).toBe(409);
      const plain = store.createPane({ roomId: room.id, title: "Plain", mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
      expect((await app.inject({ method: "GET", url: "/api/cli/engineer-copilot/projects", headers: bridgeOf(plain.id) })).statusCode).toBe(409);
      const worker = store.createPane({ roomId: room.id, title: "Worker", mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
      store.updateEngineerCopilotMetadata(worker.id, engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId }));
      const workerBridge = bridgeOf(worker.id);
      expect((await app.inject({ method: "POST", url: `/api/cli/engineer-copilot/projects/${encodeURIComponent(projectId)}/triage`, headers: workerBridge, payload: {} })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: "/api/cli/engineer-copilot/heartbeat", headers: workerBridge, payload: {} })).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });
});

describe("Engineer Copilot state route (18/12: the whole history every 15 s froze the app)", () => {
  it("pages the feed and finished projects, leaves HEARTBEAT out and keeps open projects and every question and answer", async () => {
    let clock = Date.parse("2026-12-18T00:00:00.000Z");
    const repository = new InMemoryEngineerCopilotRepository(() => new Date(clock += 1000).toISOString());
    const service = createEngineerCopilotService({ repository, store: new InMemorySpaceStore() });
    const pane = { id: "pane:lead00001", mode: "ENGINEER_COPILOT", engineerCopilotMetadata: null } as unknown as Pane;
    const app = Fastify();
    registerEngineerCopilotRoutes(app, service, { store: { getPane: async () => pane, getUserSettings: async () => ({}), listRooms: async () => [], listPanes: async () => [] } as never, routeOptions: {}, authenticatedOwner: async () => OWNER, assertPaneAccess: async () => undefined,
      parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query), audit: async () => undefined });
    const event = (type: "REPORT" | "HEARTBEAT" | "QUESTION" | "ANSWER", message: string, payload = {}) => repository.createEvent({ ownerUserId: OWNER, projectId: null, paneId: null, type, message, payload });
    const question = await event("QUESTION", "old question");
    await event("ANSWER", "old answer", { questionId: question.id });
    for (let index = 0; index < 60; index += 1) { await event("REPORT", `report ${index}`); await event("HEARTBEAT", "beat"); }
    for (let index = 0; index < 52; index += 1) {
      const { project } = await repository.submit(OWNER, engineerProjectSubmitSchema.parse(brief(`closed ${index}`)), "QUEUED");
      await repository.move(OWNER, project.id, "CANCELLED", {}, 0);
    }
    await repository.submit(OWNER, engineerProjectSubmitSchema.parse(brief("open one")), "QUEUED");
    try {
      const first = (await app.inject({ method: "GET", url: "/api/panes/pane%3Alead00001/engineer-copilot/state" })).json();
      expect(first.events.filter((item: EngineerEvent) => item.type === "REPORT")).toHaveLength(50);
      expect(first.events[0].message).toBe("report 59");
      expect(first.events.some((item: EngineerEvent) => item.type === "HEARTBEAT")).toBe(false);
      expect(first.events.slice(-2).map((item: EngineerEvent) => item.message)).toEqual(["old answer", "old question"]);
      expect(first.projects.map((item: EngineerProject) => item.title)).toContain("open one");
      expect(first.projects.filter((item: EngineerProject) => item.status === "CANCELLED")).toHaveLength(50);
      expect(first.projects.some((item: EngineerProject) => item.title === "closed 51")).toBe(true);
      expect(first.more).toEqual({ events: true, finished: true });
      const all = (await app.inject({ method: "GET", url: "/api/panes/pane%3Alead00001/engineer-copilot/state?eventPages=2&finishedPages=2" })).json();
      expect(all.events.filter((item: EngineerEvent) => item.type !== "HEARTBEAT")).toHaveLength(62);
      expect(all.projects).toHaveLength(53);
      expect(all.more).toEqual({ events: false, finished: false });
    } finally {
      await app.close();
    }
  });
});
