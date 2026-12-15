// Engineer project veS4V2tF1IoR (REVIEW 14/12: 17 of 38 deferrals could run today; Nous answer B, operator order 7e946cdd: no refusal):
// a time follow-up over an hour that names no hold is set, with the memory note, and its note carries NO_HOLD_MARK for when it fires.
import { describe, expect, it } from "vitest";
import { deferralHold, deferralLines, NO_HOLD_MARK, OPEN_ENDED_WAIT } from "../src/nous/daily-review.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const ctx = { owner: "user:operator", turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
function tools() {
  const set: Array<{ note?: string }> = [];
  const made = createNousTools({ ownerTimeZone: async () => "Asia$1Jakarta",
    followups: { run: async (_who: string, args: { note?: string }) => { set.push(args); return { ok: true, display: "Follow-up set", result: "set" }; } } } as unknown as NousToolDeps);
  return { set, execute: (args: Record<string, unknown>) => made.execute("space_nous_followup", args, ctx) };
}

describe("space_nous_followup: a wait with no hold is set and marked", () => {
  const in3h = () => new Date(Date.now() + 3 * 3_600_000).toISOString();
  it("marks a 3 h wait that names no hold, sets it and says run it now", async () => {
    const { set, execute } = tools();
    const out = await execute({ op: "add", note: "Check Cody's 1.2.7 captain progress", at: in3h() });
    expect(out).toMatchObject({ ok: true });
    expect(out.result).toContain("Run it now: ");
    expect(set[0]!.note).toBe(`Check Cody's 1.2.7 captain progress ${NO_HOLD_MARK}`);
  });
  it("leaves a dated, ETA, promote, operator or reasoned wait, a wait of an hour or less and a ticket trigger unmarked", async () => {
    const { set, execute } = tools();
    for (const note of ["Read the lab result due on 2026-12-20", "r10 SFT finishes ~23:20Z, read Andy's report", "Check the promote of dev to stable", "Wait for the operator's approval"]) {
      await execute({ op: "add", note, at: in3h() });
    }
    await execute({ op: "add", note: "Check Kate's X session", at: in3h(), reason: "X locks the account for 6 hours" });
    await execute({ op: "add", note: "Check Kate's X session", inMinutes: 60 });
    await execute({ op: "add", note: "Read the deploy", ticket: "q-20261213-193527-9dc2" });
    expect(set.map((args) => args.note).filter((note) => note?.includes(NO_HOLD_MARK))).toEqual([]);
    expect(set).toHaveLength(7);
  });
  it("the mark names no hold and is no open-ended wait, so the daily review still counts the miss", () => {
    expect(deferralHold(NO_HOLD_MARK)).toBeUndefined();
    expect(OPEN_ENDED_WAIT.test(NO_HOLD_MARK)).toBe(false);
    const at = "2026-12-13T05:00:00.000Z";
    expect(deferralLines([{ at, kind: "FOLLOWUP", id: "nous_followup:a", until: "2026-12-13T08:00:00.000Z", what: `Check progress ${NO_HOLD_MARK}` }], "2026-12-13T00:00:00.000Z").join("\n"))
      .toContain("COULD HAVE RUN TODAY");
  });
});
