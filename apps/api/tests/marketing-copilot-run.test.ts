import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { InMemoryMarketingCopilotRepository } from "@space/db";
import type { Event, MarketingRun, Pane } from "@space/contracts";
import { buildMarketingCopilotPersonaMarkdown, buildCliAgentBootstrapMarkdown } from "../src/agent-bootstrap.js";
import { createApp } from "../src/app.js";
import { findingRead } from "./support/text-read-fake.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { isCliBridgeRoutePath } from "../src/cli-bridge-paths.js";
import { getApiConfig } from "../src/config.js";
import { createCopilotRunKick } from "../src/copilot-run-kick.js";
import { createMarketingCopilotService } from "../src/marketing-copilot/service.js";
import type { RoomPaneObservation } from "../src/room-pane-control.js";
import { roomTerminalState } from "../src/cli-adapters/screen.js";
import { pngOf } from "./fixtures/design-png.js";
import { statedByDefault } from "./support/stated-asks.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A signed-in owner, a Marketing Copilot pane, the operator's session and the agent's bridge token; the kickoff is recorded, not typed. */
async function fixture(scheduler = false) {
  const root = await mkdtemp(join(tmpdir(), "space-marketing-copilot-run-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-marketing-copilot-tests", SPACE_ARTIFACT_ROOT: root
  });
  const store = new InMemorySpaceStore();
  const eventBus = new SpaceEventBus();
  const roomEvents: Event[] = [];
  eventBus.subscribe((event) => { if (event.type === "MARKETING_COPILOT_UPDATED") roomEvents.push(event); });
  const kickoffs: Array<{ paneId: string; runId: string }> = [];
  const app = statedByDefault(await createApp({ store, config, eventBus, jobApplyMailTriage: false, copilotWordingRead: findingRead(), marketingCopilotScheduler: scheduler,
    marketingCopilotKickoff: async (pane: Pane, run: MarketingRun) => { kickoffs.push({ paneId: pane.id, runId: run.id }); },
    designKickoff: async () => undefined, designRender: async (_owner, input) => ({ bytes: pngOf(input.width, input.height), mimeType: "image/png", width: input.width, height: input.height }),
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } }));
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Marketing", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Marketing Copilot", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!;
  const agent = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
  // A bridge token of another pane (a plain terminal) never reaches these tools.
  const other = store.createPane({ roomId: room.id, title: "Shell", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
  const otherSession = store.createPaneCliSession({ paneId: other.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const outsider = { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: other.id, cliSessionId: otherSession.sessionId })!, "content-type": "application/json" };
  return { app, store, room, pane, headers, agent, outsider, roomEvents, kickoffs, paneUrl: `/api/panes/${encodeURIComponent(pane.id)}/marketing-copilot` };
}

const cli = "/api/cli/marketing-copilot";

describe("marketing copilot run loop", () => {
  it.each([[true, "SCHEDULED_POST"], [false, undefined]])("23/12: with the scheduler %s the header's next start is %s, and none with a second open Marketing pane", async (scheduler, reason) => {
    const { app, agent, headers, paneUrl, room, store } = await fixture(scheduler);
    try {
      const scheduledAt = new Date(Date.now() + 3_600_000).toISOString();
      const postId = (await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent, payload: { channel: "X", body: "SpaceApp runs many AI coding CLIs side by side in rooms you host yourself.", scheduledAt } })).json().post.id as string;
      await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { postId, summary: "Launch post" } });
      expect((await app.inject({ method: "POST", url: `${paneUrl}/posts/${encodeURIComponent(postId)}/review`, headers, payload: { decision: "approve" } })).statusCode).toBe(200);
      const next = async () => (await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().next;
      expect((await next())?.reason).toBe(reason);
      store.createPane({ roomId: room.id, title: "Marketing Copilot 2", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:codex" });
      expect(await next()).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("answers a question its own memory may answer with the memories first, and asks only with afterMemory (R13-5)", async () => {
    const { app, agent } = await fixture();
    try {
      const memory = (await app.inject({ method: "POST", url: `${cli}/memory`, headers: agent, payload: { kind: "FACT", key: "reddit self promotion saturday", text: "r/selfhosted allows self-promotion on Saturdays only." } })).json().memory;
      const ask = (afterMemory?: boolean) => app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Which subreddit allows self-promotion on Saturdays?", ...(afterMemory ? { afterMemory } : {}) } });
      expect((await ask()).json()).toMatchObject({ questionId: null, memoryHits: [{ id: memory.id }], note: expect.stringContaining("afterMemory: true") });
      expect((await ask(true)).json().questionId).toMatch(/^mktq:/);
    } finally {
      await app.close();
    }
  });

  it("a needs-user note asks its ask with its options and carries its details; with no ask the INFO report is all (operator 30/11 nous_msg:0e4208da, 12/12 stage 5)", async () => {
    const { app, headers, agent } = await fixture();
    const cards = async () => (await app.inject({ method: "GET", url: "/api/notifications?status=ALL&source=MARKETING_COPILOT", headers })).json().notifications as Array<{ kind: string; severity: string; title: string; body: string; payload: Record<string, unknown> }>;
    try {
      expect((await app.inject({ method: "POST", url: `${cli}/note`, headers: agent, payload: { message: "LinkedIn locked the page after 3 posts today.", needsUser: true,
        ask: "Unlock the LinkedIn page today?", options: ["Done", "Later"], recommended: "Done" } })).statusCode).toBe(200);
      await vi.waitFor(async () => expect(await cards()).toHaveLength(1));
      const question = (await cards()).find((card) => card.kind === "NEEDS_USER")!;
      expect(question).toMatchObject({ severity: "ATTENTION", title: "Unlock the LinkedIn page today?" });
      expect(question.payload.ask).toMatchObject({ question: "Unlock the LinkedIn page today?", options: ["Done", "Later"], recommended: "Done", answer: { kind: "NOUS" } });
      // Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): the details are the card's body; no INFO report says them twice.
      expect(question.body).toContain("LinkedIn locked the page after 3 posts today.");
      expect((await cards()).find((card) => card.kind === "REPORT")).toBeUndefined();
      await app.inject({ method: "POST", url: `${cli}/note`, headers: agent, payload: { message: "Weekly: 4 posts, 120 views.", needsUser: true } });
      await vi.waitFor(async () => expect(await cards()).toHaveLength(2));
      expect((await cards()).find((card) => card.kind === "REPORT")).toMatchObject({ severity: "INFO", body: "Weekly: 4 posts, 120 views.\n\nWhat you need to do: nothing" });
      expect((await cards()).filter((card) => card.kind === "NEEDS_USER")).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("turns a Start on a quiet queue into one brief to plan the next posts (operator 2026-10-28)", async () => {
    const { app, headers, agent, paneUrl } = await fixture();
    try {
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json()).toMatchObject({ status: "RUNNING", backlog: 1, started: { by: "OPERATOR" } });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: false, kind: "BRIEF", item: { message: expect.stringContaining("Plan the next posts") } });
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json()).toMatchObject({ status: "RUNNING", backlog: 0 });
    } finally {
      await app.close();
    }
  });

  it("runs a brief to a reviewed, approved and published post with the URL as evidence", async () => {
    const { app, pane, headers, agent, outsider, roomEvents, kickoffs, paneUrl } = await fixture();
    try {
      expect((await app.inject({ method: "GET", url: `${cli}/state` })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${cli}/state`, headers: outsider })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "NO_RUN" });

      expect((await app.inject({ method: "POST", url: `${paneUrl}/briefs`, headers, payload: { text: "A launch post for X about running many CLIs side by side" } })).statusCode).toBe(200);
      const started = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(started.json()).toMatchObject({ status: "RUNNING", kickoffSent: true, backlog: 1 });
      expect(kickoffs).toEqual([{ paneId: pane.id, runId: started.json().run.id }]);

      const state = (await app.inject({ method: "GET", url: `${cli}/state`, headers: agent })).json();
      expect(state.channels.HACKER_NEWS).toMatchObject({ autonomyCap: "ASSIST", effectiveAutonomy: "ASSIST" });
      expect((await app.inject({ method: "GET", url: `${cli}/facts?query=install`, headers: agent })).json().facts.length).toBeGreaterThan(0);

      const brief = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(brief).toMatchObject({ done: false, kind: "BRIEF", item: { message: expect.stringContaining("launch post") } });
      const created = (await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent, payload: { channel: "X", body: "Run Codex, Claude Code and OpenCode side by side in rooms you host. npx --yes run-spaceapp@latest install" } })).json();
      expect(created.wordingIssues).toEqual([]);
      const postId = created.post.id as string;
      // Assist: the gate refuses before any review.
      const refused = await app.inject({ method: "POST", url: `${cli}/publish/begin`, headers: agent, payload: { postId } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toMatch(/MARKETING_NEEDS_REVIEW/);
      await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { postId, summary: "Launch post for X" } });
      expect((await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: brief.item.id, outcome: "drafted", summary: "Drafted one X post for review" } })).statusCode).toBe(200);

      const run = (await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json();
      expect(run.pending.map((item: { kind: string }) => item.kind)).toEqual(["REVIEW"]);
      // The review raises one ATTENTION notification; the operator's decision resolves it.
      const openNotifications = async () => (await app.inject({ method: "GET", url: "/api/notifications?status=OPEN&source=MARKETING_COPILOT", headers })).json().notifications as Array<{ kind: string; severity: string; link: { target?: string } }>;
      await vi.waitFor(async () => expect(await openNotifications()).toEqual([expect.objectContaining({ kind: "REVIEW_REQUESTED", severity: "ATTENTION", link: expect.objectContaining({ target: `post:${postId}` }),
        // R24-2: the card carries the post's id, channel and text for Nous's inbox line (it is held for Nous first when Nous holds them).
        payload: expect.objectContaining({ review: { id: postId, channel: "X", text: "Run Codex, Claude Code and OpenCode side by side in rooms you host. npx --yes run-spaceapp@latest install" } }) })]));
      const approved = await app.inject({ method: "POST", url: `${paneUrl}/posts/${encodeURIComponent(postId)}/review`, headers, payload: { decision: "approve" } });
      expect(approved.json().post.status).toBe("APPROVED");
      await vi.waitFor(async () => expect(await openNotifications()).toEqual([]));
      expect((await app.inject({ method: "POST", url: `${cli}/review/wait`, headers: agent, payload: { postId, waitMs: 0 } })).json()).toMatchObject({ decided: true, status: "APPROVED" });

      // The approved post comes back as due; publishing passes the gate and needs the channel's own URL.
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ kind: "PUBLISH", post: { id: postId } });
      // Served again at once (an agent looping while it holds the post back), it comes after the 2 s poll step, not in a busy loop.
      const repeatStarted = Date.now();
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ kind: "PUBLISH", post: { id: postId } });
      expect(Date.now() - repeatStarted).toBeGreaterThanOrEqual(1_500);
      expect((await app.inject({ method: "POST", url: `${cli}/publish/begin`, headers: agent, payload: { postId } })).json().post.status).toBe("PUBLISHING");
      const wrongSite = await app.inject({ method: "POST", url: `${cli}/publish/done`, headers: agent, payload: { postId, url: "https://example.com/x" } });
      expect(wrongSite.statusCode).toBe(409);
      const done = await app.inject({ method: "POST", url: `${cli}/publish/done`, headers: agent, payload: { postId, url: "https://x.com/spaceapp/status/1846000000000000000" } });
      expect(done.json().post).toMatchObject({ status: "PUBLISHED", publishedUrl: "https://x.com/spaceapp/status/1846000000000000000" });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });

      const events = (await app.inject({ method: "GET", url: `/api/marketing-copilot/events?paneId=${encodeURIComponent(pane.id)}`, headers })).json().events.map((event: { type: string }) => event.type);
      expect(events).toEqual(expect.arrayContaining(["BRIEF", "RUN_STARTED", "POST_DRAFTED", "REVIEW_REQUESTED", "NOTE", "REVIEW_DECIDED", "PUBLISHING", "PUBLISHED", "RUN_STOPPED"]));
      expect(roomEvents.some((event) => event.paneId === pane.id && event.payload.type === "PUBLISHED")).toBe(true);
      const all = (await app.inject({ method: "GET", url: "/api/notifications?source=MARKETING_COPILOT", headers })).json().notifications as Array<{ kind: string; severity: string }>;
      await vi.waitFor(() => expect(all.some((entry) => entry.kind === "PUBLISHED" && entry.severity === "INFO")).toBe(true));
    } finally {
      await app.close();
    }
  });

  it("R24-3 (1/11 05:49 UTC: stale X reply mktpost:SUoAkMeF1xpR sat in review): the copilot closes its own stale or replaced post in review, and its card", async () => {
    const { app, headers, agent, paneUrl } = await fixture();
    try {
      const draft = async (body: string) => (await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent, payload: { channel: "X", kind: "REPLY", body } })).json().post.id as string;
      const stale = await draft("Run every CLI side by side in rooms you host.");
      await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { postId: stale, summary: "X reply" } });
      const open = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN&source=MARKETING_COPILOT", headers })).json().notifications as Array<{ link: { target?: string } }>)
        .map((item) => item.link.target);
      await vi.waitFor(async () => expect(await open()).toEqual([`post:${stale}`]));
      const supersede = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `${cli}/review/supersede`, headers: agent, payload });
      // Evidence is required, and a "replacement" must be a newer post of the same channel.
      expect((await supersede({ postId: stale, evidence: "stale" })).statusCode).toBeGreaterThanOrEqual(400);
      const newer = await draft("SpaceApp: every CLI in one room, self-hosted.");
      const older = await supersede({ postId: newer, evidence: "Replaced by the stale one?", replacedBy: stale });
      expect(older.statusCode).toBe(409);
      const closed = await supersede({ postId: stale, evidence: "The thread moved on 6 hours ago; a newer reply replaces it.", replacedBy: newer });
      expect(closed.json().post).toMatchObject({ id: stale, status: "SUPERSEDED", reviewNote: "Superseded: The thread moved on 6 hours ago; a newer reply replaces it." });
      // Its review card closes, the agent's wait answers, and only a post in review can be closed this way.
      await vi.waitFor(async () => expect(await open()).toEqual([]));
      expect((await app.inject({ method: "POST", url: `${cli}/review/wait`, headers: agent, payload: { postId: stale, waitMs: 0 } })).json()).toMatchObject({ decided: true, status: "SUPERSEDED" });
      expect((await supersede({ postId: newer, evidence: "Not in review, a draft." })).statusCode).toBe(409);
      expect(((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().pending as Array<{ kind: string }>).some((item) => item.kind === "REVIEW")).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("types the kickoff again into a RUNNING run's idle CLI while a brief waits, never into a draft (daily upgrade 2026-10-27 round 2)", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Marketing", initialPaneCount: 0 }, "trace:t", "user:owner");
    const pane = store.createPane({ roomId: room.id, title: "Marketing Copilot", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:claude" });
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    const { run } = await service.startRun("user:owner", pane.id);
    await service.createBrief("user:owner", pane, { text: "A post about the Nous dock." });
    let text = "✻ Done.\n────\n❯ draft in progress\n────";
    const kickoff = vi.fn<(pane: Pane, run: MarketingRun) => Promise<undefined>>(async () => undefined);
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: (candidate) => service.settingsOf(candidate).paused,
      runView: (owner, candidate) => service.runView(owner, candidate), kickoff,
      inspect: async () => ({ sessionId: "cli_session:1", promptFingerprint: "f", state: "IDLE", usageLimited: false, text }) as RoomPaneObservation });
    expect(await kick.tick()).toBe(0);
    text = "✻ Done.\n────\n❯ \n────";
    expect(await kick.tick()).toBe(1);
    expect(kickoff).toHaveBeenCalledWith(pane, expect.objectContaining({ id: run.id, status: "RUNNING" }));
  });

  it("kicks a RUNNING run with 3 PENDING briefs and no pending items when the idle prompt row shows the last turn's status (queue item 18, 27/10 15:46 UTC)", async () => {
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Cleo", initialPaneCount: 0 }, "trace:t", "user:owner");
    const pane = store.createPane({ roomId: room.id, title: "Kate", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:claude" });
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    const { run } = await service.startRun("user:owner", pane.id);
    for (const text of ["Reply on r/selfhosted", "Reply on r/LocalLLaMA", "Reply on r/devops"]) await service.createBrief("user:owner", pane, { text });
    expect(await service.runView("user:owner", pane)).toMatchObject({ status: "RUNNING", pending: [], backlog: 3 });
    // Claude Code 2.1 idle: the prompt row carries the finished turn's status; until 28/10 that read as a draft and nothing was typed.
    const text = ["✻ Cogitated for 18s", "────", "❯ Cogitated for 18s · done 5:49 PM", "────", "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");
    const kickoff = vi.fn<(pane: Pane, run: MarketingRun) => Promise<undefined>>(async () => undefined);
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: (candidate) => service.settingsOf(candidate).paused,
      runView: (owner, candidate) => service.runView(owner, candidate), kickoff,
      inspect: async () => ({ sessionId: "cli_session:kate", promptFingerprint: "f", state: roomTerminalState(text), usageLimited: false, text }) as RoomPaneObservation });
    expect(await kick.tick()).toBe(1);
    expect(kickoff).toHaveBeenCalledWith(pane, expect.objectContaining({ id: run.id }));
  });

  it("begins an approved post only once its scheduled slot has come (stable 2026-10-19: an X post went out two days early)", async () => {
    const { app, headers, agent, paneUrl } = await fixture();
    try {
      const approved = async (body: string, scheduledAt?: string) => {
        const postId = (await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent,
          payload: { channel: "X", body, ...(scheduledAt ? { scheduledAt } : {}) } })).json().post.id as string;
        await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { postId, summary: body } });
        expect((await app.inject({ method: "POST", url: `${paneUrl}/posts/${encodeURIComponent(postId)}/review`, headers, payload: { decision: "approve" } })).json().post.status).toBe("APPROVED");
        return postId;
      };
      const begin = (postId: string) => app.inject({ method: "POST", url: `${cli}/publish/begin`, headers: agent, payload: { postId } });
      const slot = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const early = await approved("Rooms of CLIs you host yourself, one per project.", slot);
      const refused = await begin(early);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toBe(`MARKETING_NOT_DUE: this post is scheduled for ${slot}; it publishes then, not before (it comes back as a PUBLISH item when due).`);
      // Nothing changed: the post is still approved and still not due.
      expect((await begin(early)).json().error.message).toMatch(/^MARKETING_NOT_DUE/);

      const due = await approved("Every pane keeps its own CLI session.", new Date(Date.now() - 60_000).toISOString());
      expect((await begin(due)).json().post.status).toBe("PUBLISHING");
      const unscheduled = await approved("Switch rooms without losing a terminal.");
      expect((await begin(unscheduled)).json().post.status).toBe("PUBLISHING");
    } finally {
      await app.close();
    }
  });

  // Stable 2026-10-26: "Always approve" approved mktpost:3rqCI6oxRt7V with a body the operator rejected, and nothing could take it back.
  it("takes back an approved post not yet published: the agent's edit makes it a draft again, the operator's review route rejects one", async () => {
    const { app, headers, agent, paneUrl } = await fixture();
    try {
      const approved = async (body: string) => {
        const postId = (await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent,
          payload: { channel: "X", body, scheduledAt: new Date(Date.now() + 86_400_000).toISOString() } })).json().post.id as string;
        await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { postId, summary: body } });
        expect((await app.inject({ method: "POST", url: `${paneUrl}/posts/${encodeURIComponent(postId)}/review`, headers, payload: { decision: "approve" } })).json().post.status).toBe("APPROVED");
        return postId;
      };
      const first = await approved("Rooms of CLIs you host yourself, one per project.");
      const edited = await app.inject({ method: "PATCH", url: `${cli}/posts/${encodeURIComponent(first)}`, headers: agent, payload: { body: "Every pane keeps its own CLI session." } });
      expect(edited.statusCode).toBe(200);
      expect(edited.json().post).toMatchObject({ status: "DRAFT", body: "Every pane keeps its own CLI session.", scheduledAt: null });
      const second = await approved("Switch rooms without losing a terminal.");
      const rejected = await app.inject({ method: "POST", url: `${paneUrl}/posts/${encodeURIComponent(second)}/review`, headers, payload: { decision: "reject", note: "Not this body." } });
      expect(rejected.json().post.status).toBe("REJECTED");
    } finally {
      await app.close();
    }
  });

  it("shows the agent the operator's bookmarks with their Google accounts and lets it save and delete them", async () => {
    const { app, headers, agent, outsider } = await fixture();
    try {
      const saved = await app.inject({ method: "POST", url: "/api/marketing-copilot/bookmarks", headers, payload: { url: "https://x.com/home", profileId: "google_account:dev", accountLabel: "space_mailbox_2@gmail.com" } });
      expect(saved.statusCode, saved.body).toBe(200);
      const bookmark = { id: saved.json().bookmark.id, title: "x.com", url: "https://x.com/home", profileId: "google_account:dev", accountLabel: "space_mailbox_2@gmail.com" };
      expect((await app.inject({ method: "GET", url: `${cli}/bookmarks`, headers: agent })).json().bookmarks).toEqual([expect.objectContaining(bookmark)]);
      expect((await app.inject({ method: "GET", url: `${cli}/state`, headers: agent })).json().bookmarks).toEqual([expect.objectContaining(bookmark)]);
      expect((await app.inject({ method: "GET", url: `${cli}/bookmarks`, headers: outsider })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${cli}/bookmarks/mktbm:missing000/open`, headers: agent, payload: {} })).statusCode).toBe(404);
      // The agent saves bookmarks too: the pane's account, or another account of the (ADMIN) room owner.
      const own = await app.inject({ method: "POST", url: `${cli}/bookmarks`, headers: agent, payload: { url: "https://hashnode.com/@spaceapp" } });
      expect(own.json().bookmark, own.body).toMatchObject({ title: "hashnode.com", profileId: null, accountLabel: null });
      const other = await app.inject({ method: "POST", url: `${cli}/bookmarks`, headers: agent, payload: { url: "https://bsky.app", profileId: "google_account:dev", accountLabel: "space_mailbox_2@gmail.com" } });
      expect(other.json().bookmark, other.body).toMatchObject({ profileId: "google_account:dev", accountLabel: "space_mailbox_2@gmail.com" });
      expect((await app.inject({ method: "POST", url: `${cli}/bookmarks`, headers: agent, payload: { url: "javascript:alert(1)" } })).statusCode).toBe(422);
      expect((await app.inject({ method: "POST", url: `${cli}/bookmarks`, headers: outsider, payload: { url: "https://bsky.app" } })).statusCode).toBe(409);
      expect((await app.inject({ method: "GET", url: "/api/marketing-copilot/bookmarks", headers })).json().bookmarks).toHaveLength(3);
      // The agent deletes one (the operator's own list), but never through another pane's bridge.
      const remove = `${cli}/bookmarks/${encodeURIComponent(other.json().bookmark.id)}`;
      expect((await app.inject({ method: "DELETE", url: remove, headers: outsider, payload: {} })).statusCode).toBe(409);
      expect((await app.inject({ method: "DELETE", url: remove, headers: agent, payload: {} })).json()).toEqual({ deleted: true });
      expect((await app.inject({ method: "DELETE", url: remove, headers: agent, payload: {} })).json()).toEqual({ deleted: false });
      expect((await app.inject({ method: "GET", url: "/api/marketing-copilot/bookmarks", headers })).json().bookmarks).toHaveLength(2);
    } finally {
      await app.close();
    }
  });

  it("attaches captured media of the owner's rooms as post assets with the server's path and kind, and keeps the file", async () => {
    const { app, store, room, agent } = await fixture();
    try {
      const capture = (roomId: string, kind: "VIDEO" | "SCREENSHOT" | "TRACE") => store.createArtifact({ roomId, kind, mimeType: kind === "VIDEO" ? "video/mp4" : "image/png",
        storageUri: `space-artifact://browser-evidence/space-control-${randomUUID()}/${kind === "VIDEO" ? "video-story.mp4" : "screenshot.png"}`, sha256: "a".repeat(64), byteSize: 4,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(), metadata: { source: "SPACE_CONTROL_RECORDING" } }).artifact;
      const video = capture(room.id, "VIDEO");
      const post = (body: Record<string, unknown>) => app.inject({ method: "POST", url: `${cli}/posts`, headers: agent,
        payload: { channel: "X", body: "Run Codex, Claude Code and OpenCode side by side in rooms you host.", ...body } });
      // A path the agent sends with a capture is replaced by the artifact's own file.
      const created = await post({ assets: [{ artifactId: video.id, label: "9:16 tour", path: "/etc/passwd", kind: "FILE" }] });
      expect(created.statusCode).toBe(200);
      const [asset] = created.json().post.assets;
      expect(asset).toMatchObject({ artifactId: video.id, label: "9:16 tour", kind: "VIDEO" });
      expect(asset.path).toMatch(/\/browser-evidence\/space-control-[0-9a-f-]{36}\/video-story\.mp4$/);
      expect(store.getArtifact(video.id)).toMatchObject({ expiresAt: null, pinnedAt: expect.any(String) });
      const shot = capture(room.id, "SCREENSHOT");
      const updated = await app.inject({ method: "PATCH", url: `${cli}/posts/${encodeURIComponent(created.json().post.id)}`, headers: agent, payload: { assets: [{ artifactId: shot.id, label: "1:1 shot" }] } });
      expect(updated.json().post.assets).toEqual([expect.objectContaining({ artifactId: shot.id, kind: "IMAGE" })]);

      const foreign = store.createRoom({ name: "Someone else's", initialPaneCount: 0 }, undefined, "user:someone-else");
      for (const artifactId of [capture(foreign.id, "SCREENSHOT").id, capture(room.id, "TRACE").id, "artifact:missing"]) {
        expect((await post({ assets: [{ artifactId, label: "x" }] })).statusCode, artifactId).toBe(404);
      }
    } finally {
      await app.close();
    }
  });

  it("makes a post's graphic in the Design pane and attaches the delivery to the post", async () => {
    const { app, store, room, pane, headers, agent } = await fixture();
    try {
      const created = (await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent, payload: { channel: "X", body: "Rooms of CLIs you host yourself." } })).json().post;
      const design = store.createPane({ roomId: room.id, title: "Design", mode: "DESIGN", terminalRuntimeId: "cli:codex" });
      // "Make graphic" in the Marketing pane: the channel's format, the post as the callback.
      const requested = await app.inject({ method: "POST", url: "/api/design/requests", headers,
        payload: { fromPaneId: pane.id, brief: "An X graphic for this post", formatIds: ["x"], callback: { kind: "MARKETING_POST", postId: created.id } } });
      expect(requested.statusCode).toBe(200);
      expect(requested.json()).toMatchObject({ designPaneId: design.id, request: { requester: { kind: "OPERATOR", paneId: pane.id }, callback: { kind: "MARKETING_POST", postId: created.id } } });
      expect((await app.inject({ method: "POST", url: "/api/design/requests", headers, payload: { fromPaneId: pane.id, brief: "x", callback: { kind: "MARKETING_POST", postId: "mktpost:missing1" } } })).statusCode).toBe(404);
      const designUrl = `/api/panes/${encodeURIComponent(design.id)}/design`;
      const requestId = requested.json().request.id as string;
      const asset = (await app.inject({ method: "POST", url: `${designUrl}/render`, headers, payload: { templateId: "photo-headline", formatId: "x", params: { headline: "Rooms" }, requestId } })).json().asset;
      const delivered = await app.inject({ method: "POST", url: `${designUrl}/requests/${encodeURIComponent(requestId)}/deliver`, headers, payload: { assetIds: [asset.id] } });
      expect(delivered.json().request).toMatchObject({ status: "DELIVERED", message: null });
      const post = (await app.inject({ method: "GET", url: `${cli}/posts/${encodeURIComponent(created.id)}`, headers: agent })).json().post;
      // The designer's description arrives as the graphic's alt; the operator corrects it in the review.
      expect(asset.description).toBeTruthy();
      expect(post.assets).toEqual([expect.objectContaining({ artifactId: asset.artifactId, label: "X post", kind: "IMAGE", alt: asset.description })]);
      const review = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(pane.id)}/marketing-copilot/posts/${encodeURIComponent(created.id)}/review`, headers, payload });
      expect((await review({ decision: "edit", body: post.body, assetAlts: ["x".repeat(1001)] })).statusCode).toBe(422);
      const edited = await review({ decision: "edit", body: post.body, assetAlts: ["A purple card that reads Rooms"] });
      expect(edited.statusCode).toBe(200);
      expect(edited.json().post.assets).toEqual([expect.objectContaining({ artifactId: asset.artifactId, alt: "A purple card that reads Rooms" })]);
    } finally {
      await app.close();
    }
  });

  it("skips session authentication only for the bridge routes, which check the pane token themselves", () => {
    expect(isCliBridgeRoutePath("/api/cli/marketing-copilot/publish/begin")).toBe(true);
    expect(isCliBridgeRoutePath("/api/cli/mail-copilot/state")).toBe(true);
    expect(isCliBridgeRoutePath("/api/cli/browser/commands")).toBe(true);
    expect(isCliBridgeRoutePath("/api/cli/marketing-copilotx/state")).toBe(false);
    expect(isCliBridgeRoutePath("/api/marketing-copilot/posts")).toBe(false);
    expect(isCliBridgeRoutePath("/api/panes/:id/marketing-copilot/settings")).toBe(false);
  });

  it("gives the agent its persona and tells it where the tools are", async () => {
    const persona = buildMarketingCopilotPersonaMarkdown({ paneId: "pane:mkt000001", runtimeId: "cli:claude" });
    expect(persona).toContain("`space_marketingcopilot.space_marketing_next`");
    expect(persona).toContain("Runtime: cli:claude.");
    const bootstrap = buildCliAgentBootstrapMarkdown({ paneMode: "MARKETING_COPILOT" } as Parameters<typeof buildCliAgentBootstrapMarkdown>[0]);
    expect(bootstrap).toContain("Marketing Copilot pane:");
    expect(bootstrap).toContain("space_marketing_publish_begin");
    // The skill the persona names exists with its channel playbooks.
    const skill = await readFile(new URL("../../../agent-skills/space-marketing-copilot/SKILL.md", import.meta.url), "utf8");
    expect(skill).toContain("name: space-marketing-copilot");
    // A Pending LinkedIn connection defers its DM instead of paging the operator (C13, 33 of 54 failures in 30 days).
    expect(skill).toMatch(/LinkedIn DM whose recipient still shows our connection request as Pending is a wait, not a failure/);
    await expect(readFile(new URL("../../../agent-skills/space-marketing-copilot/references/channels.md", import.meta.url), "utf8")).resolves.toContain("## Hacker News");
  });
});

describe("marketing copilot posts list", () => {
  it("returns every post when no limit is asked (No Arbitrary Limits: the 200 default hid 13 approved posts from marketing-read on 21/11)", async () => {
    const { app, headers, agent } = await fixture();
    try {
      for (let index = 0; index < 201; index += 1) {
        expect((await app.inject({ method: "POST", url: `${cli}/posts`, headers: agent, payload: { channel: "X", body: `Draft ${index}` } })).statusCode).toBe(200);
      }
      const list = async (query: string) => app.inject({ method: "GET", url: `/api/marketing-copilot/posts${query}`, headers });
      expect((await list("")).json().posts).toHaveLength(201);
      expect((await list("?limit=1000")).json().posts).toHaveLength(201);
      expect((await list("?limit=2")).json().posts).toHaveLength(2);
      expect((await list("?limit=0")).statusCode).toBe(422);
    } finally {
      await app.close();
    }
  }, 60_000);
});
