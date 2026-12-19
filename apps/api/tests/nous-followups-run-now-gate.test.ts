// Engineer projects veS4V2tF1IoR (14/12) and 2oBuNiIf7jaV (REVIEW 20/12, Nous answer A; operator order 7e946cdd: no refusal): a time follow-up
// over an hour with no typed waitsOn is set, with the memory note, and its note carries NO_HOLD_MARK; the words no longer decide.
import { describe, expect, it } from "vitest";
import { deferralLines, NO_HOLD_MARK } from "../src/nous/daily-review.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const ctx = { owner: "user:operator", turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
function tools() {
  const set: Array<{ note?: string }> = [];
  const made = createNousTools({ ownerTimeZone: async () => "Asia$1Jakarta",
    followups: { run: async (_who: string, args: { note?: string }) => { set.push(args); return { ok: true, display: "Follow-up set", result: "set" }; } } } as unknown as NousToolDeps);
  return { set, execute: (args: Record<string, unknown>) => made.execute("space_nous_followup", args, ctx) };
}

describe("space_nous_followup: a long time wait without waitsOn is set and marked", () => {
  const in3h = () => new Date(Date.now() + 3 * 3_600_000).toISOString();
  it("marks a 3 h wait with no waitsOn, even when its words name a date or the operator", async () => {
    const { set, execute } = tools();
    for (const note of ["Check Cody's 1.2.7 captain progress", "Wait for the operator's approval on 2026-12-20"]) {
      const out = await execute({ op: "add", note, at: in3h() });
      expect(out).toMatchObject({ ok: true });
      expect(out.result).toContain("Run it now: ");
    }
    expect(set.map((args) => args.note)).toEqual([`Check Cody's 1.2.7 captain progress ${NO_HOLD_MARK}`, `Wait for the operator's approval on 2026-12-20 ${NO_HOLD_MARK}`]);
  });
  it("leaves a typed wait, a wait of an hour or less and a ticket trigger unmarked; a clock on TICKET is told to give the ticket", async () => {
    const { set, execute } = tools();
    for (const waitsOn of ["TIME", "OPERATOR", "THIRD_PARTY"]) expect((await execute({ op: "add", note: "Check progress", at: in3h(), waitsOn })).result).not.toContain("Run it now");
    expect((await execute({ op: "add", note: "Read the deploy", at: in3h(), waitsOn: "TICKET" })).result).toContain("give ticket");
    await execute({ op: "add", note: "Check Kate's X session", inMinutes: 60 });
    await execute({ op: "add", note: "Read the deploy", ticket: "q-20261213-193527-9dc2" });
    expect(set.map((args) => args.note).filter((note) => note?.includes(NO_HOLD_MARK))).toEqual([]);
    expect(set).toHaveLength(6);
  });
  it("refuses an unknown waitsOn", async () => {
    expect(await tools().execute({ op: "add", note: "x", at: in3h(), waitsOn: "SOMEDAY" })).toMatchObject({ ok: false });
  });
  it("the daily review judges a follow-up by its waitsOn; older rows without the field by their words", () => {
    const at = "2026-12-13T05:00:00.000Z", until = "2026-12-13T08:00:00.000Z", since = "2026-12-13T00:00:00.000Z";
    const line = (extra: object, what = "Check progress") => deferralLines([{ at, kind: "FOLLOWUP", id: "nous_followup:a", until, what, ...extra }], since).join("\n");
    expect(line({ waitsOn: null }, "Wait for the operator")).toContain("COULD HAVE RUN TODAY");
    expect(line({ waitsOn: "THIRD_PARTY" })).toContain("justified (waits on THIRD_PARTY)");
    expect(line({}, `Check progress ${NO_HOLD_MARK}`)).toContain("COULD HAVE RUN TODAY");
  });
});
