import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterAll, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { registerPaneReportRoutes } from "../src/pane-report-routes.js";

// A pane CLI's own progress report to Nous (plan clipboard:ot6-jLKOWDNC, slice 2): POST /api/cli/progress.
const roots: string[] = [];
afterAll(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "space-pane-reports-"));
  roots.push(root);
  const config = getApiConfig({ SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-report-tests", SPACE_ARTIFACT_ROOT: root });
  const store = new InMemorySpaceStore();
  const app = await createApp({ store, config, auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Reports", initialPaneCount: 0 } })).json();
  const agentFor = (title: string) => {
    const pane = store.createPane({ roomId: room.id, title, mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
    const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:claude", providerId: "claude", agentId: "claude", status: "RUNNING", purpose: "NORMAL" });
    return { pane, cliSession, headers: { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!, "content-type": "application/json" } };
  };
  return { app, store, agentFor };
}

describe("CLI progress bridge", () => {
  it("stores a report for the token's own pane only, redacted and within the caps, at most 30 an hour", async () => {
    const { app, store, agentFor } = await fixture();
    const andy = agentFor("Andy");
    const bob = agentFor("Bob");
    const post = (headers: Record<string, string>, payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/cli/progress", headers, payload });
    try {
      expect((await app.inject({ method: "POST", url: "/api/cli/progress", payload: { status: "done", summary: "x" } })).statusCode).toBe(401);
      const created = await post(andy.headers, { status: "needs-decision", summary: "Deploy with   Authorization: Bearer abc.def.ghi?", plan: "clipboard:ot6-jLKOWDNC", step: 2,
        needs: "Greece or Indonesia; I recommend Greece", report: "full text" });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ status: "NEEDS_DECISION", summary: "Deploy with Authorization: Bearer [REDACTED]?" });
      // needs-you (operator request 2026-10-24): the status every CLI calls the operator with.
      const asked = await post(andy.headers, { status: "needs-you", summary: "Check the invoice before I send it", needs: "Approve or change", hands: "OPERATOR_ORDER", about: "The synthetic Acme invoice 114 for hosting", why: "Only the operator can do this synthetic step himself", checked: ["mail: Acme never disputed an invoice"] });
      expect(asked.statusCode).toBe(201);
      expect(asked.json()).toMatchObject({ status: "NEEDS_YOU" });
      // The pane comes from the token: a body cannot name another pane, and caps and formats are enforced.
      for (const payload of [
        { status: "done", summary: "x", paneId: bob.pane.id },
        { status: "finished", summary: "x" },
        { status: "done", summary: "" },
        { status: "done", summary: "x".repeat(301) },
        { status: "done", summary: "x", plan: "plan-1" },
        { status: "done", summary: "x", ticket: "1234" },
        { status: "done", summary: "x", percent: 101 },
        // Φ1.5 (operator 19/12): a done names what it leaves, [] for nothing; only a done does.
        { status: "done", summary: "x" },
        { status: "progress", summary: "x", left: [] },
        // Ask last (plan clipboard:7L5KyWp3kQsP step 4): an ask names what was checked first.
        { status: "needs-you", summary: "Check the invoice", needs: "Approve or change" }
      ]) expect((await post(andy.headers, payload)).statusCode, JSON.stringify(payload).slice(0, 80)).toBe(422);
      // No hourly count and no cap on the report body since 31/10 (until then 30 an hour, 8,000 characters).
      for (let index = 2; index < 40; index += 1) expect((await post(andy.headers, { status: "progress", summary: `step ${index}` })).statusCode).toBe(201);
      expect((await post(andy.headers, { status: "done", summary: "x", report: "x".repeat(20_000), left: [] })).statusCode).toBe(201);
      // A stopped CLI's token reports nothing.
      expect((await post(bob.headers, { status: "started", summary: "Bob starts" })).statusCode).toBe(201);
      store.updatePaneCliSession(bob.cliSession.sessionId, { status: "EXITED", isActive: false });
      expect((await post(bob.headers, { status: "done", summary: "after exit", left: [] })).statusCode).toBe(409);
    } finally {
      await app.close();
    }
  });
});

describe("a done or failed report releases the pane's own CLI browsers (plan clipboard:nLYbDf3TqBPm step 3)", () => {
  it("calls workEnded with the token's pane for done and failed only", async () => {
    const app = Fastify();
    const workEnded = vi.fn(async () => undefined);
    registerPaneReportRoutes(app, { store: { getRoom: async () => ({ id: "room:a" }), getPane: async () => ({ id: "pane:kate" }) } as never, routeOptions: {},
      requireBridge: async () => ({ claims: { roomId: "room:a", paneId: "pane:kate", cliSessionId: "cli_session:k" } }) as never, parseBody: (schema, body) => schema.parse(body),
      reports: () => ({ report: async (_room: unknown, _pane: unknown, input: { status: string }) => ({ id: "r", at: "now", status: input.status, summary: "s" }) }) as never, workEnded });
    try {
      for (const status of ["started", "progress", "needs-you", "waiting", "done", "failed"]) {
        const payload = status === "needs-you" ? { status, summary: "s", checked: ["memory: nothing"] } : status === "done" ? { status, summary: "s", left: [] } : { status, summary: "s" };
        expect((await app.inject({ method: "POST", url: "/api/cli/progress", payload })).statusCode, status).toBe(201);
      }
      expect(workEnded.mock.calls).toEqual([["pane:kate"], ["pane:kate"]]);
    } finally {
      await app.close();
    }
  });
});

describe("R27-1: a pane records a test VM, CT or snapshot it created", () => {
  it("writes one audit row stamped with the token's own pane, under the room's owner; a bad shape or no token is refused", async () => {
    const { app, store, agentFor } = await fixture();
    const zoe = agentFor("Zoe");
    const post = (headers: Record<string, string>, payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/cli/test-resources", headers, payload });
    try {
      expect((await post({ "content-type": "application/json" }, { kind: "VM", host: "pve", vmid: 905, note: "clone of 105" })).statusCode).toBe(401);
      const vm = await post(zoe.headers, { kind: "VM", host: "PVE", vmid: 905, note: "clone of VM 105 for the copy test", paneId: "pane:other001" });
      expect(vm.statusCode).toBe(422);
      expect((await post(zoe.headers, { kind: "VM", host: "PVE", vmid: 905, note: "clone of VM 105 for the copy test" })).statusCode).toBe(201);
      expect((await post(zoe.headers, { kind: "SNAPSHOT", host: "pve", vmid: 105, snapshot: "sencopy-20261101", note: "source disks for the copy" })).statusCode).toBe(201);
      for (const payload of [{ kind: "SNAPSHOT", host: "pve", vmid: 105, note: "no name" }, { kind: "VM", host: "pve", vmid: 905, snapshot: "x", note: "a VM names none" },
        { kind: "VM", host: "pve", vmid: 5, note: "below 100" }, { kind: "CT", host: "pve", vmid: 401, note: "" }, { kind: "DISK", host: "pve", vmid: 905, note: "unknown kind" }]) {
        expect((await post(zoe.headers, payload)).statusCode, JSON.stringify(payload)).toBe(422);
      }
      const rows = await store.listAuditEventsSince({ actions: ["test_resource.created"], since: "2000-01-01T00:00:00.000Z" });
      expect(rows.map((row) => [row.targetId, row.metadata.host, row.metadata.vmid, row.metadata.snapshot, row.metadata.paneId]).sort())
        .toEqual([[zoe.pane.id, "pve", 105, "sencopy-20261101", zoe.pane.id], [zoe.pane.id, "pve", 905, null, zoe.pane.id]]);
    } finally {
      await app.close();
    }
  });
});

describe("a pane's started, progress or done report binds the open plan it names to that pane (operator 1/12)", () => {
  it("rebinds an open plan from another pane, skips asks, closed and already bound plans", async () => {
    const app = Fastify();
    const plans: Record<string, { id: string; source: string; isCompleted: boolean; executionStatus: string; paneId: string | null; progressPercentage?: number; steps?: Array<{ order: number; status: string }> }> = {
      "clipboard:openPlan01": { id: "clipboard:openPlan01", source: "PLAN", isCompleted: false, executionStatus: "IN_PROGRESS", paneId: "pane:dana" },
      "clipboard:closedPlan1": { id: "clipboard:closedPlan1", source: "PLAN", isCompleted: true, executionStatus: "COMPLETED", paneId: "pane:dana" },
      "clipboard:stepsPlan1": { id: "clipboard:stepsPlan1", source: "PLAN", isCompleted: false, executionStatus: "PLANNED", paneId: "pane:jack", progressPercentage: 0, steps: [{ order: 1, status: "COMPLETED" }, { order: 2, status: "PENDING" }, { order: 3, status: "PENDING" }] }
    };
    const updates: unknown[][] = [];
    const store = { getRoom: async () => ({ id: "room:a", ownerUserId: "user:o" }), getPane: async () => ({ id: "pane:jack", roomId: "room:a", paneName: "Jack", title: "t" }),
      getClipboardItem: async (_owner: string, id: string) => plans[id] ?? null,
      updateClipboardItemProgress: async (owner: string, id: string, input: { paneId?: string }) => { updates.push([owner, id, input]); if (input.paneId) plans[id]!.paneId = input.paneId; return plans[id]; } };
    registerPaneReportRoutes(app, { store: store as never, routeOptions: {},
      requireBridge: async () => ({ claims: { roomId: "room:a", paneId: "pane:jack", cliSessionId: "cli_session:j" } }) as never, parseBody: (schema, body) => schema.parse(body),
      reports: () => ({ report: async (_room: unknown, _pane: unknown, input: { status: string }) => ({ id: "r", at: "now", status: input.status, summary: "s" }) }) as never });
    try {
      const post = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/cli/progress", payload });
      await post({ status: "needs-decision", summary: "s", plan: "clipboard:openPlan01", needs: "A or B; I recommend A" });
      await post({ status: "progress", summary: "s", plan: "clipboard:closedPlan1", step: 2 });
      await vi.waitFor(() => expect(updates).toEqual([]));
      await post({ status: "started", summary: "s", plan: "clipboard:openPlan01", step: 11 });
      await vi.waitFor(() => expect(updates).toEqual([["user:o", "clipboard:openPlan01", { paneId: "pane:jack", roomId: "room:a", paneTitle: "Jack" }]]));
      // Operator 15/12: the reported step and percent reach the plan too; a report never closes it (100 → 99).
      await post({ status: "progress", summary: "s", plan: "clipboard:openPlan01", step: 11, percent: 80 });
      await vi.waitFor(() => expect(updates.at(-1)).toEqual(["user:o", "clipboard:openPlan01", { progressPercentage: 80 }]));
      await post({ status: "done", summary: "s", plan: "clipboard:openPlan01", percent: 100, left: [] });
      await vi.waitFor(() => expect(updates.at(-1)).toEqual(["user:o", "clipboard:openPlan01", { progressPercentage: 99 }]));
      // A plan with steps: only done or 100% closes the step (22/12), and a PLANNED plan goes IN_PROGRESS; an unknown step is left out.
      const stepsPlan = plans["clipboard:stepsPlan1"]!, step2 = stepsPlan.steps![1]!;
      for (const [report, from, to] of [
        [{ status: "progress", percent: 40 }, "PENDING", "IN_PROGRESS"], [{ status: "progress" }, "PENDING", "IN_PROGRESS"], [{ status: "progress", percent: 99 }, "IN_PROGRESS", null],
        [{ status: "progress", percent: 40 }, "COMPLETED", null], [{ status: "progress", percent: 100 }, "IN_PROGRESS", "COMPLETED"], [{ status: "done", left: [] }, "IN_PROGRESS", "COMPLETED"],
        [{ status: "done", left: [], percent: 100 }, "IN_PROGRESS", "COMPLETED"], [{ status: "done", left: ["train"], percent: 40 }, "IN_PROGRESS", null], [{ status: "done", left: ["days 6-14"] }, "IN_PROGRESS", null], [{ status: "done", left: ["check on 24/12"], percent: 100 }, "IN_PROGRESS", null], [{ status: "done", left: [], percent: 40 }, "PENDING", "IN_PROGRESS"]
      ] as const) {
        const count = updates.length;
        step2.status = from;
        await post({ ...report, summary: "s", plan: "clipboard:stepsPlan1", step: 2 });
        await vi.waitFor(() => expect(updates.slice(count)).toEqual([["user:o", "clipboard:stepsPlan1", { ...(to ? { stepUpdate: { stepIdOrOrder: 2, status: to } } : {}), executionStatus: "IN_PROGRESS" }]]));
      }
      await post({ status: "started", summary: "s", plan: "clipboard:stepsPlan1", step: 3 });
      await vi.waitFor(() => expect(updates.at(-1)).toEqual(["user:o", "clipboard:stepsPlan1", { stepUpdate: { stepIdOrOrder: 3, status: "IN_PROGRESS" }, executionStatus: "IN_PROGRESS" }]));
      const count = updates.length;
      stepsPlan.executionStatus = "IN_PROGRESS";
      await post({ status: "progress", summary: "s", plan: "clipboard:stepsPlan1", step: 9 });
      await post({ status: "progress", summary: "s", plan: "clipboard:stepsPlan1", step: 1, percent: 40 }); // a closed step never reopens
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(updates).toHaveLength(count);
    } finally {
      await app.close();
    }
  });
});

describe("a report from a Keep Nous out room (operator 22/12)", () => {
  it("says Nous did not get it; any other room's answer carries no such line", async () => {
    for (const nousExcluded of [true, false]) {
      const app = Fastify();
      registerPaneReportRoutes(app, { store: { getRoom: async () => ({ id: "room:a", name: "Luna", nousExcluded }), getPane: async () => ({ id: "pane:kate" }) } as never, routeOptions: {},
        requireBridge: async () => ({ claims: { roomId: "room:a", paneId: "pane:kate", cliSessionId: "cli_session:k" } }) as never, parseBody: (schema, body) => schema.parse(body),
        reports: () => ({ report: async () => ({ id: "r", at: "now", status: "NEEDS_DECISION", summary: "s" }) }) as never });
      try {
        const answer = (await app.inject({ method: "POST", url: "/api/cli/progress", payload: { status: "needs-decision", summary: "s", needs: "open the copilots" } })).json();
        expect(Boolean(answer.notDelivered)).toBe(nousExcluded);
      } finally { await app.close(); }
    }
  });
});
