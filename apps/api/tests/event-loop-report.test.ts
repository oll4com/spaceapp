import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { reportEventLoopLoad, summarizeCpuProfile, type CpuProfile } from "../src/event-loop-report.js";

function blockTheLoopFor300ms() {
  const until = Date.now() + 300;
  let spins = 0;
  while (Date.now() < until) spins += 1;
  return spins;
}

// JS heap memory (typed array storage is outside the heap the sampler reads).
function keepTwentyMegabytes() {
  const kept: number[][] = [];
  for (let block = 0; block < 20; block += 1) {
    const values: number[] = [];
    for (let index = 0; index < 2 ** 17; index += 1) values.push(index + 0.5);
    kept.push(values);
  }
  return kept;
}

describe("event loop report", () => {
  it("logs utilization and delay percentiles once per interval and stops", async () => {
    const log = { info: vi.fn() };
    const stop = reportEventLoopLoad(log, 50);
    const loads = () => log.info.mock.calls.filter(([, message]) => message === "Event loop load");
    await vi.waitFor(() => expect(loads().length).toBeGreaterThan(0), { timeout: 2_000 });
    stop();
    const calls = loads().length;
    const [fields] = loads()[0]!;
    expect(fields).toMatchObject({ event: "event_loop.load" });
    for (const key of ["utilization", "delayP50Ms", "delayP99Ms", "delayMaxMs", "gcPauseMs", "gcPauseMaxMs", "gcMajor"]) expect(fields[key]).toBeGreaterThanOrEqual(0);
    expect(fields.heapUsedMb).toBeGreaterThan(0);
    expect(fields.rssMb).toBeGreaterThanOrEqual(fields.heapUsedMb);
    expect(fields.rowsRead).toEqual(expect.any(Object));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(loads()).toHaveLength(calls);
  });

  it("counts a full collection's pause in the line of its interval", async () => {
    const log = { info: vi.fn() };
    const loads = () => log.info.mock.calls.filter(([, message]) => message === "Event loop load").map(([fields]) => fields);
    const stop = reportEventLoopLoad(log, 200, { profileEveryMs: 3_600_000 });
    const kept = keepTwentyMegabytes();
    // A major GC that has a heap to walk (gc() exposed for a new context); the observer reports it before the next line.
    setFlagsFromString("--expose-gc");
    (runInNewContext("gc") as () => void)();
    await vi.waitFor(() => expect(loads().some((fields) => fields.gcMajor >= 1 && fields.gcPauseMaxMs >= 0 && fields.gcPauseMs >= fields.gcPauseMaxMs)).toBe(true), { timeout: 3_000 });
    stop();
    expect(kept.length).toBe(20);
  });

  it("profiles the first interval and names the code that blocked the loop", async () => {
    const log = { info: vi.fn() };
    const stop = reportEventLoopLoad(log, 600, { profileEveryMs: 3_600_000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    blockTheLoopFor300ms();
    const kept = keepTwentyMegabytes();
    const profiles = () => log.info.mock.calls.filter(([, message]) => message === "Event loop profile");
    await vi.waitFor(() => expect(profiles()).toHaveLength(1), { timeout: 3_000 });
    stop();
    const [fields] = profiles()[0]!;
    // API audit 4/11: the line names where the memory still held was allocated.
    expect(kept.length).toBe(20);
    expect(fields.heapLiveMb).toBeGreaterThanOrEqual(10);
    expect(fields.heapTop.find((entry: { site: string }) => entry.site.includes("keepTwentyMegabytes")).mb).toBeGreaterThanOrEqual(10);
    expect(fields.event).toBe("event_loop.profile");
    expect(fields.longestBlockMs).toBeGreaterThanOrEqual(200);
    expect(fields.blockStack.join("\n")).toContain("blockTheLoopFor300ms");
    expect(fields.topSelf[0].frame).toContain("blockTheLoopFor300ms");
  });
});

describe("event loop profiling after the first interval", () => {
  it("without the start profile, profiles only after a block", async () => {
    const log = { info: vi.fn() };
    const messages = () => log.info.mock.calls.map(([, message]) => message);
    const stop = reportEventLoopLoad(log, 250, { profileAtStart: false, profileEveryMs: 0, profileAfterBlockMs: 150 });
    await vi.waitFor(() => expect(messages().filter((message) => message === "Event loop load").length).toBeGreaterThan(1), { timeout: 3_000 });
    expect(messages()).not.toContain("Event loop profile");
    await new Promise((resolve) => setTimeout(resolve, 100));
    blockTheLoopFor300ms();
    await vi.waitFor(() => expect(messages()).toContain("Event loop profile"), { timeout: 3_000 });
    stop();
  });

  it("profiles again only after an interval that blocked the loop", async () => {
    const log = { info: vi.fn() };
    const profiles = () => log.info.mock.calls.filter(([, message]) => message === "Event loop profile");
    const stop = reportEventLoopLoad(log, 250, { profileEveryMs: 0, profileAfterBlockMs: 150 });
    await vi.waitFor(() => expect(profiles()).toHaveLength(1), { timeout: 3_000 });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(profiles()).toHaveLength(1);
    // Block 100 ms after a report, inside an interval: a block that straddles a report is dropped by reset() (CI 42905475477).
    await new Promise<void>((resolve) => log.info.mockImplementation((_fields: object, message: string) => {
      if (message === "Event loop load") { log.info.mockImplementation(() => undefined); setTimeout(resolve, 100); }
    }));
    blockTheLoopFor300ms();
    await vi.waitFor(() => expect(profiles()).toHaveLength(2), { timeout: 3_000 });
    stop();
  });
});

describe("event loop profiling under heap pressure", () => {
  it("starts a profile past 60% of the heap limit and logs it past 80%, naming what was allocated", async () => {
    const log = { info: vi.fn() };
    const profiles = () => log.info.mock.calls.filter(([, message]) => message === "Event loop profile").map(([fields]) => fields);
    let share = 0.1;
    // A long interval: only the pressure check can finish this profile.
    const stop = reportEventLoopLoad(log, 60_000, { profileEveryMs: 3_600_000, pressureCheckMs: 20, heapUsedShare: () => share });
    // The first-interval profile is running; past 80% it is logged at once, then 60% starts a fresh one.
    share = 0.85;
    await vi.waitFor(() => expect(profiles()).toHaveLength(1), { timeout: 3_000 });
    share = 0.65;
    await new Promise((resolve) => setTimeout(resolve, 200));
    const kept = keepTwentyMegabytes();
    share = 0.85;
    await vi.waitFor(() => expect(profiles()).toHaveLength(2), { timeout: 3_000 });
    stop();
    const fields = profiles()[1]!;
    expect(kept.length).toBe(20);
    expect(fields.reason).toBe("heap_pressure");
    expect(fields.heapTop.find((entry: { site: string }) => entry.site.includes("keepTwentyMegabytes")).mb).toBeGreaterThanOrEqual(10);
  });
});

describe("summarizeCpuProfile", () => {
  it("splits blocks at idle samples and counts GC as busy", () => {
    const frame = (functionName: string, url = "", lineNumber = 0) => ({ functionName, url, lineNumber });
    const checkout = new URL("../../../", import.meta.url).href;
    const profile: CpuProfile = {
      nodes: [
        { id: 1, callFrame: frame("(root)"), children: [2, 3, 4, 5] },
        { id: 2, callFrame: frame("(idle)") },
        { id: 3, callFrame: frame("handler", `${checkout}apps/api/dist/app.js`, 9), children: [6] },
        { id: 4, callFrame: frame("(garbage collector)") },
        { id: 5, callFrame: frame("(program)") },
        { id: 6, callFrame: frame("parse", `${checkout}apps/api/dist/store.js`, 41) }
      ],
      samples: [2, 3, 6, 6, 4, 2, 3, 5, 3],
      timeDeltas: [0, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]
    };
    expect(summarizeCpuProfile(profile)).toEqual({
      busyMs: 60,
      gcMs: 10,
      longestBlockMs: 40,
      blockStack: ["parse apps/api/dist/store.js:42", "handler apps/api/dist/app.js:10"],
      topSelf: [
        { frame: "handler apps/api/dist/app.js:10", ms: 30 },
        { frame: "parse apps/api/dist/store.js:42", ms: 20 },
        { frame: "(garbage collector)", ms: 10 }
      ]
    });
  });
});
