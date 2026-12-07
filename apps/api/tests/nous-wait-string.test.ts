import { describe, expect, it } from "vitest";
import { z } from "zod";
import { schemas } from "../src/nous/tool-definitions.js";

// 5/12 REVIEW: space_goal_update refused a string waitsOn ("expected object").
describe("a waitsOn given as a string", () => {
  for (const tool of ["space_goal_update", "space_plan_update"] as const) {
    const base = tool === "space_goal_update" ? { goal: "nous_goal:abcdef12" } : { plan: "clipboard:abcdef12" };
    it(`${tool}: "KIND: what" is that wait, other text is refused naming the kinds, absent stays absent`, () => {
      const parsed = schemas[tool].safeParse({ ...base, waitsOn: "third_party: the host's mail fix" });
      expect(parsed.success && (parsed.data as { waitsOn?: unknown }).waitsOn).toMatchObject({ kind: "THIRD_PARTY", what: "the host's mail fix" });
      const refused = schemas[tool].safeParse({ ...base, waitsOn: "the operator's answer" });
      expect(refused.success).toBe(false);
      expect(refused.error?.issues[0]).toMatchObject({ path: ["waitsOn", "kind"] });
      expect(refused.error?.issues[0]?.message).toContain("OPERATOR");
      expect(schemas[tool].safeParse({ ...base, waitsOn: { kind: "NOUS", what: "my next check" } }).success).toBe(true);
      expect(schemas[tool].safeParse({ ...base, waitsOn: null }).success).toBe(true);
      expect(schemas[tool].safeParse(base).success).toBe(true);
      const json = z.toJSONSchema(schemas[tool]) as { required?: string[]; properties: Record<string, { description?: string }> };
      expect(json.required ?? []).not.toContain("waitsOn");
      expect(json.properties.waitsOn?.description).toMatch(/waits on/);
    });
  }
});
