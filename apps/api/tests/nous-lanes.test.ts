// Nous Lanes (plan clipboard:CHtRG1NBudx_ Phase 1.2-1.4): the registry, the lane's own slot, silence when off, no turn at CRITICAL/OVERLOADED.
import { describe, expect, it, vi } from "vitest";
import { mergeNousSettings, nousSettingsSchema, nousSettingsWithProvider, type NousSpendMode } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { laneFor, laneHeld, laneModel, NOUS_LANES, type NousLaneId } from "../src/nous/lanes.js";
import { createNousService, type NousRunner } from "../src/nous/service.js";

const owner = "user:operator";
const FINISHED = "Finished pane Andy (pane:a1) · DONE: tests green";

function fixture(options: { on?: NousLaneId[]; mode?: NousSpendMode; load?: string | null; lanes?: boolean; selectModel?: Parameters<typeof createNousService>[0]["selectModel"] } = {}) {
  const repository = new InMemoryNousRepository();
  const state = { on: new Set<NousLaneId>(options.on ?? []), mode: options.mode ?? "NORMAL" as NousSpendMode, load: options.load ?? "CALM" };
  const requests: Array<Parameters<NousRunner>[0]> = [];
  const gates: Array<Promise<void>> = [];
  const late: { service?: ReturnType<typeof createNousService> } = {};
  const service = late.service = createNousService({
    repository,
    runner: async (input) => { requests.push(input); await gates.shift(); return { text: input.reason === "LANE" ? "Closed Andy. NOTHING_NEW" : "Inbox done.", isError: false }; },
    // space_lane_report goes to the service as in wiring (tools.ts → deps.laneReport); every other tool just succeeds.
    tools: { execute: vi.fn(async (name: string, args: Record<string, unknown>, ctx: { owner: string; turnId: string }) => name !== "space_lane_report" ? { ok: true, display: "did", result: "ok" }
      : await late.service!.laneReport(ctx.owner, ctx.turnId, args as never) ? { ok: true, display: "Reported to Nous", result: "ok" } : { ok: false, display: "Only a lane's turn reports", result: "no" }) as never },
    world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null },
      sections: [{ name: "Rooms and panes", rank: null, text: "## Rooms and panes\nAndy works" }, { name: "Release trains", rank: 3, readWith: "space_world {\"section\": \"Release trains\"}", text: "## Release trains\ntrain-42 waits" }] }),
    settings: async () => nousSettingsSchema.parse({ enabled: true }),
    saveSettings: async (_owner, value) => value,
    tokenMode: async () => state.mode,
    notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never,
    executeAction: vi.fn(async () => "done"),
    autonomous: false,
    limits: { inboxDebounceMs: 10 },
    ...(options.selectModel ? { selectModel: options.selectModel } : {}),
    ...(options.lanes === false ? {} : { lanes: { on: async () => state.on, load: async () => state.load } })
  });
  return { service, repository, requests, state, gates };
}

describe("Nous lanes: the registry", () => {
  it("routes a pane line to the Pane Steward and a copilot card to the Copilot Desk, only while that lane is on; the rest stays with Nous", () => {
    const both = new Set<NousLaneId>(["pane-steward", "copilot-desk"]);
    expect(laneFor({ key: "finished:pane:a1", line: FINISHED }, both)).toBe("pane-steward");
    expect(laneFor({ key: "notification:mail-1", line: "MAIL_COPILOT NEEDS_USER: approve the reply" }, both)).toBe("copilot-desk");
    expect(laneFor({ key: "operator-refusal:t1", line: "Your answer refused" }, both)).toBeNull();
    expect(laneFor({ key: "finished:pane:a1", line: FINISHED }, new Set())).toBeNull();
    expect(laneFor({ key: "notification:mail-1", line: "MAIL_COPILOT NEEDS_USER" }, new Set(["pane-steward"]))).toBeNull();
    for (const lane of NOUS_LANES) expect(lane).toMatchObject({ reason: `LANE:${lane.id}`, model: { model: "claude-sonnet-5-5" } });
  });
  it("holds a lane while it is off, Nous is off or paused, a hold runs, spend is CRITICAL or the server OVERLOADED; nothing else", () => {
    const free = { enabled: true, nousOn: true, paused: false, hold: null, tokenMode: "LOW", load: "BUSY" };
    expect(laneHeld(free)).toBeNull();
    expect(laneHeld({ ...free, enabled: false })).toBe("the lane is off");
    expect(laneHeld({ ...free, tokenMode: "CRITICAL" })).toMatch(/CRITICAL/);
    expect(laneHeld({ ...free, load: "OVERLOADED" })).toMatch(/OVERLOADED/);
    expect(laneHeld({ ...free, hold: "gateway hold" })).toBe("gateway hold");
  });
});

