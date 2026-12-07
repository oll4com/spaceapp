import { describe, expect, it } from "vitest";
import { itemActed } from "../src/nous/turn-items.js";
import { offeredStep, reportOfferItem } from "../src/nous/offered-step.js";

// Operator 2/12 (nous_msg:bf44f2bd, STACKIT): a decline offering an ISV call was archived, written REJECTED and reported "call offered"; nobody acted.
describe("offered next step", () => {
  it("finds an offer made to us or left to the operator, not goods on offer or an API call", () => {
    expect(offeredStep("Unfortunately we cannot accept you. However, we would like to offer you a call with our ISV experts.")).toBe("However, we would like to offer you a call with our ISV experts.");
    expect(offeredStep("They offered a call with their ISV experts; the operator decides whether to take it.")).toMatch(/^They offered a call/);
    expect(offeredStep("ISV partnership call offered")).toBe("ISV partnership call offered");
    expect(offeredStep("Μας προτείνουν μια κλήση με την ομάδα ISV.")).not.toBeNull();
    expect(offeredStep("We cannot accept you this round. If useful, we can do a feedback session next week.")).toMatch(/feedback session/);
    for (const text of ["Cyber Monday: 166 partner stores with live offers", "made an API call to the gateway", "Unfortunately we cannot accept your application. We wish you the best.", null])
      expect(offeredStep(text)).toBeNull();
  });

  it("turns a pane report naming an offer into a WAIT item that only an act naming the pane moves", () => {
    const item = reportOfferItem({ summary: "STACKIT declined; ISV partnership call offered", needs: null, at: "2026-12-02T02:03:00Z" }, "pane:iris0001", "Bruno/Iris")!;
    expect(item).toMatchObject({ kind: "WAIT", pane: "pane:iris0001", always: true, key: "report-offer:pane:iris0001:2026-12-02T02:03:00Z" });
    expect(itemActed(item, [{ name: "space_nous_outcome", ok: true, subjects: [], args: { summary: "noted" } }])).toBe(false);
    expect(itemActed(item, [{ name: "space_ask_operator", ok: true, subjects: [], args: { title: "Take STACKIT's ISV call?", refs: { pane: "pane:iris0001" } } }])).toBe(true);
    expect(reportOfferItem({ summary: "Step 3 done, tests green", at: "2026-12-02T02:03:00Z" }, "pane:a", "A")).toBeNull();
  });
});
