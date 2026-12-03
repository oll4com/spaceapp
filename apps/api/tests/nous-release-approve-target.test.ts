import { describe, expect, it } from "vitest";
import { releaseApproveTarget } from "../src/nous/decision-checks.js";

const trains = [{ product: "nous-cloud", version: "0.1.22", status: "OPEN", sourceSha: "e1d90ebd0a8b" }, { product: "run-spaceapp", version: "1.2.6", status: "OPEN", sourceSha: null }];

describe("releaseApproveTarget (Daily Nous errors 01/12, decision 31193c8e)", () => {
  it("maps a product with its live version to the train's product", () => {
    expect(releaseApproveTarget("nous-cloud 0.1.22", trains)).toEqual({ product: "nous-cloud" });
    expect(releaseApproveTarget("nous-cloud@v0.1.22", trains)).toEqual({ product: "nous-cloud" });
    expect(releaseApproveTarget("nous-cloud", trains)).toEqual({ product: "nous-cloud" });
  });
  it("refuses what the approve would refuse on the yes", () => {
    expect(releaseApproveTarget("nous-cloud 0.1.23", trains)).toEqual({ problem: expect.stringMatching(/^nous-cloud 0\.1\.22 is the live release, not 0\.1\.23.*would fail on the operator's yes\. Nothing asked\.$/) });
    expect(releaseApproveTarget("nous-app 0.6.4", trains)).toEqual({ problem: expect.stringMatching(/^No nous-app release train is live \(live trains: nous-cloud 0\.1\.22 \(OPEN\), run-spaceapp/) });
    expect(releaseApproveTarget("run-spaceapp", trains)).toEqual({ problem: expect.stringMatching(/has no candidate to approve \(OPEN\): the captain records it with op candidate/) });
  });
});
