import { expect, it } from "vitest";
import { inboxPlainLine, inboxRowTitle } from "../src/inbox.js";

it("runs in linear time on a long run of whitespace (CodeQL js/polynomial-redos 1311)", () => {
  expect(inboxPlainLine("Done \t(FACT h5jQjgM4LAhz) ,ok \t.")).toBe("Done,ok.");
  const started = performance.now();
  expect(inboxPlainLine(`a${"\t".repeat(50_000)}b`, 10)).toBe("a b");
  expect(inboxPlainLine(`a${" \t".repeat(25_000)}(x) .`)).toBe("a (x).");
  expect(performance.now() - started).toBeLessThan(500); // the old regexes took 2 s each on these
});

it("shows a Thread row's title once when its body opens with it", () => {
  expect(inboxRowTitle("Also list the failed requests", "Also list the failed requests\n")).toBe("");
  expect(inboxRowTitle("Got it, working on…", "Got it,  working on it. My answer follows.")).toBe("");
  expect(inboxRowTitle("Weekly card", "## Weekly card\nDone.")).toBe("");
  expect(inboxRowTitle("Reopened", "")).toBe("Reopened");
  expect(inboxRowTitle("Build passed", "All 40 tests ran.")).toBe("Build passed");
});
