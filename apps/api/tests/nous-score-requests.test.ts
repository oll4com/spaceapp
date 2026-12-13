import { describe, expect, it } from "vitest";
import { scoreRequests } from "../src/nous/score-requests.js";

// 12/12 report audit: the Score said 15 open requests while the Requests tab showed In progress 10 + Not done 4; the 15th waited for the operator.
describe("Score open requests", () => {
  it("counts open-request notes and Not done once each, never one the Requests tab shows as Waits for you", () => {
    const note = (id: string) => ({ messageId: id, summary: `s ${id}`, openedAt: "2026-12-08T00:00:00.000Z" });
    const listed = (id: string) => ({ messageId: id, text: `t ${id}`, createdAt: "2026-12-09T00:00:00.000Z" });
    const requests = scoreRequests([note("a"), note("b"), note("w")], [listed("b"), listed("c"), { ...listed("d"), text: "" }], [listed("w"), listed("x")]);
    expect(requests).toEqual([
      { id: "a", summary: "s a", openedAt: "2026-12-08T00:00:00.000Z" },
      { id: "b", summary: "s b", openedAt: "2026-12-08T00:00:00.000Z" },
      { id: "c", summary: "t c", openedAt: "2026-12-09T00:00:00.000Z" },
      { id: "d", summary: "Files only", openedAt: "2026-12-09T00:00:00.000Z" }]);
  });
});
