import { describe, expect, it } from "vitest";
import { createNousTools } from "../src/nous/tools.js";
import { queueReadText, sinceLastRead } from "../src/nous/workbench.js";

// Plan clipboard:ctLH0WLP19Wf B3 (operator 30/11): a queue read again in a later turn says since when nothing moved (the same turn's repeat: repeat-read.ts).
describe("Nous's duty rounds", () => {
  it("B3: a queue read the same as a later turn's says since when nothing moved; the same turn's repeat stays word for word for repeat-read.ts", () => {
    const report = (status: string) => ({ name: "dev", report: { available: true, daemon: "running", paused: false, active: [], recent: [{ id: "q-20261130-170000-aaaa", status, summary: "fix", branch: "b" }] } }) as never;
    const at = Date.parse("2026-11-30T17:00:00.000Z");
    const first = queueReadText("user:b3", "nous_turn:a", [report("DEPLOYED")], undefined, at);
    expect(first).toContain("q-20261130-170000-aaaa DEPLOYED");
    expect(queueReadText("user:b3", "nous_turn:a", [report("DEPLOYED")], undefined, at + 60_000)).toBe(first);
    expect(queueReadText("user:b3", "nous_turn:b", [report("DEPLOYED")], undefined, at + 12 * 60_000)).toBe(`${first}\n(Unchanged since 17:00 UTC: read them again after a submit, a promote or a move of the ticket you follow.)`);
    expect(queueReadText("user:b3", "nous_turn:b", [report("FAILED")], undefined, at + 13 * 60_000)).not.toContain("Unchanged");
  });

  it("queue.md 3/12: a queue that stood while the other moved is unchanged on its own (one line in the same turn, marked in a later one)", () => {
    const queue = (name: string, status: string) => ({ name, report: { available: true, daemonRunning: true, paused: null, active: [], recent: [{ id: `q-${name}`, status, summary: "fix", branch: "b" }] } }) as never;
    const at = Date.parse("2026-12-04T05:20:00.000Z");
    const first = queueReadText("user:q", "nous_turn:a", [queue("stable", "DEPLOYED"), queue("dev", "QUEUED")], undefined, at);
    const sameTurn = queueReadText("user:q", "nous_turn:a", [queue("stable", "DEPLOYED"), queue("dev", "VERIFYING")], undefined, at + 60_000);
    expect(sameTurn.startsWith("stable queue: unchanged since 05:20 UTC, as you read it earlier in this turn.\n\ndev queue:")).toBe(true);
    expect(sameTurn).toContain("q-dev VERIFYING");
    expect(queueReadText("user:q", "nous_turn:a", [queue("stable", "DEPLOYED"), queue("dev", "VERIFYING")], undefined, at + 90_000)).toBe(first.replace("QUEUED", "VERIFYING"));
    const later = queueReadText("user:q", "nous_turn:b", [queue("stable", "DEPLOYED"), queue("dev", "DEPLOYED")], undefined, at + 12 * 60_000);
    expect(later.split("\n\n")[0]).toMatch(/q-stable DEPLOYED.*\n\(Unchanged since 05:20 UTC: /);
    expect(later.split("\n\n")[1]).not.toContain("Unchanged");
  });

  it("queue.md 18/12 REVIEW: a later turn's identical read within 10 minutes is one line; its repeat in that turn, a later or a changed read stay whole", () => {
    const queue = (status: string) => ({ name: "dev", report: { available: true, daemonRunning: true, paused: null, active: [{ id: "q-act", status: "VERIFYING", summary: "live", branch: "a" }],
      recent: [{ id: "q-old", status, summary: `a long summary ${"x".repeat(200)}`, branch: "b" }] } }) as never;
    const at = Date.parse("2026-12-06T10:00:00.000Z");
    const first = queueReadText("user:rr", "t1", [queue("DEPLOYED")], undefined, at);
    // Queue.md 12/12 REVIEW: 9 minutes later is still within the window.
    const brief = queueReadText("user:rr", "t2", [queue("DEPLOYED")], undefined, at + 9 * 60_000);
    expect(brief).toBe("Unchanged since your last read at 10:00 UTC (the same since 10:00 UTC): read them again after a submit, a promote or a move of the ticket you follow. Call it again in this turn for the whole answer.");
    expect(queueReadText("user:rr", "t2", [queue("DEPLOYED")], undefined, at + 9 * 60_000 + 10_000)).toBe(first);
    expect(queueReadText("user:rr", "t3", [queue("DEPLOYED")], undefined, at + 20 * 60_000)).toContain("a long summary");
    expect(queueReadText("user:rr", "t4", [queue("FAILED")], undefined, at + 20 * 60_000 + 30_000)).toContain("a long summary");
  });

  it("queue.md 3/12 REVIEW: a pane's reports read again in a later turn say since when none came, per pane; a new report clears it", () => {
    const at = Date.parse("2026-12-04T06:00:00.000Z");
    const read = (pane: string, turn: string, text: string, minutes: number) => sinceLastRead(`reports\u0000user:r\u0000${pane}`, turn, text, "after a new report", at + minutes * 60_000);
    expect(read("p1", "t1", "- 05:50 done", 0)).toBe("- 05:50 done");
    expect(read("p2", "t2", "- 05:40 started", 1)).toBe("- 05:40 started");
    expect(read("p1", "t1", "- 05:50 done", 2)).toBe("- 05:50 done");
    expect(read("p1", "t3", "- 05:50 done", 4)).toBe("- 05:50 done\n(Unchanged since 06:00 UTC: after a new report.)");
    expect(read("p1", "t4", "- 06:05 blocked\n- 05:50 done", 6)).toBe("- 06:05 blocked\n- 05:50 done");
    // Queue.md 18/12 REVIEW: a long identical read from a later turn within 10 min is one line, called again in that turn it is whole.
    const long = `- 06:05 blocked ${"x".repeat(300)}`;
    read("p3", "t5", long, 10);
    expect(read("p3", "t6", long, 19)).toBe("Unchanged since your last read at 06:10 UTC (the same since 06:10 UTC): after a new report. Call it again in this turn for the whole answer.");
    expect(read("p3", "t6", long, 19.5)).toBe(long);
  });
  it("step log 19-20/12: a later turn's identical world section read within 10 minutes is one line; its repeat in that turn is whole", async () => {
    const section = `## Plan map\n${"- plan waits on its pane\n".repeat(20)}`;
    const tools = createNousTools({ world: async () => section } as never);
    const read = (turnId: string) => tools.execute("space_world", { section: "Plan map" }, { owner: "user:world", turnId, callId: "c", traceId: "t" } as never);
    expect((await read("turn:w1")).result).toBe(section);
    expect((await read("turn:w2")).result).toMatch(/^Unchanged since your last read at \d\d:\d\d UTC .*Call it again in this turn for the whole answer\.$/);
    expect((await read("turn:w2")).result).toBe(section);
  });
});
