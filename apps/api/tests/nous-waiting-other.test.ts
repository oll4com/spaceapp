import { describe, expect, it, vi } from "vitest";
import { waitingPanes } from "../src/nous/waiting-panes.js";
import { watch429 } from "../src/nous/watched-429.js";

const NOW = Date.parse("2026-12-21T10:00:00.000Z"), later = "2026-12-21T10:30:00.000Z";
const pane = { id: "pane:andy0001", mode: "TERMINAL", isClosed: false, taskMetadata: null };
const checked = (verdict: string) => ({ pane, check: { verdict, nextCheckAt: later } });

describe("operator 21/12: a live WAITING_OTHER mark holds the pane in the other pane loops", () => {
  it("is not offered other work while marked, and is without the mark", async () => {
    const read = (verdict: string) => waitingPanes("user:1", [checked(verdict)] as never, async () => ({ status: "WAITING", needs: null }), NOW);
    expect([...await read("OK_WORKING")]).toEqual([pane.id]);
    expect([...await read("WAITING_OTHER")]).toEqual([]);
  });

  it("is not resumed after a 429 while marked", async () => {
    const getActivePaneCliSession = vi.fn(async () => null), warn = vi.fn();
    const watch = watch429({ store: { getActivePaneCliSession }, admin: {}, warn } as never);
    const run = (verdict: string) => watch("user:1", [{ ...checked(verdict), room: { id: "room:1", kind: "WORK" }, state: "waiting", report: { status: "PROGRESS" }, plan: null,
      notifications: [], decisions: [], copilotItems: [] }] as never, new Map([[pane.id, { roomId: "room:1", parts: { state: "waiting" }, changed: ["state"] }]]) as never,
    { prompts: new Set(), executions: [], tasks: [], rooms: [{ room: { id: "room:1" }, sample: { details: { [pane.id]: { sessionId: "s1", status: "waiting", reason: "Usage limit" } } } }] } as never);
    await run("WAITING_OTHER");
    expect(getActivePaneCliSession).not.toHaveBeenCalled();
    await run("OK_WORKING");
    expect(getActivePaneCliSession).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });
});
