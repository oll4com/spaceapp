import { Session } from "node:inspector/promises";
import { constants, monitorEventLoopDelay, performance, PerformanceObserver } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";
import { takeQueryRowCounts } from "@space/db";
import { takeSpawnCounts } from "./safe-child-process.js";

const RESOLUTION_MS = 20;
// The histogram records the time between timer ticks, so it includes the sampling resolution itself.
const lateMs = (nanoseconds: number) => Math.max(0, Math.round(nanoseconds / 1e5 - RESOLUTION_MS * 10) / 10);

interface ProfileNode { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }
export interface HeapProfileNode { callFrame: ProfileNode["callFrame"]; selfSize: number; children?: HeapProfileNode[] }
export interface CpuProfile { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] }

// Frames name files relative to the checkout this module runs from (src/ and dist/ sit two levels below it), so stable,
// dev and a public install all log "apps/api/dist/app.js:10" without naming a host path.
const CHECKOUT_URL = new URL("../../../", import.meta.url).href;

function frameLabel(node: Pick<ProfileNode, "callFrame">): string {
  const { functionName, url, lineNumber } = node.callFrame;
  const file = (url.startsWith(CHECKOUT_URL) ? url.slice(CHECKOUT_URL.length) : url).replace(/^file:\/\//, "");
  return `${functionName || "(anonymous)"}${file ? ` ${file}:${lineNumber + 1}` : ""}`;
}

/**
 * What a V8 CPU profile says about the event loop: busy and GC time, the longest stretch without an
 * idle sample (a block every request waited behind) with the stack seen most in it, and the frames
 * with the most self time. Only code locations, never data.
 */
export function summarizeCpuProfile(profile: CpuProfile, top = 6) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map<number, number>();
  for (const node of profile.nodes) for (const child of node.children ?? []) parents.set(child, node.id);
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  const selfUs = new Map<string, number>();
  let busyUs = 0;
  let gcUs = 0;
  let runUs = 0;
  let runStart = 0;
  let longest = { us: 0, start: 0, end: -1 };
  samples.forEach((id, index) => {
    const node = nodes.get(id);
    const us = Math.max(0, deltas[index + 1] ?? 0);
    const name = node?.callFrame.functionName;
    // Node reports the wait in libuv as (idle) or (program); either ends a block.
    if (!node || name === "(idle)" || name === "(program)") {
      runUs = 0;
      runStart = index + 1;
      return;
    }
    busyUs += us;
    if (name === "(garbage collector)") gcUs += us;
    const label = frameLabel(node);
    selfUs.set(label, (selfUs.get(label) ?? 0) + us);
    runUs += us;
    if (runUs > longest.us) longest = { us: runUs, start: runStart, end: index };
  });
  const counts = new Map<number, number>();
  for (let index = longest.start; index <= longest.end; index += 1) counts.set(samples[index]!, (counts.get(samples[index]!) ?? 0) + 1);
  const blockStack: string[] = [];
  let id = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  while (id !== undefined && blockStack.length < 12) {
    const node = nodes.get(id);
    if (!node || node.callFrame.functionName === "(root)") break;
    blockStack.push(frameLabel(node));
    id = parents.get(id);
  }
  return {
    busyMs: Math.round(busyUs / 1000),
    gcMs: Math.round(gcUs / 1000),
    longestBlockMs: Math.round(longest.us / 1000),
    blockStack,
    topSelf: [...selfUs].sort((a, b) => b[1] - a[1]).slice(0, top).map(([frame, us]) => ({ frame, ms: Math.round(us / 1000) }))
  };
}

/**
 * Where the memory still held at the end of a sampled interval was allocated (V8's sampling heap profiler keeps only
 * samples whose objects are alive): the allocating frame and its two callers, in MB. API audit 4/11: the heap grew
 * 440 -> 1,400 MB before the 01:33 UTC heap-limit crash and nothing named what held it. Only code locations, never data.
 */
export function summarizeHeapProfile(head: HeapProfileNode, top = 6) {
  const sites = new Map<string, number>();
  let liveBytes = 0;
  const pending: Array<{ node: HeapProfileNode; path: string[] }> = [{ node: head, path: [] }];
  while (pending.length) {
    const { node, path } = pending.pop()!;
    const here = node.callFrame.functionName === "(root)" ? path : [frameLabel(node), ...path].slice(0, 3);
    if (node.selfSize > 0) {
      liveBytes += node.selfSize;
      const site = here.join(" < ") || "(root)";
      sites.set(site, (sites.get(site) ?? 0) + node.selfSize);
    }
    for (const child of node.children ?? []) pending.push({ node: child, path: here });
  }
  const mb = (bytes: number) => Math.round(bytes / 2 ** 20 * 10) / 10;
  return { heapLiveMb: mb(liveBytes), heapTop: [...sites].sort((a, b) => b[1] - a[1]).slice(0, top).map(([site, bytes]) => ({ site, mb: mb(bytes) })) };
}

/**
 * One log line per interval with the API process's event-loop utilization and delay percentiles.
 * Slow requests are logged one by one; this tells whether the single Node thread itself was busy
 * (stable ran at 36-46% of a core with no such figure, 2026-10-24). The first interval, and the interval after one
 * that blocked the loop for `profileAfterBlockMs` (at most once per `profileEveryMs`), also run V8's sampling profiler
 * (10 ms) with the sampling heap profiler (128 KB) and log `event_loop.profile`: no other profiler reaches the API. A profiled interval ran at ~50% event-loop
 * utilization against ~4% without (dev, 2026-10-24), so it no longer runs every hour.
 * Heap pressure also profiles (API audit 16/11: 904 -> 1,523 MB in 64 s before the 15/11 08:40 UTC heap-limit abort, with no profile
 * running): past 60% of the heap limit it starts one, past 80% it logs it with `reason: "heap_pressure"` before the abort can lose it.
 */
