import { describe, expect, it } from "vitest";
import { batchScopeClaim } from "../src/nous/batch-scope.js";
import { unprovenClaim } from "../src/nous/service.js";

describe("batch-scope claim (W50: a Done naming a batch says n of m done and what is left)", () => {
  it("holds a batch said done with no count, or a partial count with nothing left named", () => {
    expect(batchScopeClaim("All 9 listings are live on car.gr.")).toBe("All 9 listings are live on car.gr.");
    expect(batchScopeClaim("Τα badges έγιναν όλα.")).toBe("Τα badges έγιναν όλα.");
    expect(batchScopeClaim("I fixed 3 bugs in the pane board.")).toBe("I fixed 3 bugs in the pane board.");
    expect(batchScopeClaim("Listings: 3 of 9 done.")).toBe("3 of 9");
    expect(unprovenClaim("Both fixes are deployed.", [])?.key).toBe("batch-scope");
  });
  it("passes a full count, a partial count naming what is left, a single item, a duration, a date or a negation", () => {
    for (const text of ["9 of 9 listings done.", "3 of 9 listings done; 6 wait on your photos.", "3/9 done, the rest are with Andy.",
      "The APK is published.", "Done in 3 hours.", "Plan updated on 7/12, all steps done is not true yet.", "Not all listings are live.", "Are all 9 done?"])
      expect(batchScopeClaim(text), text).toBeNull();
  });
});
