import { describe, expect, it } from "vitest";
import type { ClipboardItem, Pane } from "@space/contracts";
import { InMemoryNousPlanMarksRepository, type PaneReport } from "@space/db";
import type { DashboardAgentsSample } from "../src/room-routes.js";
import { hiddenRoomPlans, nousPlanActivity, planFingerprint, plansOnHiddenPanes, renderNousPlanActivity, renderStandingPlansPrompt } from "../src/nous/stalled-plans.js";

// Stalled plans (plan clipboard:8s0ZNiO3q5ZT S4; standing orders 2026-10-21).
const at = (time: string) => `2026-10-17T${time}:00.000Z`;
const plan = (id: string, title: string, percent: number, paneId: string | null, lastProgressAt = at("02:00"), extra: Partial<ClipboardItem> = {}) =>
  ({ id, title, text: title, progressPercentage: percent, paneId, lastProgressAt, createdAt: at("01:00"), executionStatus: "IN_PROGRESS", steps: [], ...extra }) as unknown as ClipboardItem;
const pane = (id: string, paneName: string) => ({ id, paneName, title: paneName }) as unknown as Pane;
const sample = (entries: Array<[Pane, string, string]>): DashboardAgentsSample => ({
  data: entries.map(([entry]) => entry), sampledAt: at("10:00"),
  activity: Object.fromEntries(entries.map(([entry, status]) => [entry.id, status])) as never,
  details: Object.fromEntries(entries.map(([entry, status, since]) => [entry.id, { status, since, source: "native" }])) as never
});
const report = (paneId: string, time: string, summary: string): PaneReport =>
  ({ id: `report:${paneId}`, roomId: "room:main0001", paneId, at: at(time), source: "AUTO", status: "TURN_END", summary, planId: null, step: null, percent: null, ticket: null, next: null, needs: null, body: null });

