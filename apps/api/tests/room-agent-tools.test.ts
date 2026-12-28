import { describe, expect, it, vi } from "vitest";
import { engineerCopilotPaneMetadataSchema, withHoldCode, type ControlOperation } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { controlHold, createRoomAgentTools, roomAgentControlRisk, roomAgentToolDefinitions, type RoomAgentToolDeps } from "../src/room-agent-tools.js";

function operation(command: { roomId: string; requestId: string }, status: ControlOperation["status"] = "COMPLETED"): ControlOperation {
  const at = new Date().toISOString();
  return { id: "operation:test", actorId: "user:operator", roomId: command.roomId, requestId: command.requestId, payloadHash: "hash", status,
    createdAt: at, updatedAt: at, results: [{ index: 0, status: status === "FAILED" ? "FAILED" : "COMPLETED", detail: status === "FAILED" ? "Pane is busy." : "Done.", evidence: {} }],
    cancelRequested: false, nextIndex: 1 };
}

function fixture(screen = "Allow running npm test?\n❯ 1. Yes\n  2. No") {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Tools", initialPaneCount: 0 });
  const [bob, dana] = ["Bob", "Dana"].map((title) => store.createPane({ roomId: room.id, title, mode: "TERMINAL", terminalRuntimeId: "cli:codex" }));
  store.updatePane(bob!.id, { paneName: "Bob" });
  store.updatePane(dana!.id, { paneName: "Dana" });
  const agentPane = store.getOrCreateRoomAgentPane(room.id);
  const monitorEvents = [{ eventId: "event:waiting", roomId: room.id, paneId: bob!.id, paneName: "Bob", kind: "WAITING" as const, severity: "ATTENTION" as const,
    title: "Bob is waiting", detail: null, status: "OPEN" as const, decision: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }];
  const deps = {
    listPanes: async (roomId: string) => store.listPanes(roomId, true),
    describeRoom: async () => "Room activity: 2 open panes.",
    inspectPane: vi.fn(async (pane) => ({ paneId: pane.id, title: pane.title, runtimeId: "cli:codex", sessionId: "cli_session:bob", state: "WAITING_FOR_INPUT" as const,
      nativeTaskRef: null, modelId: "gpt-5.5", nativeMode: null, checkedAt: new Date().toISOString(), tasks: [], text: screen, promptFingerprint: "fingerprint:1" })),
    interruptPane: vi.fn(async () => ({ interrupted: true })),
    answerCli: vi.fn(async () => ({})),
    controlExecute: vi.fn(async (_actorId: string, command: { roomId: string; requestId: string }) => operation(command)),
    controlCall: vi.fn(async () => ({ status: "COMPLETED" })),
    openPanes: vi.fn(async () => [{ id: "pane:andy", name: "Andy" }, { id: "pane:cody", name: "Cody" }, { id: "pane:emma", name: "Emma" }]),
    search: vi.fn(async () => "Opened Google search for “books”."),
    monitor: {
      listEvents: vi.fn(async () => monitorEvents),
      updateEvent: vi.fn(async (eventId: string, patch: { status?: string; decision?: string | null }) => ({ ...monitorEvents[0]!, eventId, ...patch }) as never),
      changed: vi.fn(async () => {})
    }
  } satisfies RoomAgentToolDeps;
  const tools = createRoomAgentTools(deps);
  const ctx = { roomId: room.id, agentPaneId: agentPane.id, actorId: "user:operator", requestId: "room-agent:request-0001", traceId: "trace:tools" };
  return { store, room, bob: bob!, dana: dana!, agentPane, deps, tools, ctx };
}

