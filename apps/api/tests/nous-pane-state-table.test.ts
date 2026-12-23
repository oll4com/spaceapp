import { describe, expect, it } from "vitest";
import { paneState, type PaneStateInput } from "../src/nous/pane-state.js";
import { awaitsOperator } from "../src/nous/save-request.js";

const at = "2026-12-21T03:00:00.000Z";
const report = (status: string, left?: string[] | null) => ({ status, at, ...(left === undefined ? {} : { left }) });

describe("Φ1.5 pane state table (operator 19/12): structured sources only", () => {
  const rows: Array<[string, PaneStateInput, ReturnType<typeof paneState>]> = [
    ["its CLI turn runs", { live: "RUNNING", last: report("DONE", []) }, "BUSY"],
    ["a prompt waits in Space Control's queue", { live: "IDLE", queued: 1, last: report("DONE", []) }, "BUSY"],
    ["its CLI waits for input", { live: "WAITING_FOR_INPUT", last: report("DONE", []) }, "WAITS_OPERATOR"],
    ["the operator prompted it last", { live: "IDLE", operatorLast: true, last: report("DONE", []) }, "WAITS_OPERATOR"],
    ["its report needs the operator", { live: "IDLE", last: report("NEEDS_DECISION") }, "WAITS_OPERATOR"],
    ["done, nothing left", { live: "IDLE", last: report("DONE", []) }, "FINISHED"],
    ["failed", { live: "IDLE", last: report("FAILED") }, "FINISHED"],
    ["done, work left", { live: "IDLE", last: report("DONE", ["fix the tsc error"]) }, "WORK_LEFT"],
    ["done naming no left", { live: "IDLE", last: report("DONE", null) }, "WORK_LEFT"],
    ["progress", { live: "IDLE", last: report("PROGRESS") }, "WORK_OPEN"],
    ["no work report of its own", { live: "IDLE", last: null }, "NO_DONE"],
  ];
  it.each(rows)("%s", (_name, input, state) => expect(paneState(input)).toBe(state));

  it("never reads a turn's answer: a turn end closing on a question asks nothing, only a structured report or the operator's own prompt does", () => {
    expect(awaitsOperator({ status: "TURN_END", summary: "Which of the two layouts do you want?", body: "Πείτε μου ποιο από τα δύο θέλετε;" } as { status: string }, false)).toBeNull();
    expect(awaitsOperator({ status: "NEEDS_YOU" }, false)).toBe("its last report is needs you");
    expect(awaitsOperator(null, true)).toBe("the operator prompted it last and has not written since its answer");
  });
});
