import { describe, expect, it } from "vitest";
import { z } from "zod";
import { coercedScalarArgs, flatPlanStep } from "../src/nous/arg-coercion.js";

// Findings 9/12: numbers and booleans written as text were refused (272 of 970 refusals).
const schema = z.object({ max: z.number().int().optional(), force: z.boolean().optional(), when: z.number().nullable().optional(),
  step: z.object({ step: z.union([z.string(), z.number()]), progress: z.number().optional() }).optional(), name: z.string().optional() });
const fix = (raw: Record<string, unknown>) => { const parsed = schema.safeParse(raw); return parsed.success ? null : coercedScalarArgs(raw, parsed.error.issues); };

describe("coercedScalarArgs", () => {
  it("turns text numbers and booleans into values, nested and in unions", () => {
    expect(fix({ max: "20", force: "TRUE", when: " 5 ", step: { step: "3", progress: "40" } })).toEqual({ max: 20, force: true, when: 5, step: { step: "3", progress: 40 } });
  });
  it("leaves every other mismatch to be refused", () => {
    expect(fix({ max: "twenty", force: "yes", name: 3 })).toBeNull();
    expect(schema.safeParse(fix({ max: "2.5" })).success).toBe(false);
  });
});

describe("flatPlanStep", () => {
  it("lifts a nested step id with its fields", () => {
    expect(flatPlanStep({ plan: "p", step: { step: { step: 9, status: "DONE" }, notes: "n" } })).toEqual({ plan: "p", step: { step: 9, status: "DONE", notes: "n" } });
    expect(flatPlanStep({ step: { step: 2 } })).toEqual({ step: { step: 2 } });
  });
});
