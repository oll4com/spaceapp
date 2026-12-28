import { describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { InMemoryMarketingCopilotRepository } from "@space/db";
import type { MarketingRun, Pane } from "@space/contracts";
import { COPILOT_RUN_END_DELAY_MS, createCopilotRunKick } from "../src/copilot-run-kick.js";
import { createMarketingCopilotService } from "../src/marketing-copilot/service.js";

const observation = (state: "IDLE" | "THINKING" | "EXITED") => ({ sessionId: "cli_session:1", promptFingerprint: "f", state, usageLimited: false, text: "❯ \n────" }) as never;
const storeWith = (closed: boolean) => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Cleo", initialPaneCount: 0 }, "trace:t", "user:owner");
  const pane = store.createPane({ roomId: room.id, title: "Kate", mode: "MARKETING_COPILOT", terminalRuntimeId: "cli:claude" });
  if (closed) store.updatePane(pane.id, { isClosed: true });
  return { store, pane: store.listPanes(room.id, true).find((candidate) => candidate.id === pane.id)! };
};

describe("copilot run kick ends a run nobody works on (report audit 2026-12-09)", () => {
  it("ends a RUNNING run whose pane is closed, without looking at or typing into the pane", async () => {
    const { store, pane } = storeWith(true);
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    const { run } = await service.startRun("user:owner", pane.id);
    const inspect = vi.fn(async () => observation("IDLE"));
    const finish = vi.fn(async (_owner: string, _pane: Pane, _run: MarketingRun, reason: string) => {
      await service.stopRun("user:owner", pane.id, `Run ended: ${reason}`);
    });
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: () => false, finish, inspect,
      runView: (owner, candidate) => service.runView(owner, candidate), kickoff: async () => undefined });
    expect(await kick.tick()).toBe(1);
    expect(finish).toHaveBeenCalledExactlyOnceWith("user:owner", pane, expect.objectContaining({ id: run.id }), "PANE_CLOSED");
    expect(inspect).not.toHaveBeenCalled();
    expect(await service.runView("user:owner", pane)).toMatchObject({ status: "IDLE", run: null });
    // A second tick has nothing left to end.
    expect(await kick.tick()).toBe(0);
  });

  it("skips a room deleted between the two reads and still handles the next room and afterTick", async () => {
    const { store, pane } = storeWith(true);
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    await service.startRun("user:owner", pane.id);
    const [room] = store.listRooms();
    const finish = vi.fn(async () => undefined);
    const afterTick = vi.fn(async () => undefined);
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", log: { warn: () => undefined }, paused: () => false, finish, afterTick,
      store: { listRooms: () => [{ ...room!, id: "room:deleted" }, room!], listPanes: (id: string, closed?: boolean) => store.listPanes(id, closed) },
      inspect: async () => observation("IDLE"), runView: (owner, candidate) => service.runView(owner, candidate), kickoff: async () => undefined });
    expect(await kick.tick()).toBe(1);
    expect(finish).toHaveBeenCalledOnce();
    expect(afterTick).toHaveBeenCalledOnce();
  });

  it("ends a RUNNING run with nothing to take once its CLI sat at an empty prompt for the delay", async () => {
    const { store, pane } = storeWith(false);
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    await service.startRun("user:owner", pane.id);
    expect(await service.runView("user:owner", pane)).toMatchObject({ status: "RUNNING", backlog: 0 });
    let now = 1_000_000;
    const state = "IDLE" as const;
    const finish = vi.fn(async (_owner: string, _pane: Pane, _run: MarketingRun, reason: string) => {
      await service.stopRun("user:owner", pane.id, `Run ended: ${reason}`);
    });
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: () => false, finish, now: () => now,
      inspect: async () => observation(state), runView: (owner, candidate) => service.runView(owner, candidate), kickoff: async () => undefined });
    expect(await kick.tick()).toBe(0);
    now += COPILOT_RUN_END_DELAY_MS - 1_000;
    expect(await kick.tick()).toBe(0);
    now += 2_000;
    expect(await kick.tick()).toBe(1);
    expect(finish).toHaveBeenCalledExactlyOnceWith("user:owner", pane, expect.anything(), "NOTHING_LEFT");
    expect(await service.runView("user:owner", pane)).toMatchObject({ status: "IDLE" });
  });

  it("keeps a run whose CLI is still working, and one with waiting work is kicked, not ended", async () => {
    const { store, pane } = storeWith(false);
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    await service.startRun("user:owner", pane.id);
    let now = 1_000_000;
    let state = "THINKING" as const;
    const finish = vi.fn(async () => undefined);
    const kickoff = vi.fn(async () => undefined);
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: () => false, finish, kickoff, now: () => now,
      inspect: async () => observation(state), runView: (owner, candidate) => service.runView(owner, candidate) });
    now += COPILOT_RUN_END_DELAY_MS * 3;
    expect(await kick.tick()).toBe(0);
    state = "IDLE";
    await service.createBrief("user:owner", pane, { text: "A post about the Nous dock." });
    expect(await kick.tick()).toBe(1);
    expect(kickoff).toHaveBeenCalledTimes(1);
    expect(finish).not.toHaveBeenCalled();
    expect(await service.runView("user:owner", pane)).toMatchObject({ status: "RUNNING" });
  });

  it("reports MODEL_UNAVAILABLE once when the pool keeps refusing every kicked turn, and still types each kickoff (report audit 10/12)", async () => {
    const { store, pane } = storeWith(false);
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    await service.startRun("user:owner", pane.id);
    await service.createBrief("user:owner", pane, { text: "A post about the Nous dock." });
    let now = 1_000_000;
    let refusedAt: number | null = null;
    const kickoff = vi.fn(async () => { refusedAt = now + 60_000; });
    const waited = vi.fn(async () => undefined);
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: () => false, kickoff, waited, now: () => now,
      started: async () => true, runView: (owner, candidate) => service.runView(owner, candidate),
      inspect: async () => ({ ...(observation("IDLE") as object), gatewayStopAt: refusedAt === null ? null : new Date(refusedAt).toISOString() }) as never });
    for (let minute = 0; minute < 120; minute += 1) { await kick.tick(); now += 60_000; }
    expect(kickoff.mock.calls.length).toBeGreaterThan(2);
    expect(waited).toHaveBeenCalledExactlyOnceWith("user:owner", pane, "MODEL_UNAVAILABLE");
  });

  it("does not report a wait when the kicked turn got an answer after the refusal", async () => {
    const { store, pane } = storeWith(false);
    const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
    await service.startRun("user:owner", pane.id);
    await service.createBrief("user:owner", pane, { text: "A post about the Nous dock." });
    let now = 1_000_000;
    const waited = vi.fn(async () => undefined);
    const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: () => false, kickoff: async () => undefined, waited,
      now: () => now, started: async () => true, runView: (owner, candidate) => service.runView(owner, candidate),
      inspect: async () => ({ ...(observation("IDLE") as object), gatewayStopAt: new Date(999_000).toISOString() }) as never });
    for (let minute = 0; minute < 120; minute += 1) { await kick.tick(); now += 60_000; }
    expect(waited).not.toHaveBeenCalled();
  });

  it("reports an IDLE CLI whose prompt holds text as PROMPT_NOT_READY and a working one as CLI_BUSY (report audit 20/12)", async () => {
    for (const [screen, reason] of [[{ state: "IDLE", text: "❯ unsent draft\n────" }, "PROMPT_NOT_READY"], [{ state: "RUNNING" }, "CLI_BUSY"]] as const) {
      const { store, pane } = storeWith(false);
      const service = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
      await service.startRun("user:owner", pane.id);
      await service.createBrief("user:owner", pane, { text: "A post about the Nous dock." });
      let now = 1_000_000;
      const waited = vi.fn(async () => undefined);
      const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: { warn: () => undefined }, paused: () => false, kickoff: async () => undefined, waited,
        now: () => now, runView: (owner, candidate) => service.runView(owner, candidate), inspect: async () => ({ ...(observation("IDLE") as object), ...screen }) as never });
      for (let minute = 0; minute < 40; minute += 1) { await kick.tick(); now += 60_000; }
      expect(waited).toHaveBeenCalledExactlyOnceWith("user:owner", pane, reason);
    }
  });
});