export function reportEventLoopLoad(
  log: { info: (fields: object, message: string) => void },
  intervalMs = 300_000,
  { profileAtStart = true, profileEveryMs = 3_600_000, profileAfterBlockMs = 1_000, pressureCheckMs = 5_000, heapUsedShare = () => {
    const heap = getHeapStatistics();
    return heap.used_heap_size / heap.heap_size_limit;
  } }: { profileAtStart?: boolean; profileEveryMs?: number; profileAfterBlockMs?: number; pressureCheckMs?: number; heapUsedShare?: () => number } = {}
): () => void {
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  delay.enable();
  // public-host lag 14/11: 300-450 ms stalls in intervals with no fork and no profile; GC pauses (a full GC over swapped-out heap pages) are
  // the suspect. V8 reports each pause with its kind, so every line says whether the slowest delay was a collection.
  let gc = { pauseMs: 0, pauseMaxMs: 0, major: 0 };
  const gcObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      gc.pauseMs += entry.duration;
      gc.pauseMaxMs = Math.max(gc.pauseMaxMs, entry.duration);
      if ((entry as { detail?: { kind?: number } }).detail?.kind === constants.NODE_PERFORMANCE_GC_MAJOR) gc.major += 1;
    }
  });
  gcObserver.observe({ entryTypes: ["gc"] });
  let last = performance.eventLoopUtilization();
  let session: Session | null = null;
  let nextProfileAt = 0;
  let profilerFailed = false;
  let stopped = false;
  let nextPressureProfileAt = 0;

  const startProfile = async () => {
    if (stopped || profilerFailed || Date.now() < nextProfileAt) return;
    nextProfileAt = Date.now() + profileEveryMs;
    const started = new Session();
    try {
      started.connect();
      await started.post("Profiler.enable");
      await started.post("Profiler.setSamplingInterval", { interval: 10_000 });
      await started.post("Profiler.start");
      await started.post("HeapProfiler.startSampling", { samplingInterval: 128 * 1024 });
      session = started;
    } catch {
      profilerFailed = true;
      started.disconnect();
    }
  };
  const finishProfile = async (reason?: string) => {
    const running = session;
    session = null;
    if (!running) return;
    try {
      const { profile } = await running.post("Profiler.stop");
      const heap = await running.post("HeapProfiler.stopSampling").then(({ profile: sampled }) => summarizeHeapProfile(sampled.head), () => null);
      log.info({ event: "event_loop.profile", ...(reason ? { reason } : {}), ...summarizeCpuProfile(profile), ...heap }, "Event loop profile");
    } catch {
      profilerFailed = true;
    } finally {
      running.disconnect();
    }
  };

  if (profileAtStart) void startProfile();
  // After a block, the histogram's own overdue timer records it only after this tick's timer, and reset() drops a delay not
  // yet recorded: setImmediate reads after every due timer ran (CI 42895647306 lost a 300 ms block this way).
  // shortcut: reset() also forgets the histogram's last tick, so a block that straddles the read is still lost (the next one profiles); a never-reset second histogram if that matters.
  const timer = setInterval(() => setImmediate(() => {
    if (stopped) return;
    const current = performance.eventLoopUtilization();
    const { utilization } = performance.eventLoopUtilization(current, last);
    last = current;
    const blocked = lateMs(delay.max) >= profileAfterBlockMs;
    const memory = process.memoryUsage();
    log.info({
      event: "event_loop.load",
      utilization: Math.round(utilization * 1000) / 1000,
      delayP50Ms: lateMs(delay.percentile(50)),
      delayP99Ms: lateMs(delay.percentile(99)),
      delayMaxMs: lateMs(delay.max),
      gcPauseMs: Math.round(gc.pauseMs),
      gcPauseMaxMs: Math.round(gc.pauseMaxMs),
      gcMajor: gc.major,
      heapUsedMb: Math.round(memory.heapUsed / 2 ** 20),
      rssMb: Math.round(memory.rss / 2 ** 20),
      spawns: takeSpawnCounts(),
      rowsRead: takeQueryRowCounts()
    }, "Event loop load");
    delay.reset();
    gc = { pauseMs: 0, pauseMaxMs: 0, major: 0 };
    void finishProfile().then(() => blocked ? startProfile() : undefined);
  }), intervalMs);
  timer.unref();
  // shortcut: a regular interval report that lands between 60% and 80% logs the pressure profile early without the reason; a separate session if that matters.
  const pressureTimer = setInterval(() => {
    if (stopped) return;
    const share = heapUsedShare();
    if (share >= 0.8 && session) void finishProfile("heap_pressure");
    else if (share >= 0.6 && !session && Date.now() >= nextPressureProfileAt) {
      nextPressureProfileAt = Date.now() + profileEveryMs;
      nextProfileAt = 0;
      void startProfile();
    }
  }, pressureCheckMs);
  pressureTimer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
    clearInterval(pressureTimer);
    delay.disable();
    gcObserver.disconnect();
    void finishProfile();
  };
}
