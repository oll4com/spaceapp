import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { personalRead } from "./support/text-read-fake.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, InMemoryTelegramPersistence, SpaceEventBus, TelegramIntegrationManager, TelegramSecretStore } from "@space/runtime";
import type { Event, JobApplication, JobApplyRun, Pane, Room } from "@space/contracts";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { spaceControlInvokeHeader } from "../src/space-control-token.js";
import { createJobApplyRunKick, jobApplyBacklog } from "../src/job-apply/routes.js";
import type { RoomPaneObservation } from "../src/room-pane-control.js";
import { statedByDefault } from "./support/stated-asks.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A signed-in owner, a Job Copilot pane with a RUNNING CLI session, and both the operator and the agent credentials. */
// Quiet hours (23:00-09:00 in the owner's zone) would hold Telegram and push, so these cases once failed at some hours of the day.
// 12:00Z is outside them both in UTC (the default zone since 6561e1f015) and in Asia$1Jakarta. Only Date is faked, and it advances with real time.
const atMidday = () => vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true, now: new Date("2026-10-12T12:00:00.000Z") });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "space-job-apply-run-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-job-apply-tests",
    SPACE_ARTIFACT_ROOT: root,
    // The test's own (empty) Space Memory, never the operator's: its pinned rules meet every question (plan clipboard:7L5KyWp3kQsP step 3).
    SPACE_MEMORY_MONTHLY_PATH: join(root, "space_memory_2026-11.md")
  });
  const store = new InMemorySpaceStore();
  const sent: string[] = [];
  const telegramPersistence = new InMemoryTelegramPersistence();
  const telegramSecrets = new TelegramSecretStore(join(root, "telegram"));
  const telegramIntegrationManager = new TelegramIntegrationManager({
    persistence: telegramPersistence, secrets: telegramSecrets,
    clientFactory: () => ({
      async getMe() { return { id: "1", username: "space_bot", firstName: "Space" }; },
      async getWebhookInfo() { return { url: "" }; },
      async getUpdates() { return []; },
      async sendMessage(_chatId: string, text: string) { sent.push(text); return { messageId: String(sent.length) }; }
    })
  });
  const eventBus = new SpaceEventBus();
  const roomEvents: Event[] = [];
  eventBus.subscribe((event) => { if (event.type === "JOB_APPLY_UPDATED") roomEvents.push(event); });
  const kickoffs: Array<{ paneId: string; runId: string; discover: boolean }> = [];
  const app = statedByDefault(await createApp({ store, config: { ...config, jobApplyRoot: join(root, "job-apply") }, jobApplyMailRead: personalRead("Full name"), telegramIntegrationManager, eventBus,
    jobApplyKickoff: async (pane: Pane, run: JobApplyRun, discover: boolean) => { kickoffs.push({ paneId: pane.id, runId: run.id, discover }); },
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } }));
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Jobs", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Job Copilot", mode: "JOB_APPLY", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!;
  const agent = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
  return { app, store, room, pane, headers, agent, sent, roomEvents, telegramPersistence, telegramSecrets, cliSession, kickoffs };
}

