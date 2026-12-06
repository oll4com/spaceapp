import { afterEach, describe, expect, it } from "vitest";
import { readBrowserHostBuildCommit } from "../src/server.js";

describe("Browser Host build commit", () => {
  afterEach(() => { delete process.env.SPACE_BROWSER_HOST_BUILD_COMMIT; });

  it("is read once at start, so a deploy that moves HEAD does not change what /readyz reports", () => {
    process.env.SPACE_BROWSER_HOST_BUILD_COMMIT = "a".repeat(40);
    expect(readBrowserHostBuildCommit()).toBe("a".repeat(40));
    process.env.SPACE_BROWSER_HOST_BUILD_COMMIT = "b".repeat(40);
    expect(readBrowserHostBuildCommit()).toBe("a".repeat(40));
  });
});
