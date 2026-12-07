import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { InMemorySpaceStore } from "@space/runtime";
import { BROWSER_CONTROL_IDLE_RELEASE_MS, countsAsOperatorInput, createBrowserControlActivity, releaseBrowserControlLease, settleEndedOperatorLease, sweepIdleOperatorLeases } from "../src/browser-control-activity.js";
import { registerVaultFenceHooks } from "../src/vault/fence-hooks.js";
import { registerSiteSignins } from "../src/site-signins.js";

describe("browser control activity", () => {
  it("measures idle time from the last input, the lease start or the API start, whichever is latest", () => {
    let now = Date.parse("2026-10-15T10:00:00.000Z");
    const activity = createBrowserControlActivity(() => now);
    // A lease older than the API process gets a fresh window after a restart.
    const old = { leaseId: "browser_lease:old", acquiredAt: "2026-10-15T08:29:00.000Z" };
    expect(activity.idleMs(old)).toBe(0);
    now += 60_000;
    const lease = { leaseId: "browser_lease:a", acquiredAt: new Date(now).toISOString() };
    now += 90_000;
    expect(activity.idleMs(lease)).toBe(90_000);
    activity.noteInput(lease.leaseId);
    now += 30_000;
    expect(activity.idleMs(lease)).toBe(30_000);
    expect(activity.idleMs(old)).toBe(180_000);
    activity.forget(lease.leaseId);
    expect(activity.idleMs(lease)).toBe(120_000);
  });

  it("names the last agent pane that drove a browser: active for 10 minutes or as long as it stays attached, then last", () => {
    const start = Date.parse("2026-10-20T10:00:00.000Z");
    let now = start;
    const activity = createBrowserControlActivity(() => now);
    expect(activity.agentFor("pane:browser")).toBeNull();
    activity.noteAgent("pane:browser", "pane:codex");
    activity.noteAgent("pane:browser", "pane:claude");
    now += 10 * 60_000;
    expect(activity.agentFor("pane:browser")).toEqual({ paneId: "pane:claude", at: start, active: true });
    now += 1;
    expect(activity.agentFor("pane:browser")).toEqual({ paneId: "pane:claude", at: start, active: false });
    expect(activity.agentFor("pane:browser", true)).toEqual({ paneId: "pane:claude", at: start, active: true });
  });

  it("keeps the last driver of each browser across an API restart (operator 2026-10-22)", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "browser-agents-")), "browser-agents.json");
    const start = Date.parse("2026-10-22T08:00:00.000Z");
    let now = start;
    const before = createBrowserControlActivity(() => now, file);
    before.noteAgent("pane:hugo", "pane:iris");
    await vi.waitFor(() => expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ "pane:hugo": { paneId: "pane:iris", at: start } }));
    // The same driver within the minute waits for the next write; a new driver writes the whole map at once.
    now += 30_000;
    before.noteAgent("pane:hugo", "pane:iris");
    before.noteAgent("pane:emma", "pane:iris");
    await vi.waitFor(() => expect(Object.keys(JSON.parse(readFileSync(file, "utf8")))).toEqual(["pane:hugo", "pane:emma"]));
    now += 25 * 60_000;
    const after = createBrowserControlActivity(() => now, file);
    expect(after.agentFor("pane:hugo")).toEqual({ paneId: "pane:iris", at: start + 30_000, active: false });
    expect(after.agentFor("pane:other")).toBeNull();
    // A missing or broken file starts empty.
    writeFileSync(file, "{");
    expect(createBrowserControlActivity(() => now, file).agentFor("pane:hugo")).toBeNull();
  });
});

