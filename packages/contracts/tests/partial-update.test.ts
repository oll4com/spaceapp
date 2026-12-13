// patchSchema / groupPatchSchema (public issue #404): a PATCH keeps only what it names, so zod 4's defaults inside .partial() never reset a field.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { groupPatchSchema, patchSchema } from "../src/partial-update.js";

const schema = z.object({ defaulted: z.number().default(5), plain: z.string(), optional: z.boolean().optional() });

describe("patchSchema", () => {
  it("fills no default for a field the PATCH leaves out", () => {
    expect(patchSchema(schema).parse({ plain: "x" })).toEqual({ plain: "x" });
    expect(patchSchema(schema).parse({})).toEqual({});
  });

  it("keeps the fields it names, and still rejects a wrong type", () => {
    expect(patchSchema(schema).parse({ defaulted: 7, optional: true })).toEqual({ defaulted: 7, optional: true });
    expect(patchSchema(schema).safeParse({ defaulted: "7" }).success).toBe(false);
  });
});

describe("groupPatchSchema", () => {
  it("fills no default and rejects an unknown key", () => {
    expect(groupPatchSchema(schema).parse({ plain: "x" })).toEqual({ plain: "x" });
    expect(groupPatchSchema(schema).safeParse({ plain: 1 }).success).toBe(false);
    expect(groupPatchSchema(schema).safeParse({ plain: "x", extra: 1 }).success).toBe(false);
  });
});
