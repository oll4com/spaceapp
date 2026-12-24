// Nous Goals (operator request 2026-10-27, plan clipboard:DR51jZJEB0j1): the operator's standing objectives, worked by a goal loop of
// GOAL turns in their own slot («όλα θα τρέχουν παράλληλα», «δεν θα σταματάς ποτέ»), with back-off, the spend policy and person-only gates.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { nousSettingsSchema, type ClipboardItem, type NousGoal, type NousSettings, type NousSpendMode, type Pane } from "@space/contracts";
import { InMemoryNousGoalsRepository, InMemoryNousRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { createCsrfToken, signSession, signSessionWithTtl } from "../src/auth.js";
import { NO_HOLD_MARK } from "../src/nous/daily-review.js";
import { renderNousWorld } from "../src/nous/digest.js";
import { createNousGoals, goalFingerprint, nextGoalTurnAt, renderGoals, renderGoalTurn } from "../src/nous/goals.js";
import { createNousService, toolSubjects, NOUS_PERSONA, type NousRunner } from "../src/nous/service.js";
import { NOUS_SUBAGENT_EXCLUDED } from "../src/nous/subagents.js";
import { nousTokenModel } from "../src/nous/tokens.js";
import { createNousTools, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";
import { nousPace, turboGoals } from "../src/nous/turbo.js";

const owner = "user:operator";
const T0 = Date.parse("2026-10-27T10:00:00.000Z");
const MIN = 60_000;
const plan = (id: string, percent: number): ClipboardItem => ({ id, title: `Plan ${id.slice(-1)}`, text: "", progressPercentage: percent, executionStatus: "IN_PROGRESS", steps: [] } as unknown as ClipboardItem);
const settingsOf = (patch: Record<string, unknown> = {}): NousSettings => nousSettingsSchema.parse({ enabled: true, ...patch });

type Step = (input: Parameters<NousRunner>[0], service: ReturnType<typeof createNousService>) => Promise<Awaited<ReturnType<NousRunner>>>;
/** A Nous service with a real goals module and a controllable clock; the runner takes one step per turn. */
function fixture(steps: Step[], options: { settings?: NousSettings; mode?: NousSpendMode; plans?: ClipboardItem[] } = {}) {
  let now = T0;
  const clock = { now: () => now, advance: (ms: number) => { now += ms; } };
  const repository = new InMemoryNousRepository();
  const goalsRepository = new InMemoryNousGoalsRepository();
  const plans = options.plans ?? [];
  const goals = createNousGoals({ repository: goalsRepository, plans: async () => plans, turnFacts: (who, since) => repository.listTurnFacts(who, since), timeZone: async () => "Asia$1Jakarta", now: clock.now });
  const state = { settings: options.settings ?? settingsOf(), mode: options.mode ?? "NORMAL" as NousSpendMode };
  const requests: Array<Parameters<NousRunner>[0]> = [];
  const late: { service?: ReturnType<typeof createNousService> } = {};
  // The tools: a goal update goes to the real module; everything else is recorded.
  const execute = vi.fn(async (name: string, args: Record<string, unknown>, ctx: { owner: string; turnId: string }) => {
    if (name === "space_goal_update") {
      const outcome = await goals.recordUpdate(ctx.owner, args as never, ctx.turnId);
      return "problem" in outcome ? { ok: false, display: "Goal not updated", result: outcome.problem } : { ok: true, display: "Updated the goal", result: outcome.changed.join(", ") };
    }
    return { ok: true, display: `did ${name}`, result: `result of ${name}` };
  });
  const service = late.service = createNousService({
    repository, goals, now: clock.now,
    runner: async (input) => { requests.push(input); const step = steps.shift(); return step ? step(input, late.service!) : { text: "Nothing moved.", isError: false }; },
    tools: { execute: execute as never },
    world: async (_owner, _reason, _choice, lean) => ({ text: lean ? "# The lean goal world" : "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
    settings: async () => state.settings,
    saveSettings: async (_owner, value) => { state.settings = value; return value; },
    tokenMode: async () => state.mode,
    notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never,
    executeAction: vi.fn(async () => "done"),
    autonomous: false,
    limits: { inboxDebounceMs: 10 }
  });
  const goalOf = async (id: string) => (await goalsRepository.get(owner, id))!;
  return { service, repository, goals, goalsRepository, requests, execute, state, clock, plans, goalOf };
}
const reasons = (f: ReturnType<typeof fixture>) => f.requests.map((request) => request.reason);

describe("Nous goals: /goal and the goal turn", () => {
  it("records /goal from the operator's exact words, answers at once without a model turn, and starts a GOAL turn in its own slot whose answer goes to the goal's log", async () => {
    const f = fixture([async (input, service) => {
      expect(input.reason).toBe("GOAL");
      expect(input.prompt).toContain("# Goal turn (from Space, not the operator)");
      expect(input.prompt).toContain("Sell 100 SpaceApp licences by December");
      expect(input.prompt).toContain("Achieved when: not written yet (write the success criteria first)");
      // R20-tok-4: a goal turn asks for the lean world (its goal, the rules, the plan map), never the whole one.
      expect(input.prompt).toContain("# The lean goal world");
      expect(input.prompt).not.toContain("# The world now");
      expect((await service.state(owner)).running).toMatchObject({ reason: "GOAL" });
      await service.callTool(owner, input.turnId, "space_goal_update", { goal: (await f.goals.list(owner))[0]!.id, criteria: "100 paid licences in Stripe", limit: { kind: "DATE", until: "2026-12-31T23:59:00+07:00" }, progress: 5, note: "Opened the pricing plan." }, "toolu_1");
      return { text: "Moved: criteria written.\nWaits: nothing.\nNext: the pricing page.", isError: false, costUsd: 0.5 };
    }]);
    await expect(f.service.send(owner, "/goal Sell 100 SpaceApp licences by December", { person: false })).rejects.toMatchObject({ statusCode: 403 });
    const message = await f.service.send(owner, "  /goal   Sell 100 SpaceApp licences by December ", { person: true });
    const goal = (await f.goals.list(owner))[0]!;
    expect(goal).toMatchObject({ status: "ACTIVE", text: "Sell 100 SpaceApp licences by December", priority: 1 });
    expect(message.meta).toMatchObject({ goalCommand: "CREATE", goalId: goal.id, reply: expect.stringContaining("Goal recorded") });
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    await f.service.idle(owner);
    // The chat: the operator's words and Space's receipt only; the goal turn's answer is the goal's log, its tool step stays in the chat.
    const kinds = (await f.repository.listMessages(owner, 20)).map((entry) => `${entry.kind}:${String(entry.meta.goalCommand ?? entry.meta.name ?? "")}`);
    expect(kinds).toEqual(["OPERATOR:CREATE", "ANSWER:CREATE", "TOOL:space_goal_update"]);
    const after = await f.goalOf(goal.id);
    expect(after).toMatchObject({ progress: 5, criteria: "100 paid licences in Stripe", note: "Opened the pricing plan.", unchangedTurns: 0, lastWorkedAt: new Date(T0).toISOString() });
    expect(after.nextTurnAt).toBe(new Date(T0 + 10 * MIN).toISOString());
    const events = await f.goalsRepository.listEvents(owner, [goal.id], 10);
    expect(events.map((event) => event.kind)).toEqual(["TURN", "NOTE", "CRITERIA", "PROGRESS", "LIMIT", "CREATED"]);
    expect(events.find((event) => event.kind === "LIMIT")?.text).toBe("Limit: by 2026-12-31 23:59");
    expect(events[0]).toMatchObject({ text: "Moved: criteria written.\nWaits: nothing.\nNext: the pricing page.", turnId: f.requests[0]!.turnId });
    // Its facts carry the goal; the costs show per goal.
    expect(await f.repository.listTurnFacts(owner, "2026-01-01T00:00:00.000Z")).toEqual([expect.objectContaining({ reason: "GOAL", goalId: goal.id, costUsd: 0.5 })]);
    expect((await f.service.turnCosts(owner, 7)).byGoal).toEqual({ [goal.id]: { turns: 1, failed: 0, costUsd: 0.5, unpriced: 0 } });
    const view = await f.service.goalsView(owner);
    expect(view.goals[0]).toMatchObject({ id: goal.id, cost: { today: { turns: 1, costUsd: 0.5 }, month: { turns: 1, costUsd: 0.5 } } });
    expect(view.loop).toEqual({ on: true, running: null, nextAt: new Date(T0 + 10 * MIN).toISOString(), held: null });
    // /goals answers with the list, no model turn.
    const list = await f.service.send(owner, "/goals", { person: true });
    expect(list.meta.reply).toContain("1. [ACTIVE] 5% Sell 100 SpaceApp licences by December (by 2026-12-31 23:59)");
    expect(reasons(f)).toEqual(["GOAL"]);
    expect((await f.repository.listMessages(owner, 20)).at(-1)).toMatchObject({ kind: "ANSWER", content: expect.stringContaining("1. [ACTIVE] 5%") });
  });

  it("never makes the operator wait for a goal turn, and the inbox and the standing orders run beside it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const f = fixture([
      async () => { await gate; return { text: "Goal: still at it.", isError: false }; },
      async (input, service) => { expect((await service.state(owner)).running).toMatchObject({ reason: "OPERATOR" }); return { text: "Εδώ είμαι.", isError: false }; },
      async () => ({ text: "Standing done.", isError: false }),
      async () => ({ text: "Inbox done.", isError: false })
    ]);
    await f.service.send(owner, "/goal Get the Job Copilot an interview a week", { person: true });
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    await f.service.send(owner, "πού είμαστε;", { person: true });
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL", "OPERATOR"]));
    expect(await f.service.standing(owner, "STANDING", "# Standing orders")).toBe("STARTED");
    await f.service.notice(owner, "monitor:a", "Room Main pane Andy: FINISHED");
    // The inbox waits for the background slot (the standing turn), never for the goal turn: it runs 5 s after the standing turn ends.
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL", "OPERATOR", "STANDING", "INBOX"]), { timeout: 8_000 });
    expect((await f.service.state(owner)).status).toBe("THINKING");
    release();
    await f.service.idle(owner);
    expect((await f.repository.listMessages(owner, 30)).filter((entry) => entry.kind === "ANSWER").map((entry) => entry.content)).toEqual([
      expect.stringContaining("Goal recorded"), "Εδώ είμαι.", "Standing done.", "Inbox done."]);
    expect((await f.goalsRepository.listEvents(owner, [(await f.goals.list(owner))[0]!.id], 5))[0]).toMatchObject({ kind: "TURN", text: "Goal: still at it." });
  }, 15_000); // The inbox runs 5 s after the standing turn; its waitFor allows 8 s, past vitest's 5 s default.

  it("a background turn beside a goal turn that told a pane leaves that pane to it, acts on others, and the operator turn is never held (operator 17/12; 1/11 14:52 BKK); toolSubjects still names panes and plans for hold A", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const results: string[] = [];
    const f = fixture([
      async (input, service) => {
        results.push((await service.callTool(owner, input.turnId, "space_send_to_pane", { room: "Alex", panes: ["Andy"], text: "Next step" }, "toolu_g1")).result);
        await gate;
        return { text: "Goal: briefed Andy.", isError: false };
      },
      async (input, service) => {
        results.push((await service.callTool(owner, input.turnId, "space_send_to_pane", { room: "alex", panes: ["Andy", "Bob"], text: "Continue" }, "toolu_s1")).result);
        results.push((await service.callTool(owner, input.turnId, "space_send_to_pane", { room: "Alex", panes: ["Bob"], text: "Continue" }, "toolu_s2")).result);
        return { text: "Standing done.", isError: false };
      },
      async (input, service) => {
        results.push((await service.callTool(owner, input.turnId, "space_send_to_pane", { room: "Alex", panes: ["Andy"], text: "Answer" }, "toolu_o1")).result);
        return { text: "Done.", isError: false };
      }
    ]);
    await f.service.createGoal(owner, "Ship the pricing page");
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(await f.service.standing(owner, "STANDING", "# Standing orders")).toBe("STARTED");
    await vi.waitFor(() => expect(results).toHaveLength(3));
    expect(results[0]).toBe("result of space_send_to_pane");
    // The standing call names Andy, whom the live goal turn already told: held whole; Bob alone runs.
    expect(results[1]).toMatch(/^Not done: your goal turn \S+, still running beside this one, already acted on pane alex\/andy with space_send_to_pane \(«Next step»\)/);
    expect(results[2]).toBe("result of space_send_to_pane");
    await f.service.send(owner, "πες στον Andy να απαντήσει", { person: true });
    await vi.waitFor(() => expect(results).toHaveLength(4));
    // The operator's own turn dispatched with no reply yet, so the result carries the space_reply_now nudge.
    expect(results[3]).toMatch(/^result of space_send_to_pane\n\nThe operator has waited \d+ s with no answer: call space_reply_now now/);
    release();
    await f.service.idle(owner);
    expect(toolSubjects("space_ask_operator", { refs: { planId: "clipboard:Abc" }, action: { kind: "PANE_TEXT", roomId: "room:x", paneId: "pane:y1" } })).toEqual(["pane pane:y1", "plan clipboard:abc"]);
    expect(toolSubjects("space_read_pane", { room: "Alex", pane: "Andy" })).toEqual([]);
  });

  it("backs off while nothing moves or the goal waits on the operator, and an edit or a decision answer makes it due again", async () => {
    const steps: Step[] = [];
    const f = fixture(steps, { settings: settingsOf({ goals: { gapSeconds: 10, backoffMinutes: 15, backoffMaxMinutes: 60, unchangedTurns: 2 } }) });
    const goal = await f.service.createGoal(owner, "Ship the Nous goals feature");
    const turnAt = async () => { await vi.waitFor(() => expect(f.service.turnRunning(owner, f.requests.at(-1)?.turnId ?? "")).toBe(true)).catch(() => undefined); await f.service.idle(owner); return f.goalOf(goal.id); };
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    let after = await turnAt();
    expect(after).toMatchObject({ unchangedTurns: 0, nextTurnAt: new Date(T0 + 10_000).toISOString() });
    // Not due yet: the tick starts nothing; at the gap it runs; nothing moved → the counter climbs; at the threshold it backs off 15 minutes.
    await f.service.goalTick(owner);
    expect(reasons(f)).toHaveLength(1);
    f.clock.advance(10_000);
    await f.service.goalTick(owner);
    await vi.waitFor(() => expect(reasons(f)).toHaveLength(2));
    after = await turnAt();
    expect(after).toMatchObject({ unchangedTurns: 1, nextTurnAt: new Date(f.clock.now() + 10_000).toISOString() });
    f.clock.advance(10_000);
    await f.service.goalTick(owner);
    await vi.waitFor(() => expect(reasons(f)).toHaveLength(3));
    after = await turnAt();
    expect(after).toMatchObject({ unchangedTurns: 2, nextTurnAt: new Date(f.clock.now() + 15 * MIN).toISOString() });
    f.clock.advance(14 * MIN);
    await f.service.goalTick(owner);
    expect(reasons(f)).toHaveLength(3);
    expect((await f.service.state(owner)).goals).toEqual({ active: 1, nextAt: new Date(f.clock.now() + MIN).toISOString(), held: null });
    // The operator's edit resets the back-off; the next turn waits on the operator → one back-off, doubled while it stays unchanged, capped.
    await f.service.editGoal(owner, goal.id, { text: "Ship the Nous goals feature on stable" });
    await vi.waitFor(() => expect(reasons(f)).toHaveLength(4));
    await f.service.idle(owner);
    f.clock.advance(10_000);
    f.requests.length = 0;
    steps.push(async (input, service) => { await service.callTool(owner, input.turnId, "space_goal_update", { goal: goal.id, waitsOn: { kind: "OPERATOR", what: "the Stripe sign-in" } }, "toolu_w"); return { text: "Waits on the operator.", isError: false }; });
    await f.service.goalTick(owner);
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    await f.service.idle(owner);
    // A wait on the operator backs off one period (doubling while nothing changes, capped) instead of asking again every turn.
    expect(await f.goalOf(goal.id)).toMatchObject({ waitsOn: { kind: "OPERATOR", what: "the Stripe sign-in", until: null }, nextTurnAt: new Date(f.clock.now() + 15 * MIN).toISOString() });
    // The decision answer (goals.wake) makes a goal waiting on the operator due at once.
    expect(await f.goals.wake(owner)).toBe(1);
    expect((await f.goalOf(goal.id)).nextTurnAt).toBeNull();
    // R20-tok-1: a wait that stays the same through a turn sleeps the longest back-off, and a decision answer does not wake a third-party wait.
    // A turn that only rewrites the note and rewords the wait moved nothing either (plan clipboard:ctqx7SPqkWR2 step 2).
    steps.push(async (input, service) => { await service.callTool(owner, input.turnId, "space_goal_update", { goal: goal.id, note: "Checked again at 11:00; still no sign-in.", waitsOn: { kind: "OPERATOR", what: "the Stripe sign-in (still open)" } }, "toolu_n"); return { text: "Still waits.", isError: false }; });
    await f.service.goalTick(owner);
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL", "GOAL"]));
    await f.service.idle(owner);
    expect(await f.goalOf(goal.id)).toMatchObject({ unchangedTurns: 1, nextTurnAt: new Date(f.clock.now() + 60 * MIN).toISOString() });
    await f.goalsRepository.update(owner, goal.id, { waitsOn: { kind: "THIRD_PARTY", what: "Stripe", until: null }, nextTurnAt: new Date(f.clock.now() + 60 * MIN).toISOString() });
    expect(await f.goals.wake(owner)).toBe(0);
    // A date wait sleeps until the date; a third party doubles up to the cap; a stopped or failed turn backs off one period.
    const base = { settings: f.state.settings.goals, status: "DONE" as const };
    expect(nextGoalTurnAt({ waitsOn: { kind: "DATE", what: "the 1st", until: new Date(T0 + 3 * 3_600_000).toISOString() }, unchangedTurns: 0 }, base, T0)).toEqual({ at: T0 + 3 * 3_600_000, why: "waits for the 1st" });
    expect(nextGoalTurnAt({ waitsOn: { kind: "THIRD_PARTY", what: "Stripe", until: null }, unchangedTurns: 0 }, base, T0)).toEqual({ at: T0 + 15 * MIN, why: "waits on third party: Stripe" });
    expect(nextGoalTurnAt({ waitsOn: { kind: "THIRD_PARTY", what: "Stripe", until: null }, unchangedTurns: 1 }, base, T0)).toEqual({ at: T0 + 60 * MIN, why: "waits on third party: Stripe" });
    expect(nextGoalTurnAt({ waitsOn: null, unchangedTurns: 0 }, { ...base, status: "STOPPED" }, T0)).toEqual({ at: T0 + 15 * MIN, why: "the turn was stopped" });
    expect(nextGoalTurnAt({ waitsOn: null, unchangedTurns: 5 }, base, T0)).toEqual({ at: T0 + 60 * MIN, why: "nothing moved in 5 turns" });
  });

  it("4/12 07:00Z (five answers in 60 s ran goal e803a663 four times): a decision answer inside the gap wakes the goal at the gap's end, once, and it runs then", async () => {
    const f = fixture([]);
    const goal = await f.service.createGoal(owner, "Ship the queue fix");
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    await f.service.idle(owner);
    const goals = f.state.settings.goals;
    await f.goalsRepository.update(owner, goal.id, { waitsOn: { kind: "PROMOTE", what: "the next stable promote", until: null }, nextTurnAt: new Date(f.clock.now() + 60 * MIN).toISOString() });
    const lastWorked = Date.parse((await f.goalOf(goal.id)).lastWorkedAt!);
    expect(await f.goals.wake(owner, goals)).toBe(1);
    expect(await f.goals.wake(owner, goals)).toBe(1);
    expect(await f.goalOf(goal.id)).toMatchObject({ nextTurnAt: new Date(lastWorked + goals.gapSeconds * 1_000).toISOString(), fingerprint: null, unchangedTurns: 0 });
    expect(await f.goals.pick(owner, f.clock.now(), goals)).toBeNull();
    // At the gap's end it runs even though nothing it counts moved: the answers are the change.
    f.clock.advance(goals.gapSeconds * 1_000);
    expect((await f.goals.pick(owner, f.clock.now(), goals))?.id).toBe(goal.id);
    // Past the gap an answer makes it due at once, as before.
    expect(await f.goals.wake(owner, goals)).toBe(1);
    expect((await f.goalOf(goal.id)).nextTurnAt).toBeNull();
  });

  it("2026-11-02 REVIEW: a due goal still waiting on a third party with nothing changed gets no model turn; a change brings one, some hours alone do not (operator 5/11 20:44 BKK)", async () => {
    const repository = new InMemoryNousGoalsRepository();
    let at = T0;
    let plans = [plan("clipboard:plan00000001", 40)];
    const goals = createNousGoals({ repository, plans: async () => plans, turnFacts: async () => [], timeZone: async () => "UTC", now: () => at });
    const settings = settingsOf().goals;
    const goal = await goals.create(owner, "Telnyx ports the number", "the operator");
    await repository.update(owner, goal.id, { planIds: ["clipboard:plan00000001"], waitsOn: { kind: "THIRD_PARTY", what: "Telnyx support", until: null } });
    for (const turnId of ["nous_turn:g1", "nous_turn:g2"]) {
      await goals.startTurn(owner, goal.id);
      await goals.finishTurn(owner, goal.id, { turnId, status: "DONE", answer: "Still waits on Telnyx.", settings });
    }
    const slept = (await repository.get(owner, goal.id))!;
    expect(slept.unchangedTurns).toBe(1);
    at = Date.parse(slept.nextTurnAt!);
    // Due, nothing changed: Space counts it and sleeps it again, no turn; without the settings (old callers) it is picked as before.
    expect(await goals.pick(owner, at, settings)).toBeNull();
    expect(await repository.get(owner, goal.id)).toMatchObject({ unchangedTurns: 2, nextTurnAt: new Date(at + settings.backoffMaxMinutes * MIN).toISOString() });
    expect((await goals.pick(owner, at + settings.backoffMaxMinutes * MIN))?.id).toBe(goal.id);
    // A linked plan moved: a real turn.
    at += settings.backoffMaxMinutes * MIN;
    plans = [plan("clipboard:plan00000001", 60)];
    expect((await goals.pick(owner, at, settings))?.id).toBe(goal.id);
    // Unchanged again within 6 h: still no turn until its date or an event (operator 5/11 20:44 BKK); then it comes back (30/11 case below).
    plans = [plan("clipboard:plan00000001", 40)];
    at = Date.parse((await repository.get(owner, goal.id))!.lastWorkedAt!) + 5 * 60 * MIN;
    expect(await goals.pick(owner, at, settings)).toBeNull();
  });

  it("22/12 (goal 401b115b, 156 turns in 7 days): a turn that only gave its wait a new time moved nothing; the new time still brings its turn, and so does a wait changed outside the turn", async () => {
    const repository = new InMemoryNousGoalsRepository();
    let at = T0;
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => at });
    const settings = settingsOf().goals;
    const goal = await goals.create(owner, "Get better every day", "the operator");
    const redate = (turnId: string, hours: number) => goals.recordUpdate(owner, { goal: goal.id, waitsOn: { kind: "SERVER", what: `dev batch ${turnId}`, until: new Date(at + hours * 60 * MIN).toISOString() } } as never, turnId);
    for (const turnId of ["nous_turn:g1", "nous_turn:g2", "nous_turn:g3"]) {
      await goals.startTurn(owner, goal.id);
      await redate(turnId, 5);
      await goals.finishTurn(owner, goal.id, { turnId, status: "DONE", answer: "Waits on the batch.", settings });
      at += MIN;
    }
    const slept = (await repository.get(owner, goal.id))!;
    expect(slept.unchangedTurns).toBe(2);
    expect(Date.parse(slept.nextTurnAt!) - (at - MIN)).toBe(settings.backoffMinutes * MIN);
    expect(await goals.pick(owner, at, settings)).toBeNull();
    at = Date.parse(slept.waitsOn!.until!);
    expect((await goals.pick(owner, at, settings))?.id).toBe(goal.id);
    at = T0 + 5 * MIN;
    await redate("nous_turn:inbox1", 1);
    expect((await goals.pick(owner, at, settings))?.id).toBe(goal.id);
  });

  it("28/11: a PROMOTE wait ends once every ticket it names is on stable and the goal is due; one ticket short, or no ticket named, it sleeps on", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const stable = new Set<string>(["q-20261128-030434-1367"]);
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => T0, ticketOnStable: async (id) => stable.has(id) });
    const settings = settingsOf().goals;
    const sleeping = { fingerprint: "x", unchangedTurns: 2, nextTurnAt: new Date(T0 + 60 * MIN).toISOString() };
    const goal = await goals.create(owner, "Nous improves daily", "the operator");
    await repository.update(owner, goal.id, { ...sleeping, waitsOn: { kind: "PROMOTE", what: "batch aa40 (q-20261128-030434-1367, q-20261128-030737-749c), then the promote", until: null } });
    const vague = await goals.create(owner, "Token use falls", "the operator");
    await repository.update(owner, vague.id, { ...sleeping, waitsOn: { kind: "PROMOTE", what: "dev batch aa40 deploys, then the promote", until: null } });
    expect(await goals.pick(owner, T0, settings)).toBeNull();
    stable.add("q-20261128-030737-749c");
    expect((await goals.pick(owner, T0, settings))?.id).toBe(goal.id);
    expect(await repository.get(owner, goal.id)).toMatchObject({ waitsOn: null, nextTurnAt: null, unchangedTurns: 0 });
    expect((await repository.get(owner, vague.id))?.waitsOn?.kind).toBe("PROMOTE");
  });

  it("30/11: a wait with no date that nothing wakes comes back to Nous 6 h after its last turn, 2 h in Turbo; a dated one or a named ticket sleeps on", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => T0 });
    const settings = settingsOf().goals;
    const sleeping = { fingerprint: "x", unchangedTurns: 19, nextTurnAt: new Date(T0 - MIN).toISOString(), lastWorkedAt: new Date(T0 - 3 * 60 * MIN).toISOString() };
    const undated = await goals.create(owner, "Find AI sponsorships", "the operator");
    await repository.update(owner, undated.id, { ...sleeping, waitsOn: { kind: "THIRD_PARTY", what: "Together AI reply; Google thread", until: null } });
    const ticket = await goals.create(owner, "Token use falls", "the operator");
    await repository.update(owner, ticket.id, { ...sleeping, lastWorkedAt: new Date(T0 - 3 * 24 * 60 * MIN).toISOString(), waitsOn: { kind: "PROMOTE", what: "q-20261130-044152-7957 reaches stable", until: null } });
    for (const id of [undated.id, ticket.id]) await repository.update(owner, id, { fingerprint: goalFingerprint((await repository.get(owner, id))!, []) });
    // Three hours since its last turn: Turbo works it, else it sleeps like any unchanged wait.
    expect((await goals.pick(owner, T0, settings, nousPace(true)))?.id).toBe(undated.id);
    expect(await goals.pick(owner, T0, settings)).toBeNull();
    await repository.update(owner, undated.id, { nextTurnAt: new Date(T0 - MIN).toISOString(), lastWorkedAt: new Date(T0 - 7 * 60 * MIN).toISOString() });
    await repository.update(owner, ticket.id, { nextTurnAt: new Date(T0 - MIN).toISOString() });
    const picked = await goals.pick(owner, T0, settings);
    expect(picked?.id).toBe(undated.id);
    expect(renderGoalTurn(picked!, [], [], T0)).toContain("Its wait has no date and nothing wakes it");
  });

  it("operator 22/12: Turbo's goal loop is never slower than the saved one and keeps the saved settings", () => {
    const settings = settingsOf();
    expect(turboGoals({ ...settings, turboMode: false })).toBe(settings.goals);
    expect(turboGoals({ ...settings, turboMode: true })).toMatchObject({ loop: settings.goals.loop, gapSeconds: 120, backoffMinutes: 10, backoffMaxMinutes: 60 });
    expect(turboGoals({ turboMode: true, goals: { ...settings.goals, gapSeconds: 30, backoffMinutes: 5, backoffMaxMinutes: 20 } })).toMatchObject({ gapSeconds: 30, backoffMinutes: 5, backoffMaxMinutes: 20 });
  });

  it("operator 5/11 20:44 BKK: an unchanged goal gets at most 3 turns a day; a changed wait (an inbox turn read the answer) makes it due at once", async () => {
    const repository = new InMemoryNousGoalsRepository();
    let at = T0;
    const facts: Array<{ goalId: string; startedAt: string }> = [];
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => facts as never, timeZone: async () => "UTC", now: () => at });
    const settings = settingsOf().goals;
    const goal = await goals.create(owner, "Find a client for oll4.com", "the operator");
    const starts: number[] = [];
    for (const turnId of ["nous_turn:c1", "nous_turn:c2", "nous_turn:c3"]) {
      starts.push(at);
      facts.push({ goalId: goal.id, startedAt: new Date(at).toISOString() });
      await goals.startTurn(owner, goal.id);
      await goals.finishTurn(owner, goal.id, { turnId, status: "DONE", answer: "Nothing new.", settings });
      at = Date.parse((await repository.get(owner, goal.id))!.nextTurnAt!);
    }
    // A 4th turn the same day: no turn, due again a day after the oldest of the three.
    expect(await goals.pick(owner, at, settings)).toBeNull();
    expect((await repository.get(owner, goal.id))!.nextTurnAt).toBe(new Date(starts[0]! + 24 * 60 * MIN).toISOString());
    // The goal now waits on a third party and sleeps; the inbox turn that reads the answer changes its wait: due now.
    await goals.recordUpdate(owner, { goal: goal.id, waitsOn: { kind: "THIRD_PARTY", what: "the client's answer" } } as never, "nous_turn:inbox1");
    expect((await repository.get(owner, goal.id))!.nextTurnAt).toBeNull();
    expect((await goals.pick(owner, at, settings))?.id).toBe(goal.id);
  });

  it("Daily Nous errors 28/11 03:08Z: space_goal_update takes the 8-character short id a goal goes by in text", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => T0 });
    const goal = await goals.create(owner, "Sell the car by 31/12", "the operator");
    const short = goal.id.slice(0, goal.id.indexOf(":") + 9);
    expect(await goals.recordUpdate(owner, { goal: short, note: "Listed on two sites" } as never, "nous_turn:g1")).toMatchObject({ changed: ["note"] });
    expect((await repository.get(owner, goal.id))!.note).toBe("Listed on two sites");
    expect(await goals.recordUpdate(owner, { goal: "nous_goal:0000", note: "x" } as never, "nous_turn:g1")).toMatchObject({ problem: expect.stringMatching(/^No goal nous_goal:0000\./) });
  });

  it("REVIEW 6/12: an id start shared by several goals names them instead of \"No goal\"", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => T0 });
    const first = await goals.create(owner, "Sell the car", "the operator");
    const second = await goals.create(owner, "Buy a bike", "the operator");
    const outcome = await goals.recordUpdate(owner, { goal: "nous_goal:", note: "x" } as never, "nous_turn:g1") as { problem: string };
    expect(outcome.problem).toMatch(/is the start of 2 goals/);
    expect(outcome.problem).toContain(first.id);
    expect(outcome.problem).toContain(second.id);
    const unknown = await goals.recordUpdate(owner, { goal: "nous_goal:zzzzzzzz", note: "x" } as never, "nous_turn:g1") as { problem: string };
    expect(unknown.problem).toMatch(/^No goal nous_goal:zzzzzzzz\. Open goals: /);
    expect(unknown.problem).toContain(`${first.id} "`);
    expect(unknown.problem).toContain(second.id);
    // 5/12 04:29Z: "nous_goal:401b115" (7 characters) refused; a unique start of 6+ resolves.
    expect(await goals.recordUpdate(owner, { goal: first.id.slice(0, "nous_goal:".length + 7), note: "moved" } as never, "nous_turn:g1")).toMatchObject({ goal: { id: first.id } });
  });

  it("1.2.0 lab 4/11: a goal waiting on the operator is picked again once a CLI runtime turns ready (a sign-in outside the conversation)", async () => {
    const repository = new InMemoryNousGoalsRepository();
    let at = T0;
    let ready: string[] = [];
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => at, readyRuntimes: async () => ready });
    const settings = settingsOf().goals;
    const goal = await goals.create(owner, "A Claude Code pane writes lab-goal.txt", "the operator");
    await repository.update(owner, goal.id, { waitsOn: { kind: "OPERATOR", what: "the Claude Code sign-in", until: null } });
    for (const turnId of ["nous_turn:g1", "nous_turn:g2"]) {
      await goals.startTurn(owner, goal.id);
      await goals.finishTurn(owner, goal.id, { turnId, status: "DONE", answer: "Claude Code login is required.", settings });
    }
    at = Date.parse((await repository.get(owner, goal.id))!.nextTurnAt!);
    // Still signed out: no model turn, the goal sleeps again.
    expect(await goals.pick(owner, at, settings)).toBeNull();
    at = Date.parse((await repository.get(owner, goal.id))!.nextTurnAt!);
    ready = ["cli:claude"];
    expect((await goals.pick(owner, at, settings))?.id).toBe(goal.id);
  });

  it("Score first (operator 5/11 12:32 BKK): the goal whose plans cost the most Score goes first and keeps the operator's back-off (5/11 20:44); the rest keep their turns", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const at = T0;
    let points: Map<string, number> | null = null;
    const goals = createNousGoals({ repository, plans: async () => [plan("clipboard:old", 90)], turnFacts: async () => [], timeZone: async () => "UTC", now: () => at, scorePoints: () => points });
    const settings = settingsOf().goals;
    const first = await goals.create(owner, "Ship the mobile app", "the operator");
    const scoreGoal = await goals.create(owner, "Score positive, 90% load", "the operator");
    const waiting = await goals.create(owner, "Telnyx ports the number", "the operator");
    await repository.update(owner, scoreGoal.id, { planIds: ["clipboard:old"], priority: 13 });
    await repository.update(owner, waiting.id, { planIds: ["clipboard:old"], waitsOn: { kind: "THIRD_PARTY", what: "Telnyx support", until: null } });
    // No Score yet: the goal worked longest ago (none), priority as the tiebreak.
    expect((await goals.pick(owner, at, settings))?.id).toBe(first.id);
    // The 9-day plan costs −172: its goal goes first; one waiting on a third party never jumps the queue.
    points = new Map([["clipboard:old", -172], [first.id, -10], [scoreGoal.id, -20], [waiting.id, -30]]);
    expect((await goals.pick(owner, at, settings))?.id).toBe(scoreGoal.id);
    // Moved once, then unchanged twice: the gap first, then the operator's back-off for the costliest goal too (30/11: it ran unchanged every 10 min).
    await goals.startTurn(owner, scoreGoal.id);
    await goals.finishTurn(owner, scoreGoal.id, { turnId: "nous_turn:s0", status: "DONE", answer: "Linked the plan.", settings });
    expect((await repository.get(owner, scoreGoal.id))!.nextTurnAt).toBe(new Date(at + settings.gapSeconds * 1_000).toISOString());
    for (const goal of [scoreGoal, first]) for (const turnId of ["nous_turn:s1", "nous_turn:s2", "nous_turn:s3"]) {
      await goals.startTurn(owner, goal.id);
      await goals.finishTurn(owner, goal.id, { turnId, status: "DONE", answer: "Nothing moved.", settings });
    }
    // Three unchanged turns: the second step of 30 -> 120 min (doubled).
    expect((await repository.get(owner, scoreGoal.id))!.nextTurnAt).toBe(new Date(at + 2 * settings.backoffMinutes * 60_000).toISOString());
    expect((await goals.pick(owner, at + settings.gapSeconds * 1_000, settings))?.id).not.toBe(scoreGoal.id);
    expect((await goals.pick(owner, at + 2 * settings.backoffMinutes * 60_000, settings))?.id).toBe(scoreGoal.id);
    expect(Date.parse((await repository.get(owner, first.id))!.nextTurnAt!)).toBeGreaterThan(at + settings.gapSeconds * 1_000);
    // 13/11 (stable showed "next turn in 23.1 h"): a sleep stored earlier and the 3-a-day cap never hold the costliest goal past the longest back-off.
    await repository.update(owner, scoreGoal.id, { nextTurnAt: new Date(at + 23 * 3_600_000).toISOString() });
    const longest = Date.parse((await repository.get(owner, scoreGoal.id))!.lastWorkedAt!) + settings.backoffMaxMinutes * 60_000;
    expect(await goals.nextDue(owner, at, settings)).toBeLessThanOrEqual(longest);
    expect((await goals.pick(owner, longest, settings))?.id).toBe(scoreGoal.id);
  });

  it("each plan and goal carries its own points of the newest Score, whatever its words say (Φ6 (39))", async () => {
    const { goalScorePoints } = await import("../src/nous/goals.js");
    const tile = (key: string, items: { id: string; label: string; points: number }[]) => ({ key, items });
    const score = { score: -493, tiles: [tile("plans", [{ id: "clipboard:p", label: "P", points: -40 }]),
      tile("goals", [{ id: "nous_goal:s", label: "θελω να τρεχεις στο 80% load και να εχεις παντα θετικο προσιμο στο score", points: -6 }, { id: "nous_goal:o", label: "Ship", points: -9 }])] };
    expect([...goalScorePoints(score as never)]).toEqual([["clipboard:p", -40], ["nous_goal:s", -6], ["nous_goal:o", -9]]);
    expect(goalScorePoints({ ...score, score: 5 } as never).get("nous_goal:s")).toBe(-6);
  });

  it("runs only while Nous is on, the loop is on, the model is not paused and the spend mode is not CRITICAL; LOW runs it on the goal model; a reset resumes it", async () => {
    const f = fixture([], { mode: "CRITICAL" });
    const goal = await f.service.createGoal(owner, "Keep every pane unblocked");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reasons(f)).toEqual([]);
    expect((await f.service.state(owner)).goals).toMatchObject({ active: 1, held: expect.stringContaining("CRITICAL") });
    // LOW runs it, on the configured goal model (never the cheaper one); a reset (the token transition calls the tick) resumes it.
    f.state.mode = "LOW";
    expect(nousTokenModel(f.state.settings, "GOAL", "LOW")).toEqual({ model: "gpt-6-astra", effort: "high" });
    expect(nousTokenModel(f.state.settings, "INBOX", "LOW")).toEqual({ model: "gpt-6.1-sol", effort: "medium" });
    await f.service.goalTick(owner);
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    await f.service.idle(owner);
    // Loop off, Nous off, a paused goal: nothing starts; the view says why.
    f.clock.advance(MIN);
    await f.service.saveSettings(owner, { goals: { ...f.state.settings.goals, loop: false } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reasons(f)).toHaveLength(1);
    expect((await f.service.goalsView(owner)).loop).toMatchObject({ on: false, held: expect.stringContaining("goal loop is off") });
    await f.service.saveSettings(owner, { goals: { ...f.state.settings.goals, loop: true }, enabled: false });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reasons(f)).toHaveLength(1);
    expect((await f.service.state(owner)).goals?.held).toContain("Nous is off");
    await f.service.editGoal(owner, goal.id, { status: "PAUSED" });
    await f.service.saveSettings(owner, { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reasons(f)).toHaveLength(1);
    expect((await f.service.state(owner)).goals).toEqual({ active: 0, nextAt: null, held: null });
    // Resumed: due now. The operator's Stop backs it off one period.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    f.requests.length = 0;
    void gate;
    const steps: Step[] = [async (_input, service) => new Promise((resolve) => { const stop = () => resolve({ text: "stopped", isError: true }); setTimeout(() => { if (service.stop(owner)) stop(); }, 20); })];
    const g = fixture(steps);
    const second = await g.service.createGoal(owner, "A goal the operator stops");
    await vi.waitFor(() => expect(reasons(g)).toEqual(["GOAL"]));
    await g.service.idle(owner);
    expect((await g.goalOf(second.id)).nextTurnAt).toBe(new Date(T0 + 30 * MIN).toISOString());
    expect((await g.goalsRepository.listEvents(owner, [second.id], 5))[0]).toMatchObject({ kind: "TURN", text: expect.stringContaining("STOPPED") });
    release();
    await f.service.editGoal(owner, goal.id, { status: "ACTIVE" });
    await vi.waitFor(() => expect(reasons(f)).toEqual(["GOAL"]));
    await f.service.idle(owner);
    expect((await f.goalsRepository.listEvents(owner, [goal.id], 10)).map((event) => event.kind)).toEqual(["TURN", "RESUMED", "PAUSED", "TURN", "CREATED"]);
  });
});

