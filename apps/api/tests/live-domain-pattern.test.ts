import { describe, expect, it } from "vitest";
import { LIVE_DOMAIN_PATTERN } from "../src/live-routes.js";

// Code scanning 709: a Live search query of a long dash run (no dot) stays linear.
describe("Live search domain pattern", () => {
  it("finds a domain and stays linear on a long run", () => {
    expect("what is on https://my-site.com/x today".match(LIVE_DOMAIN_PATTERN)?.[1]).toBe("my-site.com/x");
    expect("news about ola.gr".match(LIVE_DOMAIN_PATTERN)?.[1]).toBe("ola.gr");
    const started = performance.now();
    expect("-".repeat(100_000).match(LIVE_DOMAIN_PATTERN)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });
});
