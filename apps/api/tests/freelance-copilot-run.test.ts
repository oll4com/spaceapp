import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { InMemoryFreelanceCopilotRepository } from "@space/db";
import type { Event, FreelanceRun, Pane } from "@space/contracts";
import { buildCliAgentBootstrapMarkdown, buildFreelanceCopilotPersonaMarkdown } from "../src/agent-bootstrap.js";
import { createApp } from "../src/app.js";
import { findingRead } from "./support/text-read-fake.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { isCliBridgeRoutePath } from "../src/cli-bridge-paths.js";
import { getApiConfig } from "../src/config.js";
import { createCopilotRunKick } from "../src/copilot-run-kick.js";
import { createFreelanceCopilotService } from "../src/freelance-copilot/service.js";
import type { RoomPaneObservation } from "../src/room-pane-control.js";
import type { MailboxFactory } from "../src/job-apply/mailbox.js";
import { statedByDefault } from "./support/stated-asks.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.unstubAllEnvs();
});

const inbox = [{ uid: 3, from: "donotreply@upwork.com", subject: "Your Upwork verification code", receivedAt: new Date().toISOString(), snippet: "Code", text: "Your code is 482913." }];
const mailboxes: MailboxFactory = { async open() { return { recent: async () => inbox.map(({ text: _text, ...summary }) => summary), texts: async () => inbox, close: async () => undefined }; } };

