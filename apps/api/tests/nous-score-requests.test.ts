import { describe, expect, it } from "vitest";
import { scoreRequests } from "../src/nous/score-requests.js";

// 12/12 and 14/12 report audits: the Score counted requests the Requests tab did not show (Waits for you, Done, a note on no real message).
describe("Score open requests", () => {
  it("counts exactly the tab's In progress and Not done, taking a note's summary and opening time when one exists", () => {
    const note = (id: string | null) => ({ messageId: id, summary: `s ${id}`, openedAt: "2026-12-08T00:00:00.000Z" });
    const listed = (id: string) => ({ messageId: id, text: `t ${id}`, createdAt: "2026-12-09T00:00:00.000Z" });
    // Notes "w" (Waits for you), "done" (already Done), "never-buy" (no such message) and a null one are not on either list.
    const requests = scoreRequests([note("a"), note("w"), note("done"), note("never-buy"), note(null)],
      [listed("a"), listed("p")], [listed("c"), { ...listed("d"), text: "" }]);
    expect(requests).toEqual([
      { id: "a", summary: "s a", openedAt: "2026-12-08T00:00:00.000Z" },
      { id: "p", summary: "t p", openedAt: "2026-12-09T00:00:00.000Z" },
      { id: "c", summary: "t c", openedAt: "2026-12-09T00:00:00.000Z" },
      { id: "d", summary: "Files only", openedAt: "2026-12-09T00:00:00.000Z" }]);
  });
});
