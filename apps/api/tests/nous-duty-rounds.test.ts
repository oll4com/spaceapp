import { describe, expect, it } from "vitest";
import { queueReadText } from "../src/nous/workbench.js";

// Plan clipboard:ctLH0WLP19Wf B3 (operator 30/11): a queue read again in a later turn says since when nothing moved (the same turn's repeat: repeat-read.ts).
describe("Nous's duty rounds", () => {
  it("B3: a queue read the same as a later turn's says since when nothing moved; the same turn's repeat stays word for word for repeat-read.ts", () => {
    const report = (status: string) => ({ name: "dev", report: { available: true, daemon: "running", paused: false, active: [], recent: [{ id: "q-20261130-170000-aaaa", status, summary: "fix", branch: "b" }] } }) as never;
    const at = Date.parse("2026-11-30T17:00:00.000Z");
    const first = queueReadText("user:b3", "nous_turn:a", [report("DEPLOYED")], undefined, at);
    expect(first).toContain("q-20261130-170000-aaaa DEPLOYED");
    expect(queueReadText("user:b3", "nous_turn:a", [report("DEPLOYED")], undefined, at + 60_000)).toBe(first);
    expect(queueReadText("user:b3", "nous_turn:b", [report("DEPLOYED")], undefined, at + 5 * 60_000)).toBe(`${first}\n(Unchanged since 17:00 UTC: read them again after a submit, a promote or a move of the ticket you follow.)`);
    expect(queueReadText("user:b3", "nous_turn:b", [report("FAILED")], undefined, at + 6 * 60_000)).not.toContain("Unchanged");
  });
});
