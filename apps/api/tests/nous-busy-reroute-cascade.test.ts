import { describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { busyHandOff, busyPaneGuard } from "../src/nous/busy-pane-guard.js";
import type { NousToolDeps, NousToolOutcome } from "../src/nous/tool-deps.js";

// 7/12 16:41Z Bruno: a send to Andy, an OpenCode pane still starting, opened Bob, whose send opened Emma, … 11 empty panes.
const ctx = { owner: "user:operator", turnId: "nous_turn:cascade", callId: "c1", traceId: "cascade" };
const opencode = (id: string, name: string, modelId: string | null = null) => ({ id, roomId: "room:bruno", paneName: name, mode: "TERMINAL", terminalRuntimeId: "cli:opencode", modelId }) as unknown as Pane;
const deps = (state: string, modelId: string | null) => ({
  inspectPane: vi.fn(async () => ({ state, modelId })), queuedPrompts: vi.fn(async () => new Map<string, number>()),
  plans: { list: vi.fn(async () => []) }, tasks: { list: vi.fn(async () => []) },
  paneLastWorkReport: vi.fn(async () => null), paneLastReport: vi.fn(async () => null),
}) as unknown as NousToolDeps;
const NEW = "New task: summarise the Bruno research notes and report.";
const ok = (result: string): NousToolOutcome => ({ ok: true, display: "Sent", result });
const hold = (display: string, result: string): NousToolOutcome => ({ ok: false, display, result, refused: true });

describe("send_to_pane busy reroute", () => {
  it("lets a starting OpenCode pane (no model read yet) queue non-code work instead of holding it", async () => {
    expect(await busyPaneGuard(deps("UNKNOWN", null), [opencode("pane:andy", "Andy")], NEW, ctx, "room:bruno")).toBeNull();
    // A started pane on the free default is still held, and code work is held from the GLM pane to be.
    expect((await busyPaneGuard(deps("IDLE", "opencode/big-pickle"), [opencode("pane:andy", "Andy")], NEW, ctx, "room:bruno"))?.held.map((pane) => pane.id)).toEqual(["pane:andy"]);
    expect((await busyPaneGuard(deps("UNKNOWN", null), [opencode("pane:andy", "Andy")], "Implement the fix in apps/api/src/x.ts and commit.", ctx, "room:bruno"))?.held.map((pane) => pane.id)).toEqual(["pane:andy"]);
  });

  it("opens at most one round of panes per send, never a chain", async () => {
    const andy = opencode("pane:andy", "Andy"), panes: Pane[] = [andy];
    const open = vi.fn(async () => { const id = `pane:p${panes.length}`; panes.push(opencode(id, `P${panes.length}`)); return { ...ok("opened"), paneIds: [id] }; });
    const close = vi.fn(async () => ok("closed"));
    // Each send to a new pane is held again, as the free-model guard did on 7/12.
    const send = async (): Promise<NousToolOutcome> => busyHandOff({ held: [panes.at(-1)!], text: "held", sent: NEW }, [], { name: "Bruno" }, open, async () => [...panes], send, () => undefined, hold, close);
    const outcome = await busyHandOff({ held: [andy], text: "held", sent: NEW }, [], { name: "Bruno" }, open, async () => [...panes], send, () => undefined, hold, close);
    expect(open).toHaveBeenCalledTimes(1);
    expect(outcome.ok).toBe(false);
    // The one pane opened did not take the work, so it closed at once.
    expect(close).toHaveBeenCalledWith(["pane:p1"]);
  });

  it("keeps the new pane that took the work open", async () => {
    const andy = opencode("pane:andy", "Andy"), panes: Pane[] = [andy];
    const open = vi.fn(async () => { panes.push(opencode("pane:bob", "Bob")); return { ...ok("opened"), paneIds: ["pane:bob"] }; });
    const close = vi.fn(async () => ok("closed"));
    const outcome = await busyHandOff({ held: [andy], text: "held", sent: NEW }, [], { name: "Bruno" }, open, async () => [...panes], async () => ok("sent"), () => undefined, hold, close);
    expect(outcome.ok).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });
});