describe("Nous lanes: the slot", () => {
  it("is silent while off: every line goes to Nous's inbox as before (no lanes wired, or the lane not on)", async () => {
    for (const f of [fixture({ lanes: false }), fixture()]) {
      await f.service.notice(owner, "finished:pane:a1", FINISHED, undefined, { soonMs: 0 });
      await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["INBOX"]));
      await f.service.idle(owner);
    }
  });

  it("runs a lane's turn in its own slot beside Nous's background turn, with its lines and orders, and never posts its answer", async () => {
    const f = fixture({ on: ["pane-steward"] });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    f.gates.push(gate, gate);
    await f.service.notice(owner, "request-waits:r1", "A request waits 3 min", undefined, { soonMs: 0 });
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["INBOX"]));
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["INBOX", "LANE"]));
    const lane = f.requests[1]!;
    expect(lane.prompt).toContain(`# Your lane's lines\n- ${FINISHED}`);
    expect(lane.prompt).toContain("You are Nous's Pane Steward");
    expect(f.requests[0]!.prompt).not.toContain(FINISHED);
    // 1.5: its own sections only, Nous's others named; 1.6: its own tools only.
    expect(lane.prompt).toContain("Andy works");
    expect(lane.prompt).not.toContain("train-42");
    expect(lane.prompt).toMatch(/- Release trains: space_world/);
    expect(f.requests[0]!.prompt).toContain("train-42");
    expect(f.service.turnLaneTools(owner, lane.turnId)).toContain("space_close_pane");
    expect(f.service.turnLaneTools(owner, f.requests[0]!.turnId)).toBeNull();
    expect(await f.service.callTool(owner, lane.turnId, "space_ask_operator", {}, "c1")).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("raise it to Nous") });
    expect(await f.service.callTool(owner, lane.turnId, "space_close_pane", { pane: "pane:a1" }, "c2")).toMatchObject({ ok: true });
    release();
    await f.service.idle(owner);
    await vi.waitFor(async () => expect((await f.repository.listTurnFacts(owner, "2000-01-01T00:00:00.000Z")).map((row) => row.reason).sort()).toEqual(["INBOX", "LANE"]));
    expect((await f.repository.listMessages(owner, 30)).filter((entry) => entry.kind === "ANSWER").map((entry) => entry.content)).toEqual(["Inbox done."]);
  });

  it("takes no turn at CRITICAL spend or an OVERLOADED server; its line waits and runs on the tick after; a lane turned off hands its lines to Nous", async () => {
    const f = fixture({ on: ["pane-steward"], mode: "CRITICAL" });
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    f.state.mode = "NORMAL"; f.state.load = "OVERLOADED";
    await f.service.lanesTick(owner);
    expect(f.requests).toEqual([]);
    f.state.load = "CALM";
    await f.service.lanesTick(owner);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    await f.service.idle(owner);

    const g = fixture({ on: ["pane-steward"], load: "OVERLOADED" });
    await g.service.notice(owner, "finished:pane:a1", FINISHED);
    g.state.on.clear();
    await g.service.lanesTick(owner);
    await vi.waitFor(() => expect(g.requests.map((request) => request.reason)).toEqual(["INBOX"]), { timeout: 3_000 });
    expect(g.requests[0]!.prompt).toContain("Finished pane Andy");
    await g.service.idle(owner);
  });

  it("1.7-1.9: a lane reports with space_lane_report (one line to Nous only for needsNous or needsOperator, its done list in Nous's world), its facts row names the lane, and a turn beside it leaves the pane it acted on", async () => {
    const f = fixture({ on: ["pane-steward"] });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    f.gates.push(gate, gate);
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    const lane = f.requests[0]!;
    expect(await f.service.callTool(owner, lane.turnId, "space_close_pane", { pane: "pane:a1" }, "c1")).toMatchObject({ ok: true });
    expect(await f.service.callTool(owner, lane.turnId, "space_lane_report", { done: ["saved and closed Andy"], needsNous: ["Bea asks for a new plan step"], needsOperator: [] }, "c2"))
      .toMatchObject({ ok: true });
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE", "INBOX"]), { timeout: 3_000 });
    const nous = f.requests[1]!;
    expect(nous.prompt).toContain("Your Pane Steward lane raises: for you: Bea asks for a new plan step");
    expect(nous.prompt).toMatch(/# Your lanes[^\n]*\n- Pane Steward \d\d:\d\dZ: saved and closed Andy/);
    // 1.8: the pane the lane acted on is the lane's while it runs.
    expect(await f.service.callTool(owner, nous.turnId, "space_close_pane", { pane: "pane:a1" }, "c3")).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("your lane turn") });
    expect(await f.service.callTool(owner, nous.turnId, "space_lane_report", { done: ["x"], needsNous: [], needsOperator: [] }, "c4")).toMatchObject({ ok: false });
    release();
    await f.service.idle(owner);
    await vi.waitFor(async () => expect((await f.repository.listTurnFacts(owner, "2000-01-01T00:00:00.000Z")).find((row) => row.reason === "LANE")).toMatchObject({ laneId: "pane-steward" }));
  });
});