describe("browser control idle release (operator 2026-10-15, 60 s since 2026-10-24: back to the agent after the idle limit)", () => {
  async function setup(reason = "CAPTCHA: solve it") {
    const store = new InMemorySpaceStore();
    store.upsertUser({ id: "user:operator", email: "operator@example.test", role: "ADMIN" });
    const room = store.createRoom({ name: "Idle release", initialPaneCount: 0 }, undefined, "user:operator");
    const pane = store.createPane({ roomId: room.id, title: "Job Copilot", mode: "BROWSER" });
    const sessionId = `browser_session:${pane.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    store.createPaneBrowserSession({
      sessionId, paneId: pane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1, profileId: `profile:${pane.id}`,
      profilePath: `/tmp/${pane.id}`, viewport: "desktop", targetUrl: "https://example.test/", currentUrl: "https://example.test/",
      title: "Example", status: "READY", isActive: true
    });
    const handoff = store.createBrowserHandoffRequest({
      sessionId, paneId: pane.id, roomId: room.id, requestedByType: "AGENT", requestedById: "cli:cli_session:test",
      reason, ttlSeconds: 1800
    });
    const lease = store.createBrowserControlLease({
      leaseId: "browser_lease:handoff", sessionId, paneId: pane.id, roomId: room.id, holderType: "OPERATOR",
      holderId: "user:operator", reason: "Direct browser interaction", ttlSeconds: 60
    });
    store.updateBrowserHandoffRequest(handoff.handoffRequestId, { status: "ACCEPTED", operatorUserId: "user:operator", operatorEmail: "operator@example.test", operatorRole: "ADMIN", controlLeaseId: lease.leaseId });
    const browserSessionManager = {
      releaseControl: async (_pane: unknown, input: { leaseId: string }) => store.updateBrowserControlLease(input.leaseId, { status: "RELEASED" })
    };
    return { store, pane, sessionId, handoff, lease, browserSessionManager };
  }

  it("releases an accepted handoff's lease after the idle limit without a press, completes the handoff and audits it", async () => {
    const start = Date.parse("2026-10-15T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    try {
      const { store, sessionId, handoff, lease, browserSessionManager } = await setup();
      const activity = createBrowserControlActivity();
      activity.watch(lease);
      const deps = { store, browserSessionManager, activity } as unknown as Parameters<typeof sweepIdleOperatorLeases>[0];
      // Keep the lease renewed like the open tab's heartbeat does; only presses count as use.
      const renew = () => store.updateBrowserControlLease(lease.leaseId, { ttlSeconds: 60 });
      vi.setSystemTime(start + 60_000);
      renew();
      activity.noteInput(lease.leaseId);
      const lastPress = start + 60_000;
      vi.setSystemTime(lastPress + BROWSER_CONTROL_IDLE_RELEASE_MS - 20_000);
      renew();
      expect(countsAsOperatorInput({ type: "POINTER", eventType: "mouseMoved", button: "none" })).toBe(false);
      expect(countsAsOperatorInput({ type: "POINTER", eventType: "mouseMoved", button: "left" })).toBe(true);
      expect(countsAsOperatorInput({ type: "KEY", eventType: "keyDown" })).toBe(true);
      // 20 s before the limit the operator keeps it (40 s idle with the 60 s limit since 2026-10-24).
      expect(await sweepIdleOperatorLeases(deps)).toBe(0);
      expect(store.getBrowserControlLease(lease.leaseId)?.status).toBe("ACTIVE");
      vi.setSystemTime(lastPress + BROWSER_CONTROL_IDLE_RELEASE_MS + 1_000);
      renew();
      expect(await sweepIdleOperatorLeases(deps)).toBe(1);
      expect(store.getBrowserControlLease(lease.leaseId)?.status).toBe("RELEASED");
      expect(store.getBrowserHandoffRequest(handoff.handoffRequestId)?.status).toBe("COMPLETED");
      expect(store.getPaneBrowserSession(sessionId)?.controlState).toBe("UNCONTROLLED");
      expect(store.listAuditEvents().filter((event) => event.action === "pane.browser.control.idle_release")).toEqual([
        expect.objectContaining({ actorUserId: null, metadata: { sessionId, leaseId: lease.leaseId, idleSeconds: BROWSER_CONTROL_IDLE_RELEASE_MS / 1000 + 1 } })
      ]);
      expect(activity.watched()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends a lease whose tab stopped heartbeating, with its handoff, instead of leaving the handoff ACCEPTED", async () => {
    const start = Date.parse("2026-10-15T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    try {
      const first = await setup();
      const activity = createBrowserControlActivity();
      activity.watch(first.lease);
      vi.setSystemTime(start + 61_000);
      expect(await sweepIdleOperatorLeases({ store: first.store, browserSessionManager: first.browserSessionManager, activity } as never)).toBe(1);
      expect(first.store.getBrowserControlLease(first.lease.leaseId)?.status).toBe("EXPIRED");
      expect(first.store.getBrowserHandoffRequest(first.handoff.handoffRequestId)?.status).toBe("COMPLETED");
      expect(first.store.getPaneBrowserSession(first.sessionId)?.controlState).toBe("UNCONTROLLED");
      // Not watched (an API restart): the agent's status read settles it.
      vi.setSystemTime(start);
      const second = await setup();
      vi.setSystemTime(start + 61_000);
      await settleEndedOperatorLease(second.store, second.sessionId);
      expect(second.store.getBrowserHandoffRequest(second.handoff.handoffRequestId)?.status).toBe("COMPLETED");
      // A lease still in use is left alone.
      vi.setSystemTime(start);
      const third = await setup();
      await settleEndedOperatorLease(third.store, third.sessionId);
      expect(third.store.getBrowserHandoffRequest(third.handoff.handoffRequestId)?.status).toBe("ACCEPTED");
      expect(third.store.getBrowserControlLease(third.lease.leaseId)?.status).toBe("ACTIVE");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sweeps a present handoff at the three-minute real-input cap even without another heartbeat", async () => {
    const start = Date.parse("2026-10-29T08:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    try {
      const { store, handoff, lease, browserSessionManager } = await setup();
      const activity = createBrowserControlActivity();
      activity.watch(lease);
      const deps = { store, browserSessionManager, activity } as never;
      for (const seconds of [30, 60, 90, 120, 150, 179]) {
        vi.setSystemTime(start + seconds * 1000);
        store.updateBrowserControlLease(lease.leaseId, { ttlSeconds: 60 });
        activity.notePresence(lease.leaseId);
      }
      expect(activity.inputIdleMs(lease)).toBe(179_000);
      expect(await sweepIdleOperatorLeases(deps)).toBe(0);
      vi.setSystemTime(start + 180_000);
      expect(await sweepIdleOperatorLeases(deps)).toBe(1);
      expect(store.getBrowserControlLease(lease.leaseId)?.status).toBe("RELEASED");
      expect(store.getBrowserHandoffRequest(handoff.handoffRequestId)?.status).toBe("COMPLETED");
    } finally {
      vi.useRealTimers();
    }
  });

  it("fences a cancelled accepted handoff before release without recording sign-in success", async () => {
    const { store, pane, handoff, lease } = await setup("LOGIN: [site:example.test] sign in");
    const app = Fastify();
    const signins = registerSiteSignins(app, store);
    const record = vi.spyOn(signins, "record");
    const steps: string[] = [];
    registerVaultFenceHooks(store, { fenceHandoff: async () => { steps.push("fence"); }, fencedTargets: async () => [] });
    try {
      await releaseBrowserControlLease({ store, activity: createBrowserControlActivity(), browserSessionManager: {
        releaseControl: async () => {
          steps.push("release");
          return store.updateBrowserControlLease(lease.leaseId, { status: "RELEASED" });
        }
      } } as never, { pane, lease, handoffStatus: "CANCELLED", auditAction: "pane.browser.control.agent_cancel" });
      expect(steps).toEqual(["fence", "release"]);
      expect(store.getBrowserHandoffRequest(handoff.handoffRequestId)?.status).toBe("CANCELLED");
      expect(record).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("records a sign-in only when the operator pressed something before giving the browser back (7/12 nous_msg:9f664d80)", async () => {
    for (const pressed of [false, true]) for (const ending of ["release", "expiry"] as const) {
      const { store, pane, sessionId, handoff, lease, browserSessionManager } = await setup("LOGIN: [site:example.test] sign in");
      const app = Fastify();
      const record = vi.spyOn(registerSiteSignins(app, store), "record");
      const activity = createBrowserControlActivity();
      if (pressed) activity.noteInput(lease.leaseId);
      try {
        // 12 s after taking it: the release button, or the tab closed and the lease ran out.
        if (ending === "release") await releaseBrowserControlLease({ store, activity, browserSessionManager } as never, { pane, lease, auditAction: "pane.browser.control.release" });
        else { store.updateBrowserControlLease(lease.leaseId, { status: "EXPIRED" }); await settleEndedOperatorLease(store, sessionId, activity); }
        expect(store.getBrowserHandoffRequest(handoff.handoffRequestId)?.status).toBe("COMPLETED");
        expect(record).toHaveBeenCalledTimes(pressed ? 1 : 0);
      } finally {
        await app.close();
      }
    }
  });

  it("fences the pane's page when a handoff completes, before the agent gets the browser back (2026-10-19)", async () => {
    const start = Date.parse("2026-10-15T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    try {
      const steps: string[] = [];
      // Released by the operator (or the idle sweep): the fence goes up before the host hands control back.
      const first = await setup();
      registerVaultFenceHooks(first.store, { fenceHandoff: async (paneId, viewer) => { steps.push(`fence ${paneId} ${viewer}`); }, fencedTargets: async () => [] });
      const releaseControl = first.browserSessionManager.releaseControl;
      first.browserSessionManager.releaseControl = async (pane, input) => { steps.push("release"); return releaseControl(pane, input); };
      await releaseBrowserControlLease({ store: first.store, browserSessionManager: first.browserSessionManager, activity: createBrowserControlActivity() } as never,
        { pane: first.pane, lease: first.lease, traceId: "trace:handoff", auditAction: "pane.browser.control.release" });
      expect(steps).toEqual([`fence ${first.pane.id} cli:cli_session:test`, "release"]);
      expect(first.store.getBrowserHandoffRequest(first.handoff.handoffRequestId)?.status).toBe("COMPLETED");
      // A lease that ran out (the tab stopped heartbeating) fences the same way.
      steps.length = 0;
      const second = await setup();
      registerVaultFenceHooks(second.store, { fenceHandoff: async (paneId, viewer) => { steps.push(`fence ${paneId} ${viewer}`); }, fencedTargets: async () => [] });
      vi.setSystemTime(start + 61_000);
      await settleEndedOperatorLease(second.store, second.sessionId);
      expect(steps).toEqual([`fence ${second.pane.id} cli:cli_session:test`]);
      // No fence without a handoff (the operator took control himself), and a fence that fails never blocks the handoff.
      steps.length = 0;
      vi.setSystemTime(start);
      const third = await setup();
      registerVaultFenceHooks(third.store, { fenceHandoff: async () => { throw new Error("Browser Host unavailable"); }, fencedTargets: async () => [] });
      const own = third.store.createBrowserControlLease({ leaseId: "browser_lease:own", sessionId: third.sessionId, paneId: third.pane.id, roomId: third.pane.roomId,
        holderType: "OPERATOR", holderId: "user:operator", reason: "Direct browser interaction", ttlSeconds: 60 });
      registerVaultFenceHooks(third.store, { fenceHandoff: async (paneId) => { steps.push(`fence ${paneId}`); }, fencedTargets: async () => [] });
      await releaseBrowserControlLease({ store: third.store, browserSessionManager: third.browserSessionManager, activity: createBrowserControlActivity() } as never,
        { pane: third.pane, lease: own, traceId: "trace:own", auditAction: "pane.browser.control.release" });
      expect(steps).toEqual([]);
      registerVaultFenceHooks(third.store, { fenceHandoff: async () => { throw new Error("Browser Host unavailable"); }, fencedTargets: async () => [] });
      vi.setSystemTime(start + 61_000);
      await settleEndedOperatorLease(third.store, third.sessionId);
      expect(third.store.getBrowserHandoffRequest(third.handoff.handoffRequestId)?.status).toBe("COMPLETED");
    } finally {
      vi.useRealTimers();
    }
  });
});
