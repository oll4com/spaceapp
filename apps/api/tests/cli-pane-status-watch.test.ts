import { afterEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@space/contracts";
import { createCliPaneStatusWatch } from "../src/cli-pane-status-watch.js";

const pane = { id: "pane:status-watch", roomId: "room:status-watch" };
const turn = (status: string) => ({ fingerprint: status, settled: status !== "PENDING" && status !== "RUNNING" });

afterEach(() => { vi.useRealTimers(); });

describe("CLI pane status watch (operator 18/12)", () => {
  it("publishes an ids-only CLI_PANE_STATUS_CHANGED only when a reading differs from the last one", () => {
    const published: Event[] = [];
    const watch = createCliPaneStatusWatch({ publish: (event) => published.push(event) });

    watch.observe("k", pane, turn("PENDING"));
    watch.observe("k", pane, turn("PENDING"));
    expect(published).toHaveLength(0);
    watch.observe("k", pane, turn("RUNNING"));
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ type: "CLI_PANE_STATUS_CHANGED", roomId: pane.roomId, paneId: pane.id, payload: { paneId: pane.id } });
    watch.observe("k", pane, turn("COMPLETED"));
    expect(published).toHaveLength(2);
    // A settled reading forgets the key: a later read of the same finished turn is not a change.
    watch.observe("k", pane, turn("COMPLETED"));
    expect(published).toHaveLength(2);
  });

  it("re-reads an active turn on the server until it settles, then stops", async () => {
    vi.useFakeTimers();
    const published: Event[] = [];
    const watch = createCliPaneStatusWatch({ publish: (event) => published.push(event), intervalMs: 900 });
    const statuses = ["RUNNING", "RUNNING", "COMPLETED"];
    const read = vi.fn(async () => turn(statuses.shift() ?? "COMPLETED"));

    watch.observe("k", pane, turn("RUNNING"));
    watch.watch("k", pane, read);
    watch.watch("k", pane, read);
    await vi.advanceTimersByTimeAsync(900 * 5);

    expect(read).toHaveBeenCalledTimes(3);
    expect(published).toHaveLength(1);
  });

  it("ends the watch when a read fails", async () => {
    vi.useFakeTimers();
    const watch = createCliPaneStatusWatch({ publish: vi.fn(), intervalMs: 900 });
    const read = vi.fn(async () => { throw new Error("session gone"); });

    watch.watch("k", pane, read);
    await vi.advanceTimersByTimeAsync(900 * 4);

    expect(read).toHaveBeenCalledTimes(1);
  });
});
