// Nous Lanes (plan clipboard:CHtRG1NBudx_ Phase 1.2-1.4): the registry, the lane's own slot, silence when off, no turn at CRITICAL/OVERLOADED.
import { describe, expect, it, vi } from "vitest";
import { mergeNousSettings, nousSettingsSchema, nousSettingsWithProvider, type NousSpendMode } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import type { NousTurnFacts, Pane, Room } from "@space/contracts";
import { laneFor, laneHeld, laneModel, laneOperatorPaneHold, laneRefusal, nousLane, NOUS_LANES, stewardStanding, type NousLaneId } from "../src/nous/lanes.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { copilotWindowed, createCopilotWindows } from "../src/nous/copilot-window.js";
import { lightPersona, NOUS_LIGHT_PROMPT_CHARS, PANES_SHORT, STANDING_PANES_RULE } from "../src/nous/lanes-light.js";
import type { NousTurnItem } from "../src/nous/turn-items.js";
import { createNousService, type NousRunner } from "../src/nous/service.js";
import { SpaceRouteError } from "../src/nous/space-provider.js";
import { laneStats } from "../src/nous/lane-stats.js";
import { readLaneLog } from "../src/nous/lane-log.js";
import { finishedLineHeld } from "../src/nous/lane-pane-hold.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const owner = "user:operator";
const FINISHED = "Finished pane Andy (pane:a1) · DONE: tests green";

function fixture(options: { on?: NousLaneId[]; mode?: NousSpendMode; load?: string | null; lanes?: boolean; selectModel?: Parameters<typeof createNousService>[0]["selectModel"]; checks?: Map<string, { checkedAt: string; nextCheckAt: string | null }>; runner?: NousRunner; now?: () => number } = {}) {
  const repository = new InMemoryNousRepository();
  const state = { on: new Set<NousLaneId>(options.on ?? []), mode: options.mode ?? "NORMAL" as NousSpendMode, load: options.load ?? "CALM" };
  const requests: Array<Parameters<NousRunner>[0]> = [];
  const gates: Array<Promise<void>> = [];
  const late: { service?: ReturnType<typeof createNousService> } = {};
  const service = late.service = createNousService({
    repository,
    runner: async (input, signal) => { requests.push(input); await gates.shift(); if (options.runner) return options.runner(input, signal); return { text: input.reason === "LANE" ? "Closed Andy. NOTHING_NEW" : "Inbox done.", isError: false }; },
    // space_lane_report goes to the service as in wiring (tools.ts → deps.laneReport); every other tool just succeeds.
    tools: { execute: vi.fn(async (name: string, args: Record<string, unknown>, ctx: { owner: string; turnId: string }) => name !== "space_lane_report" ? { ok: true, display: "did", result: "ok" }
      : await late.service!.laneReport(ctx.owner, ctx.turnId, args as never) ? { ok: true, display: "Reported to Nous", result: "ok" } : { ok: false, display: "Only a lane's turn reports", result: "no" }) as never },
    world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null },
      sections: [{ name: "Rooms and panes", rank: null, text: "## Rooms and panes\nAndy works" }, { name: PANES_SHORT, rank: null, text: "## Rooms and panes\n- Andy · CLI" }, { name: "Panes not checked", rank: 5, text: "## Panes not checked\n- Cody since 40 min" }, { name: "Release trains", rank: 3, readWith: "space_world {\"section\": \"Release trains\"}", text: "## Release trains\ntrain-42 waits" }] }),
    settings: async () => nousSettingsSchema.parse({ enabled: true }),
    saveSettings: async (_owner, value) => value,
    tokenMode: async () => state.mode,
    notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never,
    executeAction: vi.fn(async () => "done"),
    autonomous: false,
    limits: { inboxDebounceMs: 10 },
    ...(options.selectModel ? { selectModel: options.selectModel } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.lanes === false ? {} : { lanes: { on: async () => state.on, load: async () => state.load, checked: async (_owner: string, paneId: string) => options.checks?.get(paneId) ?? null } })
  });
  return { service, repository, requests, state, gates };
}

