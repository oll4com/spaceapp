import { describe, expect, it, vi } from "vitest";
import { InMemoryControlRepository } from "@space/db";
import type { Pane } from "@space/contracts";
import { deliverHeldPane } from "../src/nous/unavailable-send-target.js";
import { createHeldDispatch, type NousLoadLevel } from "../src/nous/held-dispatch.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { OWN_SAVE_NOTE } from "../src/nous/work-own-save.js";

const ctx = { owner: "user:operator", turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const andy = { id: "pane:andy0001", roomId: "room:dino0001", paneName: "Andy", title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;

function fixture(level: NousLoadLevel) {
  const state = { level };
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const dispatch = createHeldDispatch({ repository: new InMemoryControlRepository(), level: async () => state.level,
    deliver: async () => ({ ok: true, result: "sent" }), notice: async () => {} });
  const tools = createNousTools({
    rooms: async () => [{ id: "room:dino0001", name: "Dino" }], listPanes: async () => [andy], roomTool,
    allowances: async () => ({ promote: false, warm: false }), held: { level: async () => state.level, hold: dispatch.hold }
  } as unknown as NousToolDeps);
  return { tools, roomTool, dispatch, state };
}

describe("when \"calm\" in Nous's tools", () => {
  it("rechecks the Gateway at delivery, lets the model change through and uses the pane's current room", async () => {
    const pane = { ...andy, terminalRuntimeId: "cli:opencode", modelId: "space-gateway-bedrock/claude-sonnet-4-6" };
    const item = { owner: ctx.owner, roomId: "room:before01", paneId: pane.id, paneName: "Andy", text: "Continue." };
    const execute = vi.fn(async () => ({ ok: true, display: "done", result: "sent" }));
    let screenText = "Error: No accounts are available in Space Gateway.\nBuild · Claude Sonnet 4.6";
    const checks = { inspectPane: async () => ({ state: "IDLE", screenText }) as never };
    const store = { getPane: async () => pane };
    expect(await deliverHeldPane(item, store, { execute }, checks)).toMatchObject({ refused: true, result: expect.stringContaining("no_accounts") });
    expect(execute).not.toHaveBeenCalled();
    const model = { modelId: "space-gateway-azure/gpt-test" };
    await deliverHeldPane({ ...item, model }, store, { execute }, checks);
    expect(execute).toHaveBeenCalledWith("set_pane_model", expect.objectContaining(model), expect.objectContaining({ roomId: pane.roomId }));
    screenText = "Build · GPT";
    expect((await deliverHeldPane(item, store, { execute }, checks)).ok).toBe(true);
    expect(execute).toHaveBeenLastCalledWith("send_to_pane", expect.objectContaining({ text: item.text }), expect.objectContaining({ roomId: pane.roomId }));
  });

  it("holds a send while the server is busy and sends it after the pane's turn once calm", async () => {
    const f = fixture("BUSY");
    expect(await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Andy"], text: "Run step 3.", when: "calm" }, ctx))
      .toMatchObject({ ok: true, display: "Held for a calm server: Andy", result: expect.stringContaining("The server is BUSY: held for Andy (1 waiting)") });
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await f.dispatch.summary(ctx.owner)).toContain("Dino/Andy 1");
    f.state.level = "CALM";
    await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Andy"], text: "Run step 4.", when: "calm" }, ctx);
    expect(f.roomTool).toHaveBeenCalledWith("send_to_pane", { panes: ["pane:andy0001"], text: `Run step 4.${OWN_SAVE_NOTE}`, when: "after_turn" }, expect.anything());
  });

  it("sends urgent work at once and still keeps critical text for the operator", async () => {
    const f = fixture("OVERLOADED");
    await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Andy"], text: "Stop the build.", when: "calm", priority: "urgent" }, ctx);
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    expect((await f.tools.execute("space_send_to_pane", { room: "Dino", panes: ["Andy"], text: "Run space-queue promote now", when: "calm" }, ctx)).ok).toBe(false);
    expect(await f.dispatch.summary(ctx.owner)).toBeNull();
  });

  it("holds space_execute's calm prompts and runs the rest of the batch", async () => {
    const f = fixture("OVERLOADED");
    const layout = { kind: "layout", operation: "sort" };
    const outcome = await f.tools.execute("space_execute", { room: "Dino", actions: [layout,
      { kind: "pane", operation: "prompt", target: { paneIds: ["pane:andy0001"] }, text: "Step 5.", when: "calm" }] }, ctx);
    expect(f.roomTool).toHaveBeenCalledWith("space_control", { tool: "space_execute", arguments: { actions: [expect.objectContaining(layout)] } }, expect.anything());
    expect(outcome.result).toContain("The server is OVERLOADED: held for Andy (1 waiting)");
  });

  it("R84: holds a space_execute prompt Space Control refused because the pane was not at its prompt, instead of failing", async () => {
    const f = fixture("CALM");
    f.roomTool.mockResolvedValueOnce({ ok: false, display: "failed", result: JSON.stringify({ results: [{ index: 0, paneId: "pane:andy0001", status: "FAILED",
      error: "The pane is not confirmed ready for input: its composer holds text; nothing was typed.", evidence: { code: "INPUT_NOT_READY" } }] }) });
    const outcome = await f.tools.execute("space_execute", { room: "Dino", actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:andy0001"] }, text: "Step 6.", when: "AFTER_TURN" }] }, ctx);
    expect(outcome).toMatchObject({ ok: false, refused: true, display: "Held until the pane is ready", result: expect.stringContaining("held for Andy (1 waiting)") });
    expect(await f.dispatch.summary(ctx.owner)).toContain("Dino/Andy 1");
  });
});
