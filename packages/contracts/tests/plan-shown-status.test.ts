import { describe, expect, it } from "vitest";
import { closeOpenPlanSteps, planShownStatus, planStepsPercentage } from "../src/plan-map.js";

const parked = { reason: "Waits on the pentest quote.", resumedAt: null, conditions: [{ what: "Call done", state: "MET" }, { what: "Cybervexa 25/11", state: "OPEN" }] };

describe("planShownStatus (operator 23/11: a parked plan at 69% read Done)", () => {
  it("reads a parked plan as PARKED with its reason and first open condition, never COMPLETED", () => {
    expect(planShownStatus({ status: "COMPLETED", progress: 69, steps: [{ status: "COMPLETED" }, { status: "BLOCKED" }], parked }))
      .toEqual({ status: "PARKED", reason: "Waits on the pentest quote.", waitsOn: "Cybervexa 25/11" });
  });
  it("reads a closed plan with an open step or under 100% as PARKED even with no park record", () => {
    expect(planShownStatus({ status: "COMPLETED", progress: 100, steps: [{ status: "COMPLETED" }, { status: "PENDING" }] }).status).toBe("PARKED");
    expect(planShownStatus({ status: "COMPLETED", progress: 80, parked: null })).toEqual({ status: "PARKED", reason: null, waitsOn: null });
  });
  it("keeps COMPLETED only when every step is completed, and a resumed park record is history", () => {
    expect(planShownStatus({ status: "COMPLETED", progress: 100, steps: [{ status: "COMPLETED" }], parked: { ...parked, resumedAt: "2026-11-22T10:00:00.000Z" } }).status).toBe("COMPLETED");
    expect(planShownStatus({ status: "IN_PROGRESS", progress: 40, steps: [{ status: "PENDING" }] }).status).toBe("IN_PROGRESS");
  });
});

describe("CANCELLED steps (operator 23/12: dropped work was marked done)", () => {
  const step = (status: string, progress = 0) => ({ status, progress }) as Parameters<typeof planStepsPercentage>[0][number];
  it("leaves them out of the percentage, and a plan with only done and cancelled steps is complete", () => {
    expect(planStepsPercentage([step("COMPLETED"), step("CANCELLED"), step("PENDING")])).toBe(50);
    expect(planStepsPercentage([step("COMPLETED"), step("CANCELLED")])).toBe(100);
    expect(planStepsPercentage([step("CANCELLED")])).toBe(100);
    expect(planStepsPercentage([step("COMPLETED"), step("CANCELLED"), step("FAILED")])).toBe(50);
    expect(planShownStatus({ status: "COMPLETED", progress: 100, steps: [{ status: "COMPLETED" }, { status: "CANCELLED" }] }).status).toBe("COMPLETED");
  });
  it("stay cancelled when the plan is closed", () => {
    const steps = [{ status: "CANCELLED", progress: 0 }, { status: "PENDING", progress: 0 }] as Parameters<typeof closeOpenPlanSteps>[0];
    expect(closeOpenPlanSteps(steps, "2026-12-23T10:00:00.000Z").map((entry) => entry.status)).toEqual(["CANCELLED", "COMPLETED"]);
  });
});