describe("Nous lanes: the registry", () => {
  it("routes a pane line to the Pane Steward and a copilot card to the Copilot Desk, only while that lane is on; the rest stays with Nous", () => {
    const both = new Set<NousLaneId>(["pane-steward", "copilot-desk"]);
    expect(laneFor({ key: "notification:monitoring:nous:tool:space_execute", line: "MONITORING_COPILOT MONITORING_NOUS: Nous's space_execute failed 1 time" }, both)).toBeNull();
    expect(laneFor({ key: "finished:pane:a1", line: FINISHED }, both)).toBe("pane-steward");
    expect(laneFor({ key: "notification:mail-1", line: "MAIL_COPILOT NEEDS_USER: approve the reply" }, both)).toBe("copilot-desk");
    expect(laneFor({ key: "operator-refusal:t1", line: "Your answer refused" }, both)).toBeNull();
    // Live 19/12: a line that only mentions a copilot is the Steward's (utilization push, a pane's report), and an AGENT card stays Nous's.
    expect(laneFor({ key: "utilization-low", line: "Utilization stayed under the 70% target (mail through the Mail Copilot review)" }, both)).toBe("pane-steward");
    expect(laneFor({ key: "report:pane:p1", line: "Room \"Alex\" pane Dana reported done: Security Copilot discovery finished" }, both)).toBe("pane-steward");
    expect(laneFor({ key: "notification:agent:needs-you:pane:p2", line: "AGENT NEEDS_YOU: the Copilots' shared header" }, both)).toBeNull();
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
    expect(lane.prompt).toMatch(/# Nous's world, not yours[^\n]*needsNous\)\n- Release trains/);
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

  it("a lane whose explicit model has no quota waits for its reset, even after another model's answer ends the shared hold", async () => {
    // Stable 19/12 16:28-16:54Z: 9 LANE turns FAILED on spent Sonnet 5.5 (back 17:30) because each operator turn answering on Azure/Bedrock ended the hold.
    let clock = Date.parse("2026-12-19T16:28:00.000Z");
    const resetAt = "2026-12-19T17:30:00.000Z";
    const f = fixture({ on: ["pane-steward"], now: () => clock, runner: async (input) => {
      if (input.reason !== "LANE") return { text: "Here.", isError: false };
      throw new SpaceRouteError("Space provider, explicit model — quota exhausted or unavailable: Claude Sonnet 5.5 · Claude: No active Claude subscription account.",
        [{ route: "CLAUDE", name: "Claude", model: "claude-sonnet-5-5", kind: "quota", reason: "No active Claude subscription account.", resetAt }], true);
    } });
    const lanes = () => f.requests.filter((request) => request.reason === "LANE").length;
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(lanes()).toBe(1));
    await f.service.idle(owner);
    await f.service.send(owner, "Are you there?");
    await vi.waitFor(() => expect(f.requests.some((request) => request.reason === "OPERATOR")).toBe(true));
    await f.service.idle(owner);
    await f.service.notice(owner, "finished:pane:a2", "Finished pane Bob (pane:a2) · DONE");
    await f.service.lanesTick(owner);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lanes()).toBe(1);
    clock = Date.parse(resetAt) + 1_000;
    await f.service.lanesTick(owner);
    await vi.waitFor(() => expect(lanes()).toBe(2));
    await f.service.idle(owner);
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
  it("stores nous.lanes.<id>.enabled (on unless turned off), field by field, and a lane's own model in nous.models.<id>, dropped when it leaves the provider", () => {
    const saved = nousSettingsSchema.parse({});
    expect(saved.lanes).toBeUndefined();
    expect(nousSettingsSchema.parse({ lanes: { "pane-steward": {} } }).lanes).toEqual({ "pane-steward": { enabled: true } }); // operator 19/12: on unless turned off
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
      { id: "copilot-desk", enabled: false, held: null, running: null, last: null, holding: [] },
      { id: "custom", enabled: false, held: null, running: null, last: null, holding: [] }]);
    f.state.load = "CALM";
    await f.service.lanesTick(owner);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    await f.service.idle(owner);
    expect(selectModel).toHaveBeenCalledWith(owner, "LANE", expect.anything(), "pane-steward");
    expect((await f.service.lanesView(owner))[0]!.holding).toEqual([]);
  });
});

// Phase 2.1-2.3 (step 9): what the Pane Steward takes, what it may call, and what it never touches. The lane stays off by default.
const STANDING_HEAD = "# Standing orders (from Space, not the operator; they repeat every tick until each line is handled)";
const paneRequest = "- [nous_msg:r1] «fix the build» · open 2 h · Bob idle since 09:00 · newest report tests green";
const loneRequest = "- [nous_msg:r2] «book a table» · open 3 h · no pane · no report";
const loneWorking = "- [nous_msg:r3] «call the bank» · open 1 h · no pane · no report · waits on the operator's answer: no act until it is answered";
const STANDING = [STANDING_HEAD,
  "## Your cards on finished panes (a card the operator no longer needs keeps their room \"Needs attention\")\n- Andy: card nc:1",
  "## Stuck panes (screen unchanged)\n- Cody (pane:c1) · spinner 40 min",
  "## Stalled plans (operator rule: every open plan moves to 100%)\n- [clipboard:p1] \"Ship\" 40% · next: step 3",
  ["## Open requests (requests sweep)", "Each one now, one at a time.", paneRequest, loneRequest, loneWorking].join("\n"),
  "## Scheduled agent tasks with no pane (each run only reminds)\n- [task:t1] \"Daily\" · next run none"].join("\n\n");
const ITEMS: NousTurnItem[] = [
  { key: "stuck:pane:c1", kind: "STUCK", pane: "pane:c1", line: "Cody (pane:c1) · spinner 40 min" },
  { key: "plan:clipboard:p1", kind: "PLAN", plan: "clipboard:p1", line: "Stalled plan" },
  { key: "request:r1", kind: "REQUEST", pane: "pane:b1", line: paneRequest },
  { key: "request:r2", kind: "REQUEST", line: loneRequest }];

describe("Nous lanes: the Pane Steward (Phase 2.1-2.3)", () => {
  it("2.1 takes done notices, Space's closes, quota stops, the pane round and double work; a request's wait stays with Nous", () => {
    const on = new Set<NousLaneId>(["pane-steward"]);
    for (const key of ["report:pane:a1", "report:pane:a1:waiting", "space-closed:pane:a1", "gateway-stop:pane:a1:2026", "pane-round", "monitor:event-1", "quota-handover:pane:a1", "utilization-low", "free:pane:a1"])
      expect(laneFor({ key, line: "Room \"Alpha\" pane Andy reported done" }, on)).toBe("pane-steward");
    expect(laneFor({ key: "request-waits:r1", line: "A request waits 3 min" }, on)).toBeNull();
  });

  it("2.1 splits a Standing orders turn: the panes, plans and requests with a pane are the lane's; cards, paneless tasks and paneless requests stay Nous's", () => {
    const { lane, nous } = stewardStanding(STANDING, ITEMS);
    expect(lane!.text.startsWith(STANDING_HEAD)).toBe(true);
    expect(lane!.text).toContain("## Stuck panes");
    expect(lane!.text).toContain("## Stalled plans");
    expect(lane!.text).toContain(`Each one now, one at a time.\n${paneRequest}`);
    expect(lane!.text).not.toMatch(/book a table|call the bank|Your cards|Scheduled agent tasks/);
    expect(lane!.items.map((item) => item.key)).toEqual(["stuck:pane:c1", "plan:clipboard:p1", "request:r1"]);
    expect(nous!.text).toBe([STANDING_HEAD, STANDING.split("\n\n")[1], ["## Open requests (requests sweep)", "Each one now, one at a time.", loneRequest, loneWorking].join("\n"), STANDING.split("\n\n")[5]].join("\n\n"));
    expect(nous!.items.map((item) => item.key)).toEqual(["request:r2"]);
    expect(stewardStanding(`${STANDING_HEAD}\n\n## Stuck panes\n- Cody`, []).nous).toBeNull();
  });

  it("2.1 routes the Standing orders turn to the lane only while it is on; the pendings list stays Nous's", async () => {
    const f = fixture({ on: ["pane-steward"] });
    expect(await f.service.standing(owner, "STANDING", STANDING, { items: ITEMS })).toBe("STARTED");
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason).sort()).toEqual(["LANE", "STANDING"]));
    const lane = f.requests.find((request) => request.reason === "LANE")!, nous = f.requests.find((request) => request.reason === "STANDING")!;
    expect(lane.prompt).toContain("## Stuck panes (screen unchanged)\n- Cody (pane:c1)");
    expect(lane.prompt).not.toContain("book a table");
    expect(nous.prompt).toContain("book a table");
    expect(nous.prompt).not.toContain("Cody (pane:c1)");
    await f.service.idle(owner);

    const pendings = fixture({ on: ["pane-steward"] });
    await pendings.service.standing(owner, "STANDING", "# Pendings list\n- [x] sign the form", { meta: { pendingsList: "2026-12-19 09:00" } });
    await vi.waitFor(() => expect(pendings.requests.map((request) => request.reason)).toEqual(["STANDING"]));
    await pendings.service.idle(owner);

    const off = fixture();
    await off.service.standing(owner, "STANDING", STANDING, { items: ITEMS });
    await vi.waitFor(() => expect(off.requests.map((request) => request.reason)).toEqual(["STANDING"]));
    expect(off.requests[0]!.prompt).toContain("Cody (pane:c1)");
    await off.service.idle(owner);
  });

  it("2.2 its helpers only read, and space_world reads only its own sections", () => {
    const steward = nousLane("pane-steward")!;
    expect(laneRefusal(steward, "space_pane_reports", {}, true)).toBeNull();
    expect(laneRefusal(steward, "space_send_to_pane", {}, true)).toMatch(/helpers' reads/);
    expect(laneRefusal(steward, "space_close_pane", {}, false)).toBeNull();
    expect(laneRefusal(steward, "space_plan_update", {}, false)).toMatch(/raise it to Nous/);
    expect(laneRefusal(steward, "space_world", { section: "rooms and panes" }, false)).toBeNull();
    for (const args of [{}, { section: "Release trains" }, { section: "panes" }]) expect(laneRefusal(steward, "space_world", args, false)).toMatch(/only its own world sections/);
  });

  const alpha = { id: "room:alpha", name: "Alpha", kind: "WORKSPACE", ownerUserId: owner } as Room;
  const fresh = { id: "pane:op1", roomId: alpha.id, title: "Olga", paneName: "Olga", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, createdAt: new Date().toISOString() } as unknown as Pane;
  const laneCtx = { owner, turnId: "nous_turn:l1", callId: "call:1", traceId: "trace:1", turn: { reason: "LANE", operatorMessage: null } } as never;

  it("2.3 never sends to, answers or closes a pane the operator opened, even with an operator message named", async () => {
    expect(laneOperatorPaneHold("STANDING", [fresh])).toBeNull();
    const roomTool = vi.fn(async () => ({ ok: true, display: "ran", result: "ran" }));
    const tools = createNousTools({ rooms: async () => [alpha], listPanes: async () => [fresh], roomTool, inspectPane: async () => ({ text: "", state: "IDLE", sessionId: null, tasks: [] }) } as unknown as NousToolDeps);
    for (const [tool, args] of [["space_send_to_pane", { room: "Alpha", panes: ["Olga"], text: "save to memory" }], ["space_answer_pane", { room: "Alpha", pane: "Olga", answer: "yes" }],
      ["space_close_pane", { room: "Alpha", panes: ["Olga"], force: true, operatorMessageId: "nous_msg:close-olga" }]] as const)
      expect(await tools.execute(tool, args, laneCtx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("the operator's pane. A lane never acts on it") });
    expect(roomTool).not.toHaveBeenCalled();
  });

  it("its prompt is its own file, and the shared guards judge its calls as they judge Nous's (Chat panes private, the save guard)", async () => {
    expect(nousLane("pane-steward")!.orders).toMatch(/^You are Nous's Pane Steward[\s\S]*"save to memory"[\s\S]*never work around it/);
    const chat = { ...fresh, id: "pane:chat", title: "Andy", paneName: "Andy", mode: "CHAT", createdAt: "2026-01-01T00:00:00.000Z" } as unknown as Pane;
    const roomTool = vi.fn(async () => ({ ok: true, display: "ran", result: "ran" }));
    const tools = createNousTools({ rooms: async () => [alpha], listPanes: async () => [chat], roomTool } as unknown as NousToolDeps);
    expect(await tools.execute("space_send_to_pane", { room: "Alpha", panes: ["Andy"], text: "hello there" }, laneCtx)).toMatchObject({ ok: false, result: expect.stringContaining("private from Nous") });
    expect(roomTool).not.toHaveBeenCalled();
    // The save guard (nous-save-request-plan-open.test.ts): a pane whose plan still has open steps is not asked to save, from a lane either.
    const hugo = { ...fresh, id: "pane:hugo0001", title: "Hugo", paneName: "Hugo", terminalRuntimeId: "cli:codex", createdAt: "2026-12-15T00:00:00.000Z" } as unknown as Pane;
    const saving = createNousTools({ rooms: async () => [alpha], listPanes: async () => [hugo], roomTool, inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }),
      notifications: { list: async () => [], resolve: async () => true },
      closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}), roomCloseouts: async () => [{ pane: hugo, state: "done", since: "2026-12-15T01:00:00.000Z", idleMinutes: 60, save: "save not asked", closable: false, skip: "plan-open" }] } } as unknown as NousToolDeps);
    expect(await saving.execute("space_send_to_pane", { room: "Alpha", panes: ["Hugo"], text: "save to memory" }, laneCtx)).toMatchObject({ refused: true, result: expect.stringContaining("Hugo is kept open (plan-open") });
    expect(roomTool).not.toHaveBeenCalled();
  });
});