describe("Nous goals: tools, world and persona", () => {
  const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
  it("review 05/12: a string waitsOn is refused with the object shape, not only \"expected object\"", async () => {
    const tools = createNousTools({ goals: { list: async () => [], recordUpdate: async () => { throw new Error("not reached"); } } } as unknown as NousToolDeps);
    const refused = await tools.execute("space_goal_update", { goal: "nous_goal:abcdef12", waitsOn: "the operator's approval" }, ctx);
    expect(refused).toMatchObject({ ok: false });
    // 0ecff4a8: free words become {what}, so the refusal names the kinds on waitsOn.kind.
    expect(refused.result).toContain('waitsOn.kind: Invalid option: expected one of "OPERATOR"|"DATE"|');
  });
  it("queue items 846 + 915: a time wait over an hour that names no real hold runs now; a window, a reset, 30 minutes or a given reason are kept", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "Asia$1Jakarta", now: () => Date.now() });
    const set: Array<{ note?: string }> = [];
    const tools = createNousTools({ ownerTimeZone: async () => "Asia$1Jakarta",
      followups: { run: async (_who: string, args: { note?: string }) => { set.push(args); return { ok: true, display: "Follow-up set", result: "set" }; } },
      plans: { get: async () => null, list: async () => [], update: async (_who: string, id: string, input: object) => ({ id, source: "PLAN", title: "Pilot", steps: [], ...input }) }, // plan_update now runs past its wait note
      goals: { list: (who, options) => goals.list(who, options), recordUpdate: (who, args, turnId) => goals.recordUpdate(who, args, turnId) } } as unknown as NousToolDeps);
    const in6h = new Date(Date.now() + 6 * 3_600_000).toISOString();
    const noted = await tools.execute("space_nous_followup", { op: "add", note: "check Kate's X session", at: in6h }, ctx);
    expect(noted).toMatchObject({ ok: true, display: "Follow-up set" });
    expect(noted.result).toMatch(/^set\n\n(From your memory: )?Run it now: "check Kate's X session" gives no waitsOn/);
    // 5/11: a goal's own cadence ("a list every 3 hours", «ανά 3 ώρες») is a real hold.
    for (const note of ["public-host reboot window 04:30-05:00", "API allowance reset 00:00 UTC", "Επόμενη λίστα εκκρεμοτήτων 21:05 Τζακάρτα (κανόνας: το πολύ μία λίστα ανά 3 ώρες)", "next pendings list, every 3 hours"]) {
      expect(await tools.execute("space_nous_followup", { op: "add", note, at: in6h, waitsOn: "TIME" }, ctx), note).toMatchObject({ ok: true });
    }
    expect(await tools.execute("space_nous_followup", { op: "add", note: "check Kate's X session", inMinutes: 30 }, ctx)).toMatchObject({ ok: true });
    expect(await tools.execute("space_nous_followup", { op: "add", note: "check Kate's X session", at: in6h, waitsOn: "THIRD_PARTY", reason: "X locks the account for 6 hours after a failed sign-up" }, ctx)).toMatchObject({ ok: true });
    expect(set.map((args) => args.note)).toEqual([`check Kate's X session ${NO_HOLD_MARK}`, "public-host reboot window 04:30-05:00", "API allowance reset 00:00 UTC", "Επόμενη λίστα εκκρεμοτήτων 21:05 Τζακάρτα (κανόνας: το πολύ μία λίστα ανά 3 ώρες)",
      "next pendings list, every 3 hours", "check Kate's X session",
      "check Kate's X session (wait reason: X locks the account for 6 hours after a failed sign-up)"]);
    // The same rule on a plan's and a goal's DATE wait; the reason stays in the wait.
    expect((await tools.execute("space_plan_update", { plan: "clipboard:abcdefgh", waitsOn: { kind: "DATE", what: "verify the pilot send", until: in6h } }, ctx)).result)
      .toContain("Run it now: ");
    const goal = await goals.create(owner, "Ship public Nous", "the operator");
    expect(await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "read the lab results", until: in6h } }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining("Run it now: ") });
    expect((await repository.get(owner, goal.id))!.waitsOn).toMatchObject({ what: "read the lab results" });
    // 22/11 REVIEW (3 of 27 deferrals could have run): a DATE wait with no time is refused too unless it declares its hold or a reason is given.
    expect((await tools.execute("space_plan_update", { plan: "clipboard:abcdefgh", waitsOn: { kind: "DATE", what: "verify the pilot send", until: null } }, ctx)).result)
      .toContain("Run it now: ");
    expect(await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "read the lab results", until: null } }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining("Run it now: ") });
    expect(await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "read the lab results after the API allowance reset", until: null, hold: "QUOTA_RESET" } }, ctx)).toMatchObject({ ok: true, result: expect.not.stringContaining("Run it now") });
    expect(await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "read the lab results", until: in6h }, reason: "the lab VM boots at night" }, ctx)).toMatchObject({ ok: true });
    expect((await repository.get(owner, goal.id))!.waitsOn).toMatchObject({ what: "read the lab results (reason: the lab VM boots at night)" });
    // 14/11 REVIEW item 6: a wait whose time already passed is refused, even with a hold in its words or a reason.
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const over = await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "morning batch 09:00 (operator)", until: past }, reason: "batch" }, ctx);
    expect(over.result).toContain("Run it now: ");
    expect(over.result).toContain(`${past} already passed`);
  });

  it("1057 (13/11 REVIEW): a plan's or goal's DATE wait on a ticket or on its working pane's job wakes Nous when the job ends; other waits keep their time", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "Asia$1Jakarta", now: () => Date.now() });
    const in6h = new Date(Date.now() + 6 * 3_600_000).toISOString();
    const plan = { id: "clipboard:plan1057", source: "PLAN", title: "Cut", executionStatus: "IN_PROGRESS", progressPercentage: 40, roomId: "room:main0001", paneId: "pane:hugo0001",
      steps: [{ order: 1, title: "Cut", status: "IN_PROGRESS" }, { order: 2, title: "Verify", status: "PENDING" }], waitsOn: null } as unknown as ClipboardItem;
    const hugo = { id: "pane:hugo0001", roomId: "room:main0001", paneName: "Hugo", isClosed: false } as unknown as Pane;
    let state = "RUNNING";
    const set: Array<{ args: { note?: string; ticket?: string }; pane: { paneId: string } | null }> = [];
    const tools = createNousTools({ ownerTimeZone: async () => "Asia$1Jakarta", listPanes: async () => [hugo], inspectPane: async () => ({ state }),
      plans: { get: async () => plan, update: async (_who: string, _id: string, input: { waitsOn?: unknown }) => Object.assign(plan, input) },
      followups: { run: async (_who: string, args: { note?: string; ticket?: string }, pane: { paneId: string } | null) => { set.push({ args, pane }); return { ok: true, display: "Follow-up set", result: "set" }; } },
      goals: { list: (who, options) => goals.list(who, options), recordUpdate: (who, args, turnId) => goals.recordUpdate(who, args, turnId) } } as unknown as NousToolDeps);
    const onTicket = await tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "DATE", what: "verify after q-20261113-061804-f3cc deploys", until: in6h } }, ctx);
    expect(onTicket.result).toContain("It wakes you when ticket q-20261113-061804-f3cc ends, before that time.");
    expect(set[0]).toMatchObject({ args: { op: "add", ticket: "q-20261113-061804-f3cc" }, pane: null });
    expect(set[0]!.args.note).toMatch(/^Plan clipboard:plan1057 waits until .* that job ended, so check it and continue now/);
    // PwkYdTi30QkQ "until CUT DONE": the plan's own pane works on the job, so its finishing wakes Nous.
    const onPane = await tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "DATE", what: "the cut is still running", until: in6h, hold: "PANE_TURN" } }, ctx);
    expect(onPane.result).toContain("It wakes you when Hugo finishes");
    expect(set[1]).toMatchObject({ args: { op: "add" }, pane: { paneId: "pane:hugo0001" } });
    expect(set[1]!.args).not.toHaveProperty("ticket");
    state = "IDLE";
    expect((await tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "DATE", what: "the cut is still running", until: in6h, hold: "PANE_TURN" } }, ctx)).result).not.toContain("It wakes you");
    expect((await tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "DATE", what: "public-host reboot window 04:30-05:00", until: in6h } }, ctx)).result).not.toContain("It wakes you");
    const goal = await goals.create(owner, "Ship public Nous", "the operator");
    expect((await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "ticket q-20261113-061804-f3cc deploys", until: in6h } }, ctx)).result)
      .toContain("It wakes you when ticket q-20261113-061804-f3cc ends");
    expect(set).toHaveLength(3);
    expect(set[2]!.args.note).toMatch(/^Goal nous_goal:/);
  });

  it("keeps a long note and criteria whole (31/10), and reads a waitsOn.until without an offset in the operator's zone, a date alone at 09:00 (R11-2 (2))", async () => {
    // REVIEW 29/10: 7 of 71 space_goal_update calls on 28/10 failed whole with "invalid arguments".
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "Asia$1Jakarta", now: () => T0 });
    const tools = createNousTools({ ownerTimeZone: async () => "Asia$1Jakarta",
      goals: { list: (who, options) => goals.list(who, options), recordUpdate: (who, args, turnId) => goals.recordUpdate(who, args, turnId) } } as unknown as NousToolDeps);
    const goal = await goals.create(owner, "Ship public Nous", "the operator");
    const long = "Worked the lab plan; the CLI container builds; next the fresh install. ".repeat(40);
    const noted = await tools.execute("space_goal_update", { goal: goal.id, note: long, criteria: long }, ctx);
    expect(noted.ok).toBe(true);
    expect(noted.result).not.toContain("Clipped to fit");
    expect((await repository.get(owner, goal.id))!).toMatchObject({ note: long.trim(), criteria: long.trim() });
    await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "the 1.1.10 train", until: "2099-10-30T14:00" }, reason: "the train ships then" }, ctx);
    expect((await repository.get(owner, goal.id))!.waitsOn).toMatchObject({ until: "2099-10-30T07:00:00.000Z" });
    await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "the lab", until: "2099-10-31" }, reason: "the lab boots then" }, ctx);
    expect((await repository.get(owner, goal.id))!.waitsOn).toMatchObject({ until: "2099-10-31T02:00:00.000Z" });
    // A limit's date reads the same way (plan clipboard:ESIzQb7rHGQM); null clears it.
    await tools.execute("space_goal_update", { goal: goal.id, limit: { kind: "DATE", until: "2026-11-30" } }, ctx);
    expect((await repository.get(owner, goal.id))!.limit).toEqual({ kind: "DATE", until: "2026-11-30T02:00:00.000Z" });
    expect(await tools.execute("space_goal_update", { goal: goal.id, limit: null }, ctx)).toMatchObject({ ok: true, display: expect.stringContaining("limit no limit") });
    expect((await repository.get(owner, goal.id))!.limit).toBeNull();
    // A limit written as text (clean install 22/11, free model) is read: a date, JSON, or a target's words.
    await tools.execute("space_goal_update", { goal: goal.id, limit: "2026-11-29" }, ctx);
    expect((await repository.get(owner, goal.id))!.limit).toEqual({ kind: "DATE", until: "2026-11-29T02:00:00.000Z" });
    await tools.execute("space_goal_update", { goal: goal.id, limit: "{\"kind\":\"TARGET\",\"what\":\"two steps tried\"}" }, ctx);
    expect((await repository.get(owner, goal.id))!.limit).toEqual({ kind: "TARGET", what: "two steps tried" });
    await tools.execute("space_goal_update", { goal: goal.id, limit: "both steps done this week" }, ctx);
    expect((await repository.get(owner, goal.id))!.limit).toEqual({ kind: "TARGET", what: "both steps done this week" });
    // DEV3D-008: words for no limit clear it; a date followed by words is a target, not a DATE the schema refuses.
    await tools.execute("space_goal_update", { goal: goal.id, limit: "none" }, ctx);
    expect((await repository.get(owner, goal.id))!.limit).toBeNull();
    expect(await tools.execute("space_goal_update", { goal: goal.id, limit: "2026-12-31 100 licences" }, ctx)).toMatchObject({ ok: true });
    expect((await repository.get(owner, goal.id))!.limit).toEqual({ kind: "TARGET", what: "2026-12-31 100 licences" });
    await tools.execute("space_goal_update", { goal: goal.id, limit: null }, ctx);
    // An offset stays as written; something that is no date still fails, naming the field.
    await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "the lab", until: "2099-10-31T09:00:00+02:00" }, reason: "the lab boots then" }, ctx);
    expect((await repository.get(owner, goal.id))!.waitsOn).toMatchObject({ until: "2099-10-31T09:00:00+02:00" });
    expect(await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "DATE", what: "the lab", until: "tomorrow" } }, ctx))
      .toMatchObject({ ok: false, display: expect.stringContaining("invalid waitsOn.until") });
  });

  it("lists the goals and records Nous's update; ACHIEVED needs evidence and a closed goal is the operator's; helpers read but never update", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [plan("clipboard:plan00000001", 40)], turnFacts: async () => [], timeZone: async () => "UTC", now: () => T0 });
    const tools = createNousTools({ goals: { list: (who, options) => goals.list(who, options), recordUpdate: (who, args, turnId) => goals.recordUpdate(who, args, turnId) } } as unknown as NousToolDeps);
    const goal = await goals.create(owner, "Reach 1,000 GitHub stars", "the operator");
    // Operator 1/11 03:39 BKK: no limit, no percentage.
    expect((await tools.execute("space_goals", {}, ctx)).result).toContain(`[${goal.id}] ACTIVE (priority 1)\nThe operator's words:\n"""\nReach 1,000 GitHub stars\n"""\nAchieved when: not written yet\nLimit: none (no progress percentage)`);
    expect((await tools.execute("space_goal_update", { goal: goal.id, achieved: { evidence: "yes" } }, ctx)).ok).toBe(false);
    expect((await tools.execute("space_goal_update", { goal: goal.id, text: "other words" }, ctx)).ok).toBe(false);
    // A goal's wait is whole since 31/10 (queue item 45e clipped it at 200).
    const longWait = await tools.execute("space_goal_update", { goal: goal.id, waitsOn: { kind: "THIRD_PARTY", what: "GitHub's trending list ".repeat(12) } }, ctx);
    expect(longWait).toMatchObject({ ok: true });
    expect(longWait.result).not.toContain("Clipped");
    // Progress without a limit is not kept; the rest of the update is.
    const unlimited = await tools.execute("space_goal_update", { goal: goal.id, progress: 30, planIds: ["clipboard:plan00000001"], waitsOn: { kind: "THIRD_PARTY", what: "GitHub's trending list" } }, ctx);
    expect(unlimited).toMatchObject({ ok: true, display: expect.stringContaining("not kept: progress") });
    expect((await repository.get(owner, goal.id))!.progress).toBe(0);
    expect(await tools.execute("space_goal_update", { goal: goal.id, progress: 30 }, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("only with a limit") });
    const updated = await tools.execute("space_goal_update", { goal: goal.id, limit: { kind: "TARGET", what: "1,000 stars on GitHub" }, progress: 30 }, ctx);
    expect(updated).toMatchObject({ ok: true, display: expect.stringContaining("progress 0% → 30%") });
    expect(updated.display).toContain("limit target: 1,000 stars on GitHub");
    expect((await tools.execute("space_goals", {}, ctx)).result).toContain(`[${goal.id}] ACTIVE 30% (priority 1)`);
    expect((await tools.execute("space_goals", {}, ctx)).result).toContain("Limit: target: 1,000 stars on GitHub");
    expect((await tools.execute("space_goal_update", { goal: goal.id, progress: 30 }, ctx)).ok).toBe(false);
    const done = await tools.execute("space_goal_update", { goal: goal.id, achieved: { evidence: "github.com/oll4com/spaceapp shows 1,004 stars on 2026-11-20" } }, ctx);
    expect(done).toMatchObject({ ok: true, display: expect.stringContaining("Achieved goal") });
    expect(await repository.get(owner, goal.id)).toMatchObject({ status: "ACHIEVED", progress: 100, waitsOn: null, achievedAt: new Date(T0).toISOString() });
    expect((await tools.execute("space_goal_update", { goal: goal.id, note: "more" }, ctx))).toMatchObject({ ok: false, result: expect.stringContaining("ACHIEVED") });
    expect((await tools.execute("space_goals", {}, ctx)).result).toContain("No active or paused goals; space_goals {\"includeClosed\": true}");
    expect((await tools.execute("space_goals", { includeClosed: true }, ctx)).result).toContain(`[${goal.id}] ACHIEVED`);
    expect((await tools.execute("space_goals", { includeClosed: true }, ctx)).result).toContain("ACHIEVED 100%");
    // The operator reopens it; Nous's note works again and the progress stays below 100.
    expect(await goals.edit(owner, goal.id, { status: "ACTIVE" }, "the operator")).toMatchObject({ status: "ACTIVE", progress: 99, evidence: null, achievedAt: null });
    expect((await tools.execute("space_goal_update", { goal: goal.id, note: "Reopened: the count dropped." }, ctx)).ok).toBe(true);
    const names = nousToolDefinitions({ copilots: false }).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["space_goals", "space_goal_update"]));
    expect(NOUS_SUBAGENT_EXCLUDED.has("space_goal_update")).toBe(true);
    expect(NOUS_SUBAGENT_EXCLUDED.has("space_goals")).toBe(false);
  });

  it("pins the goals right after the operator's facts in the world, as Nous's purpose, and the turn text orders the next concrete move", () => {
    const goal: NousGoal = { id: "nous_goal:abcdef123456", ownerUserId: owner, text: "Sell 100 licences", status: "ACTIVE", priority: 1, progress: 20, criteria: "100 paid licences", planIds: ["clipboard:plan00000001"],
      waitsOn: { kind: "THIRD_PARTY", what: "Stripe's review", until: null }, note: "Pricing page done.", evidence: null, lastWorkedAt: new Date(T0 - 5 * MIN).toISOString(), nextTurnAt: new Date(T0 + 15 * MIN).toISOString(),
      limit: { kind: "DATE", until: "2026-12-31T16:59:00.000Z" }, fingerprint: "f", unchangedTurns: 1, createdAt: new Date(T0 - 60 * MIN).toISOString(), updatedAt: new Date(T0).toISOString(), achievedAt: null };
    const paused = { ...goal, id: "nous_goal:paused000001", status: "PAUSED" as const, text: "Later", limit: null };
    const section = renderGoals([goal, paused], T0);
    // Token audit 10/12: the world keeps the operator's words and the wait; criteria, limit, plans and notes are space_goals' and the goal turn's.
    expect(section).toContain("## Goals (the operator's standing objectives, in priority order: your purpose; every turn serves them; their words are whole here; space_goals reads each goal's criteria, limit, plans and notes)");
    expect(section).toContain(['### [nous_goal:abcdef123456] ACTIVE 20% · priority 1', '"""', "Sell 100 licences", '"""', "Waits on THIRD_PARTY: Stripe's review"].join("\n"));
    expect(section).not.toContain("Achieved when");
    expect(renderGoalTurn(goal, [], [plan("clipboard:plan00000001", 40)], T0, "Asia$1Jakarta")).toContain(["Achieved when: 100 paid licences", "Limit: by 2026-12-31 23:59", 'Plans: "Plan 1" 40% IN_PROGRESS'].join("\n"));
    // Operator 1/11 03:39 BKK: a goal without a limit shows no percentage.
    expect(section).toContain('### [nous_goal:paused000001] PAUSED · priority 1\n"""\nLater\n"""');
    expect(renderGoals([], T0)).toContain("no active goal (the operator sets one with /goal)");
    // W49 step 1: from 2 days before its date limit an ACTIVE goal orders one question; overdue says so; a farther limit or a paused goal says nothing.
    expect(section).not.toContain("ask the operator once");
    const soon = { ...goal, limit: { kind: "DATE" as const, until: new Date(T0 + 30 * 60 * MIN).toISOString() } };
    expect(renderGoals([soon], T0)).toContain(" · due in 30 h: unless it is achieved, ask the operator once (space_ask_operator, one decision for this goal alone)");
    expect(renderGoals([{ ...soon, limit: { kind: "DATE" as const, until: new Date(T0 - 3 * 60 * MIN).toISOString() } }], T0)).toContain(" · overdue 3 h: unless it is achieved");
    expect(renderGoals([{ ...soon, status: "PAUSED" as const }], T0)).not.toContain("ask the operator once");
    const world = renderNousWorld({ rooms: [], notifications: [], plans: [], tasks: [], trains: "", decisions: [], notes: [], now: new Date(T0).toISOString(), operatorFacts: "## Operator facts\n- rule", goals: section });
    expect(world.indexOf("## Operator facts")).toBeLessThan(world.indexOf("## Goals"));
    expect(world.indexOf("## Goals")).toBeLessThan(world.indexOf("## Rooms and panes"));
    const turn = renderGoalTurn(goal, [paused], [], T0);
    expect(turn).toContain('Other active goals (each gets its own turns; serve the higher one when they collide; space_goals reads their words): [nous_goal:paused000001]\n');
    expect(renderGoalTurn(paused, [goal], [], T0)).toContain("space_goals reads their words): [nous_goal:abcdef123456] 20%\n");
    expect(turn).toContain("# Goal turn (from Space, not the operator): work this goal now");
    expect(turn).toContain("Decide the next concrete move");
    expect(turn).toContain("Mark it achieved (space_goal_update achieved {evidence}) only when the criteria hold");
    expect(turn).toContain("The gates stand: RELEASE, DESTRUCTIVE, EXTERNAL and DIRECTION");
    expect(NOUS_PERSONA).toContain("The ACTIVE goals are your purpose");
    expect(NOUS_PERSONA).toContain("The gates do not change");
    // The fingerprint follows the goal's state and its plans' progress.
    const a = goalFingerprint(goal, [plan("clipboard:plan00000001", 40)]);
    expect(goalFingerprint(goal, [plan("clipboard:plan00000001", 50)])).not.toBe(a);
    // A rewritten note or a reworded wait moved nothing (plan clipboard:ctqx7SPqkWR2 step 2); another kind of wait did.
    expect(goalFingerprint({ ...goal, note: "other" }, [plan("clipboard:plan00000001", 40)])).toBe(a);
    const waiting = { ...goal, waitsOn: { kind: "THIRD_PARTY" as const, what: "NVIDIA support's reply", until: null } };
    expect(goalFingerprint({ ...waiting, waitsOn: { ...waiting.waitsOn, what: "NVIDIA has not answered yet (checked 11:00)" } }, [plan("clipboard:plan00000001", 40)])).toBe(goalFingerprint(waiting, [plan("clipboard:plan00000001", 40)]));
    expect(goalFingerprint({ ...waiting, waitsOn: { ...waiting.waitsOn, kind: "OPERATOR" } }, [plan("clipboard:plan00000001", 40)])).not.toBe(goalFingerprint(waiting, [plan("clipboard:plan00000001", 40)]));
    expect(goalFingerprint({ ...goal, lastWorkedAt: null, nextTurnAt: null }, [plan("clipboard:plan00000001", 40)])).toBe(a);
  });

  it("shows the operator's long goal text and long criteria whole in the world and in space_goals, and the note whole, with no world cut (operator 27/10 20:47, 31/10)", async () => {
    // Goal d844e0cc's text stopped at "αρα σ…" and goal 91e45be1's criteria at "Μετράει ΚΑΘ…" before this fix.
    const text = `Κλείσε κάθε παράθυρο και pane που τελείωσε τη δουλειά του, αφού σώσει στη μνήμη, άρα σ${"ε όλα τα rooms ".repeat(160)}ΤΕΛΟΣ-ΣΤΟΧΟΥ`;
    const criteria = `Μετράει ΚΑΘΕ pane: ${"ανοιχτό pane χωρίς δουλειά για 30 λεπτά, ".repeat(42)}ΤΕΛΟΣ-ΚΡΙΤΗΡΙΩΝ`;
    const note = `Έκλεισα 4 panes. ${"x".repeat(1_000)}`;
    const long: NousGoal = { id: "nous_goal:d844e0cc0000", ownerUserId: owner, text, status: "ACTIVE", priority: 1, progress: 30, criteria, planIds: [], waitsOn: null, note, evidence: null,
      lastWorkedAt: new Date(T0 - MIN).toISOString(), nextTurnAt: null, fingerprint: null, unchangedTurns: 0, createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString(), achievedAt: null };
    const second: NousGoal = { ...long, id: "nous_goal:91e45be10000", priority: 2, text: `${text} (δεύτερος)` };
    const section = renderGoals([long, second], T0);
    expect(text.length).toBeGreaterThan(2_000);
    expect(criteria.length).toBeGreaterThan(2_000 - 500);
    expect(section).toContain(text);
    expect(section).toContain(`${text} (δεύτερος)`);
    // The criteria and Nous's note whole in the goal's own turn (operator 31/10: until then cut at 400 characters); the world names space_goals for them.
    expect(renderGoalTurn(long, [], [], T0)).toContain(`Achieved when: ${criteria}`);
    expect(renderGoalTurn(long, [], [], T0)).toContain(`"Έκλεισα 4 panes. ${"x".repeat(1_000)}"`);
    // No section is cut (operator 31/10 «Βγάλε όλα τα όρια»): the goals, an 80,000-character train list and the notes all stay whole.
    const world = renderNousWorld({ rooms: [], notifications: [], plans: [], tasks: [], trains: "t".repeat(80_000), decisions: [], now: new Date(T0).toISOString(), goals: section,
      notes: [{ key: "plan-map", text: "Answer first.", updatedAt: new Date(T0).toISOString() }] });
    expect(world).toContain("t".repeat(80_000));
    expect(world).toContain(text);
    expect(world).toContain("## Your notes");
    expect(world).toContain("Answer first.");
    // space_goals answers every field whole, past the tools' usual 12,000 characters.
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => T0 });
    for (let index = 0; index < 4; index += 1) {
      const created = await goals.create(owner, `${text} #${index}`, "the operator");
      await repository.update(owner, created.id, { criteria, note });
    }
    const tools = createNousTools({ goals: { list: (who, options) => goals.list(who, options), recordUpdate: (who, args, turnId) => goals.recordUpdate(who, args, turnId) } } as unknown as NousToolDeps);
    const read = await tools.execute("space_goals", {}, { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" });
    expect(read.result.length).toBeGreaterThan(12_000);
    for (let index = 0; index < 4; index += 1) expect(read.result).toContain(`${text} #${index}`);
    expect(read.result).toContain(`Achieved when: ${criteria}`);
    expect(read.result).toContain(`Note: ${note}`);
  });
});

