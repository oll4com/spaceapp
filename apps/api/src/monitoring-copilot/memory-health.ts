import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { resolveCanonicalSpaceMemoryPaths } from "@space/runtime";

/**
 * Space Memory health for the Monitoring Copilot watch (operator 5/12: any memory problem must reach the Monitoring Copilot at once).
 * Only stats and the small index file are read, never the ~25 MB of monthly history, so it runs on every one-minute watch pass.
 */
export interface MemoryProblem { key: string; title: string; body: string }

export interface MemoryHealthOptions {
  indexPath: string;
  /** The monthly file this API resolved at startup; saves through the API go there. */
  writePath: string;
  graphRoot: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

// The nightly refresh runs ~01:30Z; a graph more than one run plus slack behind the newest save means that run failed (5/12: since 12/11).
export const MEMORY_GRAPH_LAG_MS = 26 * 3_600_000;
// A save holds the lock for milliseconds; a dead writer's lock is cleared after 30 s by the next save, so 2 minutes means saves are stuck.
export const MEMORY_LOCK_STUCK_MS = 2 * 60_000;

const at = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

async function mtime(path: string): Promise<number | null> {
  try { return (await stat(path)).mtimeMs; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

export async function memoryHealthProblems(options: MemoryHealthOptions): Promise<MemoryProblem[]> {
  const now = options.now?.() ?? Date.now();
  const current = resolveCanonicalSpaceMemoryPaths(options.env ?? process.env, new Date(now));
  const month = basename(current.monthlyPath);
  const problems: MemoryProblem[] = [];
  const check = async (key: string, run: () => Promise<MemoryProblem | null>) => {
    try { const problem = await run(); if (problem) problems.push(problem); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : String(error));
      problems.push({ key: `${key}-unreadable`, title: `Space Memory check "${key}" cannot read its files`, body: `The ${key} check failed with ${code}.` });
    }
  };

  await check("monthly", async () => {
    try { await access(current.monthlyPath, constants.R_OK | constants.W_OK); return null; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; // no save yet this month
      return { key: "monthly-access", title: `Space Memory ${month} is not readable and writable`,
        body: `${current.monthlyPath}: ${(error as NodeJS.ErrnoException).code}. Saves and recall fail until its owner and mode are fixed.` };
    }
  });
  await check("api-month", async () => basename(options.writePath) === month ? null : {
    key: "api-month", title: `Space API saves memory into ${basename(options.writePath)}, not ${month}`,
    body: `The API resolved its monthly file when it started and the month has changed since, so Nous and pane saves land in the old month. Restart the Space API (a normal deploy does it).` });
  await check("lock", async () => {
    const lockedAt = await mtime(current.lockPath);
    return lockedAt === null || now - lockedAt < MEMORY_LOCK_STUCK_MS ? null : {
      key: "lock", title: "Space Memory saves are blocked by a stuck lock",
      body: `${current.lockPath} has been held since ${at(lockedAt)}; every space-memory-save and API memory save waits on it. Check which process holds it before removing it.` };
  });
  const newest = await mtime(current.monthlyPath).catch(() => null);
  await check("index", async () => {
    if (newest === null) return null;
    return (await readFile(options.indexPath, "utf8")).includes(month) ? null : {
      key: "index", title: `Space Memory index does not list ${month}`,
      body: `${options.indexPath} names no ${month}: add it to "Monthly Files" as the current write target (one line, no event text).` };
  });
  const { ALL_MONTHS_SNAPSHOT_FILENAME } = await import("@space/memory-graph");
  for (const filename of ["snapshot.json", ALL_MONTHS_SNAPSHOT_FILENAME]) {
    await check(`graph:${filename}`, async () => {
      if (newest === null) return null;
      const path = join(options.graphRoot, filename);
      const builtAt = await mtime(path);
      if (builtAt !== null && newest - builtAt <= MEMORY_GRAPH_LAG_MS) return null;
      return { key: `graph:${filename}`, title: `Space Memory graph ${filename} is ${builtAt === null ? "missing" : "out of date"}`,
        body: `${path} ${builtAt === null ? "does not exist" : `was built ${at(builtAt)}`}, the newest save is ${at(newest)}: the nightly memory maintenance refresh fails. Read space-memory-maintenance-worker's journal (activity refresh…MemoryGraphSnapshot) for the error.` };
    });
  }
  return problems;
}