describe("Nous lanes: a finished pane's line waits for the Steward's check (plan step 20)", () => {
  it("holds the resent Finished line while the check holds, and lets it in once the pane ends a turn after it", async () => {
    const at = Date.now();
    const checks = new Map([["pane:a1", { checkedAt: new Date(at - 60_000).toISOString(), nextCheckAt: new Date(at + 3_600_000).toISOString() }]]);
    const f = fixture({ on: ["pane-steward"], checks });
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(f.requests).toEqual([]);
    await f.service.notice(owner, "monitor:pane:a1:FINISHED", "Andy finished a turn");
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    await f.service.idle(owner);
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE", "LANE"]));
    await f.service.idle(owner);
  });

  it("lets the line in with no check, no next check, or a next check already past", () => {
    const now = Date.parse("2026-12-19T10:00:00Z");
    expect(finishedLineHeld(null, undefined, now)).toBeNull();
    expect(finishedLineHeld({ checkedAt: "2026-12-19T09:00:00Z", nextCheckAt: null }, undefined, now)).toBeNull();
    expect(finishedLineHeld({ checkedAt: "2026-12-19T09:00:00Z", nextCheckAt: "2026-12-19T09:30:00Z" }, undefined, now)).toBeNull();
    expect(finishedLineHeld({ checkedAt: "2026-12-19T09:00:00Z", nextCheckAt: "2026-12-19T11:00:00Z" }, undefined, now)).toContain("next check 2026-12-19T11:00:00Z");
    expect(finishedLineHeld({ checkedAt: "2026-12-19T09:00:00Z", nextCheckAt: "2026-12-19T11:00:00Z" }, Date.parse("2026-12-19T09:10:00Z"), now)).toBeNull();
  });
});

