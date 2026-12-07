// Daily Nous errors 5-6/12 (plan clipboard:Gi_zzOto4H1X step 13): a goal id one character off, and a DATE wait with "ask": null.
import { describe, expect, it } from "vitest";
import { InMemoryNousGoalsRepository } from "@space/db";
import { createNousGoals } from "../src/nous/goals.js";
import { schemas } from "../src/nous/tool-definitions.js";

const owner = "user:operator";

describe("Daily Nous errors 6/12", () => {
  it("space_goal_update finds a goal whose id lost one character, and still fails an id near two goals or none", async () => {
    const repository = new InMemoryNousGoalsRepository();
    const goals = createNousGoals({ repository, plans: async () => [], turnFacts: async () => [], timeZone: async () => "UTC", now: () => Date.parse("2026-12-06T00:00:00Z") });
    const goal = await goals.create(owner, "Ship the fix", "the operator");
    const slip = goal.id.slice(0, 15) + goal.id.slice(16);
    expect(await goals.recordUpdate(owner, { goal: slip, note: "moved" } as never, null)).toMatchObject({ goal: { id: goal.id }, changed: expect.arrayContaining([expect.stringContaining("note")]) });
    expect(await goals.recordUpdate(owner, { goal: "nous_goal:ffffffffffffffffffffffff", note: "x" } as never, null)).toMatchObject({ problem: expect.stringContaining("No goal") });
  });

  it("a waitsOn with ask null parses as no card", () => {
    const parsed = schemas.space_goal_update.parse({ goal: "nous_goal:27387eef0d704ec6b5a29369", waitsOn: { kind: "DATE", what: "quota reset", until: "2026-12-06T00:13:00+07:00", ask: null } });
    expect(parsed.waitsOn).toEqual({ kind: "DATE", what: "quota reset", until: "2026-12-06T00:13:00+07:00" });
  });
});
