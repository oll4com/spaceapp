import { describe, expect, it } from "vitest";
import { REQUEST_TRANSITIONS, requestStatusOf, withRequestStatus } from "../src/nous/request-status.js";

const at = "2026-12-21T03:00:00.000Z";

describe("open request status (Φ1.4)", () => {
  it("a note's status follows its fields, every change is in the table and kept with its code; a change the table has not is refused", () => {
    const opened = withRequestStatus(null, { summary: "Build it" }, "OPENED", at);
    expect(opened).toMatchObject({ status: "OPEN", transitions: [{ from: null, to: "OPEN", at, code: "OPENED" }] });
    // Φ1.4 (5): a close that records Done is the one DONE status; any other close is CLOSED, and becomes DONE once its Done is recorded.
    const closed = withRequestStatus(opened, { ...opened, closedAt: at }, "RECORDED_IN_DONE", at);
    expect(closed.status).toBe("DONE");
    expect(closed.transitions!.map((step) => `${step.from}>${step.to}:${step.code}`)).toEqual(["null>OPEN:OPENED", "OPEN>DONE:RECORDED_IN_DONE"]);
    const answered = withRequestStatus(opened, { ...opened, closedAt: at }, "ALREADY_ANSWERED", at);
    expect(answered.status).toBe("CLOSED");
    expect(withRequestStatus(answered, { ...answered }, "RECORDED_IN_DONE", at).status).toBe("DONE");
    expect(() => withRequestStatus(closed, { ...closed, closedAt: undefined }, "DONE_HELD", at)).toThrow(/cannot go from DONE to OPEN/);
    // A field refresh is no change: nothing appended.
    expect(withRequestStatus(closed, { ...closed, actedAt: at }, "OPENED", at).transitions).toHaveLength(2);
    const reopened = withRequestStatus(closed, { ...closed, reopenedAt: at }, "REOPENED_BY_NOUS", at);
    expect(reopened.status).toBe("REOPENED");
    // REOPENED is final, and an OPEN request is never marked reopened: a fresh note carries it on.
    expect(() => withRequestStatus(reopened, { summary: "Build it" }, "DONE_HELD", at)).toThrow(/cannot go from REOPENED to OPEN/);
    expect(() => withRequestStatus(opened, { ...opened, reopenedAt: at }, "REOPENED_BY_NOUS", at)).toThrow(/cannot go from OPEN to REOPENED/);
    expect(REQUEST_TRANSITIONS.REOPENED).toEqual([]);
    // Notes from before 21/12 carry no status: their fields give it.
    expect([{}, { closedAt: at }, { closedAt: at, reopenedAt: at }].map(requestStatusOf)).toEqual(["OPEN", "CLOSED", "REOPENED"]);
  });
});
