// Operator 1/12: the daily upgrade round reads Nous's step log, and a fix it queues is measured before/after by a step-log count (metric:steplog:).
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryNousChangesRepository } from "@space/db";
import { createNousChanges, lineMetric, NOUS_CHANGE_WINDOW_MS } from "../src/nous/rsi/changes.js";
import { countStepLog, stepLogReview } from "../src/nous/rsi/step-log-review.js";

const owner = "user:operator";
const MIN = 60_000, DAY = 86_400_000;
const deployed = Date.parse("2026-12-01T12:00:00.000Z");
let root = "";
const at = (ms: number) => new Date(ms).toISOString();
async function write(events: Array<Record<string, unknown>>) {
  const folder = join(root, encodeURIComponent(owner));
  await mkdir(folder, { recursive: true });
  const byDay = new Map<string, string[]>();
  for (const event of events) byDay.set(String(event.at).slice(0, 10), [...(byDay.get(String(event.at).slice(0, 10)) ?? []), JSON.stringify(event)]);
  for (const [day, lines] of byDay) await writeFile(join(folder, `${day}.jsonl`), `${lines.join("\n")}\n`);
}
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

describe("Nous RSI step-log metrics", () => {
  it("counts steps, keys and repeated calls per turn inside the window only, across day files", async () => {
    root = await mkdtemp(join(tmpdir(), "nous-steplog-"));
    const before = deployed - 2 * DAY;
    await write([
      { at: at(before), step: "turn.end", turnId: "t1" }, { at: at(before + MIN), step: "turn.end", turnId: "t2" },
      { at: at(before + 2 * MIN), step: "line", key: "copilot-round:MAIL" }, { at: at(before + 3 * MIN), step: "line", key: "copilot-round:MAIL" },
      { at: at(before + 4 * MIN), step: "line", key: "request:nous_msg:1" },
      { at: at(before + 5 * MIN), step: "tool", name: "space_queue_status", args: {} }, { at: at(before + 9 * MIN), step: "tool", name: "space_queue_status", args: {} },
      { at: at(before + 30 * MIN), step: "tool", name: "space_queue_status", args: {} },
      { at: at(deployed - DAY + MIN), step: "turn.start", reason: "STANDING" }, { at: at(deployed - DAY + MIN), step: "turn.end", turnId: "t3" },
      { at: at(deployed + MIN), step: "line", key: "copilot-round:MAIL" }, { at: at(deployed + 2 * MIN), step: "turn.end", turnId: "t4" }
    ]);
    const week = [deployed - NOUS_CHANGE_WINDOW_MS, deployed] as const;
    expect(await countStepLog(root, owner, "steplog:line:copilot-round:MAIL", ...week)).toEqual({ count: 2, turns: 3 });
    expect(await countStepLog(root, owner, "steplog:line", ...week)).toEqual({ count: 3, turns: 3 });
    expect(await countStepLog(root, owner, "steplog:turn.start:STANDING", ...week)).toEqual({ count: 1, turns: 3 });
    expect(await countStepLog(root, owner, "steplog:repeat:space_queue_status", ...week)).toEqual({ count: 1, turns: 3 });
    expect(await countStepLog(root, owner, "steplog:line:copilot-round:MAIL", deployed, deployed + NOUS_CHANGE_WINDOW_MS)).toEqual({ count: 1, turns: 1 });
    expect(await countStepLog(root, owner, "tool:space_db_query", ...week)).toBeNull();
    // A queue line's field reads whole, colons and dots included.
    expect(lineMetric("- OPEN 2026-12-01 REVIEW: MAIL re-listed; metric:steplog:line:copilot-round:MAIL; evidence: 4 a day")).toBe("steplog:line:copilot-round:MAIL");
  });

  it("the ledger measures a steplog: change through the step log and judges it like any other", async () => {
    const repository = new InMemoryNousChangesRepository();
    let now = deployed + DAY;
    const changes = createNousChanges({ repository, onStable: async () => true, turnFacts: async () => [], now: () => now,
      queueText: async () => "- DONE 2026-12-01 q-20261201-120000-abcd REVIEW: MAIL re-listed at each restart; metric:steplog:line:copilot-round:MAIL; evidence: 4",
      stepLog: async (_owner, metric, from) => metric === "steplog:line:copilot-round:MAIL" ? (from < deployed ? { count: 28, turns: 3000 } : { count: 4, turns: 3000 }) : null });
    await changes.tick(owner);
    now = deployed + NOUS_CHANGE_WINDOW_MS;
    await changes.tick(owner);
    expect(await repository.list(owner)).toMatchObject([{ metric: "steplog:line:copilot-round:MAIL", before: { count: 28 }, after: { count: 4 }, verdict: "KEPT" }]);
  });

  it("the daily review gets yesterday's RED checks, the waste and the steplog: order; nothing without a file", async () => {
    root = await mkdtemp(join(tmpdir(), "nous-steplog-"));
    expect(await stepLogReview(root, owner, deployed)).toEqual([]);
    const day = deployed - DAY;
    await write(Array.from({ length: 25 }, (_, index) => ({ at: at(day + index * MIN), step: "tool", name: "space_queue_status", status: "DONE", args: {}, turnId: "t1" }))
      .concat([{ at: at(day + 30 * MIN), step: "turn.end", turnId: "t1", status: "DONE", costUsd: 0.5, tools: {} }] as never));
    const lines = await stepLogReview(root, owner, deployed);
    expect(lines[0]).toBe("## Step log 2026-11-30 (UTC; node scripts/space-nous-step-log.mjs --coverage, --cost or --turn <id> --day 2026-11-30 reads it all)");
    expect(lines).toContainEqual(expect.stringMatching(/^- RED +repeated calls: space_queue_status 24/));
    expect(lines).toContain("- Cost: $0.50 in 1 turns");
    expect(lines.at(-1)).toMatch(/metric:steplog:resent:<tool>/);
  });

  it("engproj:F7nxWaZBx0nl: reads repeated with a new answer are no cause, the same whole answer again is, and steplog:resent counts it", async () => {
    const day = deployed - DAY, from = deployed - NOUS_CHANGE_WINDOW_MS;
    const reads = (result: (index: number) => string) => Array.from({ length: 25 }, (_, index) =>
      ({ at: at(day + index * MIN), step: "tool", name: "space_queue_status", status: "DONE", args: {}, turnId: "t1", result: result(index) }));
    root = await mkdtemp(join(tmpdir(), "nous-steplog-"));
    await write(reads((index) => `${"x".repeat(400)}${index}`));
    expect((await stepLogReview(root, owner, deployed)).slice(0, -1).join("\n")).not.toContain("space_queue_status");
    expect(await countStepLog(root, owner, "steplog:resent:space_queue_status", from, deployed)).toEqual({ count: 0, turns: 0 });
    await write(reads(() => "x".repeat(400)));
    expect(await stepLogReview(root, owner, deployed)).toContain("- same whole answer sent again within 10 min: space_queue_status 24");
    expect(await countStepLog(root, owner, "steplog:resent:space_queue_status,steplog:repeat:space_queue_status", from, deployed)).toEqual({ count: 48, turns: 0 });
  });
});
