import { describe, expect, it } from "vitest";
import { SPACE_REF_KINDS, spaceRef, spaceRefSchema, type SpaceRefKind } from "../src/space-ref.js";

const bareOf: Record<SpaceRefKind, string> = { task: "AbCdEf123_-x", pane: "GLslBwgz8h0W", artifact: "art_123", plan: "eGnPLOrIPPAU", decision: "74bb860c-1d2e-4f00-9a1b-0c1db0d5aaaa", followup: "fu-123456", mailReview: "exampleRev22" };

describe("spaceRef: every kind × every shape", () => {
  for (const kind of Object.keys(SPACE_REF_KINDS) as SpaceRefKind[]) {
    const { prefix } = SPACE_REF_KINDS[kind];
    const bare = bareOf[kind];
    it(kind, () => {
      expect(spaceRef(kind, bare)).toBe(`${prefix}${bare}`);
      expect(spaceRef(kind, `  ${bare} `)).toBe(`${prefix}${bare}`);
      expect(spaceRef(kind, `${prefix}${bare}`)).toBe(`${prefix}${bare}`);
      expect(spaceRef(kind, "Kate pane")).toBe("Kate pane");
      expect(spaceRef(kind, "abc")).toBe("abc");
      expect(spaceRef(kind, "")).toBe("");
      expect(spaceRef(kind, null)).toBeNull();
      expect(spaceRef(kind, undefined)).toBeUndefined();
      expect(spaceRef(kind, [bare])).toEqual([bare]);
      const schema = spaceRefSchema(kind);
      expect(schema.parse(bare)).toBe(`${prefix}${bare}`);
      expect(schema.parse(`${prefix}${bare}`)).toBe(`${prefix}${bare}`);
      for (const wrong of ["Kate pane", null, [bare], `${prefix}x y`]) expect(schema.safeParse(wrong).success).toBe(false);
    });
  }
  it("a 12-char id kind keeps a longer bare word as it is", () => {
    expect(spaceRef("pane", "Kate-the-reviewer")).toBe("Kate-the-reviewer");
    expect(spaceRef("task", "short")).toBe("short");
  });
});
