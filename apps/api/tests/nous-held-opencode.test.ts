import { describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { InMemoryControlRepository } from "@space/db";
import { createHeldDispatch, type HeldDispatch } from "../src/nous/held-dispatch.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { OWN_SAVE_NOTE } from "../src/nous/work-own-save.js";
import { deliverHeldPane } from "../src/nous/unavailable-send-target.js";

const ctx = { owner: "user:operator", turnId: "nous_turn:one", callId: "call:one", traceId: "trace:one" };
const target = { roomId: "room:alex0001", roomName: "Alex", paneId: "pane:iris0001", paneName: "Iris" };
const model = { modelId: "space-gateway-azure/gpt-6.2-astra", reasoningEffort: "high" };
const text = "Implement the following plan and run its tests.";

function fixture(repository = new InMemoryControlRepository()) {
  const pane = { id: target.paneId, roomId: target.roomId, mode: "TERMINAL", title: "Iris", paneName: "Iris", isClosed: false,
    terminalRuntimeId: "cli:opencode", modelId: "opencode/big-pickle" } as Pane;
  const view = { state: "IDLE", sessionId: "session:iris", modelId: pane.modelId, openCodeServerModel: { modelId: pane.modelId, reasoningEffort: "default" },
    tasks: [{ modelsUsed: [model] }], usageLimited: false, text: "" };
  const inspectPane = async () => ({ ...view }) as never;
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: name, result: name }));
  const notice = vi.fn(async () => {});
  const level = async () => "CALM" as const;
  const store = { getPane: async () => pane };
  const tools = createNousTools({ rooms: async () => [{ id: pane.roomId, name: "Alex" }], listPanes: async () => [pane], inspectPane, roomTool,
    allowances: async () => ({ promote: false, warm: false }), held: { level, holdPaidBrief: (...args) => held.holdPaidBrief(...args), hold: (...args) => held.hold(...args) }
  } as Partial<NousToolDeps> as NousToolDeps);
  const held: HeldDispatch = createHeldDispatch({ repository, level, notice, deliver: item => deliverHeldPane(item, store, { execute: roomTool }, { inspectPane }, tools.execute) });
  return { pane, view, held, roomTool, notice, repository,
    select: () => held.hold(ctx.owner, target, "Set Astra", "light", model),
    send: (brief = text, effects?: string[]) => tools.execute("space_send_to_pane", { room: "Alex", panes: ["Iris"], text: brief, ...(effects ? { effects } : {}) }, ctx),
    confirm: () => { pane.modelId = view.modelId = model.modelId; view.openCodeServerModel = model; } };
}

describe("OpenCode paid-model holds", () => {
  it("keeps Iris's prompt once through startup, pending readback, restart and overlapping ticks; checks the exact effort too", async () => {
    const f = fixture();
    await f.select();
    expect(await f.send()).toMatchObject({ ok: true, result: expect.stringContaining(`waits for OpenCode to confirm ${model.modelId}`) });
    await f.send();
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await f.held.summary(ctx.owner)).toContain("Alex/Iris 2");
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 0 });
    f.view.openCodeServerModel = { ...model, reasoningEffort: "low" };
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 0 });
    expect(f.roomTool.mock.calls.map(([name]) => name)).toEqual(["set_pane_model", "set_pane_model"]);
    f.confirm();
    expect(await f.held.tick()).toEqual({ delivered: 1, failed: 0 });
    const after = fixture(f.repository);
    after.pane.modelId = after.view.modelId = model.modelId;
    await after.held.tick(); // Saved selection and the last turn agree; the live server still runs Big Pickle.
    after.confirm();
    after.view.state = "RUNNING";
    await after.held.tick();
    after.view.state = "IDLE";
    after.view.usageLimited = true;
    await after.held.tick();
    expect(after.roomTool).not.toHaveBeenCalled();
    after.view.usageLimited = false;
    await Promise.all([after.held.tick(), after.held.tick()]);
    expect(after.roomTool).toHaveBeenCalledExactlyOnceWith("send_to_pane", { panes: [target.paneId], text: `${text}${OWN_SAVE_NOTE}`, when: "now" }, expect.anything());
    expect(await after.held.summary(ctx.owner)).toBeNull();
  });

  it("returns a concurrent prompt unsent when the menu definitively rejects the switch", async () => {
    const f = fixture();
    await f.select();
    f.roomTool.mockImplementationOnce(async name => {
      expect((await f.send()).ok).toBe(true);
      return { ok: false, display: name, result: "The model is not advertised by this CLI.", holdCode: "MODEL_NOT_LISTED" as const };
    });
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 1 });
    expect(f.notice).toHaveBeenCalledWith(ctx.owner, expect.stringMatching(/^held-failed:/), expect.stringContaining(`went back unsent: "${text}"`));
    expect(await f.held.summary(ctx.owner)).toBeNull();
    await f.held.tick();
    expect(f.roomTool).toHaveBeenCalledTimes(1);
  });

  it("never uses a pending free switch or holds a critical action in place of operator approval", async () => {
    const f = fixture();
    await f.held.hold(ctx.owner, target, "Switch", "light", { modelId: "opencode/big-pickle" });
    expect((await f.send()).ok).toBe(false);
    await f.select();
    expect((await f.send("Run space-queue promote now")).ok).toBe(false);
    // Φ1.6: a prompt that declares an effect is the operator's in any words, never held for the model switch.
    expect((await f.send("Σβήσε τον φάκελο backups", ["DESTRUCTIVE"])).ok).toBe(false);
    expect(await f.held.summary(ctx.owner)).toContain("Alex/Iris 2");
  });

  it("does not type an ordinary held prompt after a switch back to a different paid model", async () => {
    const f = fixture();
    await f.select();
    await f.held.holdPromptBehindModel(ctx.owner, target, text);
    f.confirm();
    await f.held.tick();
    f.view.openCodeServerModel = { ...model, modelId: "space-gateway-bedrock/claude-opus-4-6" };
    await f.held.tick();
    expect(f.roomTool.mock.calls.map(([name]) => name)).toEqual(["set_pane_model"]);
  });
});
