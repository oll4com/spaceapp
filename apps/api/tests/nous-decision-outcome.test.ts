import { expect, it } from "vitest";
import { withHoldCode, type NousDecision } from "@space/contracts";
import { actionOutcome, doneProof, outcomeFailed, outcomeUndelivered } from "../src/nous/decision-outcome.js";

it("Φ3 (51): an action's outcome carries its code, whatever its words say", async () => {
  expect(await actionOutcome(Promise.resolve("The failed import was removed."))).toEqual({ outcome: "The failed import was removed.", outcomeCode: "OK" });
  expect(await actionOutcome(Promise.resolve({ outcome: "Held for Eva's prompt", outcomeCode: "HELD" }))).toEqual({ outcome: "Held for Eva's prompt", outcomeCode: "HELD" });
  expect(await actionOutcome(Promise.reject(new Error("no longer waiting")))).toEqual({ outcome: "Failed: no longer waiting", outcomeCode: "FAILED" });
  expect(await actionOutcome(Promise.reject(withHoldCode(new Error("x"), "ITEM_DECIDED")))).toMatchObject({ outcomeCode: "ITEM_DECIDED" });
  expect(await actionOutcome(Promise.reject(withHoldCode(new Error("x"), "PANE_BUSY")), "Failed to reject it")).toEqual({ outcome: "Failed to reject it: x", outcomeCode: "FAILED" });
});

it("no code (an open decision's hold line) is neither a failure nor a missed delivery, and only a DONE line has a proof", () => {
  expect([outcomeFailed({}), outcomeUndelivered({ outcomeCode: null })]).toEqual([false, false]);
  const done = { outcome: "Done (marked by Nous): msg-1 — sent by hand — twice", outcomeCode: "DONE" } satisfies Pick<NousDecision, "outcome" | "outcomeCode">;
  expect(doneProof(done)).toBe("msg-1");
  expect(doneProof({ ...done, outcomeCode: "OK" })).toBeUndefined();
});
