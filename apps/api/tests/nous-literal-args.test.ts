import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { literalArgs } from "../src/nous/literal-args.js";

// Daily audit 10/12 (goal 53bf54b0): 1,548 of 2,221 refused Nous calls in 24 h were numbers or flags written as text.
describe("literalArgs", () => {
  const schema = z.object({ lines: z.number().int().min(1).optional(), force: z.boolean().optional(), step: z.object({ step: z.number() }).optional(), name: z.string().optional() });
  const fix = (raw: Record<string, unknown>) => literalArgs(raw, schema.safeParse(raw).error?.issues ?? []);

  it("reads a numeric or boolean string as the number or flag the schema wants, nested too, without touching the input", () => {
    const raw = { lines: " 40 ", force: "TRUE", step: { step: "2" }, name: "7" };
    expect(fix(raw)).toEqual({ lines: 40, force: true, step: { step: 2 }, name: "7" });
    expect(raw.lines).toBe(" 40 ");
    expect(schema.safeParse(fix({ force: "false" })).data).toEqual({ force: false });
  });

  it("leaves every other mismatch to the refusal", () => {
    expect(fix({ lines: "forty" })).toBeNull();
    expect(fix({ lines: "" })).toBeNull();
    expect(fix({ force: "yes" })).toBeNull();
    expect(fix({ step: "2" })).toBeNull();
    expect(schema.safeParse(fix({ lines: "0" })).success).toBe(false);
  });

  it("runs a Nous tool called with a numeric string instead of refusing it", async () => {
    const query = vi.fn(async () => "1 row");
    const tools = createNousTools({ db: { query } } as unknown as NousToolDeps);
    const ctx = { owner: "user:operator", turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
    expect(await tools.execute("space_db_query", { sql: "SELECT 1", limit: "50" } as never, ctx)).toMatchObject({ ok: true, result: "1 row" });
    expect(await tools.execute("space_db_query", { sql: "SELECT 1", limit: "fifty" } as never, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Invalid arguments: limit") });
  });
});
