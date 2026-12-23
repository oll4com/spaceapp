import { describe, expect, it } from "vitest";
import { z } from "zod";
import { coercedScalarArgs, flatPlanStep } from "../src/nous/arg-coercion.js";
import { schemas } from "../src/nous/tool-definitions.js";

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

describe("coercedScalarArgs on the Nous tool schemas", () => {
  const real = (tool: keyof typeof schemas, raw: Record<string, unknown>) => {
    const parsed = schemas[tool].safeParse(raw); if (parsed.success) return parsed.data;
    const coerced = coercedScalarArgs(raw, parsed.error.issues); return coerced ? schemas[tool].safeParse(coerced) : parsed;
  };
  it("takes the review-turn scalars sent as text (days, duplicates)", () => {
    expect(real("space_nous_decisions", { days: "3" })).toMatchObject({ success: true, data: { days: 3 } });
    expect(real("space_lessons", { duplicates: "true" })).toMatchObject({ success: true, data: { duplicates: true } });
  });
  it("takes an object or array sent as JSON text (step, waitsOn behind its preprocess, merge)", () => {
    const plan = "clipboard:abcdef12";
    expect(real("space_plan_update", { plan, step: '{"step": 3, "status": "COMPLETED"}' })).toMatchObject({ success: true, data: { step: { step: 3, status: "COMPLETED" } } });
    expect(real("space_plan_update", { plan, waitsOn: '{"kind": "PROMOTE", "what": "the dev ticket"}' })).toMatchObject({ success: true, data: { waitsOn: { kind: "PROMOTE" } } });
    expect(real("space_lessons", { merge: '{"into": "lessons-a", "from": ["lessons-b"]}' })).toMatchObject({ success: true, data: { merge: { into: "lessons-a" } } });
  });
  it("drops a blank text the schema refuses (10/12: space_ask_operator refs.planId \"\")", () => {
    const ask = { category: "EXTERNAL", title: "t", body: "b", recommendation: "r", prediction: { optionId: "approve", confidence: 90 }, checked: ["Space Memory: nothing on it"] };
    expect(schemas.space_ask_operator.safeParse({ ...ask, refs: { planId: "" } }).success).toBe(false);
    expect(real("space_ask_operator", { ...ask, refs: { planId: "" } })).toMatchObject({ success: true, data: { title: "t" } });
    expect(real("space_ask_operator", { ...ask, title: "" })).toMatchObject({ success: false });
  });
  it("reads a bare plan id in space_ask_operator refs as clipboard:<id> (20/12: CHtRG1NBudx_ withdrawn as a closed plan)", () => {
    const ask = { category: "DIRECTION", title: "t", body: "b", recommendation: "r", prediction: { optionId: "approve", confidence: 90 }, checked: ["Space Memory: nothing on it"] };
    expect(schemas.space_ask_operator.parse({ ...ask, refs: { planId: "CHtRG1NBudx_" } }).refs?.planId).toBe("clipboard:CHtRG1NBudx_");
    expect(schemas.space_ask_operator.parse({ ...ask, refs: { planId: "clipboard:CHtRG1NBudx_" } }).refs?.planId).toBe("clipboard:CHtRG1NBudx_");
    expect(schemas.space_ask_operator.parse({ ...ask, refs: { planId: "engproj:O8A6p1Bm76Eu" } }).refs?.planId).toBe("engproj:O8A6p1Bm76Eu");
  });
  it("drops a null the schema refuses (13/12: space_notify_operator items.0.answerKind null)", () => {
    const item = { hands: "SIGN_IN", text: "Choose the account.", about: "Google for Startups Cloud", why: "Only you pick the account", question: "Which account?", options: ["A) one", "B) two"], recommended: "A) one" };
    const card = { title: "t", room: "Felix", pane: "Bob", items: [{ ...item, answerKind: null }], checked: ["Memory: nothing"] };
    expect(schemas.space_notify_operator.safeParse(card).success).toBe(false);
    expect(real("space_notify_operator", card)).toMatchObject({ success: true, data: { items: [{ question: "Which account?" }] } });
    expect(real("space_ask_operator", { category: "EXTERNAL", title: null, body: "b" })).toMatchObject({ success: false });
  });
  it("reads a list sent as an object (16/12 minimax: space_subagents tasks, space_close_pane panes)", () => {
    const task = { title: "A", instructions: "B" };
    expect(real("space_subagents", { tasks: { 0: task, 1: task } })).toMatchObject({ success: true, data: { tasks: [task, task] } });
    expect(real("space_subagents", { tasks: { task } })).toMatchObject({ success: true, data: { tasks: [task] } });
    expect(real("space_close_pane", { room: "Felix", panes: { paneIds: ["Iris", "Jack"] } })).toMatchObject({ success: true, data: { panes: ["Iris", "Jack"] } });
    expect(real("space_close_pane", { room: "Felix", panes: { pane: "Iris" } })).toMatchObject({ success: true, data: { panes: ["Iris"] } });
    // Items that do not fit are still refused, now naming the item's own fields.
    const bad = real("space_subagents", { tasks: { name: "A", prompt: "B" } });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).toContain("title");
  });
  it("still refuses text that is not JSON of an object or array", () => {
    expect(real("space_lessons", { merge: "lessons-a lessons-b" }).success).toBe(false);
    expect(real("space_lessons", { merge: "{not json" }).success).toBe(false);
  });
});

describe("flatPlanStep", () => {
  it("lifts a nested step id with its fields", () => {
    expect(flatPlanStep({ plan: "p", step: { step: { step: 9, status: "DONE" }, notes: "n" } })).toEqual({ plan: "p", step: { step: 9, status: "DONE", notes: "n" } });
    expect(flatPlanStep({ step: { step: 2 } })).toEqual({ step: { step: 2 } });
  });
});

describe("space_plan_update step with leaked tool-call markup", () => {
  it("reads the step inside the markup and keeps plain ids", () => {
    const step = (value: unknown) => schemas.space_plan_update.parse({ plan: "clipboard:abcdef", step: { step: value } }).step?.step;
    expect(step('<parameter name="step">2')).toBe(2);
    expect(step("<parameter name=step>s-3</parameter>")).toBe("s-3");
    expect(step("Step 4")).toBe("Step 4");
    expect(step(5)).toBe(5);
  });
});