describe("Nous lanes: settings and the Lanes tab (step 8)", () => {
  it("stores nous.lanes.<id>.enabled off by default, field by field, and a lane's own model in nous.models.<id>, dropped when it leaves the provider", () => {
    const saved = nousSettingsSchema.parse({});
    expect(saved.lanes).toBeUndefined();
    const on = mergeNousSettings(mergeNousSettings(saved, { lanes: { "copilot-desk": { enabled: true } } }), { lanes: { "pane-steward": { enabled: true } } });
    expect(on.lanes).toEqual({ "pane-steward": { enabled: true }, "copilot-desk": { enabled: true } });
    expect(mergeNousSettings(on, { lanes: { "copilot-desk": { enabled: false } } }).lanes).toEqual({ "pane-steward": { enabled: true }, "copilot-desk": { enabled: false } });
    expect(laneModel(on, "pane-steward", "claude")).toEqual({ model: "claude-sonnet-5-5", effort: "high" });
    expect(laneModel(on, "copilot-desk", "claude")).toEqual({ model: "claude-sonnet-5-5", effort: "medium" });
    expect(laneModel(on, "pane-steward", "space")).toEqual({ model: "claude:claude-sonnet-5-5", effort: "high" });
    expect(laneModel(on, "pane-steward", "codex")).toBeNull();
    const own = mergeNousSettings({ ...on, provider: "claude" }, { models: { "pane-steward": { model: "claude-opus-5-5", effort: "low" } } });
    expect(laneModel(own, "pane-steward", "claude")).toEqual({ model: "claude-opus-5-5", effort: "low" });
    expect(nousSettingsWithProvider({ ...own, provider: "codex" }).models["pane-steward"]).toBeUndefined();
  });

  it("shows each lane's state, why it waits and the lines it holds, and picks the lane's model for its turn", async () => {
    const selectModel = vi.fn(async () => ({ model: "claude-sonnet-5-5", effort: "high" as const, fallbackModel: null }));
    const f = fixture({ on: ["pane-steward"], load: "OVERLOADED", selectModel });
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    const view = await f.service.lanesView(owner);
    expect(view.map(({ id, enabled, held, running, last, holding }) => ({ id, enabled, held, running, last, holding }))).toEqual([
      { id: "pane-steward", enabled: true, held: "the server is OVERLOADED", running: null, last: null, holding: [FINISHED] },
      { id: "copilot-desk", enabled: false, held: null, running: null, last: null, holding: [] }]);
    f.state.load = "CALM";
    await f.service.lanesTick(owner);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    await f.service.idle(owner);
    expect(selectModel).toHaveBeenCalledWith(owner, "LANE", expect.anything(), "pane-steward");
    expect((await f.service.lanesView(owner))[0]!.holding).toEqual([]);
  });
});