/** A signed-in owner, a Freelance Copilot pane, the operator's session and the agent's bridge token; the kickoff is recorded, not typed. */
async function fixture(scheduler = false) {
  const root = await mkdtemp(join(tmpdir(), "space-freelance-copilot-run-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-freelance-copilot-tests", SPACE_ARTIFACT_ROOT: root,
    SPACE_CONNECTOR_KEY_FILE: join(root, "connector.key"),
    // The test's own Space Memory (none here), never the operator's.
    SPACE_MEMORY_MONTHLY_PATH: join(root, "space_memory_2026-11.md")
  });
  await writeFile(join(root, "connector.key"), "synthetic-connector-key-with-enough-length-0123456789\n");
  const store = new InMemorySpaceStore();
  const eventBus = new SpaceEventBus();
  const roomEvents: Event[] = [];
  eventBus.subscribe((event) => { if (event.type === "FREELANCE_COPILOT_UPDATED") roomEvents.push(event); });
  const kickoffs: Array<{ paneId: string; runId: string }> = [];
  const repository = new InMemoryFreelanceCopilotRepository();
  const app = statedByDefault(await createApp({ store, config, eventBus, jobApplyMailTriage: false, copilotWordingRead: findingRead(), marketingCopilotScheduler: false, freelanceCopilotScheduler: scheduler, freelanceCopilotMailboxes: mailboxes, freelanceCopilotRepository: repository,
    freelanceCopilotKickoff: async (pane: Pane, run: FreelanceRun) => { kickoffs.push({ paneId: pane.id, runId: run.id }); },
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } }));
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Freelance", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Freelance Copilot", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!;
  const agent = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
  // A bridge token of another pane (a plain terminal) never reaches these tools.
  const other = store.createPane({ roomId: room.id, title: "Shell", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
  const otherSession = store.createPaneCliSession({ paneId: other.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const outsider = { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: other.id, cliSessionId: otherSession.sessionId })!, "content-type": "application/json" };
  return { app, store, room, pane, headers, agent, outsider, roomEvents, kickoffs, repository, paneUrl: `/api/panes/${encodeURIComponent(pane.id)}/freelance-copilot` };
}

const cli = "/api/cli/freelance-copilot";

describe("freelance copilot run loop", () => {
  it.each([[true, "JOB_HUNT"], [false, undefined]])("23/12: with the scheduler %s the header's next start is %s, and none with a second open Freelance pane", async (scheduler, reason) => {
    const { app, store, room, pane, headers, repository, paneUrl } = await fixture(scheduler);
    try {
      await repository.createEvent({ ownerUserId: room.ownerUserId, paneId: pane.id, runId: null, leadId: null, messageId: null, type: "BRIEF", status: "DONE", message: "Hunt", payload: { hunt: true } });
      const next = async () => (await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().next;
      expect((await next())?.reason).toBe(reason);
      store.createPane({ roomId: room.id, title: "Freelance Copilot 2", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:codex" });
      expect(await next()).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("answers a question its own memory may answer with the memories first, and asks only with afterMemory (R13-5)", async () => {
    const { app, agent } = await fixture();
    try {
      const memory = (await app.inject({ method: "POST", url: `${cli}/memory`, headers: agent, payload: { kind: "FACT", key: "hourly rate", text: "The hourly rate is 85 USD." } })).json().memory;
      const ask = (afterMemory?: boolean) => app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "What hourly rate should the Upwork proposal quote?", ...(afterMemory ? { afterMemory } : {}) } });
      expect((await ask()).json()).toMatchObject({ questionId: null, memoryHits: [{ id: memory.id }], note: expect.stringContaining("afterMemory: true") });
      expect((await ask(true)).json().questionId).toMatch(/^flq:/);
    } finally {
      await app.close();
    }
  });

  it("finds a date of birth asked as DOB or birthday in its own memory (plan clipboard:7L5KyWp3kQsP step 3, Cleo/Dana 1/11)", async () => {
    const { app, agent } = await fixture();
    try {
      const memory = (await app.inject({ method: "POST", url: `${cli}/memory`, headers: agent, payload: { kind: "PROFILE", key: "date of birth", text: "Born 1 January 1980 (synthetic)." } })).json().memory;
      for (const question of ["The Upwork identity form asks for your DOB.", "What is your birthday for the Contra profile?"]) {
        expect((await app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question } })).json()).toMatchObject({ questionId: null, memoryHits: [{ id: memory.id }] });
      }
    } finally {
      await app.close();
    }
  });

  it("runs a brief to a sent proposal, a client reply and the client-ready handoff with a notification", async () => {
    vi.stubEnv("SPACE_FREELANCE_ALIAS_DOMAIN", "brand.example");
    const { app, pane, headers, agent, outsider, roomEvents, kickoffs, paneUrl } = await fixture();
    try {
      expect((await app.inject({ method: "GET", url: `${cli}/state` })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${cli}/state`, headers: outsider })).statusCode).toBe(409);
      // The mailbox: the operator connects it once (the password stays on the server), the agent reads codes.
      const mailbox = await app.inject({ method: "PUT", url: "/api/freelance-copilot/mailbox", headers, payload: { host: "example.invalid", port: 993, secure: true, user: "work@example.invalid", password: "secret" } });
      expect(mailbox.json()).toMatchObject({ connected: true, config: { user: "work@example.invalid" } });
      expect(JSON.stringify(mailbox.json())).not.toContain("secret");
      expect((await app.inject({ method: "POST", url: `${cli}/mail/code`, headers: agent, payload: { fromContains: "upwork.com", timeoutMs: 0 } })).json().result).toMatchObject({ code: "482913" });
      // Sign-up forms read the operator's Job Copilot profile, without the personal email and phone.
      expect((await app.inject({ method: "GET", url: `${cli}/profile`, headers: agent })).json().candidate).toMatchObject({ fullName: null });
      await app.inject({ method: "PATCH", url: "/api/job-apply/profile", headers, payload: { candidate: { fullName: "Ada Lovelace", email: "ada@example.com", phone: "+30 210 0000000", languages: ["English"] } } });
      const profile = (await app.inject({ method: "GET", url: `${cli}/profile`, headers: agent })).json();
      expect(profile.candidate).toMatchObject({ fullName: "Ada Lovelace", languages: ["English"] });
      expect(JSON.stringify(profile)).not.toMatch(/ada@example\.com|210 0000000/);

      expect((await app.inject({ method: "POST", url: `${paneUrl}/briefs`, headers, payload: { text: "Find two MCP jobs on Upwork and send proposals" } })).statusCode).toBe(200);
      const started = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(started.json()).toMatchObject({ status: "RUNNING", kickoffSent: true, backlog: 1 });
      expect(kickoffs).toEqual([{ paneId: pane.id, runId: started.json().run.id }]);
      const state = (await app.inject({ method: "GET", url: `${cli}/state`, headers: agent })).json();
      expect(state.channels.UPWORK).toMatchObject({ effectiveAutonomy: "FULL", signIn: "GOOGLE", alias: null });
      expect(state.channels.CONTRA).toMatchObject({ signIn: "EMAIL", alias: "contra@brand.example" });
      expect(state.accounts.map((account: { channel: string }) => account.channel)).toEqual(["UPWORK", "CONTRA", "FIVERR", "TOPTAL", "ARC", "BRAINTRUST", "GURU", "PEOPLEPERHOUR", "WELLFOUND", "WEWORKREMOTELY", "REMOTEOK", "WORKINGNOMADS", "SUPERTEAM", "CRYPTOJOBSLIST", "FREELANCER", "GUNIO"]);
      // 22/12: Emma's account updates on these two were refused with "invalid channel".
      for (const channel of ["FREELANCER", "GUNIO"]) {
        const updated = await app.inject({ method: "POST", url: `${cli}/accounts`, headers: agent, payload: { channel, status: "ACTIVE" } });
        expect(updated.statusCode, channel).toBe(200);
        expect(updated.json().account).toMatchObject({ channel, status: "ACTIVE" });
      }

      const brief = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(brief).toMatchObject({ done: false, kind: "BRIEF" });
      const added = (await app.inject({ method: "POST", url: `${cli}/leads`, headers: agent, payload: { channel: "UPWORK", url: "https://www.upwork.com/jobs/~031", externalId: "~031", title: "MCP server for a SaaS API", budget: "$1,500 fixed", status: "QUALIFIED", facts: { paymentVerified: true, proposals: 4 } } })).json();
      expect(added).toMatchObject({ duplicate: false, scamSignals: [] });
      const leadId = added.lead.id as string;
      // 2/11: Cleo/Dana's Guru lead was refused with "invalid channel".
      const guru = await app.inject({ method: "POST", url: `${cli}/leads`, headers: agent, payload: { channel: "GURU", url: "https://www.guru.com/work/detail/2104521", externalId: "2104521", title: "Node API integration", status: "NEW" } });
      expect(guru.statusCode).toBe(200);
      expect(guru.json().lead).toMatchObject({ channel: "GURU" });
      // 23/11: Dana's leads on the remote job boards were refused the same way.
      for (const [channel, url] of [["WELLFOUND", "https://wellfound.com/jobs/31"], ["WEWORKREMOTELY", "https://weworkremotely.com/remote-jobs/31"], ["REMOTEOK", "https://remoteok.com/remote-jobs/31"],
        ["WORKINGNOMADS", "https://www.workingnomads.com/jobs/31"], ["SUPERTEAM", "https://earn.superteam.fun/listing/31"], ["CRYPTOJOBSLIST", "https://cryptojobslist.com/jobs/31"]]) {
        const board = await app.inject({ method: "POST", url: `${cli}/leads`, headers: agent, payload: { channel, url, externalId: `${channel}-31`, title: "Node API integration", status: "NEW" } });
        expect(board.statusCode, channel).toBe(200);
        expect(board.json().lead).toMatchObject({ channel });
      }
      const drafted = (await app.inject({ method: "POST", url: `${cli}/messages`, headers: agent, payload: { leadId, kind: "PROPOSAL", body: "You want your API usable by AI agents. I built SpaceApp, an MCP agent workspace. First milestone: three read-only tools, $600.", bid: { type: "FIXED", amount: 1500 }, connects: 12 } })).json();
      expect(drafted.wordingIssues).toEqual([]);
      const messageId = drafted.message.id as string;
      expect((await app.inject({ method: "POST", url: `${cli}/send/begin`, headers: agent, payload: { messageId } })).json().message.status).toBe("SENDING");
      expect((await app.inject({ method: "POST", url: `${cli}/send/done`, headers: agent, payload: { messageId, url: "https://example.com/proposal" } })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${cli}/send/done`, headers: agent, payload: { messageId, url: "https://www.upwork.com/nx/proposals/1931" } })).json().message.status).toBe("SENT");
      // Stable 30/11 card c3e253b4: a needs_user report without ask is refused (its card led with the run summary).
      expect((await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: brief.item.id, outcome: "needs_user", summary: "0 applied" } })).statusCode).toBe(422);
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: brief.item.id, outcome: "done", summary: "One proposal sent" } });

      await app.inject({ method: "POST", url: `${cli}/messages/incoming`, headers: agent, payload: { leadId, body: "Great proposal. Can we start Monday? I will send the offer." } });
      const ready = await app.inject({ method: "POST", url: `${cli}/client-ready`, headers: agent, payload: { leadId, summary: "Offer coming for $1,500 fixed, start Monday." } });
      expect(ready.json().lead.status).toBe("CLIENT_READY");
      const openNotifications = async () => (await app.inject({ method: "GET", url: "/api/notifications?status=OPEN&source=FREELANCE_COPILOT", headers })).json().notifications as Array<{ kind: string; severity: string; title: string }>;
      await vi.waitFor(async () => expect(await openNotifications()).toEqual([expect.objectContaining({ kind: "CLIENT_READY", severity: "ATTENTION", title: expect.stringContaining("A client wants to go ahead") })]));
      const run = (await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json();
      expect(run.pending.map((item: { kind: string }) => item.kind)).toEqual(["CLIENT_READY"]);
      const won = await app.inject({ method: "POST", url: `/api/freelance-copilot/leads/${encodeURIComponent(leadId)}/decide?paneId=${encodeURIComponent(pane.id)}`, headers, payload: { decision: "won", contractValue: 1500 } });
      expect(won.json().lead).toMatchObject({ status: "WON", contractValue: 1500 });
      await vi.waitFor(async () => expect(await openNotifications()).toEqual([]));
      expect((await app.inject({ method: "GET", url: "/api/freelance-copilot/funnel", headers })).json()).toMatchObject({ revenue: 1500, connectsToday: 12, channels: { UPWORK: { leads: 1, won: 1, sent: 1 } } });
      expect(roomEvents.some((event) => event.paneId === pane.id && event.payload.type === "SENT")).toBe(true);

      const settings = (await app.inject({ method: "GET", url: `${paneUrl}/settings`, headers })).json().metadata;
      settings.settings.paused = true;
      expect((await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: settings })).json().metadata.settings.paused).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("turns a Start on a quiet queue into one platform search brief, and adds none while a mail waits (operator 2026-10-28)", async () => {
    const { app, pane, headers, agent, kickoffs, repository, paneUrl } = await fixture();
    try {
      const briefs = async () => (await app.inject({ method: "GET", url: `/api/freelance-copilot/events?paneId=${encodeURIComponent(pane.id)}`, headers })).json().events.filter((event: { type: string }) => event.type === "BRIEF");
      const started = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(started.json()).toMatchObject({ status: "RUNNING", kickoffSent: true, backlog: 1 });
      expect(kickoffs).toHaveLength(1);
      const first = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(first).toMatchObject({ done: false, kind: "BRIEF", item: { message: expect.stringContaining("search every enabled platform") } });
      // A second press while the agent works the brief (TAKEN) adds no other one.
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json()).toMatchObject({ status: "RUNNING" });
      expect(await briefs()).toHaveLength(1);

      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: first.item.id, outcome: "done", summary: "Two leads added" } });
      await app.inject({ method: "POST", url: `${paneUrl}/run/stop`, headers });
      const ownerUserId = started.json().run.ownerUserId as string;
      await repository.createEvent({ ownerUserId, paneId: pane.id, runId: null, leadId: null, messageId: null, type: "MAIL", status: "PENDING", message: "Mail from Upwork: New job alert", payload: { uid: 9 } });
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json()).toMatchObject({ status: "RUNNING", backlog: 1 });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: false, kind: "MAIL" });
      expect(await briefs()).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("types the kickoff again into a RUNNING run's idle CLI while a brief waits, never into a draft, a busy CLI or a usage limit (daily upgrade 2026-10-27 round 2)", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 }, "trace:t", "user:owner");
    const pane = store.createPane({ roomId: room.id, title: "Freelance Copilot", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" });
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto: {} as never, mailboxes });
    const { run } = await service.startRun("user:owner", pane.id);
    let screen: Partial<RoomPaneObservation> = { sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" };
    let clock = 1_000_000;
    const kickoffs: string[] = [];
    const kick = createCopilotRunKick({ mode: "FREELANCE_COPILOT", store, log: { warn: () => undefined }, now: () => clock, paused: (candidate) => service.settingsOf(candidate).paused,
      runView: (owner, candidate) => service.runView(owner, candidate), inspect: async () => screen as RoomPaneObservation, kickoff: async (_pane, kicked) => { kickoffs.push(kicked.id); } });
    expect(await kick.tick()).toBe(0);
    await service.createBrief("user:owner", pane, { text: "Find two React leads on Upwork." });
    expect(await kick.tick()).toBe(1);
    expect(kickoffs).toEqual([run.id]);
    clock += 61_000;
    expect(await kick.tick()).toBe(0);
    await service.createBrief("user:owner", pane, { text: "And one on Contra." });
    for (const busy of [{ text: "✻ Done.\n────\n❯ half a sentence\n────" }, { state: "RUNNING" as const }, { usageLimited: true }]) {
      screen = { ...screen, ...busy };
      expect(await kick.tick()).toBe(0);
      screen = { sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" };
    }
    expect(await kick.tick()).toBe(1);
    await service.pauseRun("user:owner", pane.id);
    clock += 11 * 60_000;
    expect(await kick.tick()).toBe(0);
    expect(kickoffs).toEqual([run.id, run.id]);
  });

  it("reports via waited when a RUNNING run sits 30 minutes without a running CLI", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 }, "trace:t", "user:owner");
    const pane = store.createPane({ roomId: room.id, title: "Freelance Copilot", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:gemini" });
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto: {} as never, mailboxes });
    await service.startRun("user:owner", pane.id);
    await service.createBrief("user:owner", pane, { text: "Job hunt." });
    let clock = 1_000_000;
    const waited: string[] = [];
    const kick = createCopilotRunKick({ mode: "FREELANCE_COPILOT", store, log: { warn: () => undefined }, now: () => clock,
      paused: (candidate) => service.settingsOf(candidate).paused, runView: (owner, candidate) => service.runView(owner, candidate),
      inspect: async () => ({ sessionId: null, promptFingerprint: null, state: "EXITED", usageLimited: false, text: "" }) as unknown as RoomPaneObservation,
      kickoff: async () => undefined,
      waited: async (_owner, target, reason) => { waited.push(`${target.id}:${reason}`); } });
    expect(await kick.tick()).toBe(0);
    expect(waited).toEqual([]);
    clock += 30 * 60_000;
    expect(await kick.tick()).toBe(0);
    expect(waited).toEqual([`${pane.id}:NO_CLI`]);
  });

  it("types a kickoff that started no Claude turn again at the next tick, three times in a row at most (14/11 Dino/Emma, nous_msg:cbc40ebc)", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 }, "trace:t", "user:owner");
    const pane = store.createPane({ roomId: room.id, title: "Freelance Copilot", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" });
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto: {} as never, mailboxes });
    await service.startRun("user:owner", pane.id);
    await service.createBrief("user:owner", pane, { text: "Find two React leads on Upwork." });
    const screen = { sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" };
    let clock = 1_000_000;
    let turnAt = 0;
    const warnings: string[] = [];
    const kick = createCopilotRunKick({ mode: "FREELANCE_COPILOT", store, log: { warn: (_details, message) => { warnings.push(message); } }, now: () => clock,
      paused: (candidate) => service.settingsOf(candidate).paused, runView: (owner, candidate) => service.runView(owner, candidate),
      inspect: async () => screen as RoomPaneObservation, kickoff: async () => undefined, started: async (_pane, since) => turnAt >= since });
    expect(await kick.tick()).toBe(1);
    for (const retry of [1, 2, 3]) {
      clock += 61_000;
      expect(await kick.tick(), `retry ${retry}`).toBe(1);
    }
    clock += 61_000;
    expect(await kick.tick()).toBe(0);
    // After three retries the same work is typed every 10 minutes again; a kickoff whose turn started is not retried.
    clock += 10 * 60_000;
    expect(await kick.tick()).toBe(1);
    turnAt = clock;
    clock += 61_000;
    expect(await kick.tick()).toBe(0);
    expect(warnings.filter((message) => message.includes("started no turn"))).toHaveLength(4);
  });

  it("backs off re-kicks whose turns start and change nothing (10, 20, 40, 40 minutes); new work kicks at once (plan clipboard:nsWKwUFhUFWA slice 5)", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 }, "trace:t", "user:owner");
    const pane = store.createPane({ roomId: room.id, title: "Freelance Copilot", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" });
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto: {} as never, mailboxes });
    await service.startRun("user:owner", pane.id);
    await service.createBrief("user:owner", pane, { text: "Find two React leads on Upwork." });
    const screen = { sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" };
    let clock = 1_000_000;
    const kick = createCopilotRunKick({ mode: "FREELANCE_COPILOT", store, log: { warn: () => undefined }, now: () => clock,
      paused: (candidate) => service.settingsOf(candidate).paused, runView: (owner, candidate) => service.runView(owner, candidate),
      inspect: async () => screen as RoomPaneObservation, kickoff: async () => undefined, started: async () => true });
    expect(await kick.tick()).toBe(1);
    const at = (minutes: number) => { clock += minutes * 60_000 - 1_000; return kick.tick().then(async (early) => { clock += 1_000; return [early, await kick.tick()]; }); };
    expect(await at(10)).toEqual([0, 1]);
    expect(await at(20)).toEqual([0, 1]);
    expect(await at(40)).toEqual([0, 1]);
    expect(await at(40)).toEqual([0, 1]);
    clock += 61_000;
    await service.createBrief("user:owner", pane, { text: "And one on Contra." });
    expect(await kick.tick()).toBe(1);
    expect(await at(10)).toEqual([0, 1]);
  });

  it("shares the operator's bookmarks with the agent, saved in the pane's own account", async () => {
    const { app, pane, headers, agent, outsider } = await fixture();
    try {
      const saved = await app.inject({ method: "POST", url: `${cli}/bookmarks`, headers: agent, payload: { url: "https://www.upwork.com/freelancers/~01", title: "Upwork profile" } });
      expect(saved.json().bookmark, saved.body).toMatchObject({ title: "Upwork profile", profileId: null, accountLabel: null });
      // One list per owner: the Marketing Copilot's Bookmarks tab shows the same bookmark.
      expect((await app.inject({ method: "GET", url: "/api/marketing-copilot/bookmarks", headers })).json().bookmarks).toEqual([expect.objectContaining({ id: saved.json().bookmark.id })]);
      expect((await app.inject({ method: "GET", url: `${cli}/bookmarks`, headers: agent })).json().bookmarks).toHaveLength(1);
      expect((await app.inject({ method: "GET", url: `${cli}/bookmarks`, headers: outsider })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${cli}/bookmarks/mktbm:missing000/open`, headers: agent, payload: {} })).statusCode).toBe(404);
      expect((await app.inject({ method: "DELETE", url: `${cli}/bookmarks/mktbm:missing000`, headers: agent, payload: {} })).json()).toEqual({ deleted: false });
      // The operator's Bookmarks tab opens it in a Freelance pane too: past the pane check, this runtime has no browser session.
      const opened = await app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(pane.id)}/marketing-copilot/bookmarks/${encodeURIComponent(saved.json().bookmark.id)}/open`, headers, payload: {} });
      expect(opened.json().error.message, opened.body).toContain("Active browser session");
    } finally {
      await app.close();
    }
  });

  it("skips session authentication only for the bridge routes, and gives the agent its persona and skill", async () => {
    expect(isCliBridgeRoutePath("/api/cli/freelance-copilot/send/begin")).toBe(true);
    expect(isCliBridgeRoutePath("/api/cli/freelance-copilotx/state")).toBe(false);
    expect(isCliBridgeRoutePath("/api/freelance-copilot/leads")).toBe(false);
    const persona = buildFreelanceCopilotPersonaMarkdown({ paneId: "pane:fl0000001", runtimeId: "cli:claude" });
    expect(persona).toContain("`space_freelancecopilot.space_freelance_next`");
    expect(persona).toContain("Runtime: cli:claude.");
    const bootstrap = buildCliAgentBootstrapMarkdown({ paneMode: "FREELANCE_COPILOT" } as Parameters<typeof buildCliAgentBootstrapMarkdown>[0]);
    expect(bootstrap).toContain("Freelance Copilot pane:");
    expect(bootstrap).toContain("space_freelance_client_ready");
    const skill = await readFile(new URL("../../../agent-skills/space-freelance-copilot/SKILL.md", import.meta.url), "utf8");
    expect(skill).toContain("name: space-freelance-copilot");
    expect(skill).toContain("## Demo-first proposals (score 70+)");
    expect(persona).toContain("demo-first proposal");
    await expect(readFile(new URL("../../../agent-skills/space-freelance-copilot/references/channels.md", import.meta.url), "utf8")).resolves.toContain("## Upwork");
  });
});
