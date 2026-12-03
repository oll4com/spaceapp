import { describe, expect, it } from "vitest";
import { heldToolFailures, historicalToolHold } from "../src/nous/tool-holds.js";

/** Daily Nous errors 30/11: the 08:43Z reopen refused as "reads Done", a held gate in tools.ts since d04a7f3c04, stayed charged in the score. */
describe("Nous errors 30/11: space_open_requests reads Done", () => {
  const readsDone = "nous_msg:a01d668e75eb47128f6d2239 reads Done: notification:10af042e5a044421a8ad3635 (2026-11-30 08:43 UTC) «Έλεγξα τα panes ένα-ένα.»";

  it("holds the reads-Done refusal and nothing else", () => {
    expect(heldToolFailures("space_open_requests", { calls: 1, failed: 1, refused: 0, errors: [readsDone] })).toBe(1);
    expect(historicalToolHold("space_open_requests", "nous_msg:01b4bfae: no such operator message, nothing reopened")).toBe(false);
    expect(historicalToolHold("space_open_requests", "Postgres: connection reset")).toBe(false);
  });
});
