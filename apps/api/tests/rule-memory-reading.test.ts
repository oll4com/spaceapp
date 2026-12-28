// Plan clipboard:eGnPLOrIPPAU step 21 (47): a rule memory is one typed answer of the model; anything else is "not read".
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { rememberReads } from "../src/claude-text-read.js";
import { ruleReader } from "../src/rule-memory-reading.js";
import type { TextRead } from "../src/text-classifier.js";
import { NO_REPLY, ruleRead } from "./support/text-read-fake.js";

describe("rule memory reading", () => {
  it("is null without a model, on a failure and on an answer outside the schema", async () => {
    const outside: TextRead = async ({ parse }) => { const parsed = parse.safeParse({ forbids: ["EVERYTHING"] }); return parsed.success ? parsed.data : null; };
    for (const read of [undefined, outside, (async () => { throw new Error("down"); }) as TextRead]) {
      expect(await ruleReader(read).rules(["Never reply."])).toEqual([null]);
      expect(await ruleReader(read).claimsAttachment("See attached.")).toBeNull();
    }
  });

  it("asks once for one memory, also after a restart", async () => {
    const root = await mkdtemp(join(tmpdir(), "space-rule-reads-"));
    try {
      const model = vi.fn(ruleRead({ "Never reply": NO_REPLY }));
      for (let start = 0; start < 2; start++) {
        const rules = ruleReader(rememberReads(model as TextRead, join(root, "reads.jsonl")));
        for (let ask = 0; ask < 2; ask++) expect(await rules.rules(["Never reply."])).toEqual([expect.objectContaining(NO_REPLY)]);
      }
      expect(model).toHaveBeenCalledTimes(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
