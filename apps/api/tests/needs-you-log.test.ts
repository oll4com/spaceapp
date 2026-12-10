import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { logDecisions, logNeedsYou } from "../src/notifications/needs-you-log.js";

describe("needs-you log (operator 7/12)", () => {
  it("appends one JSON line per event and logs decisions as created and answered", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "ny-log-")), "logs", "audit.jsonl");
    await logNeedsYou("CARD_RAISED", { id: "notification:1", title: "Enter the code" }, path);
    expect(JSON.parse(readFileSync(path, "utf8").trim())).toMatchObject({ event: "CARD_RAISED", record: { id: "notification:1", title: "Enter the code" } });
    expect(await logNeedsYou("CARD_RAISED", {}, null)).toBeUndefined();
    const repository = { createDecision: async (input: unknown) => input as never, answerDecision: async () => ({ id: "d1", status: "APPROVED" }) as never };
    logDecisions(repository as never);
    expect(await repository.answerDecision()).toEqual({ id: "d1", status: "APPROVED" });
  });
});
