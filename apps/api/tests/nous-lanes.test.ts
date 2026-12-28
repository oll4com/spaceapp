// Nous Lanes (plan clipboard:CHtRG1NBudx_ Phase 1.2-1.4): the registry, the lane's own slot, silence when off, no turn at CRITICAL/OVERLOADED.
import { describe, expect, it, vi } from "vitest";
import { mergeNousSettings, nousSettingsSchema, nousSettingsWithProvider, type NousSpendMode } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import type { NousTurnFacts, Pane, Room } from "@space/contracts";
import { CUSTOM_LANE_RULE, laneFor, laneHeld, laneModel, laneOperatorPaneHold, operatorPaneNames, laneRefusal, nousLane, NOUS_LANES, stewardStanding, type NousLaneId } from "../src/nous/lanes.js";
import { noteOperatorPaneInput } from "../src/queue-operator-grants.js";
import { noteOperatorPromoteLine } from "../src/queue-operator-grants.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { copilotWindowed, createCopilotWindows } from "../src/nous/copilot-window.js";
import { lightPersona, NOUS_LIGHT_PROMPT_CHARS, PANES_SHORT, STANDING_PANES_RULE } from "../src/nous/lanes-light.js";
import type { NousTurnItem } from "../src/nous/turn-items.js";
import { createNousService, type NousRunner } from "../src/nous/service.js";
import { promptBudgetFor, retrievedSectionChars } from "../src/nous/retrieval.js";
import { SpaceRouteError } from "../src/nous/space-provider.js";
import { laneCatalogRetryAt } from "../src/nous/lane-quota.js";
import { laneStats } from "../src/nous/lane-stats.js";
import { readLaneLog } from "../src/nous/lane-log.js";
import { finishedLineHeld } from "../src/nous/lane-pane-hold.js";
import { noteRaised, raisedText, type LaneRaised } from "../src/nous/lane-raised.js";
import { reportAnswerTool, reportNoticeKey } from "../src/nous/pane-notices.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const owner = "user:operator";
const FINISHED = "Finished pane Andy (pane:a1) · DONE: tests green";

function fixture(options: { on?: NousLaneId[]; mode?: NousSpendMode; load?: string | null; lanes?: boolean; selectModel?: Parameters<typeof createNousService>[0]["selectModel"]; operatorPanes?: () => Promise<Array<{ id: string; name: string }>>; checks?: Map<string, { checkedAt: string; nextCheckAt: string | null }>; runner?: NousRunner; now?: () => number; limits?: Parameters<typeof createNousService>[0]["limits"] } = {}) {
  const repository = new InMemoryNousRepository();
  const state = { on: new Set<NousLaneId>(options.on ?? []), mode: options.mode ?? "NORMAL" as NousSpendMode, load: options.load ?? "CALM" };
  const requests: Array<Parameters<NousRunner>[0]> = [];
  const worldBudgets: Array<number | undefined> = [];
  const gates: Array<Promise<void>> = [];
  const late: { service?: ReturnType<typeof createNousService> } = {};
  const service = late.service = createNousService({
    repository,
    runner: async (input, signal) => { requests.push(input); await gates.shift(); if (options.runner) return options.runner(input, signal); return { text: input.reason === "LANE" ? "Closed Andy. NOTHING_NEW" : "Inbox done.", isError: false }; },
    // space_lane_report goes to the service as in wiring (tools.ts → deps.laneReport); every other tool just succeeds.
    tools: { execute: vi.fn(async (name: string, args: Record<string, unknown>, ctx: { owner: string; turnId: string }) => name !== "space_lane_report" ? { ok: true, display: "did", result: "ok" }
      : await late.service!.laneReport(ctx.owner, ctx.turnId, args as never) ? { ok: true, display: "Reported to Nous", result: "ok" } : { ok: false, display: "Only a lane's turn reports", result: "no" }) as never },
    world: async (_owner, _reason, _model, _lean, _query, budget) => (worldBudgets.push(budget), { text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null },
      sections: [{ name: "Rooms and panes", rank: null, text: "## Rooms and panes\nAndy works" }, { name: PANES_SHORT, rank: null, text: "## Rooms and panes\n- Andy · CLI" }, { name: "Panes not checked", rank: 5, text: "## Panes not checked\n- Cody since 40 min" }, { name: "Release trains", rank: 3, readWith: "space_world {\"section\": \"Release trains\"}", text: "## Release trains\ntrain-42 waits" }] }),
    settings: async () => nousSettingsSchema.parse({ enabled: true }),
    saveSettings: async (_owner, value) => value,
    tokenMode: async () => state.mode,
    notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never,
    executeAction: vi.fn(async () => "done"),
    autonomous: false,
    limits: { inboxDebounceMs: 10, ...(options.limits ?? {}) },
    ...(options.selectModel ? { selectModel: options.selectModel } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.lanes === false ? {} : { lanes: { ...(options.operatorPanes ? { operatorPanes: options.operatorPanes } : {}), on: async () => state.on, load: async () => state.load, checked: async (_owner: string, paneId: string) => options.checks?.get(paneId) ?? null } })
  });
  return { service, repository, requests, state, gates, worldBudgets };
}