describe("Room Agent tools", () => {
  it("never lets an unconfirmed start or stop hide another result's refusal (Φ1.1 13)", () => {
    const starting = { evidence: { code: "CLI_NOT_CONFIRMED" } }, full = { evidence: { code: "ROOM_FULL", paneCap: 4 } };
    expect(controlHold([starting, full])).toEqual({ holdCode: "ROOM_FULL", paneCap: 4 });
    expect(controlHold([starting])).toEqual({ holdCode: "CLI_NOT_CONFIRMED" });
    expect(controlHold([{ evidence: { code: "words" } }])).toEqual({});
  });

  it("publishes plain JSON schemas for every tool", () => {
    expect(roomAgentToolDefinitions.map((tool) => tool.function.name)).toEqual(["room_status", "read_pane", "send_to_pane", "answer_pane_prompt",
      "stop_pane", "open_panes", "close_pane", "reopen_pane", "restart_pane", "arrange_panes", "set_pane_model", "space_control", "search_web_in_browser", "confirm_action", "space_room_release"]);
    for (const tool of roomAgentToolDefinitions) expect(tool.function.parameters).toMatchObject({ type: "object" });
  });

  it("names a failed tool's cause and when to retry: database, room lock, runtime not ready (12/11)", async () => {
    const c = fixture();
    // Φ2: the cause comes from the error's codes, never its words.
    const fails = async (message: string, fields: Record<string, unknown> = {}) => {
      c.deps.inspectPane.mockRejectedValueOnce(Object.assign(new Error(message), fields));
      return (await c.tools.execute("read_pane", { pane: "Bob" }, c.ctx)).result;
    };
    expect(await fails("timeout exceeded when trying to connect", { causeCode: "DATABASE_DOWN" })).toContain("Cause: database unavailable");
    expect(await fails("Lock acquisition timed out", { code: "ROOM_LOCK_TIMEOUT" })).toContain("Cause: room lock held");
    expect(await fails("Pane controller is unavailable.", { causeCode: "RUNTIME_NOT_READY" })).toMatch(/Cause: runtime not ready.*Retry in 30 seconds/);
    expect(await fails("timeout exceeded when trying to connect")).toBe("timeout exceeded when trying to connect");
    expect(await fails("Something else")).toBe("Something else");
  });

  it("answers a safe prompt bound to the inspected question and settles the monitor event", async () => {
    const c = fixture();
    const outcome = await c.tools.execute("answer_pane_prompt", { pane: "bob", answer: "1" }, c.ctx);
    expect(outcome).toMatchObject({ ok: true, display: 'Answered Bob: "1"' });
    expect(c.deps.answerCli).toHaveBeenCalledWith(expect.objectContaining({ id: c.bob.id }),
      { sessionId: "cli_session:bob", answer: "1", submit: true, expectedPromptFingerprint: "fingerprint:1" }, "trace:tools");
    expect(c.deps.monitor.updateEvent).toHaveBeenCalledWith("event:waiting", { status: "HANDLED", decision: 'The Room Agent answered "1" for you.', outcome: "ROOM_AGENT" }, ["OPEN", "ESCALATED"]);
    expect(c.deps.monitor.changed).toHaveBeenCalledOnce();
  });

  it.each([
    ["Earlier setup password field fixed.\n\nWhen should Terminal control changed appear?\n\n› 1. Ναι, μπάρα μόνο αν αποτύχει (Προτείνεται)\n  2. Always", true],
    ["Show password?\n\n› 1. Show it\n  2. Cancel", false],
    ["Choose display\n\n› 1. Show password\n  2. Cancel", false],
    ["Read credentials\n\nDo you want to proceed?\n› 1. Yes\n  2. No", false],
    ["Display mode?\n› 1. Compact\n  2. Full\n\nShow credentials?", false],
    ["Read credentials\n\nContinue?\n› 1. Ναι\n  2. Όχι", false],
  ] as const)("protects sensitive actions when answering a picker %s", async (screen, allowed) => {
    const c = fixture(screen);
    const result = await c.tools.execute("answer_pane_prompt", { pane: "Bob", answer: "1" }, c.ctx);
    expect(result.ok).toBe(allowed);
    expect(c.deps.answerCli).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it("never answers a protected prompt and asks before a destructive one", async () => {
    const guarded = fixture("Run `git push origin main`?\n❯ 1. Yes\n  2. No");
    const refused = await guarded.tools.execute("answer_pane_prompt", { pane: "Bob", answer: "1" }, guarded.ctx);
    expect(refused).toMatchObject({ ok: false, refused: expect.stringContaining("git push") });
    expect(guarded.deps.answerCli).not.toHaveBeenCalled();
    const confirmed = await guarded.tools.execute("answer_pane_prompt", { pane: "Bob", answer: "1" }, { ...guarded.ctx, confirmed: true });
    expect(confirmed.refused).toBeTruthy();
    expect(guarded.deps.answerCli).not.toHaveBeenCalled();

    const destructive = fixture("Run rm -rf build/?\n❯ 1. Yes\n  2. No");
    const ask = await destructive.tools.execute("answer_pane_prompt", { pane: "Bob", answer: "1" }, destructive.ctx);
    expect(ask.needsConfirmation).toEqual({ action: 'Answer "1" to Bob\'s prompt (recursive delete)',
      args: { pane: "Bob", answer: "1", expectedPromptFingerprint: "fingerprint:1" } });
    expect(destructive.deps.answerCli).not.toHaveBeenCalled();
    const yes = await destructive.tools.execute("answer_pane_prompt", ask.needsConfirmation!.args, { ...destructive.ctx, confirmed: true });
    expect(yes.ok).toBe(true);
    expect(destructive.deps.answerCli).toHaveBeenCalledOnce();
    destructive.deps.inspectPane.mockImplementationOnce(async (pane) => ({ paneId: pane.id, title: pane.title, runtimeId: "cli:codex", sessionId: "cli_session:bob",
      state: "WAITING_FOR_INPUT" as const, nativeTaskRef: null, modelId: null, nativeMode: null, checkedAt: new Date().toISOString(), tasks: [], text: "another question", promptFingerprint: "fingerprint:2" }));
    const changed = await destructive.tools.execute("answer_pane_prompt", ask.needsConfirmation!.args, { ...destructive.ctx, confirmed: true });
    expect(changed).toMatchObject({ ok: false, display: "Bob's question changed" });
    expect(destructive.deps.answerCli).toHaveBeenCalledOnce();
    const decline = await destructive.tools.execute("answer_pane_prompt", { pane: "Bob", decline: true }, destructive.ctx);
    expect(decline).toMatchObject({ ok: true, display: "Declined Bob's prompt" });
    expect(destructive.deps.answerCli).toHaveBeenLastCalledWith(expect.anything(), { sessionId: "cli_session:bob", key: "ESCAPE" }, "trace:tools");
  });

  it("sends to panes by name, never targets the Room Agent's own pane and names the open panes when one is missing", async () => {
    const c = fixture();
    const sent = await c.tools.execute("send_to_pane", { panes: ["Bob", "dana"], text: "run the tests" }, c.ctx);
    expect(sent).toMatchObject({ ok: true, display: "Sent to Bob and Dana" });
    expect(c.deps.controlExecute).toHaveBeenCalledWith("user:operator", { roomId: c.room.id, requestId: "room-agent:request-0001",
      actions: [{ kind: "pane", operation: "prompt", target: { paneIds: [c.bob.id, c.dana.id], state: "OPEN" }, text: "run the tests", when: "AFTER_TURN" }] });
    const missing = await c.tools.execute("send_to_pane", { panes: ["Zed"], text: "hi" }, c.ctx);
    expect(missing.result).toBe('No pane named "Zed" in this room. Open panes: Bob, Dana.');
    const self = await c.tools.execute("read_pane", { pane: c.agentPane.id }, c.ctx);
    expect(self.ok).toBe(false);
  });

  it("names the pane's current CLI session on a screen read (R9-5 part 2)", async () => {
    // Operator 28/10 14:57 BKK: Nous found cli_session:jZWVEEDhWt3y's pane only with a database query.
    const c = fixture();
    expect((await c.tools.execute("read_pane", { pane: "Bob" }, c.ctx)).result).toMatch(/^Bob \(TERMINAL cli:codex; cli_session:bob; state /);
  });

  it("refuses a model below Opus for the Engineer Copilot, never reaches its CLI tabs, and changes nothing (plan clipboard:Gi_zzOto4H1X S4; tabs 23/12)", async () => {
    const c = fixture();
    const lead = c.store.createPane({ roomId: c.bob.roomId, title: "Engineer Copilot", mode: "ENGINEER_COPILOT", terminalRuntimeId: "cli:claude" });
    const refused = await c.tools.execute("set_pane_model", { pane: lead.id, modelId: "claude-sonnet-5-5" }, c.ctx);
    expect(refused).toMatchObject({ ok: false });
    expect(refused.result).toContain("only on Claude Opus");
    c.store.updateEngineerCopilotMetadata(c.bob.id, engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: "engproj:abc123" }));
    expect((await c.tools.execute("set_pane_model", { pane: "Bob", modelId: "claude-sonnet-5-5" }, c.ctx)).result).toContain('No pane named "Bob"');
    expect(c.deps.controlExecute).not.toHaveBeenCalled();
  });

  it("waits for a just-opened CLI's prompt before setting its model, and tells how to answer a pane that is not on a question", async () => {
    const c = fixture();
    const base = await c.deps.inspectPane(c.bob as never);
    c.deps.inspectPane.mockResolvedValueOnce({ ...base, state: "UNKNOWN" as never }).mockResolvedValueOnce({ ...base, state: "IDLE" as never });
    expect(await c.tools.execute("set_pane_model", { pane: "Bob", modelId: "gpt-5.5" }, c.ctx)).toMatchObject({ ok: true });
    expect(c.deps.controlExecute).toHaveBeenCalledTimes(1);
    c.deps.inspectPane.mockResolvedValueOnce({ ...base, state: "IDLE" as never });
    const idle = await c.tools.execute("answer_pane_prompt", { pane: "Bob", answer: "yes" }, c.ctx);
    expect(idle).toMatchObject({ ok: false });
    expect(idle.result).toContain("send the answer as its next prompt (send_to_pane)");
  });

  it("names a closed pane instead of Space Control's \"No panes match this selection.\" with paneId null (slice 17, 14/11: held model changes)", async () => {
    const c = fixture();
    const listed = await c.deps.listPanes(c.room.id);
    (c.deps as { listPanes: typeof c.deps.listPanes }).listPanes = async () => listed.map((pane) => pane.id === c.bob.id ? { ...pane, isClosed: true } : pane);
    expect(await c.tools.execute("set_pane_model", { pane: c.bob.id, modelId: "gpt-5.5", when: "after_turn" }, c.ctx))
      .toEqual({ ok: false, display: "Bob is closed", result: "Bob is closed: reopen it first, then set the model again.", refused: "Bob is closed: reopen it first, then set the model again." });
    expect(await c.tools.execute("send_to_pane", { panes: [c.bob.id, "Dana"], text: "Step 2." }, c.ctx))
      .toMatchObject({ ok: false, result: "Bob is closed: reopen it first, then send the text again.", refused: "Bob is closed: reopen it first, then send the text again." });
    expect(c.deps.controlExecute).not.toHaveBeenCalled();
    expect(await c.tools.execute("send_to_pane", { panes: ["Dana"], text: "Step 2." }, c.ctx)).toMatchObject({ ok: true });
  });

  it("names a pane that closed between the check and the send instead of \"No panes match this selection.\" (15/11 01:40, Bob after \"save and close\")", async () => {
    const c = fixture();
    c.deps.controlExecute.mockImplementationOnce(async () => {
      c.store.updatePane(c.bob.id, { isClosed: true });
      throw withHoldCode(new Error("No panes match this selection."), "NO_PANE_MATCH");
    });
    expect(await c.tools.execute("send_to_pane", { panes: ["Bob"], text: "Step 2." }, c.ctx))
      .toEqual({ ok: false, display: "Bob is closed", result: "Bob is closed: reopen it first, then send the text again.", refused: "Bob is closed: reopen it first, then send the text again." });
    c.deps.controlExecute.mockRejectedValueOnce(withHoldCode(new Error("No panes match this selection."), "NO_PANE_MATCH"));
    expect(await c.tools.execute("send_to_pane", { panes: ["Dana"], text: "Step 2." }, c.ctx)).toEqual({ ok: false, display: "Sending to Dana failed", result: "No panes match this selection.", holdCode: "NO_PANE_MATCH" });
  });

  it("answers a question Claude waits on at an empty prompt as its next prompt, and a delivered send settles the wait (daily review 2026-10-22)", async () => {
    const c = fixture("❯ ");
    const base = await c.deps.inspectPane(c.bob as never);
    c.deps.monitor.listEvents.mockResolvedValue([{ ...(await c.deps.monitor.listEvents())[0]!, kind: "QUESTION" as never, title: "Bob has a question for you" }]);
    c.deps.inspectPane.mockResolvedValue({ ...base, state: "IDLE" as never });
    c.deps.controlExecute.mockImplementation(async (_actorId: string, command: { roomId: string; requestId: string }) =>
      ({ ...operation(command), results: [{ index: 0, paneId: c.bob.id, status: "COMPLETED", detail: "Sent.", evidence: {} }] }) as never);
    const answered = await c.tools.execute("answer_pane_prompt", { pane: "Bob", answer: "1" }, c.ctx);
    expect(answered).toMatchObject({ ok: true, result: expect.stringContaining("so it went as its next prompt") });
    expect(c.deps.answerCli).not.toHaveBeenCalled();
    expect(c.deps.controlExecute).toHaveBeenCalledWith("user:operator", expect.objectContaining({
      actions: [{ kind: "pane", operation: "prompt", target: { paneIds: [c.bob.id], state: "OPEN" }, text: "1", when: "NOW" }] }));
    expect(c.deps.monitor.updateEvent).toHaveBeenCalledWith("event:waiting", { status: "HANDLED", decision: 'The Room Agent answered "1" for you.', outcome: "ROOM_AGENT" }, ["OPEN", "ESCALATED"]);
    c.deps.monitor.updateEvent.mockClear();
    expect(await c.tools.execute("send_to_pane", { panes: ["Bob"], text: "Option 2, then  continue.", when: "now" }, c.ctx)).toMatchObject({ ok: true });
    expect(c.deps.monitor.updateEvent).toHaveBeenCalledWith("event:waiting", { status: "HANDLED", decision: 'The Room Agent sent "Option 2, then continue." for you.', outcome: "ROOM_AGENT" }, ["OPEN", "ESCALATED"]);
    // A send that is only scheduled (after the turn) answers nothing yet.
    c.deps.monitor.updateEvent.mockClear();
    c.deps.controlExecute.mockImplementation(async (_actorId: string, command: { roomId: string; requestId: string }) =>
      ({ ...operation(command, "RUNNING"), results: [{ index: 0, paneId: c.bob.id, status: "PENDING", detail: "After the turn.", evidence: {} }] }) as never);
    await c.tools.execute("send_to_pane", { panes: ["Bob"], text: "Later." }, c.ctx);
    expect(c.deps.monitor.updateEvent).not.toHaveBeenCalled();
    // Φ1.1: a failed result keeps its guard's code per pane in the receipt Nous reads (a draft left in Bob's composer, Dana's running turn).
    c.deps.controlExecute.mockImplementation(async (_actorId: string, command: { roomId: string; requestId: string }) =>
      ({ ...operation(command, "FAILED"), results: [{ index: 0, paneId: c.bob.id, status: "FAILED", detail: "Kept as a draft.", evidence: { code: "DRAFT_LEFT" } },
        { index: 0, paneId: c.dana.id, status: "FAILED", detail: "Busy.", evidence: { code: "PANE_BUSY", other: 1 } }] }) as never);
    const failed = await c.tools.execute("send_to_pane", { panes: ["Bob", "Dana"], text: "Again.", when: "now" }, c.ctx);
    expect(failed.ok).toBe(false);
    expect(JSON.parse(failed.result).results).toEqual([{ paneId: c.bob.id, status: "FAILED", detail: "Kept as a draft.", evidence: { code: "DRAFT_LEFT" } },
      { paneId: c.dana.id, status: "FAILED", detail: "Busy.", evidence: { code: "PANE_BUSY" } }]);
  });

  it("names the ended state a stop found as paneState, never only in the JSON (Φ1.1 15)", async () => {
    const c = fixture();
    expect(await c.tools.execute("stop_pane", { pane: "Bob" }, { ...c.ctx, confirmed: true })).not.toHaveProperty("paneState");
    c.deps.interruptPane.mockResolvedValueOnce({ interrupted: false, state: "EXITED" });
    expect(await c.tools.execute("stop_pane", { pane: "Bob" }, { ...c.ctx, confirmed: true })).toMatchObject({ ok: true, paneState: "EXITED" });
  });

  it("asks before closing, stopping or restarting and closes only when confirmed", async () => {
    const c = fixture();
    for (const [name, args] of [["close_pane", { panes: ["Bob"] }], ["restart_pane", { panes: ["Bob"] }], ["stop_pane", { pane: "Bob" }]] as const) {
      const outcome = await c.tools.execute(name, args, c.ctx);
      expect(outcome.needsConfirmation?.args).toEqual(args);
    }
    expect(c.deps.controlExecute).not.toHaveBeenCalled();
    expect(c.deps.interruptPane).not.toHaveBeenCalled();
    const closed = await c.tools.execute("close_pane", { panes: ["Bob"] }, { ...c.ctx, confirmed: true });
    expect(closed).toMatchObject({ ok: true, display: "Closed Bob" });
    expect(c.deps.controlExecute).toHaveBeenCalledWith("user:operator", expect.objectContaining({ userExplicitlyAuthorized: true,
      actions: [{ kind: "pane", operation: "close", target: { paneIds: [c.bob.id], state: "ALL" }, when: "NOW" }] }));
    c.deps.controlExecute.mockImplementationOnce(async (_actorId, command) => operation(command, "FAILED"));
    const failed = await c.tools.execute("restart_pane", { panes: ["Bob"] }, { ...c.ctx, confirmed: true });
    expect(failed).toMatchObject({ ok: false, display: "Could not restart Bob: Pane is busy." });
  });

  it("opens panes by type, arranges the room and searches the selected browser", async () => {
    const c = fixture();
    expect(await c.tools.execute("open_panes", { panes: [{ type: "codex", count: 2 }, { type: "browser", count: 1 }] }, c.ctx))
      .toMatchObject({ ok: true, display: "Opened 2 Codex panes, 1 Browser pane", result: "Opened 3 panes: Andy (pane:andy), Cody (pane:cody), Emma (pane:emma). They connect in a few seconds.", paneIds: ["pane:andy", "pane:cody", "pane:emma"] });
    expect(c.deps.openPanes).toHaveBeenCalledWith({ roomId: c.room.id, actorId: "user:operator", requestId: "room-agent:request-0001", traceId: "trace:tools", counts: { codex: 2, browser: 1 } });
    c.deps.openPanes.mockResolvedValueOnce([{ id: c.bob.id, name: "Bob" }]);
    expect((await c.tools.execute("open_panes", { panes: [{ type: "codex", count: 1 }] }, c.ctx)).result).toBe(`Opened 1 pane: Bob (${c.bob.id}). They connect in a few seconds.`);
    expect((await c.tools.execute("open_panes", { panes: [{ type: "codex", count: 16 }, { type: "claude", count: 1 }] }, c.ctx)).ok).toBe(false);
    expect(await c.tools.execute("arrange_panes", { operation: "grid", columns: 3 }, c.ctx)).toMatchObject({ ok: true, display: "Arranged the panes in 3 columns" });
    expect(await c.tools.execute("arrange_panes", { operation: "maximize", panes: ["Dana"] }, c.ctx)).toMatchObject({ ok: true, display: "Maximized Dana" });
    expect((await c.tools.execute("arrange_panes", { operation: "focus" }, c.ctx)).ok).toBe(false);
    await c.tools.execute("search_web_in_browser", { query: "books" }, { ...c.ctx, selectedBrowserPaneId: "pane:browser" });
    expect(c.deps.search).toHaveBeenCalledWith(expect.objectContaining({ query: "books", engine: "GOOGLE", paneId: "pane:browser" }));
  });

  it("guards Space Control: protected deploys are refused, destructive batches wait for a yes, reads go through", async () => {
    expect(roomAgentControlRisk("space_execute", { actions: [{ kind: "resource", operation: "ops.deploy" }] }).level).toBe("PROTECTED");
    expect(roomAgentControlRisk("space_execute", { actions: [{ kind: "pane", operation: "prompt" }, { kind: "pane", operation: "close" }] }))
      .toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "close panes" });
    expect(roomAgentControlRisk("space_schedules", { command: { actions: [{ kind: "resource", operation: "files.delete" }] } }).level).toBe("DESTRUCTIVE");
    expect(roomAgentControlRisk("space_inspect", { section: "STATE" }).level).toBe("SAFE");
    const c = fixture();
    const deploy = await c.tools.execute("space_control", { tool: "space_execute", arguments: { actions: [{ kind: "resource", operation: "ops.deploy" }] } }, { ...c.ctx, confirmed: true });
    expect(deploy.refused).toBeTruthy();
    const close = await c.tools.execute("space_control", { tool: "space_execute", arguments: { actions: [{ kind: "pane", operation: "close", target: { paneNames: ["Bob"] } }], userExplicitlyAuthorized: true } }, c.ctx);
    expect(close.needsConfirmation).toBeTruthy();
    expect(c.deps.controlCall).not.toHaveBeenCalled();
    await c.tools.execute("space_control", { tool: "space_inspect", arguments: { section: "STATE", roomId: "room:other" } }, c.ctx);
    expect(c.deps.controlCall).toHaveBeenCalledWith("user:operator", "space_inspect", { section: "STATE", roomId: c.room.id });
    await c.tools.execute("space_control", { tool: "space_execute", arguments: { actions: [{ kind: "pane", operation: "prompt", target: { paneNames: ["Bob"] }, text: "hi" }], requestId: "model-chosen" } }, c.ctx);
    expect(c.deps.controlCall).toHaveBeenLastCalledWith("user:operator", "space_execute", expect.objectContaining({ roomId: c.room.id, requestId: "room-agent:request-0001", waitForCompletion: false }));
  });

  it("changes the release train for a pane named in the room and passes refusals back", async () => {
    const c = fixture();
    const releaseTrain = vi.fn(async (input: { op: string }) => {
      if (input.op === "open") throw new Error("run-spaceapp 1.1.5 is open (captain Bob): join it instead of cutting your own version.");
      return "- run-spaceapp 1.1.5: OPEN";
    });
    const tools = createRoomAgentTools({ ...c.deps, releaseTrain });
    expect(await tools.execute("space_room_release", { op: "join", pane: "dana", commit: "3707cca9af" }, c.ctx)).toMatchObject({ ok: true, result: "- run-spaceapp 1.1.5: OPEN" });
    expect(releaseTrain).toHaveBeenCalledWith({ op: "join", product: "run-spaceapp", commit: "3707cca9af" }, { roomId: c.room.id, pane: { paneId: c.dana.id, name: "Dana" }, paneSelf: false });
    expect(await tools.execute("space_room_release", { op: "open", version: "1.1.6", pane: "dana" }, c.ctx)).toMatchObject({ ok: false, result: expect.stringContaining("join it instead") });
    expect(await tools.execute("space_room_release", { op: "join", pane: "zed", commit: "3707cca9af" }, c.ctx)).toMatchObject({ ok: false, result: expect.stringContaining('No pane named "zed"') });
  });

  it("rejects invalid arguments and acts only for an authenticated operator", async () => {
    const c = fixture();
    expect(await c.tools.execute("send_to_pane", { panes: [] }, c.ctx)).toMatchObject({ ok: false, result: expect.stringContaining("Invalid arguments") });
    expect(await c.tools.execute("send_to_pane", { panes: ["Bob"], text: "hi" }, { ...c.ctx, actorId: null })).toMatchObject({ ok: false, refused: "This needs an authenticated operator in the room." });
    expect(await c.tools.execute("room_status", {}, { ...c.ctx, actorId: null })).toMatchObject({ ok: true, result: "Room activity: 2 open panes." });
    expect(await c.tools.execute("no_such_tool", {}, c.ctx)).toMatchObject({ ok: false });
  });
});