describe("stalled plans", () => {
  it("knows when each plan last moved (its percentage or a step's status), not when progress was last written", async () => {
    const marks = new InMemoryNousPlanMarksRepository();
    const samples = [{ sample: sample([[pane("pane:andy0001", "Andy"), "idle", at("08:00")]]) }];
    const steps = (status: string) => [{ id: "step-1", order: 1, title: "Build", status, progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }] as never;
    const first = await nousPlanActivity({ owner: "user:operator", plans: [plan("clipboard:a", "Alpha", 40, "pane:andy0001", at("02:00"), { steps: steps("PENDING") })], samples, marks, now: new Date(at("09:00")) });
    expect(first[0]).toMatchObject({ changedAt: at("02:00"), hours: 7, stalled: true, reason: "unchanged 7 h", status: "IN_PROGRESS", nextStep: "1. Build (PENDING)" });
    // The same 40% written again later does not move the mark; a step's status does, and so does 55%.
    const same = await nousPlanActivity({ owner: "user:operator", plans: [plan("clipboard:a", "Alpha", 40, "pane:andy0001", at("08:59"), { steps: steps("PENDING") })], samples, marks, now: new Date(at("10:00")) });
    expect(same[0]).toMatchObject({ changedAt: at("02:00"), hours: 8 });
    const step = await nousPlanActivity({ owner: "user:operator", plans: [plan("clipboard:a", "Alpha", 40, "pane:andy0001", at("08:59"), { steps: steps("IN_PROGRESS") })], samples, marks, now: new Date(at("10:15")) });
    expect(step[0]).toMatchObject({ changedAt: at("10:15"), hours: 0, stalled: false, reason: null });
    const moved = await nousPlanActivity({ owner: "user:operator", plans: [plan("clipboard:a", "Alpha", 55, "pane:andy0001", at("10:30"), { steps: steps("IN_PROGRESS") })], samples, marks, now: new Date(at("10:30")) });
    expect(moved[0]).toMatchObject({ changedAt: at("10:30"), hours: 0, stalled: false });
    expect(planFingerprint({ executionStatus: "PAUSED", steps: steps("DONE") } as never)).toBe("PAUSED|1:DONE");
  });

  it("calls a plan stalled when it has not moved for 3 hours whatever its pane does, has no open pane, its pane has waited an hour, or works silently for two", async () => {
    const samples = [{ sample: sample([[pane("pane:andy0001", "Andy"), "idle", at("08:00")], [pane("pane:bob00001", "Bob"), "working", at("09:55")],
      [pane("pane:cody0001", "Cody"), "waiting", at("09:00")], [pane("pane:dave0001", "Dave"), "working", at("07:00")], [pane("pane:erin0001", "Erin"), "working", at("07:00")]]) }];
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), samples,
      reports: [report("pane:erin0001", "09:30", "Still building the export."), report("pane:andy0001", "08:00", "Done with step 2.")],
      executions: [{ planId: "clipboard:a", paneId: "pane:andy0001" }], plans: [
        plan("clipboard:a", "Alpha", 40, "pane:andy0001"), plan("clipboard:b", "Beta", 10, "pane:bob00001", at("09:30")), plan("clipboard:c", "Gamma", 10, "pane:cody0001", at("09:30")),
        plan("clipboard:d", "Delta", 70, "pane:gone0001", at("09:30")), plan("clipboard:e", "Epsilon", 0, null, at("09:30")), plan("clipboard:f", "Zeta", 20, "pane:andy0001", at("09:00")),
        plan("clipboard:g", "Eta", 30, "pane:dave0001", at("09:30")), plan("clipboard:h", "Theta", 30, "pane:erin0001", at("09:30"))
      ] });
    expect(items.map((item) => [item.title, item.stalled, item.reason])).toEqual([
      ["Alpha", true, "unchanged 8 h"], ["Beta", false, null], ["Gamma", true, "pane waiting 1 h"], ["Delta", true, "no open pane"], ["Epsilon", true, "no open pane"],
      ["Zeta", false, null], ["Eta", true, "pane working with no report for 3 h"], ["Theta", false, null]
    ]);
    expect(items[0]).toMatchObject({ managed: true, lastReport: '08:00 UTC turn end: "Done with step 2."', lastNudgedAt: null });
    expect(renderNousPlanActivity(items).split("\n").slice(0, 2)).toEqual([
      "## Plan activity (when each open plan last moved, and its pane; STALLED plans come to you in Standing orders turns)",
      "- \"Alpha\" 40%: unchanged 8 h (since 2026-10-17 02:00 UTC); pane Andy idle since 2026-10-17 08:00 UTC — STALLED (unchanged 8 h) · managed by plan execution"
    ]);
    const prompt = renderStandingPlansPrompt(items).split("\n");
    expect(prompt[0]).toBe("## Stalled plans (operator rule: every open plan moves to 100%; take exactly one concrete action per plan now)");
    expect(prompt).toHaveLength(6);
    expect(prompt[1]).toBe("- [clipboard:a] \"Alpha\" IN_PROGRESS 40% · unchanged 8 h (since 2026-10-17 02:00 UTC) · pane Andy idle since 2026-10-17 08:00 UTC"
      + " · last report 08:00 UTC turn end: \"Done with step 2.\" · STALLED: unchanged 8 h · managed by plan execution: do not change its steps, nudge only its pane");
    expect(prompt[4]).toContain("[clipboard:e] \"Epsilon\" IN_PROGRESS 0% · unchanged 0.5 h");
    expect(renderStandingPlansPrompt(items.filter((item) => !item.stalled))).toBe("");
  });

  it("never calls a plan stalled while it waits on a date, another plan or the server (plan map, 2026-10-25), and says so", async () => {
    const held = new Map([["clipboard:a", "waits on a date: the launch window (until 2026-11-01 00:00)"], ["clipboard:b", "waits on another plan: Alpha"]]);
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), samples: [{ sample: sample([]) }],
      held: (planId) => held.get(planId) ?? null, plans: [plan("clipboard:a", "Alpha", 40, null), plan("clipboard:b", "Beta", 10, null), plan("clipboard:c", "Gamma", 10, null, at("09:30"))] });
    expect(items.map((item) => [item.title, item.stalled, item.reason, item.hold])).toEqual([
      ["Alpha", false, null, "waits on a date: the launch window (until 2026-11-01 00:00)"], ["Beta", false, null, "waits on another plan: Alpha"], ["Gamma", true, "no open pane", null]
    ]);
    expect(renderNousPlanActivity(items).split("\n")[1]).toBe("- \"Alpha\" 40%: unchanged 8 h (since 2026-10-17 02:00 UTC); no open pane — waits on a date: the launch window (until 2026-11-01 00:00)");
    expect(renderStandingPlansPrompt(items)).not.toContain("Alpha");
  });

  it("a wait recorded on the whole plan hides no step that can run: with its pane not working it stalls like any plan (operator 1/11 23:05 BKK)", async () => {
    // 1/11: 13 of 31 open plans had a DATE or SERVER wait recorded on the whole plan, idle or no panes, and runnable steps; none ever stalled.
    const steps = (...statuses: string[]) => statuses.map((status, index) => ({ id: `step-${index + 1}`, order: index + 1, title: `Step ${index + 1}`, status, progress: 0 })) as never;
    const date = { kind: "DATE", what: "the drill night", until: "2026-11-03T02:00:00.000Z" };
    const hold = "waits on a date: the drill night (until 2026-11-03 02:00)";
    const samples = [{ sample: sample([[pane("pane:andy0001", "Andy"), "idle", at("08:00")], [pane("pane:bob00001", "Bob"), "working", at("09:55")]]) }];
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), samples,
      held: (planId) => planId === "clipboard:d" ? "waits on another plan: Alpha" : hold, plans: [
        plan("clipboard:a", "Alpha", 40, "pane:andy0001", at("02:00"), { waitsOn: date, steps: steps("COMPLETED", "BLOCKED", "PENDING") } as never),
        plan("clipboard:b", "Beta", 40, "pane:bob00001", at("02:00"), { waitsOn: date, steps: steps("PENDING") } as never),
        plan("clipboard:c", "Gamma", 40, null, at("02:00"), { waitsOn: date, steps: steps("COMPLETED", "BLOCKED") } as never),
        plan("clipboard:d", "Delta", 40, null, at("02:00"), { steps: steps("PENDING") } as never)
      ] });
    // Operator 3/11 23:11 BKK: a dependency hides no runnable step either (Delta); a hard server hold keeps every held plan out.
    expect(items.map((item) => [item.title, item.stalled, item.reason, item.openStep])).toEqual([
      ["Alpha", true, "unchanged 8 h", "3. Step 3 (PENDING)"], ["Beta", false, null, "1. Step 1 (PENDING)"], ["Gamma", false, null, null], ["Delta", true, "unchanged 8 h", "1. Step 1 (PENDING)"]
    ]);
    const paused = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), samples, hardHold: true,
      held: () => hold, plans: [plan("clipboard:a", "Alpha", 40, "pane:andy0001", at("02:00"), { steps: steps("PENDING") } as never)] });
    expect(paused[0]).toMatchObject({ stalled: false, hold });
    expect(items[0]!.nextStep).toBe("3. Step 3 (PENDING)");
    expect(renderStandingPlansPrompt(items)).toContain(`next: 3. Step 3 (PENDING) · pane Andy idle since 2026-10-17 08:00 UTC · STALLED: unchanged 8 h · its plan ${hold}: that wait covers only the steps it names`);
  });

  it("asks no pane for a plan parked until a date still ahead; a passed date, another open condition or a resumed park hides nothing (22/12)", async () => {
    const steps = [{ id: "step-1", order: 1, title: "Judge", status: "PENDING", progress: 0 }];
    const date = (time: string, state = "OPEN") => ({ id: "c1", who: "DATE", what: "data", check: { kind: "DATE", at: time }, state });
    const manual = { id: "c2", who: "NOUS", what: "decide", check: { kind: "MANUAL" }, state: "OPEN" };
    const parked = (id: string, conditions: unknown[], resumedAt: string | null = null) =>
      plan(`clipboard:${id}`, id, 40, null, at("02:00"), { steps, parked: { reason: "waits", since: at("02:00"), conditions, resumedAt } } as never);
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), samples: [{ sample: sample([]) }], plans: [
      parked("ahead", [date(at("08:00"), "MET"), date(at("12:00"))]), parked("passed", [date(at("09:00"))]), parked("mixed", [date(at("12:00")), manual]), parked("resumed", [date(at("12:00"))], at("09:00"))] });
    expect(items.map((item) => [item.title, item.stalled])).toEqual([["ahead", false], ["passed", true], ["mixed", true], ["resumed", true]]);
  });

  // Plan y53qIzTT8fWv step 3 (stable 22/12: 55 of 163 held plan items were parked until a date ahead, on a done pane; 7 on a ticket, 22 on the server).
  it("asks nothing for a park that a date, a ticket, a promote or the server ends, idle pane or none; it asks again once that is met or over (22/12)", async () => {
    const steps = [{ id: "step-1", order: 1, title: "Judge", status: "PENDING", progress: 0 }];
    const condition = (who: string, check: unknown, state = "OPEN") => ({ id: "c1", who, what: "w", check, state });
    const date = condition("DATE", { kind: "DATE", at: at("12:00") }), manual = (who: string) => condition(who, { kind: "MANUAL" });
    const ticket = (state?: string) => condition("PROMOTE", { kind: "TICKET", ticket: "q-20261222-012303-2ebd", on: "stable" }, state);
    const server = (until: string | null) => ({ waitsOn: { kind: "SERVER", what: "the deploy", until } });
    const parked = (id: string, conditions: unknown[], extra: object = {}, paneId: string | null = "pane:andy0001") =>
      plan(`clipboard:${id}`, id, 40, paneId, at("02:00"), { steps, parked: { reason: "waits", since: at("02:00"), conditions, resumedAt: null }, ...extra } as never);
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(),
      samples: [{ sample: sample([[pane("pane:andy0001", "Andy"), "done", at("08:00")]]) }], plans: [
        parked("date", [date]), parked("ticket", [ticket()], {}, null), parked("promote", [manual("PROMOTE"), date]),
        parked("server", [manual("NOUS")], server(null)), parked("server-until", [manual("NOUS")], server(at("12:00"))),
        parked("met", [ticket("MET")]), parked("server-over", [manual("NOUS")], server(at("09:00"))), parked("nous", [date, manual("NOUS")]),
        parked("agent", [manual("AGENT")], server(null)), parked("third-party", [date, manual("THIRD_PARTY")])] });
    expect(items.filter((item) => !item.stalled && !item.ready).map((item) => item.title)).toEqual(["date", "ticket", "promote", "server", "server-until"]);
    expect(items.filter((item) => item.stalled && item.ready).map((item) => item.title)).toEqual(["met", "server-over", "nous", "agent", "third-party"]);
  });

  it("never calls a plan stalled when its room could not be read", async () => {
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(),
      samples: [{ sample: null }], plans: [plan("clipboard:a", "Alpha", 40, "pane:andy0001")] });
    expect(items[0]).toMatchObject({ pane: null, stalled: false, reason: null });
  });

  it("another room that could not be read leaves a plan whose pane closed stalled (operator 3/11 23:11 BKK)", async () => {
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(),
      samples: [{ room: { id: "room:main0001" }, sample: sample([]) }, { room: { id: "room:other001" }, sample: null }], plans: [
        plan("clipboard:a", "Alpha", 40, "pane:gone0001", at("09:30"), { roomId: "room:main0001" }), plan("clipboard:b", "Beta", 40, "pane:bob00001", at("09:30"), { roomId: "room:other001" })] });
    expect(items.map((item) => [item.title, item.stalled, item.reason])).toEqual([["Alpha", true, "no open pane"], ["Beta", false, null]]);
  });

  it("a live pane in a Nous-excluded room working on a plan is its pane: never stalled, never 'open a pane' (operator 28/11 08:02 UTC)", async () => {
    const named = (paneId: string, planId: string | null, time: string): PaneReport => ({ ...report(paneId, time, "step 1"), roomId: "room:alex0001", status: "STARTED", planId });
    const hidden = new Set(["pane:andy0001", "pane:eve00001"]);
    // Andy (hidden, newest report on the plan) counts; Eve moved on to another plan; Bob is not in a hidden room.
    const elsewhere = plansOnHiddenPanes([named("pane:andy0001", "clipboard:a", "07:56"), named("pane:eve00001", "clipboard:b", "07:00"), named("pane:bob00001", "clipboard:c", "07:00")],
      [named("pane:andy0001", null, "07:58"), named("pane:eve00001", "clipboard:z", "07:30"), named("pane:bob00001", "clipboard:c", "07:00")], hidden);
    expect([...elsewhere]).toEqual(["clipboard:a"]);
    // Only open panes of Nous-excluded, unarchived rooms count; a failed read hides no plan.
    const rooms = async () => [{ id: "room:alex0001", nousExcluded: true, archivedAt: null }, { id: "room:main0001", nousExcluded: false }, { id: "room:old00001", nousExcluded: true, archivedAt: at("01:00") }];
    const panes = async (roomId: string) => roomId === "room:alex0001" ? [{ id: "pane:andy0001" }] : [{ id: "pane:bob00001" }];
    expect([...await hiddenRoomPlans({ rooms, panes, planReports: async () => [named("pane:andy0001", "clipboard:a", "07:56"), named("pane:bob00001", "clipboard:c", "07:00")] }, [])]).toEqual(["clipboard:a"]);
    expect([...await hiddenRoomPlans({ rooms: async () => { throw new Error("down"); }, panes, planReports: async () => [] }, [])]).toEqual([]);
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), elsewhere,
      samples: [{ sample: sample([]) }], plans: [plan("clipboard:a", "Alpha", 0, null), plan("clipboard:b", "Beta", 0, null)] });
    expect(items.map((item) => [item.title, item.stalled, item.elsewhere])).toEqual([["Alpha", false, true], ["Beta", true, false]]);
    expect(renderNousPlanActivity(items)).toContain("Alpha\" 0%: unchanged 8 h (since 2026-10-17 02:00 UTC); on a pane in a room Nous is kept out of");
  });
  it("a plan another open pane works on (its newest report names it) is neither ready nor stalled on its own idle pane (operator 28/11 14:10 UTC)", async () => {
    const steps = [{ id: "step-4", order: 4, title: "Rollout", status: "PENDING", progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }] as never;
    const named = (paneId: string, planId: string): PaneReport => ({ ...report(paneId, "09:50", "step 5"), status: "PROGRESS", planId });
    const samples = [{ sample: sample([[pane("pane:bob00001", "Bob"), "done", at("09:55")], [pane("pane:emma0001", "Emma"), "working", at("09:40")], [pane("pane:cody0001", "Cody"), "idle", at("09:00")]]) }];
    const items = await nousPlanActivity({ owner: "user:operator", now: new Date(at("10:00")), marks: new InMemoryNousPlanMarksRepository(), samples,
      reports: [named("pane:emma0001", "clipboard:a"), named("pane:cody0001", "clipboard:b")],
      plans: [plan("clipboard:a", "Alpha", 36, "pane:bob00001", at("02:00"), { steps }), plan("clipboard:b", "Beta", 36, "pane:bob00001", at("02:00"), { steps })] });
    // Emma works on Alpha: Bob gets no "Continue plan"; Cody is idle, so Beta still goes to Bob.
    expect(items.map((item) => [item.title, item.ready, item.stalled])).toEqual([["Alpha", false, false], ["Beta", true, true]]);
  });
});