describe("Nous lanes: the registry", () => {
  it("routes a pane line to the Pane Steward and a copilot card to the Copilot Desk, only while that lane is on; the rest stays with Nous", () => {
    const both = new Set<NousLaneId>(["pane-steward", "copilot-desk"]);
    expect(laneFor({ key: "notification:monitoring:nous:tool:space_execute", line: "MONITORING_COPILOT MONITORING_NOUS: Nous's space_execute failed 1 time" }, both)).toBeNull();
    expect(laneFor({ key: "finished:pane:a1", line: FINISHED }, both)).toBe("pane-steward");
    expect(laneFor({ key: "notification:mail-1", line: "MAIL_COPILOT NEEDS_USER: approve the reply" }, both)).toBe("copilot-desk");
    expect(laneFor({ key: "operator-refusal:t1", line: "Your answer refused" }, both)).toBeNull();
    // Live 19/12: a line that only mentions a copilot is the Steward's (a pane's report), and an AGENT card stays Nous's; the utilization push is Nous's (step 26).
    expect(laneFor({ key: "utilization-low", line: "Utilization stayed under the 70% target (mail through the Mail Copilot review)" }, both)).toBeNull(); // step 26
    expect(laneFor({ key: "score-push", line: "Score -1479.3: open or brief a code-fix pane now" }, both)).toBeNull(); // step 26
    expect(laneFor({ key: "report:pane:p1", line: "Room \"Alex\" pane Dana reported done: Security Copilot discovery finished" }, both)).toBe("pane-steward");
    expect(laneFor({ key: "notification:agent:needs-you:pane:p2", line: "AGENT NEEDS_YOU: the Copilots' shared header" }, both)).toBeNull();
    // Step log 21/12: 190 Steward acts on the operator's panes were refused; a line about a pane the operator prompted goes to Nous, the others stay the Steward's.
    noteOperatorPromoteLine("pane:opr1", "run the tests", "pane-prompt");
    expect(laneFor({ key: "finished:pane:opr1", line: FINISHED }, both)).toBeNull();
    expect(laneFor({ key: "monitor:pane:opr1:FINISHED", line: "Room \"Alex\" pane Olga: FINISHED" }, both)).toBeNull();
    expect(laneFor({ key: "finished:pane:a2", line: FINISHED }, both)).toBe("pane-steward");
    // Step 14 (91675 lost 20/12): a pane's decision or question reaches Nous on its own key; its waits stay the Steward's and never replace it.
    for (const status of ["NEEDS_DECISION", "QUESTION"]) {
      const key = reportNoticeKey("pane:p3", status === "QUESTION" ? "FINISHED" : "WAITING", status);
      expect(laneFor({ key, line: "Room \"Cleo\" pane Bob reported needs decision: A or B" }, both)).toBeNull();
      expect(key).not.toBe(reportNoticeKey("pane:p3", "WAITING", "WAITING"));
      expect(reportAnswerTool(status)).toContain("space_answer_pane");
    }
    for (const status of ["BLOCKED", "WAITING", "DONE", "NEEDS_YOU"]) expect(reportAnswerTool(status)).toBe("");
    expect(laneFor({ key: reportNoticeKey("pane:p3", "WAITING", "BLOCKED"), line: "Room \"Cleo\" pane Bob reported blocked" }, both)).toBe("pane-steward");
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
    expect(f.service.operatorTurn(owner, f.requests[0]!.turnId)).toBe(false);
    expect(await f.service.callTool(owner, lane.turnId, "space_ask_operator", {}, "c1")).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("raise it to Nous") });
    expect(await f.service.callTool(owner, lane.turnId, "space_close_pane", { pane: "pane:a1" }, "c2")).toMatchObject({ ok: true });
    release();
    await f.service.idle(owner);
    await vi.waitFor(async () => expect((await f.repository.listTurnFacts(owner, "2000-01-01T00:00:00.000Z")).map((row) => row.reason).sort()).toEqual(["INBOX", "LANE"]));
    expect((await f.repository.listMessages(owner, 30)).filter((entry) => entry.kind === "ANSWER").map((entry) => entry.content)).toEqual(["Inbox done."]);
  });

  it("operator 24/12: the Pane Steward runs on an OVERLOADED server to save, close and answer; it opens no pane and starts no work there", async () => {
    const calls: Record<string, boolean | undefined> = {};
    const f = fixture({ on: ["pane-steward"], load: "OVERLOADED", runner: async (input) => {
      const call = async (label: string, name: string, args: Record<string, unknown>) => { calls[label] = (await f.service.callTool(owner, input.turnId!, name, args, label)).refused; };
      await call("save", "space_send_to_pane", { panes: ["Andy"], text: "save to memory" });
      await call("close", "space_close_pane", { panes: ["Andy"] });
      await call("work", "space_send_to_pane", { panes: ["Bob"], text: "Go on with step 3" });
      await call("urgent", "space_send_to_pane", { panes: ["Bob"], text: "Go on with step 3", when: "calm", priority: "urgent" });
      await call("calm", "space_send_to_pane", { panes: ["Bob"], text: "Go on with step 4", when: "calm" });
      await call("open", "space_open_panes", { room: "Main", panes: [] });
      f.state.load = "CALM";
      await call("workCalm", "space_send_to_pane", { panes: ["Bob"], text: "Go on with step 5" });
      return { text: "Closed Andy. NOTHING_NEW", isError: false };
    } });
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(Object.keys(calls)).toHaveLength(7));
    expect(calls).toEqual({ save: undefined, close: undefined, work: true, urgent: true, calm: undefined, open: true, workCalm: undefined });
    await f.service.idle(owner);
  });

  it("takes no turn at CRITICAL spend or an OVERLOADED server; its line waits and runs on the tick after; a lane turned off hands its lines to Nous", async () => {
    const f = fixture({ on: ["copilot-desk"], mode: "CRITICAL" });
    await f.service.notice(owner, "copilot-round:mail", FINISHED);
    f.state.mode = "NORMAL"; f.state.load = "OVERLOADED";
    await f.service.lanesTick(owner);
    expect(f.requests).toEqual([]);
    f.state.load = "CALM";
    await f.service.lanesTick(owner);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]));
    await f.service.idle(owner);

    const g = fixture({ on: ["copilot-desk"], load: "OVERLOADED" });
    await g.service.notice(owner, "copilot-round:mail", FINISHED);
    g.state.on.clear();
    await g.service.lanesTick(owner);
    await vi.waitFor(() => expect(g.requests.map((request) => request.reason)).toEqual(["INBOX"]), { timeout: 3_000 });
    expect(g.requests[0]!.prompt).toContain("Finished pane Andy");
    await g.service.idle(owner);
  });

  it("a lane whose explicit model has no quota waits for its reset without putting Nous in WAITING_QUOTA or holding Nous's own turns", async () => {
    // Stable 19/12 16:28-16:54Z (9 LANE turns FAILED) + 20/12 07:59Z (copilot-desk explicit Sonnet 5.5 froze Nous in WAITING_QUOTA while Auto had Azure/Codex).
    let clock = Date.parse("2026-12-19T16:28:00.000Z");
    const resetAt = "2026-12-19T17:30:00.000Z";
    const f = fixture({ on: ["pane-steward", "copilot-desk"], now: () => clock, runner: async (input) => {
      if (input.reason !== "LANE") return { text: "Here.", isError: false };
      throw new SpaceRouteError("Space provider, explicit model — quota exhausted or unavailable: Claude Sonnet 5.5 · Claude: No active Claude subscription account.",
        [{ route: "CLAUDE", name: "Claude", model: "claude-sonnet-5-5", kind: "quota", reason: "No active Claude subscription account.", resetAt }], true);
    } });
    const lanes = () => f.requests.filter((request) => request.reason === "LANE").length;
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(lanes()).toBe(1));
    await f.service.idle(owner);
    // Nous stays IDLE and active; only pane-steward waits for its reset (not copilot-desk, not Nous's own INBOX/STANDING turns).
    expect(await f.service.state(owner)).toMatchObject({ status: "IDLE", lastError: null });
    expect(await f.service.active(owner)).toBe(true);
    const views = await f.service.lanesView(owner);
    expect(views.find((view) => view.id === "pane-steward")?.held).toBe("its model has no quota until 17:30 UTC");
    expect(views.find((view) => view.id === "copilot-desk")?.held).toBeNull();
    await f.service.notice(owner, "own:check", "Check the release note");
    await vi.waitFor(() => expect(f.requests.some((request) => request.reason === "INBOX")).toBe(true));
    await f.service.idle(owner);
    expect(await f.service.standing(owner, "STANDING", "# Standing orders\n\n## Your cards on finished panes\n- card")).toBe("STARTED");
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

  it("retains untouched lane notices when Auto runs out of quota, without replacing a newer notice or running a callback twice", async () => {
    const resetAt = "2026-12-20T10:00:00.000Z";
    let clock = Date.parse(resetAt) - 60_000;
    let exhausted = true;
    const f = fixture({ on: ["pane-steward"], now: () => clock, runner: async ({ reason }) => {
      if (reason === "LANE" && exhausted) throw new SpaceRouteError("Space provider: quota exhausted on every route.",
        [{ route: "CLAUDE", name: "Claude", model: "claude-sonnet-5-5", kind: "quota", reason: "Full", resetAt }], false);
      return { text: "Answered.", isError: false };
    } });
    const done = vi.fn(async () => {}), discarded = vi.fn(async () => {}), replaced = vi.fn(async () => {});
    let release!: () => void;
    f.gates.push(new Promise<void>((resolve) => { release = resolve; }));
    await f.service.notice(owner, "report:pane:a1:waiting", "Keep this request", done, { onDiscard: discarded });
    await f.service.notice(owner, "report:pane:a2:waiting", "Stale", undefined, { onDiscard: replaced });
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    await f.service.notice(owner, "report:pane:a2:waiting", "Newer");
    release();
    await f.service.idle(owner);
    const holding = async () => (await f.service.lanesView(owner)).find((lane) => lane.id === "pane-steward")!.holding;
    expect((await holding()).sort()).toEqual(["Keep this request", "Newer"]);
    expect(replaced).toHaveBeenCalledTimes(1);
    expect(discarded).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    exhausted = false;
    clock = Date.parse(resetAt) + 1_000;
    await f.service.send(owner, "Are you there?");
    await vi.waitFor(() => expect(f.requests.some((request) => request.reason === "OPERATOR")).toBe(true));
    await f.service.idle(owner);
    await f.service.lanesTick(owner);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    await f.service.idle(owner);
    expect(await holding()).toEqual([]);
    expect(discarded).not.toHaveBeenCalled();
    expect(f.requests.filter((request) => request.reason === "LANE")).toHaveLength(2);
  });

  it("uses the earlier of a confirmed catalog reset or the existing provider probe; missing routes or real refusals are not catalog waits", () => {
    const now = Date.parse("2026-12-20T09:23:36Z");
    const skipped = { route: "CODEX", name: "Codex", model: null, kind: "skipped", reason: "busy", resetAt: new Date(now + 3_600_000).toISOString() } as const;
    expect(laneCatalogRetryAt([skipped], now, 60_000)).toBe(now + 60_000);
    expect(laneCatalogRetryAt([], now, 60_000)).toBeNull();
    expect(laneCatalogRetryAt([{ ...skipped, resetAt: null }], now, 60_000)).toBeNull();
    expect(laneCatalogRetryAt([skipped, { ...skipped, kind: "auth" }], now, 60_000)).toBeNull();
    expect(laneCatalogRetryAt([skipped, { ...skipped, resetAt: new Date(now + 500).toISOString() }], now, 60_000)).toBe(now + 500);
  });

  it("defers an unstarted Auto lane without holding Nous; a newly ready route drains the retained batch once", async () => {
    const start = Date.parse("2026-12-20T09:23:36Z");
    vi.useFakeTimers();
    vi.setSystemTime(start);
    try {
      let ready = false;
      const f = fixture({ on: ["pane-steward"], limits: { gatewayProbeMs: 60_000 }, runner: async ({ reason }) => {
        if (reason === "LANE" && !ready) throw new SpaceRouteError("Catalog wait", [{ route: "CODEX", name: "Codex", model: null, kind: "skipped", reason: "busy", resetAt: new Date(start + 3_600_000).toISOString() }], false);
        return { isError: false, text: "Finished." };
      } });
      const done = vi.fn(async () => {}), drop = vi.fn(async () => {});
      await f.service.notice(owner, "report:pane:a1:waiting", "Keep this request", done, { onDiscard: drop });
      await vi.advanceTimersByTimeAsync(10);
      expect((await f.repository.listTurnFacts(owner, new Date(start).toISOString()))[0]).toMatchObject({ status: "STOPPED", error: "Catalog wait" });
      expect((await f.service.lanesView(owner))[0]).toMatchObject({ holding: ["Keep this request"], held: expect.stringContaining("checking model routes") });
      expect((await f.service.state(owner)).status).not.toBe("WAITING_QUOTA");
      await f.service.send(owner, "Are you there?");
      await vi.advanceTimersByTimeAsync(59_999);
      expect(f.requests.map((r) => r.reason)).toEqual(["LANE", "OPERATOR"]);
      expect(done).not.toHaveBeenCalled();
      ready = true;
      await vi.advanceTimersByTimeAsync(1);
      expect(f.requests.map((r) => r.reason)).toEqual(["LANE", "OPERATOR", "LANE"]);
      expect(done).toHaveBeenCalledTimes(1);
      expect(drop).not.toHaveBeenCalled();
      f.service.stopAll();
    } finally { vi.useRealTimers(); }
  });

  it.each([false, true])("a refusal after a lane tool never replays the batch; Nous reconciles only an unreported turn (reported %s)", async (reported) => {
    const f = fixture({ on: ["copilot-desk"], runner: async ({ reason }) => {
      if (reason === "LANE") throw new SpaceRouteError("HTTP 429", [{ route: "CODEX", name: "Codex", model: "gpt-6.1-sol", kind: "quota", reason: "usage limit", resetAt: null }], false);
      return { isError: false, text: "Checked." };
    } });
    let release!: () => void;
    f.gates.push(new Promise<void>((resolve) => { release = resolve; }));
    const done = vi.fn(async () => {}), discard = vi.fn(async () => {});
    const key = "copilot-round:mail";
    await f.service.notice(owner, key, "Check the open brief", done, { onDiscard: discard });
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const lane = f.requests[0]!;
    expect(lane.acted!()).toBe(false);
    const call = f.service.callTool(owner, lane.turnId, "space_copilot_brief", { mode: "MAIL" }, "brief");
    expect(lane.acted!()).toBe(true);
    await expect(call).resolves.toMatchObject({ ok: true });
    if (reported) await f.service.callTool(owner, lane.turnId, "space_lane_report", { done: ["Brief sent"], needsNous: [], needsOperator: [] }, "report");
    release();
    await f.service.idle(owner);
    if (!reported) await vi.waitFor(() => expect(f.requests.find((r) => r.reason === "INBOX")?.prompt).toContain(`Check the lane log for ${lane.turnId}`));
    expect(f.requests.filter((r) => r.reason === "INBOX")).toHaveLength(reported ? 0 : 1);
    expect(f.requests.filter((r) => r.reason === "LANE")).toHaveLength(1);
    expect((await f.repository.listTurnFacts(owner, "2000-01-01T00:00:00Z")).find((r) => r.turnId === lane.turnId)).toMatchObject({ status: "FAILED", tools: { space_copilot_brief: { calls: 1 } } });
    expect(done).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledTimes(1);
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
    const f = fixture({ on: ["pane-steward"], mode: "CRITICAL", selectModel });
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    const view = await f.service.lanesView(owner);
    expect(view.map(({ id, enabled, held, running, last, holding }) => ({ id, enabled, held, running, last, holding }))).toEqual([
      { id: "pane-steward", enabled: true, held: "low-spend mode is CRITICAL", running: null, last: null, holding: [FINISHED] },
      { id: "copilot-desk", enabled: false, held: null, running: null, last: null, holding: [] },
      { id: "custom", enabled: false, held: null, running: null, last: null, holding: [] }]);
    f.state.mode = "NORMAL";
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
  "## Stalled plans (operator rule: every open plan moves to 100%)\n- [clipboard:p1] \"Ship\" 40% · next: step 3\n- [clipboard:p2] \"Build\" 60% · Dan",
  ["## Open requests (requests sweep)", "Each one now, one at a time.", paneRequest, loneRequest, loneWorking].join("\n"),
  "## Scheduled agent tasks with no pane (each run only reminds)\n- [task:t1] \"Daily\" · next run none"].join("\n\n");
const ITEMS: NousTurnItem[] = [
  { key: "stuck:pane:c1", kind: "STUCK", pane: "pane:c1", line: "Cody (pane:c1) · spinner 40 min" },
  { key: "plan:clipboard:p1", kind: "PLAN", plan: "clipboard:p1", line: "Stalled plan" },
  { key: "plan:clipboard:p2", kind: "PLAN", plan: "clipboard:p2", pane: "pane:d1", line: "Stalled plan with a pane" },
  { key: "request:r1", kind: "REQUEST", pane: "pane:b1", line: paneRequest },
  { key: "request:r2", kind: "REQUEST", line: loneRequest }];

describe("Nous lanes: the Pane Steward (Phase 2.1-2.3)", () => {
  it("2.1 takes done notices, Space's closes, quota stops, the pane round and double work; a request's wait stays with Nous", () => {
    const on = new Set<NousLaneId>(["pane-steward"]);
    for (const key of ["report:pane:a1", "report:pane:a1:waiting", "space-closed:pane:a1", "gateway-stop:pane:a1:2026", "pane-round", "monitor:event-1", "quota-handover:pane:a1", "free:pane:a1"])
      expect(laneFor({ key, line: "Room \"Alpha\" pane Andy reported done" }, on)).toBe("pane-steward");
    expect(laneFor({ key: "request-waits:r1", line: "A request waits 3 min" }, on)).toBeNull();
  });

  it("2.1 splits a Standing orders turn: the panes, plans and requests with a pane are the lane's; cards, paneless tasks, requests and plans stay Nous's", () => {
    const { lane, nous } = stewardStanding(STANDING, ITEMS);
    expect(lane!.text.startsWith(STANDING_HEAD)).toBe(true);
    expect(lane!.text).toContain("## Stuck panes");
    expect(lane!.text).toContain("## Stalled plans (operator rule: every open plan moves to 100%)\n- [clipboard:p2]");
    expect(lane!.text).not.toContain("clipboard:p1");
    expect(lane!.text).toContain(`Each one now, one at a time.\n${paneRequest}`);
    expect(lane!.text).not.toMatch(/book a table|call the bank|Your cards|Scheduled agent tasks/);
    expect(lane!.items.map((item) => item.key)).toEqual(["stuck:pane:c1", "plan:clipboard:p2", "request:r1"]);
    // 20/12: a stalled plan with no pane stays Nous's (the Steward raised each one again every turn).
    expect(nous!.text).toBe([STANDING_HEAD, STANDING.split("\n\n")[1], "## Stalled plans (operator rule: every open plan moves to 100%)\n- [clipboard:p1] \"Ship\" 40% · next: step 3", ["## Open requests (requests sweep)", "Each one now, one at a time.", loneRequest, loneWorking].join("\n"), STANDING.split("\n\n")[5]].join("\n\n"));
    expect(nous!.items.map((item) => item.key)).toEqual(["plan:clipboard:p1", "request:r2"]);
    expect(stewardStanding(`${STANDING_HEAD}\n\n## Stuck panes\n- Cody`, []).nous).toBeNull();
    // 22/12: the paneless tasks alone start no Nous turn; beside another Nous part they ride along (above).
    expect(stewardStanding(`${STANDING_HEAD}\n\n## Stuck panes\n- Cody\n\n${STANDING.split("\n\n")[5]}`, []).nous).toBeNull();
  });

  it("2.1 an idle pane of the operator's that takes an act goes to Nous, whose turn may act there; the flag-only one and the rest stay the Steward's", () => {
    const idle = (id: string, operator?: true) => ({ key: `idle:${id}`, kind: "IDLE" as const, pane: id, line: `Alpha/${id} · idle: one act.`, ...(operator ? { operator } : {}) });
    const items = [idle("pane:mine"), idle("pane:theirs"), idle("pane:flag", true), { ...idle("pane:torn"), line: "Alpha/pane:torn · note\nsecond line" }];
    const head = "## Idle panes past 60 min with no act from you: 4", text = `${STANDING_HEAD}\n\n${[head, ...items.map((item) => `- ${item.line}`)].join("\n")}`;
    const { lane, nous } = stewardStanding(text, items, new Set(["pane:theirs", "pane:flag", "pane:torn"]));
    expect(nous!.items.map((item) => item.pane)).toEqual(["pane:theirs"]);
    expect(nous!.text).toContain(`${head} · 1 listed here\n`);
    expect(lane!.text).toContain(`${head} · 2 listed here\n`);
    expect(nous!.text).toContain("- Alpha/pane:theirs");
    expect(nous!.text).not.toMatch(/pane:mine|pane:flag/);
    expect(lane!.items.map((item) => item.pane)).toEqual(["pane:mine", "pane:flag", "pane:torn"]);
    expect(lane!.text).toMatch(/pane:mine[\s\S]*pane:flag/);
    expect(lane!.text).not.toContain("pane:theirs");
    expect(stewardStanding(text, items).nous).toBeNull();
    // A part with no heading gains no blank first line.
    expect(stewardStanding(`${STANDING_HEAD}\n\n- ${items[1]!.line}`, [items[1]!], new Set(["pane:theirs"])).nous!.text).toBe(`${STANDING_HEAD}\n\n- ${items[1]!.line}`);
  });

  it("2.1 an operator's idle pane reaches Nous's own Standing orders turn; when the panes cannot be read it stays the lane's", async () => {
    const item: NousTurnItem = { key: "idle:pane:op1", kind: "IDLE", pane: "pane:op1", line: "Alpha/Olga (pane:op1) · idle: one act." };
    const text = `${STANDING_HEAD}\n\n## Idle panes: 1\n- ${item.line}`;
    for (const [operatorPanes, reason] of [[async () => [{ id: "pane:op1", name: "Alpha/Olga" }], "STANDING"], [async () => { throw new Error("db"); }, "LANE"]] as const) {
      const f = fixture({ on: ["pane-steward"], operatorPanes });
      await f.service.standing(owner, "STANDING", text, { items: [item] });
      await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual([reason]), { timeout: 5_000 });
      expect(f.requests[0]!.prompt).toContain(item.line);
      await f.service.idle(owner);
    }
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
    // 20/12: the reads its orders need (a pane's screen, its room, the plan's next step, memory), for it and its helpers.
    for (const name of ["space_read_pane", "space_room_status", "space_plan_read", "space_memory_recall"]) for (const helper of [true, false]) expect(laneRefusal(steward, name, {}, helper)).toBeNull();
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

  it("reads which panes are the operator's before it acts (step log 21/12: 190 lane calls refused on them), by the guard's own rule; Nous's turns do not", async () => {
    const names = operatorPaneNames([fresh, { ...fresh, id: "pane:old1", paneName: "Otto", createdAt: "2026-01-01T00:00:00.000Z" }]);
    expect(names).toEqual([{ id: "pane:op1", name: expect.stringMatching(/^Olga \(opened \d+ min ago/) }]);
    // Operator 22/12: a line they typed holds the pane from a lane 2 h, never for good.
    const asked = (id: string, minutes: number) => { noteOperatorPaneInput(id, "go on\r", Date.now() - minutes * 60_000); return { ...fresh, id, createdAt: "2026-01-01T00:00:00.000Z" }; };
    expect(operatorPaneNames([asked("pane:lane2212a", 60), asked("pane:lane2212b", 121)]).map((pane) => pane.id)).toEqual(["pane:lane2212a"]);
    const f = fixture({ on: ["pane-steward"], operatorPanes: async () => names });
    await f.service.notice(owner, "finished:pane:a1", FINISHED, undefined, { soonMs: 0 });
    await f.service.notice(owner, "request-waits:r1", "A request waits 3 min", undefined, { soonMs: 0 });
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason).sort()).toEqual(["INBOX", "LANE"]));
    const prompt = (reason: string) => f.requests.find((request) => request.reason === reason)!.prompt;
    expect(prompt("LANE")).toMatch(/# The operator's panes now [^\n]*needsNous\)\n- pane:op1 · Olga \(opened/);
    expect(prompt("INBOX")).not.toContain("# The operator's panes now");
    await f.service.idle(owner);
    // A failed read leaves the section out; the lane's turn still runs.
    const broken = fixture({ on: ["pane-steward"], operatorPanes: async () => { throw new Error("db"); } });
    await broken.service.notice(owner, "finished:pane:a1", FINISHED, undefined, { soonMs: 0 });
    await vi.waitFor(() => expect(broken.requests.map((request) => request.reason)).toEqual(["LANE"]));
    expect(broken.requests[0]!.prompt).not.toContain("# The operator's panes now");
    await broken.service.idle(owner);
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
    // Operator-approved 21/12: a dated wait goes in now, so the Steward closes it with its reopen task.
    expect(finishedLineHeld({ checkedAt: "2026-12-19T09:00:00Z", nextCheckAt: "2026-12-21T11:00:00Z", verdict: "WAITING_DATE" }, undefined, now)).toBeNull();
    expect(finishedLineHeld({ checkedAt: "2026-12-19T09:00:00Z", nextCheckAt: "2026-12-19T11:00:00Z", verdict: "KEEP_OPEN" }, undefined, now)).toContain("next check");
  });
});

describe("Nous lanes: what the lane already raised (step log 21/12: 339 of 1,280 raises repeated a subject)", () => {
  it("shows the lane's next turn its own raises on that turn's ids, and only those", async () => {
    const f = fixture({ on: ["pane-steward"] });
    let release!: () => void;
    f.gates.push(new Promise<void>((resolve) => { release = resolve; }));
    await f.service.notice(owner, "finished:pane:a1", FINISHED);
    await vi.waitFor(() => expect(f.requests.length).toBe(1));
    expect(f.requests[0]!.prompt).not.toContain("You already raised these to Nous");
    await f.service.callTool(owner, f.requests[0]!.turnId, "space_lane_report", { done: [], needsNous: ["pane:a1 needs a plan step", "pane:b2 asks for a login"], needsOperator: [] }, "c1");
    release();
    await f.service.idle(owner);
    await f.service.notice(owner, "monitor:pane:a1:FINISHED", "Andy finished a turn");
    await vi.waitFor(() => expect(f.requests.filter((request) => request.reason === "LANE").length).toBe(2), { timeout: 3_000 });
    const { prompt } = f.requests.filter((request) => request.reason === "LANE")[1]!;
    expect(prompt).toMatch(/You already raised these to Nous[^\n]*\n- \d\d:\d\dZ: pane:a1 needs a plan step/);
    expect(prompt).not.toContain("pane:b2 asks for a login");
    await f.service.idle(owner);
  });

  it("forgets a raise after a day, so its subject goes up again", () => {
    const raised: LaneRaised = new Map();
    noteRaised(raised, ["pane:a1 waits"], 0);
    expect(raisedText(raised, ["finished:pane:a1"], 3_600_000)).toContain("pane:a1 waits");
    expect(raisedText(raised, ["finished:pane:a1"], 25 * 3_600_000)).toBe("");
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

  it("Phase 6: Nous's own turns read when to assign while the lane is on; no lane turn does, nor Nous with it off", async () => {
    for (const on of [true, false]) {
      const f = fixture({ on: on ? ["custom"] : ["pane-steward"] });
      await f.service.notice(owner, "watch:page", "The page changed");
      await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["INBOX"]));
      expect(f.requests[0]!.system.includes(CUSTOM_LANE_RULE)).toBe(on);
      await f.service.idle(owner);
      if (!on) continue;
      await f.service.laneAssign(owner, "Compare three hosts");
      await vi.waitFor(() => expect(f.requests.find((request) => request.reason === "LANE")?.system).not.toContain(CUSTOM_LANE_RULE));
      await f.service.idle(owner);
    }
  });

  it.each(["fails", "ends without a report", "reports"])("Phase 6: an assigned task comes back to Nous when its turn %s", async (how) => {
    const f = fixture({ on: ["custom"], runner: async ({ reason }) => {
      if (reason === "LANE" && how === "fails") throw new Error("worker exited");
      return { isError: false, text: "NOTHING_NEW" };
    } });
    let release!: () => void;
    f.gates.push(new Promise<void>((resolve) => { release = resolve; }));
    await f.service.laneAssign(owner, "Compare three hosts for goal g1");
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    if (how === "reports") await f.service.callTool(owner, f.requests[0]!.turnId, "space_lane_report", { done: [], needsNous: ["g1: the second is cheapest"], needsOperator: [] }, "r1");
    release();
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE", "INBOX"]), { timeout: 3_000 });
    const nous = f.requests[1]!.prompt;
    expect(nous.includes("without a report on: Compare three hosts for goal g1")).toBe(how !== "reports");
    expect(nous.includes("g1: the second is cheapest")).toBe(how === "reports");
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

describe("Nous lanes: a copilot round's review with the Desk on (step log 19/12)", () => {
  it("goes to Nous and holds a turn that passes it in words, though no held card shows it (mktpost:_nFkXOmEoLNB, 4 rounds passed)", async () => {
    const f = fixture({ on: ["copilot-desk"] });
    const review: NousTurnItem = { key: "review:mktpost:r1", kind: "REVIEW", line: "MARKETING review mktpost:r1 \"Post\": decide it.", review: "mktpost:r1" };
    await f.service.notice(owner, "copilot-round:MARKETING", "Copilot round: MARKETING has 1 open item", undefined, { soonMs: 0, items: [review] });
    await vi.waitFor(() => expect(f.requests.filter((request) => request.reason === "INBOX").length).toBeGreaterThanOrEqual(2), { timeout: 15_000 });
    expect(f.requests.map((request) => request.reason)).not.toContain("LANE");
    expect(f.requests[1]!.prompt).toContain("Held: your INBOX turn ended while an item below had no act");
    expect(f.requests[1]!.prompt).toContain("Copilot round: MARKETING");
    await f.service.idle(owner);
  }, 20_000);
  it("holds no turn for a review the operator was already asked about (mailrev:mSeT9rVqEf-B, 20/12)", async () => {
    const f = fixture({ on: ["copilot-desk"] });
    await f.repository.createDecision({ ownerUserId: owner, category: "EXTERNAL", title: "Send the follow-up?", body: "Held for you.", options: [], recommendation: null, refs: {},
      action: { type: "COPILOT", copilot: "MARKETING", item: "REVIEW", itemId: "mktpost:r1", paneId: "pane:mkt0000001", decision: "approve" } } as never);
    const review: NousTurnItem = { key: "review:mktpost:r1", kind: "REVIEW", line: "MARKETING review mktpost:r1 \"Post\": decide it.", review: "mktpost:r1" };
    await f.service.notice(owner, "copilot-round:MARKETING", "Copilot round: MARKETING has 1 open item", undefined, { soonMs: 0, items: [review] });
    await vi.waitFor(() => expect(f.requests.filter((request) => request.reason === "INBOX")).toHaveLength(1), { timeout: 15_000 });
    await f.service.idle(owner);
    expect(f.requests.filter((request) => request.reason === "INBOX")).toHaveLength(1);
  }, 20_000);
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
  it("keeps stopped turns visible apart from failures, including timeouts in Failed", () => {
    const at = "2026-12-19T00:00:00Z";
    const [lane] = laneStats((["STOPPED", "TIMEOUT", "FAILED", "DONE"] as const).map((status) => fact(at, at, { status })), at, "hour", Date.parse(at)).lanes;
    expect(lane).toMatchObject({ turns: 4, failed: 2, stopped: 1 });
  });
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

  // Plan clipboard:TSRt6U3FDZof (20/12 18:39Z): a light INBOX turn's world was retrieved for 150k (20k a section) and cut "The world now" at 60k.
  it("builds a light INBOX turn's world for its real 60,000 budget, an INBOX turn without the Pane Steward for 150,000", async () => {
    expect([retrievedSectionChars("INBOX"), retrievedSectionChars("INBOX", NOUS_LIGHT_PROMPT_CHARS)]).toEqual([20_000, 8_000]);
    for (const [on, budget] of [[["pane-steward"], NOUS_LIGHT_PROMPT_CHARS], [[], promptBudgetFor("INBOX")]] as const) {
      const f = fixture({ on: [...on] });
      await f.service.notice(owner, "request-waits:r1", "A request waits 3 min", undefined, { soonMs: 0 });
      await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["INBOX"]));
      await f.service.idle(owner);
      expect(f.worldBudgets[0]).toBe(budget);
      f.service.stopAll();
    }
  });
});

describe("Nous lanes: debounce and urgent coalescing (tokens daily audit 20/12)", () => {
  it("batches normal lane lines across inboxDebounceMs without lanesTick firing them early, and drops a routine line over a real waiting one", async () => {
    const f = fixture({ on: ["pane-steward"], limits: { inboxDebounceMs: 80, stewardUrgentAfterTurnMs: 40 } });
    await f.service.notice(owner, "report:pane:a1:finished", "Room \"Alpha\" pane Andy reported done · ticket q-1");
    await f.service.notice(owner, "report:pane:a1:finished", "Room \"Alpha\" pane Andy started", undefined, { routine: true });
    await f.service.notice(owner, "pane-round", "Pane round: 1 closed pane");
    await f.service.lanesTick(owner);
    expect(f.requests).toEqual([]);
    await vi.waitFor(() => expect(f.requests.map((request) => request.reason)).toEqual(["LANE"]), { timeout: 1_000 });
    expect(f.requests[0]!.prompt).toContain("reported done · ticket q-1");
    expect(f.requests[0]!.prompt).toContain("Pane round: 1 closed pane");
    expect(f.requests[0]!.prompt).not.toContain("Andy started");
    await f.service.idle(owner);
    f.service.stopAll();
  });

  it("coalesces urgent lane lines after a turn ends for the Steward's own stewardUrgentAfterTurnMs, while asap bypasses the cooldown", async () => {
    const f = fixture({ on: ["pane-steward"], limits: { inboxDebounceMs: 500, urgentAfterTurnMs: 0, stewardUrgentAfterTurnMs: 90 } });
    await f.service.notice(owner, "finished:pane:a1", FINISHED, undefined, { soonMs: 5 });
    await vi.waitFor(() => expect(f.requests).toHaveLength(1), { timeout: 1_000 });
    await f.service.idle(owner);
    const t0 = Date.now();
    await f.service.notice(owner, "finished:pane:a2", "Finished pane Bob (pane:a2) · DONE", undefined, { soonMs: 5 });
    await f.service.notice(owner, "finished:pane:a3", "Finished pane Cody (pane:a3) · DONE", undefined, { soonMs: 5 });
    await new Promise((resolve) => setTimeout(resolve, 35));
    expect(f.requests).toHaveLength(1);
    await vi.waitFor(() => expect(f.requests).toHaveLength(2), { timeout: 1_000 });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(70);
    expect(f.requests[1]!.prompt).toContain("Bob");
    expect(f.requests[1]!.prompt).toContain("Cody");
    await f.service.idle(owner);

    const tAsap = Date.now();
    await f.service.notice(owner, "monitor:pane:a4:QUESTION", "Andy waits on a permission prompt", undefined, { soonMs: 5, asap: true });
    await vi.waitFor(() => expect(f.requests).toHaveLength(3), { timeout: 1_000 });
    expect(Date.now() - tAsap).toBeLessThan(70);
    await f.service.idle(owner);
    f.service.stopAll();
  });

  it("hands lines sitting in a lane's debounce timer back to Nous when the lane is turned off", async () => {
    const f = fixture({ on: ["pane-steward"], limits: { inboxDebounceMs: 60_000 } });
    await f.service.notice(owner, "report:pane:a1:finished", "Room \"Alpha\" pane Andy reported done · ticket q-1");
    expect(f.requests).toEqual([]);
    f.state.on.clear();
    await f.service.lanesTick(owner);
    expect((await f.service.lanesView(owner))[0]!.holding).toEqual([]);
    f.service.stopAll();
  });
});