describe("Nous lanes: the Custom lane (plan step 24)", () => {
  it("takes only space_lane_assign's lines, with Nous's helper tools and all of Nous's world", () => {
    const lane = nousLane("custom")!;
    expect(laneFor({ key: "lane-assign:abc", line: "Read the queue" }, new Set(["pane-steward", "copilot-desk", "custom"]))).toBe("custom");
    expect(laneFor({ key: "finished:pane:a1", line: FINISHED }, new Set(["custom"]))).toBeNull();
    for (const name of ["space_mail_search", "space_send_to_pane", "space_lane_report"]) expect(laneRefusal(lane, name, {}, false)).toBeNull();
    for (const name of ["space_ask_operator", "space_vault_fill", "space_memory_save", "space_open_panes", "space_close_pane", "space_subagents", "space_lane_assign"]) expect(laneRefusal(lane, name, {}, false)).toMatch(/raise it to Nous/);
    expect(laneRefusal(lane, "space_world", { section: "Release trains" }, false)).toBeNull();
    expect(laneRefusal(lane, "space_world", {}, true)).toMatch(/helpers' reads/);
  });

  it("runs Nous's task in its own turn with the whole world, and refuses it while the lane is off", async () => {
    const off = fixture({ on: ["pane-steward"] });
    expect(await off.service.laneAssign(owner, "Read the queue")).toBeNull();
    const f = fixture({ on: ["custom"] });
    let release!: () => void;
    f.gates.push(new Promise<void>((resolve) => { release = resolve; }));
    expect(await f.service.laneAssign(owner, "Read the merge queue and report what failed")).toMatch(/^lane-assign:/);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    const turn = f.requests[0]!;
    expect(turn.prompt).toContain("You are Nous's Custom lane");
    expect(turn.prompt).toContain("Read the merge queue and report what failed");
    expect(turn.prompt).toContain("train-42");
    expect(f.service.turnLaneTools(owner, turn.turnId)!.includes("space_lane_assign")).toBe(false);
    release();
    await f.service.idle(owner);
  });
});

describe("Nous lanes: the Copilot Desk (Phase 3.1-3.2)", () => {
  const desk = new Set<NousLaneId>(["pane-steward", "copilot-desk"]);
  it("3.1 takes copilot cards, rounds, copilot panes' notices and the held questions' wake lines; pane lines stay the Steward's, the rest Nous's", () => {
    for (const [key, line] of [["copilot-round:mail", "Copilot round: Mail Copilot has 3 items"], ["mail-send-blocked:d1", "A reply waits"], ["briefs-waiting:room:m", "2 briefs nobody took"],
      ["monitor:pane:bob", "MAIL_COPILOT run waits on a login"], ["question:jobq:1", "Woken again: your INBOX turn showed this copilot question held for you"]] as const)
      expect(laneFor({ key, line }, desk)).toBe("copilot-desk");
    expect(laneFor({ key: "monitor:pane:a1", line: "OVERLAP: Andy and Cody edit lanes.ts" }, desk)).toBe("pane-steward");
    expect(laneFor({ key: "marketing-stale:c1", line: "Marketing Copilot campaign waits for an EXTERNAL decision" }, desk)).toBeNull();
    expect(laneFor({ key: "copilot-round:mail", line: "Copilot round" }, new Set(["pane-steward"]))).toBeNull();
    // Step log 19/12: a review is Nous's decision; the Desk only raised it and the item was lost, so a line carrying one stays with Nous.
    expect(laneFor({ key: "copilot-round:MARKETING", line: "Copilot round" }, desk, [{ kind: "REVIEW" }])).toBeNull();
    expect(laneFor({ key: "copilot-round:MAIL", line: "Copilot round" }, desk, [{ kind: "QUESTION" }])).toBe("copilot-desk");
  });

  it("3.2 reads copilot state, memory and mail, answers and briefs copilots; only pauses or resumes one, and a card only for a copilot's own item", () => {
    const lane = nousLane("copilot-desk")!;
    for (const name of ["space_copilot_answer", "space_memory_recall", "space_mail_search", "space_mail_read", "space_read_pane"]) expect(laneRefusal(lane, name, {}, false)).toBeNull();
    for (const name of ["space_memory_save", "space_mail_review_request", "space_send_to_pane", "space_close_pane", "space_decide"]) expect(laneRefusal(lane, name, {}, false)).toMatch(/raise it to Nous/);
    for (const action of ["pause", "resume"]) expect(laneRefusal(lane, "space_copilot_control", { copilot: "MAIL", action }, false)).toBeNull();
    expect(laneRefusal(lane, "space_copilot_control", { copilot: "MAIL", action: "start_agent" }, false)).toMatch(/only pauses or resumes/);
    expect(laneRefusal(lane, "space_notify_operator", { title: "Mail Copilot needs you", items: [{ text: "Approve the reply", ref: "notification:n1" }] }, false)).toBeNull();
    for (const args of [{ title: "x", items: [] }, { title: "x", items: [{ text: "Approve" }] }, { title: "x", items: [{ text: "Approve", ref: "notification:n1" }], plan: "clipboard:p1" }])
      expect(laneRefusal(lane, "space_notify_operator", args, false)).toMatch(/only for a copilot's own item/);
    expect(lane.orders).toMatch(/^You are Nous's Copilot Desk[\s\S]*never work around it/);
  });
});

describe("Nous lanes: copilot cards in one summary per window (Phase 3.4)", () => {
  const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, ownerUserId: owner, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION", payload: {}, ...extra }) as never;
  it("folds a copilot's routine cards into one line per window, emptied by the turn that took it; urgent and held cards keep their own line", async () => {
    expect(copilotWindowed(card("n1"))).toBe(true);
    for (const urgent of [card("n2", { severity: "URGENT" }), card("n3", { payload: { heldForNous: { until: "2026-12-19T06:00:00.000Z" } } }), card("n4", { source: "ROOM_WATCHDOG" })]) expect(copilotWindowed(urgent)).toBe(false);
    let at = 0;
    const windows = createCopilotWindows(() => at);
    windows(card("n1"), "Pay the Hetzner invoice [n1]");
    const second = windows(card("n2"), "Sign Anna's form [n2]");
    expect(second).toMatchObject({ key: "copilot-window:MAIL_COPILOT", line: "MAIL_COPILOT: 2 cards in this window (one summary, not a line each): Pay the Hetzner invoice [n1] | Sign Anna's form [n2]" });
    expect(laneFor(second, new Set(["copilot-desk"]))).toBe("copilot-desk");
    await second.onDone();
    expect(windows(card("n5"), "Reply to Bob [n5]").line).toBe("MAIL_COPILOT: 1 card in this window (one summary, not a line each): Reply to Bob [n5]");
    at = 25 * 60 * 60_000;
    expect(windows(card("n6"), "Renew the domain [n6]").line).toMatch(/: 1 card in this window[^|]*Renew the domain \[n6\]$/);
  });
});

describe("Nous lanes: the Lanes tab's statistics (operator 19/12)", () => {
  const fact = (startedAt: string, endedAt: string, patch: Partial<NousTurnFacts> = {}) => ({ startedAt, endedAt, reason: "LANE", laneId: "pane-steward", status: "DONE", costUsd: 0.1,
    tokens: { "claude:claude-sonnet-5-5": { outputTokens: 100 } }, tools: { space_lane_report: { calls: 1, failed: 0, refused: 0 } }, ...patch }) as unknown as NousTurnFacts;
  it("counts each lane's turns per hour, the most at once, failures, cost, tokens, reports and tools since the start", () => {
    const stats = laneStats([
      fact("2026-12-18T23:00:00.000Z", "2026-12-18T23:01:00.000Z"),
      fact("2026-12-19T00:10:00.000Z", "2026-12-19T00:11:00.000Z"),
      fact("2026-12-19T00:10:30.000Z", "2026-12-19T00:12:30.000Z", { laneId: "copilot-desk", status: "FAILED", tools: { space_mail_search: { calls: 2, failed: 1, refused: 0 } } }),
      fact("2026-12-19T02:30:00.000Z", "2026-12-19T02:30:20.000Z", { tools: { space_lane_report: { calls: 1, failed: 0, refused: 0 }, space_send_to_pane: { calls: 3, failed: 2, refused: 2 } } }),
      fact("2026-12-19T01:00:00.000Z", "2026-12-19T01:05:00.000Z", { reason: "MESSAGE", laneId: null })
    ], "2026-12-19T00:00:00.000Z", "hour", Date.parse("2026-12-19T02:45:00.000Z"));
    expect(stats).toMatchObject({ buckets: 3, nousTurns: 4, peakConcurrent: 2 });
    const [steward, desk] = stats.lanes;
    expect(steward).toMatchObject({ id: "pane-steward", turns: 2, failed: 0, outputTokens: 200, avgSeconds: 40, reports: 2, series: [1, 0, 1] });
    expect(steward!.costUsd).toBeCloseTo(0.2);
    expect(desk).toMatchObject({ id: "copilot-desk", turns: 1, failed: 1, reports: 0, tools: [{ name: "space_mail_search", calls: 2, failed: 1 }], series: [1, 0, 0] });
    expect(steward!.tools.find((tool) => tool.name === "space_send_to_pane")).toEqual({ name: "space_send_to_pane", calls: 3, failed: 0, held: 2 });
  });
});

describe("Nous lanes: the full lane log (operator 19/12)", () => {
  it("keeps a lane's lines, turn steps, calls, reports and ends, newest first, filters problems and pages without splitting a time", async () => {
    const root = await mkdtemp(join(tmpdir(), "lane-log-"));
    const rows = [
      { at: "2026-12-19T06:00:00.000Z", step: "turn.start", turnId: "t-nous", reason: "MESSAGE" },
      { at: "2026-12-19T06:00:01.000Z", step: "tool", turnId: "t-nous", name: "space_world", status: "DONE" },
      { at: "2026-12-19T06:01:00.000Z", step: "lane.line", lane: "pane-steward", key: "finished:pane:a1", line: FINISHED },
      { at: "2026-12-19T06:01:00.000Z", step: "turn.start", turnId: "t1", reason: "LANE", lane: "pane-steward", lines: ["finished:pane:a1"] },
      { at: "2026-12-19T06:01:02.000Z", step: "tool", turnId: "t1", name: "space_close_pane", args: { pane: "Andy" }, status: "REFUSED", result: "Andy is kept open" },
      { at: "2026-12-19T06:01:03.000Z", step: "lane.report", lane: "pane-steward", turnId: "t1", done: ["read Andy"], needsNous: [], needsOperator: [] },
      { at: "2026-12-19T06:01:04.000Z", step: "turn.end", turnId: "t1", reason: "LANE", status: "DONE", error: null, ms: 4000, costUsd: 0.1 }
    ];
    await mkdir(join(root, encodeURIComponent(owner)), { recursive: true });
    await writeFile(join(root, encodeURIComponent(owner), "2026-12-19.jsonl"), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n{"cut`);
    const all = await readLaneLog(root, owner, { since: "2026-12-19T00:00:00.000Z", before: "2026-12-19T07:00:00.000Z" });
    expect(all.events.map((event) => [event.step, event.lane])).toEqual([["turn.end", "pane-steward"], ["lane.report", "pane-steward"], ["tool", "pane-steward"], ["turn.start", "pane-steward"], ["lane.line", "pane-steward"]]);
    expect(all.events[4]!.fields).toMatchObject({ key: "finished:pane:a1", line: FINISHED });
    expect(all.before).toBeNull();
    const problems = await readLaneLog(root, owner, { since: "2026-12-19T00:00:00.000Z", before: "2026-12-19T07:00:00.000Z", problems: true });
    expect(problems.events.map((event) => event.fields.name)).toEqual(["space_close_pane"]);
    expect((await readLaneLog(root, owner, { since: "2026-12-19T00:00:00.000Z", before: "2026-12-19T07:00:00.000Z", lane: "copilot-desk" })).events).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });
});

describe("Nous lanes: a lighter Nous while a lane is on (Phase 5.1-5.2)", () => {
  it("Nous's background turns read the panes short and without the Steward's rules; OPERATOR turns and a lane off keep everything", async () => {
    const on = fixture({ on: ["pane-steward"] });
    await on.service.notice(owner, "request-waits:r1", "A request waits 3 min", undefined, { soonMs: 0 });
    await vi.waitFor(() => expect(on.requests.map((request) => request.reason)).toEqual(["INBOX"]));
    await on.service.idle(owner);
    const inbox = on.requests[0]!;
    expect(inbox.prompt).toContain("## Rooms and panes\n- Andy · CLI");
    expect(inbox.prompt).not.toContain("Andy works");
    expect(inbox.prompt).not.toContain("Cody since 40 min");
    expect(inbox.system).not.toContain(STANDING_PANES_RULE);
    expect(inbox.system).toContain("The Pane Steward lane is on");
    for (const f of [fixture(), on]) {
      if (f !== on) { await f.service.notice(owner, "request-waits:r1", "A request waits 3 min", undefined, { soonMs: 0 }); await vi.waitFor(() => expect(f.requests).toHaveLength(1)); await f.service.idle(owner); }
      else { await f.service.send(owner, "How are the panes?"); await vi.waitFor(() => expect(f.requests).toHaveLength(2)); await f.service.idle(owner); }
      const full = f.requests.at(-1)!;
      expect(full.prompt).toContain("Andy works");
      expect(full.prompt).not.toContain("- Andy · CLI");
      expect(full.system).toContain(STANDING_PANES_RULE);
    }
  });

  it("drops only the Steward's rules, and only on a light turn with the Steward on", () => {
    const lines = ["Rule A", STANDING_PANES_RULE, "Rule B"];
    expect(lightPersona(lines, new Set(["pane-steward"]), true)).toEqual(["Rule A", expect.stringContaining("The Pane Steward lane is on"), "Rule B"]);
    expect(lightPersona(lines, new Set(["copilot-desk"]), true)).toEqual(lines);
    expect(lightPersona(lines, new Set(["pane-steward"]), false)).toEqual(lines);
    expect(NOUS_LIGHT_PROMPT_CHARS).toBeLessThan(90_000);
  });
});
