import Fastify from "fastify";
import type { Event } from "@space/contracts";
import { SpaceEventBus } from "@space/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startOnNewBrief, startPaneWorkTrigger } from "../src/pane-work-trigger.js";

const event = (type: Event["type"], payload: Record<string, unknown> = {}, roomId = "room:studio") => ({ type, roomId, payload }) as unknown as Event;

describe("pane work trigger", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function fixture() {
    const app = Fastify();
    const eventBus = new SpaceEventBus();
    const run = vi.fn(async () => undefined);
    const store = { listPanes: (roomId: string) => (roomId === "room:studio" ? [{ mode: "APP_STUDIO" }] : [{ mode: "TERMINAL" }]) as never };
    startPaneWorkTrigger(app, { eventBus, store, mode: "APP_STUDIO", updated: "APP_STUDIO_UPDATED", run, warn: () => undefined });
    return { app, eventBus, run };
  }

  it("runs at start and then only when something happened", async () => {
    const { app, eventBus, run } = fixture();
    await vi.advanceTimersByTimeAsync(65_000);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(run).toHaveBeenCalledTimes(2);
    for (const cause of [event("APP_STUDIO_UPDATED"), event("ROOM_AGENT_UPDATED", { kind: "PANE_ACTIVITY" }), event("PANE_UPDATED"), event("PANE_CLOSED")]) {
      run.mockClear();
      eventBus.publish(cause);
      eventBus.publish(cause);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(run).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(run).toHaveBeenCalledTimes(2);
    }
    await app.close();
  });

  it("ignores rooms without such a pane, other events and a closed API", async () => {
    const { app, eventBus, run } = fixture();
    await vi.advanceTimersByTimeAsync(65_000);
    run.mockClear();
    eventBus.publish(event("ROOM_AGENT_UPDATED", { kind: "PANE_ACTIVITY" }, "room:other"));
    eventBus.publish(event("ROOM_AGENT_UPDATED", { kind: "MONITOR_EVENT" }));
    await vi.advanceTimersByTimeAsync(3_600_000);
    eventBus.publish(event("APP_STUDIO_UPDATED"));
    await app.close();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(run).not.toHaveBeenCalled();
  });

  it("starts a scheduler for a new brief, not for the copilot's other events", async () => {
    const app = Fastify();
    const eventBus = new SpaceEventBus();
    const run = vi.fn(async () => undefined);
    startOnNewBrief(app, { eventBus, updated: "FREELANCE_COPILOT_UPDATED", run, warn: () => undefined });
    eventBus.publish(event("FREELANCE_COPILOT_UPDATED", { type: "RUN_STOPPED" }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).not.toHaveBeenCalled();
    eventBus.publish(event("FREELANCE_COPILOT_UPDATED", { type: "BRIEF" }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(1);
    await app.close();
  });
});
