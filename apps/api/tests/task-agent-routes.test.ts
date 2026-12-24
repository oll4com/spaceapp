import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ownerWorkingTimeZone } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { CLI_TASK_ITEMS_PER_PANE_PER_MINUTE } from "../src/task-agent-routes.js";

const roots: string[] = [];
afterAll(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "space-task-agent-"));
  roots.push(root);
  const config = getApiConfig({ SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-task-tests", SPACE_ARTIFACT_ROOT: root });
  const store = new InMemorySpaceStore();
  const app = await createApp({ store, config, auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Tasks", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Claude", mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:claude", providerId: "claude", agentId: "claude", status: "RUNNING", purpose: "NORMAL" });
  const agent = { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!, "content-type": "application/json" };
  return { app, store, pane, headers, agent };
}

describe("CLI task bridge", () => {
  it("adds a scheduled task for the calling pane that the operator sees in the Tasks dock", async () => {
    const { app, store, pane, headers, agent } = await fixture();
    try {
      expect((await app.inject({ method: "GET", url: "/api/cli/task-items" })).statusCode).toBe(401);
      const created = await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: {
        title: "Hetzner VAT watch", objective: "Check the ticket for a human reply.", schedule: { recurrence: { kind: "INTERVAL", minutes: 120 }, timeZone: "Europe/Athens" } } });
      expect(created.statusCode).toBe(201);
      const task = created.json();
      expect(task).toMatchObject({ source: "AGENT", status: "OPEN", paneId: pane.id, paneTitle: "Claude", schedule: { recurrence: { kind: "INTERVAL", minutes: 120 }, lastRunAt: null } });
      expect(Date.parse(task.schedule.nextRunAt)).toBeGreaterThan(Date.now());
      expect(task.runsElsewhere).toBeUndefined();
      store.updateRoom(pane.roomId, { nousExcluded: true });
      const kept = await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "Hetzner VAT watch", objective: "Check the ticket for a human reply." } });
      expect(kept.json().runsElsewhere).toContain("Keep Nous out");
      store.updateRoom(pane.roomId, { nousExcluded: false });
      // An agent cannot pick another pane: the field is not accepted.
      expect((await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "x", objective: "y", paneId: "pane:other" } })).statusCode).toBe(422);
      // The operator's dock lists it and can complete it, which stops the schedule.
      const dock = (await app.inject({ method: "GET", url: "/api/task-items", headers })).json();
      expect(dock.data.map((item: { id: string }) => item.id)).toEqual([task.id]);
      const done = (await app.inject({ method: "PATCH", url: `/api/task-items/${encodeURIComponent(task.id)}`, headers, payload: { status: "DONE" } })).json();
      expect(done.schedule.nextRunAt).toBeNull();
      // The agent reopens it through the bridge; the schedule resumes.
      const reopened = await app.inject({ method: "PATCH", url: `/api/cli/task-items/${encodeURIComponent(task.id)}`, headers: agent, payload: { status: "OPEN" } });
      expect(reopened.json().schedule.nextRunAt).not.toBeNull();
      const list = (await app.inject({ method: "GET", url: "/api/cli/task-items?status=OPEN", headers: agent })).json();
      expect(list.total).toBe(1);
      expect((await app.inject({ method: "GET", url: `/api/cli/task-items/${encodeURIComponent(task.id)}`, headers: agent })).json()).toEqual(list.items[0]);
      const foreign = store.upsertTaskItem({ title: "Not mine", objective: "Private.", ownerUserId: "user:someone-else", status: "OPEN", source: "AGENT" });
      for (const id of ["task:missing", foreign.id]) {
        expect((await app.inject({ method: "GET", url: `/api/cli/task-items/${encodeURIComponent(id)}`, headers: agent })).statusCode).toBe(404);
      }
      expect((await app.inject({ method: "PATCH", url: "/api/cli/task-items/task:missing", headers: agent, payload: { status: "DONE" } })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("operator 23/12: a plan with an open task names it instead of adding a second, unless the agent says it is other work", async () => {
    const { app, store, pane, agent } = await fixture();
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const plan = store.upsertClipboardItem({ ownerUserId: owner, text: "The plan", source: "PLAN", minimumModel: "claude-opus-5-5" });
      const add = (objective: string, extra: object = {}) => app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: objective, objective, planId: plan.id, ...extra } });
      const first = await add("Score step 37");
      expect(first.statusCode).toBe(201);
      const second = await add("Score step 37 and close it");
      expect(second.statusCode).toBe(409);
      expect(second.body).toContain(first.json().id);
      expect((await add("Score step 37")).json().id).toBe(first.json().id);
      expect((await add("Build step 40", { another: true })).statusCode).toBe(201);
      await store.updateTaskItem(owner, first.json().id, { status: "DONE" });
      expect((await store.listTaskItems(owner)).total).toBe(2);
      expect((await add("No plan", { planId: undefined })).statusCode).toBe(201);
    } finally { await app.close(); }
  });

  it("operator 23/12: a dated check added to a closed plan opens it and writes the task into it", async () => {
    const { app, store, pane, agent } = await fixture();
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const plan = store.upsertClipboardItem({ ownerUserId: owner, text: "The plan", source: "PLAN", minimumModel: "claude-opus-5-5" });
      store.updateClipboardItemProgress(owner, plan.id, { steps: [{ id: "s1", order: 1, title: "Build", status: "COMPLETED", progress: 100, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }] });
      expect(store.getClipboardItem(owner, plan.id)?.isCompleted).toBe(true);
      const add = (objective: string, extra: object) => app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: objective, objective, planId: plan.id, ...extra } });
      expect((await add("No date", {})).statusCode).toBe(201);
      expect(store.getClipboardItem(owner, plan.id)?.isCompleted).toBe(true);
      const triggered = (await add("Check when the refresh ends", { another: true })).json().id;
      expect((await app.inject({ method: "POST", url: `/api/cli/task-items/${triggered}/webhook-token`, headers: agent, payload: {} })).statusCode).toBe(200);
      expect(store.getClipboardItem(owner, plan.id)).toMatchObject({ isCompleted: false, steps: [{ id: "s1" }, { id: triggered, status: "BLOCKED" }] });
      store.updateTaskItem(owner, triggered, { status: "DONE" });
      store.setClipboardItemCompleted(owner, plan.id, true);
      const check = await add("Check it", { another: true, schedule: { recurrence: { kind: "ONCE", at: new Date(Date.now() + 86_400_000).toISOString() }, timeZone: "UTC" } });
      expect(check.statusCode).toBe(201);
      expect(store.getClipboardItem(owner, plan.id)).toMatchObject({ isCompleted: false, steps: [{ id: "s1" }, { id: triggered, status: "COMPLETED" }, { id: check.json().id, status: "BLOCKED" }] });
    } finally { await app.close(); }
  });

  it("gives each pane token its own budget of task reads a minute", async () => {
    const { app, store, pane, agent } = await fixture();
    try {
      const other = store.createPane({ roomId: pane.roomId, title: "Codex", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
      const otherSession = store.createPaneCliSession({ paneId: other.id, roomId: pane.roomId, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
      const config = getApiConfig({ SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-task-tests" });
      const otherAgent = { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: pane.roomId, paneId: other.id, cliSessionId: otherSession.sessionId })! };
      for (let call = 0; call < CLI_TASK_ITEMS_PER_PANE_PER_MINUTE; call += 1) {
        expect((await app.inject({ method: "GET", url: "/api/cli/task-items", headers: agent })).statusCode).toBe(200);
      }
      expect((await app.inject({ method: "GET", url: "/api/cli/task-items", headers: agent })).statusCode).toBe(429);
      expect((await app.inject({ method: "GET", url: "/api/cli/task-items", headers: otherAgent })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("lets the operator schedule a task only in a pane of their own rooms", async () => {
    const { app, store, pane, headers } = await fixture();
    try {
      const schedule = { recurrence: { kind: "DAILY", time: "09:00" }, timeZone: "Europe/Athens" };
      const own = await app.inject({ method: "POST", url: "/api/task-items", headers, payload: { title: "Backups", objective: "Check the backup report.", paneId: pane.id, schedule } });
      expect(own.statusCode).toBe(201);
      expect(own.json()).toMatchObject({ paneId: pane.id, roomId: pane.roomId, schedule: { recurrence: schedule.recurrence } });
      const otherRoom = store.createRoom({ name: "Not mine" });
      const foreign = store.createPane({ roomId: otherRoom.id, title: "Other", mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
      expect((await app.inject({ method: "POST", url: "/api/task-items", headers, payload: { title: "x", objective: "Type here.", paneId: foreign.id, schedule } })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("runs a schedule given without a zone in the owner's working time zone; stored tasks keep theirs", async () => {
    const { app, store, pane, agent } = await fixture();
    try {
      const owner = store.getRoom(pane.roomId).ownerUserId!;
      const athens = (await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "Old", objective: "Stored before.",
        schedule: { recurrence: { kind: "DAILY", time: "09:00" }, timeZone: "Europe/Athens" } } })).json();
      store.updateUserSettings(owner, { dateTime: { timeZone: "Asia$1Jakarta" } });
      expect((await app.inject({ method: "GET", url: "/api/cli/task-items", headers: agent })).json().timeZone).toBe("Asia$1Jakarta");
      const created = (await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "Call", objective: "Call back.",
        schedule: { recurrence: { kind: "DAILY", time: "19:00" } } } })).json();
      expect(created.schedule.timeZone).toBe("Asia$1Jakarta");
      expect(new Date(created.schedule.nextRunAt).getUTCHours()).toBe(12);
      const moved = (await app.inject({ method: "PATCH", url: `/api/cli/task-items/${encodeURIComponent(athens.id)}`, headers: agent, payload: { status: "DONE" } })).json();
      expect(moved.schedule.timeZone).toBe("Europe/Athens");
      expect(ownerWorkingTimeZone({ dateTime: { timeZone: "system" } })).toBe("UTC");
      expect(ownerWorkingTimeZone({ dateTime: { timeZone: "Mars/Olympus" } })).toBe("UTC");
    } finally {
      await app.close();
    }
  });

  it("rejects an invalid time zone and an interval under fifteen minutes", async () => {
    const { app, agent } = await fixture();
    try {
      for (const schedule of [{ recurrence: { kind: "DAILY", time: "09:00" }, timeZone: "Mars/Olympus" }, { recurrence: { kind: "INTERVAL", minutes: 5 }, timeZone: "UTC" }]) {
        expect((await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "x", objective: "y", schedule } })).statusCode).toBe(422);
      }
    } finally {
      await app.close();
    }
  });

  it("runs a workflow task or one step from the pane and reads its last run (plan clipboard:coWUp-NOwDb6 step 6)", async () => {
    const { app, store, pane, headers, agent } = await fixture();
    try {
      const task = (await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "Brief", objective: "Brief me." } })).json();
      const url = `/api/cli/task-items/${encodeURIComponent(task.id)}`;
      expect((await app.inject({ method: "POST", url: `${url}/run`, headers: agent, payload: {} })).json().error.message).toBe("This task has no workflow.");
      const workflow = { nodes: [{ id: "t", kind: "TRIGGER" }, { id: "news", kind: "PANE_PROMPT", config: { prompt: "Headlines.", paneId: pane.id } }], edges: [{ from: "t", to: "news" }] };
      expect((await app.inject({ method: "PUT", url: `/api/task-items/${encodeURIComponent(task.id)}/workflow`, headers, payload: { workflow } })).statusCode).toBe(200);
      const run = await app.inject({ method: "POST", url: `${url}/run`, headers: agent, payload: {} });
      expect(run.statusCode).toBe(202);
      expect((await app.inject({ method: "POST", url: `${url}/run`, headers: agent, payload: {} })).statusCode).toBe(409);
      store.insertTaskStepRun(run.json().runId, { stepId: "news", status: "SUCCEEDED", at: new Date().toISOString(), detail: "Reported.", output: "1. A https://a" });
      expect((await app.inject({ method: "GET", url: `${url}/runs`, headers: agent })).json().runs).toEqual([
        expect.objectContaining({ id: run.json().runId, status: "RUNNING", steps: [expect.objectContaining({ stepId: "news", output: "1. A https://a" })] })]);
      expect((await app.inject({ method: "POST", url: `${url}/run`, headers: agent, payload: { stepId: "news" } })).statusCode).toBe(409);
      store.updateTaskRun(run.json().runId, "RUNNING", { status: "SUCCEEDED" });
      expect((await app.inject({ method: "POST", url: `${url}/run`, headers: agent, payload: { stepId: "gone" } })).statusCode).toBe(404);
      expect((await app.inject({ method: "POST", url: `${url}/run`, headers: agent, payload: { stepId: "news" } })).statusCode).toBe(202);
      expect((await app.inject({ method: "GET", url: "/api/cli/task-items/task:missing/runs", headers: agent })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("turns a scheduled task into one its pane's check triggers through the webhook (operator 13/12)", async () => {
    const { app, agent } = await fixture();
    try {
      const task = (await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: {
        title: "Release check", objective: "Look at the new release.", schedule: { recurrence: { kind: "DAILY", time: "09:00" }, timeZone: "UTC" } } })).json();
      const url = `/api/cli/task-items/${encodeURIComponent(task.id)}/webhook-token`;
      expect((await app.inject({ method: "POST", url })).statusCode).toBe(401);
      const made = (await app.inject({ method: "POST", url, headers: agent, payload: {} })).json();
      expect(made.token).toMatch(/^spt_wh_/);
      expect(made.path).toBe(`/api/task-hooks/${task.id}`);
      // The timer is gone: the task runs only when its check calls.
      expect(made.item).toMatchObject({ trigger: "WEBHOOK", schedule: null });
      const call = () => app.inject({ method: "POST", url: made.path, headers: { authorization: `Bearer ${made.token}`, "content-type": "application/json" }, payload: { reason: "v1.2.6" } });
      expect((await call()).statusCode).toBe(202);
      expect((await call()).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: "/api/cli/task-items/task:missing/webhook-token", headers: agent, payload: {} })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
