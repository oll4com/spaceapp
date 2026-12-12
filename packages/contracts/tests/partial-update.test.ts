import { describe, expect, it } from "vitest";
import { z } from "zod";
import { groupPatchSchema, patchSchema } from "../src/partial-update.js";

// A PATCH keeps only what it names: zod 4 fills defaults inside .partial(), so both helpers unwrap defaulted fields
// (partial-update.ts, stable 2026-10-17). These pin that directly, since no schema-level test would notice a regression.
const settings = z.object({
  mode: z.string().default("auto"),
  plain: z.string(),
  note: z.string().optional()
});

describe("patchSchema", () => {
  it("returns only the named field, with no default filled in", () => {
    expect(patchSchema(settings).parse({ plain: "x" })).toEqual({ plain: "x" });
    expect(patchSchema(settings).parse({})).toEqual({});
  });

  it("still rejects a wrong type", () => {
    expect(patchSchema(settings).safeParse({ plain: 1 }).success).toBe(false);
    expect(patchSchema(settings).safeParse({ mode: 1 }).success).toBe(false);
  });
});

describe("groupPatchSchema", () => {
  it("returns only the named field, with no default filled in", () => {
    expect(groupPatchSchema(settings).parse({ plain: "x" })).toEqual({ plain: "x" });
    expect(groupPatchSchema(settings).parse({})).toEqual({});
  });

  it("rejects an unknown key because the group PATCH is strict", () => {
    expect(groupPatchSchema(settings).safeParse({ unknown: "x" }).success).toBe(false);
  });
});