describe("Nous goals routes", () => {
  const sessionSecret = "nous-goals-secret-with-enough-length";
  const apps: FastifyInstance[] = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });
  const headers = (id: string, role: "ADMIN" | "OPERATOR" = "ADMIN") => {
    const user = { id, email: "space@space.local", role };
    const session = id === "user:operator-proof" ? signSessionWithTtl(user, sessionSecret, 120) : signSession(user, sessionSecret);
    return { cookie: `space_session=${session}`, "x-space-csrf-token": createCsrfToken(session, sessionSecret)! };
  };

  it("lets a person add, edit, reorder and delete goals, refuses proof sessions, and takes /goal from the chat", async () => {
    const store = new InMemorySpaceStore();
    const app = await createApp({ store, auth: { sessionSecret, devLogin: false, secureCookies: false }, nousRunner: async () => ({ text: "Moved.", isError: false }) });
    apps.push(app);
    const operator = headers("user:operator");
    const proof = headers("user:operator-proof");
    expect((await app.inject({ method: "POST", url: "/api/nous/goals", headers: proof, payload: { text: "x" } })).statusCode).toBe(403);
    const created = await app.inject({ method: "POST", url: "/api/nous/goals", headers: operator, payload: { text: "Sell 100 licences" } });
    expect(created.statusCode).toBe(201);
    const first = created.json().goal.id as string;
    // /goal in the chat from a proof session is refused; from the operator it is a goal too.
    expect((await app.inject({ method: "POST", url: "/api/nous/messages", headers: proof, payload: { content: "/goal An agent's goal" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/nous/messages", headers: operator, payload: { content: "/goal Get an interview a week" } })).statusCode).toBe(202);
    const view = (await app.inject({ method: "GET", url: "/api/nous/goals", headers: operator })).json().view;
    expect(view.goals.map((goal: { text: string; priority: number }) => [goal.text, goal.priority])).toEqual([["Sell 100 licences", 1], ["Get an interview a week", 2]]);
    expect(view.loop).toMatchObject({ on: false, held: expect.stringContaining("Nous is off") });
    expect((await app.inject({ method: "PATCH", url: `/api/nous/goals/${first}`, headers: proof, payload: { status: "PAUSED" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PATCH", url: `/api/nous/goals/${first}`, headers: operator, payload: { status: "PAUSED", text: "Sell 200 licences" } })).json().goal).toMatchObject({ status: "PAUSED", text: "Sell 200 licences" });
    expect((await app.inject({ method: "PATCH", url: `/api/nous/goals/${first}`, headers: operator, payload: {} })).statusCode).toBe(422);
    const second = view.goals[1].id as string;
    // Its work history (plan clipboard:jNDx8l-vMEl9): the goal's own changes until its turns do work; a goal of nobody's is 404.
    const history = (await app.inject({ method: "GET", url: `/api/nous/goals/${second}/history`, headers: operator })).json();
    expect(history).toMatchObject({ entries: [{ kind: "GOAL", title: "Set by the operator: \"Get an interview a week\"" }], hasMore: false, counts: { GOAL: 1 } });
    expect((await app.inject({ method: "GET", url: `/api/nous/goals/${second}/history?kind=NOISE`, headers: operator })).statusCode).toBe(422);
    expect((await app.inject({ method: "GET", url: "/api/nous/goals/nous_goal:nobody000001/history", headers: operator })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/nous/goals/reorder", headers: operator, payload: { ids: [second] } })).json().goals.map((goal: { id: string }) => goal.id)).toEqual([second, first]);
    expect((await app.inject({ method: "DELETE", url: `/api/nous/goals/${first}`, headers: proof })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url: `/api/nous/goals/${first}`, headers: operator })).json()).toEqual({ removed: true });
    expect((await app.inject({ method: "DELETE", url: `/api/nous/goals/${first}`, headers: operator })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/nous", headers: operator })).json().state.goals).toMatchObject({ active: 1 });
    // The loop's policy is the operator's: a proof session cannot change it.
    expect((await app.inject({ method: "PATCH", url: "/api/nous/settings", headers: proof, payload: { goals: { loop: false, gapSeconds: 60, backoffMinutes: 15, backoffMaxMinutes: 60, unchangedTurns: 3 } } })).statusCode).toBe(403);
  });
});