describe("job copilot run supervisor", () => {
  // Daily upgrade 2026-10-27 (plan clipboard:1NF6u6gcCwtj step 4): jobrun:Oi8f4FqqNQUo idled 06:47-14:46 UTC after a side prompt ended its loop.
  it("types the kickoff again into a RUNNING run's CLI at an empty prompt with postings queued (a minute after the last application, 10 during one), never into a draft or a paused pane", async () => {
    const { app, store, pane, headers } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/1"] } });
      const run = (await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json().run as JobApplyRun;
      let clock = Date.parse(run.lastActivityAt) + 30_000;
      let text = "✻ Done.\n────\n❯ \n────";
      const kickoff = vi.fn(async () => undefined);
      const markKickoff = vi.fn(async () => undefined);
      const view = async (_owner: string, paneId: string) => (await app.inject({ method: "GET", url: `/api/panes/${encodeURIComponent(paneId)}/job-apply/run`, headers })).json();
      const pacing = vi.fn(async () => ({ nextAllowedAt: null }) as never);
      const kick = createJobApplyRunKick({ runView: view, markKickoff, pacing }, { store, kickoff, log: { warn: () => undefined }, now: () => clock,
        inspect: async () => ({ sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text }) as RoomPaneObservation });
      expect(await kick.tick()).toBe(0); // 30 s after the start: the kickoff may still be on its way
      clock += 6 * 60_000;
      text = "✻ Done.\n────\n❯ a side question\n────";
      expect(await kick.tick()).toBe(0); // a draft waits in the composer
      text = "✻ Done.\n────\n❯ \n────";
      expect(await kick.tick()).toBe(1);
      expect(kickoff).toHaveBeenCalledWith(expect.objectContaining({ id: pane.id }), expect.objectContaining({ id: run.id, status: "RUNNING" }), false);
      expect(markKickoff).toHaveBeenCalledWith(run.ownerUserId, run.id);
      clock += 60_000;
      expect(await kick.tick()).toBe(0); // the same state waits 10 minutes before the next kick
      const settings = (await app.inject({ method: "GET", url: `${paneUrl}/settings`, headers })).json().metadata;
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { ...settings, settings: { ...settings.settings, paused: true } } });
      clock += 20 * 60_000;
      expect(await kick.tick()).toBe(0); // never while paused
      expect(kickoff).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  // 22/12 (jobrun:X0xE00np-hj8): the next application started a median 95 s after the last one's report; a minute of it was this wait.
  it("kicks the next application 15 seconds after the last one, but not within a minute of a kickoff", async () => {
    const at = Date.parse("2026-12-22T12:00:00.000Z");
    const pane = { id: "pane:between", mode: "JOB_APPLY", isClosed: false } as Pane;
    const run = { id: "jobrun:between", status: "RUNNING", currentApplicationId: null, startedAt: new Date(at - 3_600_000).toISOString(),
      kickoffSentAt: new Date(at - 50_000).toISOString(), lastActivityAt: new Date(at).toISOString(), counters: { taken: 1 } } as unknown as JobApplyRun;
    let clock = at;
    const kickoff = vi.fn(async () => undefined);
    const kick = createJobApplyRunKick({ runView: async () => ({ run, queue: [{ id: "jobapp:1", company: "Acme", ats: "greenhouse", notBefore: null }] }), markKickoff: vi.fn(async () => undefined),
      pacing: vi.fn(async () => ({ nextAllowedAt: null }) as never), targetPace: vi.fn(async () => ({ target: 0, applied: 0, due: 0 })) } as never,
      { store: { listRooms: () => [{ id: "room:1", ownerUserId: "user:a" } as Room], listPanes: () => [pane] }, kickoff, log: { warn: () => undefined }, now: () => clock,
        inspect: async () => ({ sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" }) as RoomPaneObservation });
    expect(await kick.tick()).toBe(0); // the report just came in
    clock = at + 9_000;
    expect(await kick.tick()).toBe(0); // 59 s after the kickoff
    clock = at + 16_000;
    expect(await kick.tick()).toBe(1);
    expect(kickoff).toHaveBeenCalledTimes(1);
  });

  it("waits 10 idle minutes before kicking while an application is in progress", async () => {
    const { app, store, pane, headers, agent } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/1", "https://jobs.ashbyhq.com/globex/2"] } });
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      const view = async (_owner: string, paneId: string) => (await app.inject({ method: "GET", url: `/api/panes/${encodeURIComponent(paneId)}/job-apply/run`, headers })).json();
      const run = (await view("", pane.id)).run as JobApplyRun;
      expect(run.currentApplicationId).not.toBeNull();
      let clock = Date.parse(run.lastActivityAt) + 5 * 60_000;
      const kickoff = vi.fn(async () => undefined);
      const kick = createJobApplyRunKick({ runView: view, markKickoff: vi.fn(async () => undefined), pacing: vi.fn(async () => ({ nextAllowedAt: null }) as never) },
        { store, kickoff, log: { warn: () => undefined }, now: () => clock,
          inspect: async () => ({ sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" }) as RoomPaneObservation });
      expect(await kick.tick()).toBe(0);
      clock += 6 * 60_000;
      expect(await kick.tick()).toBe(1);
    } finally {
      await app.close();
    }
  });

  // Queue item 22 (27/10 16:03 and 16:33 UTC): every site at its daily cap, the kick re-typed every 10-30 minutes all night and the agent said PACING.
  it("does not kick while every queued posting's site is at its daily cap, and kicks once a site is free", async () => {
    const { app, store, pane, headers } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/1", "https://jobs.ashbyhq.com/globex/2"] } });
      const run = (await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json().run as JobApplyRun;
      const clock = Date.parse(run.lastActivityAt) + 11 * 60_000;
      const capped = new Set(["greenhouse", "ashby"]);
      const pacing = vi.fn(async (_owner: string, site: string) => ({ nextAllowedAt: capped.has(site) ? "tomorrow" : null }) as never);
      const kickoff = vi.fn(async () => undefined);
      const view = async (_owner: string, paneId: string) => (await app.inject({ method: "GET", url: `/api/panes/${encodeURIComponent(paneId)}/job-apply/run`, headers })).json();
      const kick = createJobApplyRunKick({ runView: view, markKickoff: vi.fn(async () => undefined), pacing }, { store, kickoff, log: { warn: () => undefined }, now: () => clock,
        inspect: async () => ({ sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text: "✻ Done.\n────\n❯ \n────" }) as RoomPaneObservation });
      expect(await kick.tick()).toBe(0);
      capped.delete("ashby");
      expect(await kick.tick()).toBe(1);
      expect(kickoff).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  // Report audit 10/12: Nous's pane board counted the whole queue (166) as waiting for the copilot while none could be taken.
  it("counts as backlog only postings with no employer hold on a site under its daily cap", async () => {
    const row = (company: string, ats: string, notBefore: string | null = null) => ({ company, ats, notBefore, status: "QUEUED" }) as JobApplication;
    const pacing = vi.fn(async (_owner: string, site: string) => ({ nextAllowedAt: site === "linkedin" ? "tomorrow" : null }) as never);
    const queue = [row("OpenAI", "ashby", "2027-02-24T00:00:00.000Z"), row("openai ", "ashby"), row("Acme", "linkedin"), row("Globex", "greenhouse")];
    expect(await jobApplyBacklog({ pacing }, "user:1", { jobApplyMetadata: null }, queue, "2026-12-10T22:00:00.000Z")).toBe(1);
  });

  it("queues postings, starts a run with a kickoff into the pane CLI, serves job_next, closes with job_report and finishes", async () => {
    const { app, pane, headers, agent, roomEvents, kickoffs } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/1", "nope", "https://jobs.ashbyhq.com/globex/2"] } });
      expect(queued.statusCode).toBe(200);
      expect(queued.json()).toMatchObject({ existing: 0, rejected: ["nope"] });
      expect(queued.json().queued.map((row: { company: string; queuePosition: number }) => [row.company, row.queuePosition])).toEqual([["Acme", 0], ["Globex", 1]]);
      const [acme, globex] = queued.json().queued as Array<{ id: string }>;
      const reordered = await app.inject({ method: "PUT", url: `${paneUrl}/queue/order`, headers, payload: { applicationIds: [globex!.id, acme!.id] } });
      expect(reordered.json().queue.map((row: { company: string }) => row.company)).toEqual(["Globex", "Acme"]);

      const idle = await app.inject({ method: "GET", url: `${paneUrl}/run`, headers });
      expect(idle.json()).toMatchObject({ run: null, status: "IDLE", pending: [] });
      expect(idle.json().queue).toHaveLength(2);

      // The agent polls before any run exists: nothing to do, no waiting.
      const noRun = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(noRun.json()).toMatchObject({ done: true, reason: "NO_RUN" });

      const started = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(started.statusCode).toBe(200);
      expect(started.json()).toMatchObject({ status: "RUNNING", kickoffSent: true, started: { by: "OPERATOR" } });
      expect(started.json().run.counters).toEqual({ taken: 0, submitted: 0, verified: 0, failed: 0, needsUser: 0 });
      expect(kickoffs).toEqual([{ paneId: pane.id, runId: started.json().run.id, discover: false }]);
      expect(started.json().run.kickoffSentAt).not.toBeNull();
      // Nous 19/12 (Finn): Space Control's Start on the running run names its starter, and the view sums the last 24 hours.
      const again = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers: { ...headers, [spaceControlInvokeHeader]: "1" } });
      expect(again.json()).toMatchObject({ status: "RUNNING", run: { id: started.json().run.id }, started: { by: "SPACE_CONTROL" },
        last24h: { taken: 0, submitted: 0, verified: 0, failed: 0, needsUser: 0 } });

      // job_next takes the head of the queue (Globex after the reorder) and returns the task packet.
      const next = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(next.statusCode).toBe(200);
      const packet = next.json();
      expect(packet.done).toBe(false);
      expect(packet.application).toMatchObject({ id: globex!.id, status: "FILLING", queuePosition: null });
      expect(packet.run).toMatchObject({ counters: { taken: 1 }, remaining: 1 });
      expect(packet.settings).toMatchObject({ submitMode: "AUTO", dailyCap: 60 });
      expect(packet).toHaveProperty("candidate");
      expect(packet).toHaveProperty("answers");
      const view = await app.inject({ method: "GET", url: `${paneUrl}/run`, headers });
      expect(view.json().current.id).toBe(globex!.id);
      expect(view.json().queue.map((row: { company: string }) => row.company)).toEqual(["Acme"]);

      // Reporting an outcome that does not match the tracker is refused.
      expect((await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: globex!.id, outcome: "submitted", summary: "done" } })).statusCode).toBe(409);
      await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${globex!.id}/fields`, headers: agent, payload: { fields: [{ label: "Full name", value: "N", source: "PROFILE" }] } });
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${globex!.id}`, headers: agent, payload: { status: "SUBMITTED" } });
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${globex!.id}`, headers: agent, payload: { status: "VERIFIED", externalConfirmation: "Thank you page" } });
      const reported = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: globex!.id, outcome: "verified", summary: "Submitted and verified on the thank-you page." } });
      expect(reported.statusCode).toBe(200);
      expect(reported.json()).toMatchObject({ remaining: 1, run: { counters: { taken: 1, submitted: 1, verified: 1 } } });

      // Pause: job_next waits instead of taking Acme; resume continues without a second kickoff while the agent polls.
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/pause`, headers })).json().status).toBe("PAUSED");
      const pausedNext = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(pausedNext.json()).toMatchObject({ done: false, waiting: true, reason: "PAUSED" });
      const resumed = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(resumed.json()).toMatchObject({ status: "RUNNING", kickoffSent: true });
      // Slice 5 (plan clipboard:nsWKwUFhUFWA): with this session's profileHash the packet leaves the unchanged profile facts out.
      const profileHash = (await app.inject({ method: "GET", url: "/api/cli/job-apply/profile", headers: agent })).json().profileHash as string;
      expect(profileHash).toBe(packet.profileHash);
      const acmeNext = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0, profileHash } });
      expect(acmeNext.json().application.id).toBe(acme!.id);
      expect(acmeNext.json()).toMatchObject({ profileHash, profileUnchanged: expect.any(String) });
      expect(acmeNext.json()).not.toHaveProperty("candidate");
      expect(acmeNext.json()).toHaveProperty("answers");
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${acme!.id}`, headers: agent, payload: { status: "FAILED", notes: "not eligible: US work authorization" } });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: acme!.id, outcome: "failed", summary: "not eligible" } });
      const finished = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(finished.json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY", run: { status: "STOPPED", counters: { taken: 2, verified: 1, failed: 1 } } });
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().status).toBe("IDLE");

      // A wrong verification goes to FAILED only with a note; reporting it again, even after the run stopped, gives the verified count back once.
      const correct = (payload: object) => app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${globex!.id}`, headers: agent, payload });
      expect((await correct({ status: "FAILED" })).statusCode).toBe(409);
      expect((await correct({ status: "FAILED", notes: "  " })).statusCode).toBe(409);
      expect((await correct({ status: "QUEUED", notes: "again" })).statusCode).toBe(409);
      expect((await correct({ status: "FAILED", notes: "not eligible: German" })).json().application).toMatchObject({ status: "FAILED", notes: "not eligible: German" });
      const reportSkipped = async () => (await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent,
        payload: { runId: started.json().run.id, applicationId: globex!.id, outcome: "skipped", summary: "Never sent: German required." } })).json().run.counters;
      expect(await reportSkipped()).toMatchObject({ taken: 2, submitted: 0, verified: 0, failed: 1, skipped: 1 });
      expect(await reportSkipped()).toMatchObject({ submitted: 0, verified: 0 });

      const events = (await app.inject({ method: "GET", url: `/api/job-apply/events?paneId=${encodeURIComponent(pane.id)}&limit=50`, headers })).json().events as Array<{ type: string; payload: Record<string, unknown> }>;
      expect(events.map((event) => event.type)).toEqual(["NOTE", "NOTE", "FAILED", "RUN_FINISHED", "NOTE", "FAILED", "STARTED", "RUN_RESUMED", "RUN_PAUSED", "NOTE", "VERIFIED", "SUBMITTED", "FIELD_FILLED", "STARTED", "RUN_RESUMED", "RUN_STARTED", "NOTE", "NOTE"]);
      expect(events.slice(0, 2).map((event) => event.payload)).toEqual([{ outcome: "skipped" }, { outcome: "skipped", corrected: "verified" }]);
      expect(roomEvents.length).toBe(events.length);
      expect(roomEvents[0]).toMatchObject({ roomId: pane.roomId, paneId: pane.id, type: "JOB_APPLY_UPDATED" });
    } finally {
      await app.close();
    }
  });

  it("refuses FAILED to QUEUED while a confirmation or evidence says it may have been sent, until both are cleared", async () => {
    const { app, pane, headers, agent } = await fixture();
    try {
      const urls = [51, 52, 53].map((job) => `https://boards.greenhouse.io/acme/jobs/${job}`);
      const queued = (await app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(pane.id)}/job-apply/queue`, headers, payload: { urls } })).json().queued as Array<{ id: string }>;
      const [verified, submitted, unsent] = queued.map((row) => row.id) as [string, string, string];
      const patch = async (id: string, payload: object) => (await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${id}`, headers: agent, payload })).statusCode;
      for (const id of [verified, submitted]) {
        expect(await patch(id, { status: "FILLING" })).toBe(200);
        await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${id}/fields`, headers: agent, payload: { fields: [{ label: "Full name", value: "N", source: "PROFILE" }] } });
      }
      expect(await patch(verified, { status: "SUBMITTED" })).toBe(200);
      expect(await patch(verified, { status: "VERIFIED", externalConfirmation: "Thank you page", evidenceArtifactIds: ["artifact:shot0002"] })).toBe(200);
      expect(await patch(submitted, { status: "SUBMITTED", evidenceArtifactIds: ["artifact:shot0001"] })).toBe(200);
      // A VERIFIED row never loses its last proof.
      expect(await patch(verified, { externalConfirmation: null, evidenceArtifactIds: [] })).toBe(409);
      for (const id of queued.map((row) => row.id)) expect(await patch(id, { status: "FAILED", notes: "not sent" })).toBe(200);

      expect(await patch(verified, { status: "QUEUED" })).toBe(409);
      expect(await patch(submitted, { status: "QUEUED" })).toBe(409);
      expect(await patch(unsent, { status: "QUEUED" })).toBe(200);
      // Clearing is its own update, both fields, and the history keeps what was cleared.
      expect(await patch(verified, { status: "QUEUED", externalConfirmation: null, evidenceArtifactIds: [] })).toBe(409);
      expect(await patch(verified, { externalConfirmation: null })).toBe(200);
      expect(await patch(verified, { status: "QUEUED" })).toBe(409);
      expect(await patch(verified, { evidenceArtifactIds: [] })).toBe(200);
      expect(await patch(verified, { status: "QUEUED" })).toBe(200);
      const events = (await app.inject({ method: "GET", url: `/api/job-apply/events?applicationId=${encodeURIComponent(verified)}`, headers })).json().events as Array<{ payload: object }>;
      expect(events.map((event) => event.payload)).toContainEqual({ externalConfirmation: "Thank you page", evidenceArtifactIds: ["artifact:shot0002"] });
      expect(await patch(submitted, { evidenceArtifactIds: [] })).toBe(200);
      expect(await patch(submitted, { status: "QUEUED" })).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("job_next restarts a run Space finished when the copilot then queues postings, never after the operator's Stop", async () => {
    const { app, pane, headers, agent } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const next = async () => (await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } })).json();
      // 21/11: a discover run polled before discovery finished on the empty queue; the postings found next got NO_RUN.
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json()).toMatchObject({ status: "RUNNING", queue: [] });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      expect(await next()).toMatchObject({ done: true, reason: "NO_RUN" });
      const [acme] = (await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/41"] } })).json().queued as Array<{ id: string }>;
      expect(await next()).toMatchObject({ done: false, application: { id: acme!.id, status: "FILLING" } });
      // The operator's Stop holds: queued postings wait for their Start.
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/stop`, headers })).statusCode).toBe(200);
      await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://jobs.ashbyhq.com/globex/42"] } });
      expect(await next()).toMatchObject({ done: true, reason: "NO_RUN" });
    } finally {
      await app.close();
    }
  });

  it("job_next restarts a finished run only while no other open Job Copilot pane of the owner runs (DEV3D-015)", async () => {
    const { app, store, room, pane, headers, agent } = await fixture();
    try {
      const other = store.createPane({ roomId: room.id, title: "Job Copilot 2", mode: "JOB_APPLY", terminalRuntimeId: "cli:codex" });
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const next = async () => (await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } })).json();
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      expect((await app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(other.id)}/job-apply/run/start`, headers })).statusCode).toBe(200);
      await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/41"] } });
      expect(await next()).toMatchObject({ done: true, reason: "NO_RUN" });
      // A run left in a closed pane holds nothing, as for the daily-target keeper.
      store.updatePane(other.id, { isClosed: true, status: "CLOSED" });
      expect(await next()).toMatchObject({ done: false, application: { status: "FILLING" } });
    } finally {
      await app.close();
    }
  });

  it("answers a question longer than a memory key: the key keeps the first 300 normalized characters", async () => {
    const { app, room, pane, headers, agent } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://jobs.lever.co/initech/10"] } });
      const [initech] = queued.json().queued as Array<{ id: string }>;
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      // The copilot gives the operator context around the form's own question (up to 1000 characters).
      const question = `Initech, Platform Engineer (Remote; Australia, listed with a US address). The form requires: "Will you now or in the future require visa sponsorship to work in the country where this position is located?" ${"Context for the operator. ".repeat(20)}Which answer is true?`;
      expect(question.length).toBeGreaterThan(500);
      const asked = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question`, headers: agent, payload: { question, options: ["No", "Yes"], label: "Visa sponsorship" } });
      expect(asked.json()).toMatchObject({ answered: false });
      // The question makes the room "Needs attention" until it is answered.
      const attention = async () => (await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().byRoom[room.id] ?? 0;
      await vi.waitFor(async () => expect(await attention()).toBe(1));
      const answered = await app.inject({ method: "POST", url: `/api/job-apply/applications/${initech!.id}/answer`, headers, payload: { questionId: asked.json().questionId, answer: "No" } });
      expect(answered.statusCode).toBe(200);
      await vi.waitFor(async () => expect(await attention()).toBe(0));
      expect(answered.json().memory.key.length).toBeLessThanOrEqual(300);
      const known = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question`, headers: agent, payload: { question } });
      expect(known.json()).toMatchObject({ answered: true, answer: "No" });
    } finally {
      await app.close();
    }
  });

  it("raises no needs-you for a posting parked as NEEDS_USER: only its real question does, and answering it leaves nothing open", async () => {
    const { app, room, pane, headers, agent } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://jobs.lever.co/initech/31"] } });
      const [initech] = queued.json().queued as Array<{ id: string }>;
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      // Stable 2026-10-25: the copilot parked postings ("same open question jobq:…") and each park stayed "Job Copilot needs you" for good.
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${initech!.id}`, headers: agent, payload: { status: "NEEDS_USER", notes: "AI notetaker consent: same open question" } });
      const asked = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question`, headers: agent, payload: { question: "Consent to an AI notetaker in interviews?" } });
      const attention = async () => (await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().byRoom[room.id] ?? 0;
      await vi.waitFor(async () => expect(await attention()).toBe(1));
      await app.inject({ method: "POST", url: `/api/job-apply/applications/${initech!.id}/answer`, headers, payload: { questionId: asked.json().questionId, answer: "Yes" } });
      await vi.waitFor(async () => expect(await attention()).toBe(0));
    } finally {
      await app.close();
    }
  });

  it("gives the earlier note back when a parked application leaves NEEDS_USER, answered in the rail or not", async () => {
    const { app, pane, headers, agent } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://jobs.lever.co/initech/11", "https://jobs.lever.co/initech/12"] } });
      const [first, second] = queued.json().queued as Array<{ id: string }>;
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      const notesOf = async (id: string) => (await app.inject({ method: "GET", url: "/api/job-apply/applications", headers })).json().applications.find((row: { id: string }) => row.id === id)?.notes;
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${first!.id}`, headers: agent, payload: { notes: "Referred by a former colleague" } });

      // Answered in the rail: the question stops being the row's note.
      const asked = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${first!.id}/question`, headers: agent, payload: { question: "Notice period in weeks?" } });
      expect(await notesOf(first!.id)).toBe("Notice period in weeks?");
      await app.inject({ method: "POST", url: `/api/job-apply/applications/${first!.id}/answer`, headers, payload: { questionId: asked.json().questionId, answer: "4" } });
      expect(await notesOf(first!.id)).toBe("Referred by a former colleague");

      // Answered elsewhere (the terminal): the copilot submits the parked row and the question note goes away too.
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${second!.id}`, headers: agent, payload: { status: "FILLING" } });
      await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${second!.id}/question`, headers: agent, payload: { question: "Will you require visa sponsorship?" } });
      expect(await notesOf(second!.id)).toBe("Will you require visa sponsorship?");
      await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${second!.id}/fields`, headers: agent, payload: { fields: [{ label: "Full name", value: "N", source: "PROFILE" }] } });
      const submitted = await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${second!.id}`, headers: agent, payload: { status: "SUBMITTED" } });
      expect(submitted.statusCode).toBe(200);
      expect(await notesOf(second!.id)).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("sends a posting back to the queue when the operator answers after the copilot moved on, and fails it on a later rejection", async () => {
    const { app, pane, headers, agent } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://jobs.lever.co/initech/21"] } });
      const [initech] = queued.json().queued as Array<{ id: string }>;
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      const statusOf = async () => (await app.inject({ method: "GET", url: "/api/job-apply/applications", headers })).json().applications.find((row: { id: string }) => row.id === initech!.id)?.status;

      // Nobody answered in time: the copilot reports needs_user and moves on; the answer comes later.
      const asked = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question`, headers: agent, payload: { question: "Years of experience?" } });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: initech!.id, outcome: "needs_user", summary: "waiting for the operator" } });
      await app.inject({ method: "POST", url: `/api/job-apply/applications/${initech!.id}/answer`, headers, payload: { questionId: asked.json().questionId, answer: "15" } });
      expect(await statusOf()).toBe("QUEUED");
      const again = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(again.json().application).toMatchObject({ id: initech!.id, status: "FILLING" });

      // A review the operator rejects after the copilot moved on fails the posting instead of leaving it FILLING.
      const review = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/review`, headers: agent, payload: { fields: [{ label: "Full name", value: "N" }] } });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: initech!.id, outcome: "needs_user", summary: "review pending" } });
      await app.inject({ method: "POST", url: `/api/job-apply/applications/${initech!.id}/review`, headers, payload: { reviewId: review.json().reviewId, decision: "reject", note: "Wrong role" } });
      expect(await statusOf()).toBe("FAILED");
    } finally {
      await app.close();
    }
  });

  it("defers a posting until an employer limit expires, holds the company's other postings and serves them after the date", async () => {
    const { app, pane, headers, agent, kickoffs } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      // Two postings of one company on different boards (pacing is per board) and one of another company.
      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://boards.greenhouse.io/acme/jobs/11", "https://jobs.lever.co/acme/12", "https://jobs.ashbyhq.com/globex/13"] } });
      const [acmeGreenhouse, acmeLever, globex] = queued.json().queued as Array<{ id: string }>;
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).statusCode).toBe(200);
      const first = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(first.json().application.id).toBe(acmeGreenhouse!.id);

      // A deferral belongs to the queue: notBefore with another status is refused.
      const until = new Date(Date.now() + 1500).toISOString();
      expect((await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${acmeGreenhouse!.id}`, headers: agent, payload: { status: "FAILED", notBefore: until } })).statusCode).toBe(409);
      const deferred = await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${acmeGreenhouse!.id}`, headers: agent,
        payload: { status: "QUEUED", notBefore: until, notes: "limit: candidates may not apply more than 5 times in any 180 day span" } });
      expect(deferred.statusCode).toBe(200);
      expect(deferred.json().application).toMatchObject({ status: "QUEUED", notBefore: until });
      const skipped = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: acmeGreenhouse!.id, outcome: "skipped", summary: "limit" } });
      expect(skipped.statusCode).toBe(200);
      // Report audit 8/12: a skipped job is counted, so the run's totals add up to the tracker.
      expect(skipped.json().run.counters).toMatchObject({ skipped: 1 });

      // The other Acme posting is held too: job_next serves Globex, and the pacing check names the hold.
      const second = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(second.json().application.id).toBe(globex!.id);
      const held = await app.inject({ method: "GET", url: "/api/cli/job-apply/pacing?site=lever&company=ACME", headers: agent });
      expect(held.json()).toMatchObject({ allowed: false, companyHoldUntil: until, nextAllowedAt: until, reason: `company limit until ${until.slice(0, 10)}` });
      expect((await app.inject({ method: "GET", url: "/api/cli/job-apply/pacing?site=lever&company=Globex", headers: agent })).json()).toMatchObject({ allowed: true });
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${globex!.id}`, headers: agent, payload: { status: "FAILED", notes: "closed" } });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/job/report", headers: agent, payload: { applicationId: globex!.id, outcome: "failed", summary: "closed" } });

      // Only deferred work is left: the run finishes and says when the next posting is free. Start still works: the new
      // run has nothing to take, so its kickoff sends the agent to find new postings first.
      const finished = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(finished.json()).toMatchObject({ done: true, reason: "QUEUE_DEFERRED", nextDeferredAt: until, run: { status: "STOPPED" } });
      const early = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(early.json()).toMatchObject({ status: "RUNNING", kickoffSent: true });
      expect(kickoffs.at(-1)).toMatchObject({ runId: early.json().run.id, discover: true });

      // Once the date has passed, both Acme postings are served again and the deferral clears when one is taken.
      await new Promise((resolve) => setTimeout(resolve, Date.parse(until) - Date.now() + 100));
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).statusCode).toBe(200);
      const after = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect([acmeGreenhouse!.id, acmeLever!.id]).toContain(after.json().application.id);
      expect(after.json().application).toMatchObject({ status: "FILLING", notBefore: null });
    } finally {
      await app.close();
    }
  });

  it("an answer closes the question in the pane that asked, even when the posting was queued from another pane", async () => {
    const { app, store, room, pane, headers, agent } = await fixture();
    try {
      const oldPane = store.createPane({ roomId: room.id, title: "Old Job Copilot", mode: "JOB_APPLY", terminalRuntimeId: "cli:codex" });
      const queued = await app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(oldPane.id)}/job-apply/queue`, headers, payload: { urls: ["https://jobs.lever.co/initech/10"] } });
      const [posting] = queued.json().queued as Array<{ id: string }>;
      const asked = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${posting!.id}/question`, headers: agent, payload: { question: "Years of Flutter?" } });
      const questionId = asked.json().questionId as string;
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().pending).toEqual([expect.objectContaining({ id: questionId })]);
      expect((await app.inject({ method: "POST", url: `/api/job-apply/applications/${posting!.id}/answer`, headers, payload: { questionId, answer: "0" } })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().pending).toEqual([]);
      const events = (await app.inject({ method: "GET", url: `/api/job-apply/events?paneId=${encodeURIComponent(pane.id)}`, headers })).json().events as Array<{ type: string }>;
      expect(events.map((event) => event.type)).toContain("ANSWERED");
    } finally {
      await app.close();
    }
  });

  it("routes questions and reviews to the operator, answers become memory, and Telegram gets the needs-you moments when enabled", async () => {
    atMidday();
    const { app, pane, headers, agent, sent, telegramPersistence, telegramSecrets } = await fixture();
    try {
      const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/job-apply`;
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { version: 1, settings: { submitMode: "REVIEW", notifications: { inApp: true, telegram: true } } } });
      const secretVersion = await telegramSecrets.write("123456:abcdefghijklmnopqrstuvwxyz0123456789");
      await telegramPersistence.startPairing({ pairingId: "telegram_pairing:test", codeHash: "x".repeat(64), secretVersion, botUserId: "1", botUsername: "space_bot", expiresAt: "2099-01-01T00:00:00.000Z", createdByUserId: null, now: "2026-10-12T00:00:00.000Z" });
      await telegramPersistence.activatePairing({ pairingId: "telegram_pairing:test", chatId: "42", chatDisplayName: "Operator", pollingOffset: 0, now: "2026-10-12T00:00:00.000Z" });
      await telegramPersistence.setEnabled(true, "2026-10-12T00:00:00.000Z");

      const queued = await app.inject({ method: "POST", url: `${paneUrl}/queue`, headers, payload: { urls: ["https://jobs.lever.co/initech/9"] } });
      const [initech] = queued.json().queued as Array<{ id: string }>;
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const next = await app.inject({ method: "POST", url: "/api/cli/job-apply/job/next", headers: agent, payload: { waitMs: 0 } });
      expect(next.json().settings.submitMode).toBe("REVIEW");

      // A question with no stored answer parks the application and surfaces in the rail.
      const asked = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question`, headers: agent, payload: { question: "What is your expected salary in EUR?", options: ["70k", "80k", "90k"], label: "Salary expectation" } });
      expect(asked.json()).toMatchObject({ answered: false });
      const questionId = asked.json().questionId as string;
      expect(questionId).toMatch(/^jobq:/);
      const pending = (await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json();
      expect(pending.pending).toEqual([expect.objectContaining({ kind: "QUESTION", id: questionId, applicationId: initech!.id })]);
      expect(pending.current.status).toBe("NEEDS_USER");
      const unanswered = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question/wait`, headers: agent, payload: { questionId, waitMs: 0 } });
      expect(unanswered.json()).toEqual({ answered: false, answer: null });
      const answered = await app.inject({ method: "POST", url: `/api/job-apply/applications/${initech!.id}/answer`, headers, payload: { questionId, answer: "80k EUR" } });
      expect(answered.statusCode).toBe(200);
      expect(answered.json().memory).toMatchObject({ kind: "ANSWER", key: "what is your expected salary in eur", text: "80k EUR", source: "USER" });
      const waited = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question/wait`, headers: agent, payload: { questionId, waitMs: 0 } });
      expect(waited.json()).toMatchObject({ answered: true, answer: "80k EUR" });
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json()).toMatchObject({ pending: [], current: { status: "FILLING" } });
      // The same question next time is answered from memory without parking the application.
      const known = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/question`, headers: agent, payload: { question: "Expected salary (EUR)?" } });
      expect(known.json()).toMatchObject({ answered: true, answer: "80k EUR" });

      // Review before submit: the operator corrects a value; the correction becomes memory too.
      const review = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/review`, headers: agent, payload: { fields: [{ label: "Notice period", value: "1 month" }, { label: "Full name", value: "N" }], note: "final step" } });
      const reviewId = review.json().reviewId as string;
      expect(reviewId).toMatch(/^jobrev:/);
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().pending[0]).toMatchObject({ kind: "REVIEW", id: reviewId });
      const decided = await app.inject({ method: "POST", url: `/api/job-apply/applications/${initech!.id}/review`, headers, payload: { reviewId, decision: "edit", edits: [{ label: "Notice period", value: "2 months" }] } });
      expect(decided.statusCode).toBe(200);
      const decision = await app.inject({ method: "POST", url: `/api/cli/job-apply/applications/${initech!.id}/review/wait`, headers: agent, payload: { reviewId, waitMs: 0 } });
      expect(decision.json()).toMatchObject({ decided: true, decision: "edit", edits: [{ label: "Notice period", value: "2 months" }] });
      const memories = (await app.inject({ method: "GET", url: "/api/job-apply/memory?kinds=ANSWER", headers })).json();
      expect(memories.memories.map((memory: { key: string; text: string }) => [memory.key, memory.text]).sort()).toEqual([["notice period", "2 months"], ["what is your expected salary in eur", "80k EUR"]]);

      // Telegram received the question and the review request, nothing else.
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[0]).toContain("Needs you: What is your expected salary in EUR?");
      expect(sent[1]).toContain("Review before submit");
      expect(sent.join("\n")).not.toContain("80k EUR");

      // Operator memory management: teach, pin, forget.
      const taught = await app.inject({ method: "POST", url: "/api/job-apply/memory", headers, payload: { kind: "PREFERENCE", text: "Prefer remote roles in the EU time zone." } });
      expect(taught.statusCode).toBe(201);
      expect(taught.json().memory).toMatchObject({ source: "USER" });
      expect((await app.inject({ method: "PATCH", url: `/api/job-apply/memory/${taught.json().memory.id}`, headers, payload: { pinned: true } })).json().memory.pinned).toBe(true);
      expect((await app.inject({ method: "DELETE", url: `/api/job-apply/memory/${taught.json().memory.id}`, headers })).json()).toEqual({ forgotten: true });
      const fields = (await app.inject({ method: "GET", url: `/api/job-apply/applications/${initech!.id}/fields`, headers })).json();
      expect(fields.fields).toEqual([]);

    } finally {
      await app.close();
    }
  });
});
