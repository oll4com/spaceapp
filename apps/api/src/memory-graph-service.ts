import { createMemorySourceTopology } from "./memory-source-topology.js";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { spawn } from "./safe-child-process.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MemoryGraphSnapshot, MemoryGraphSource } from "@space/memory-graph";
import { MONTHLY_MEMORY_FILE_PATTERN, monthOfMemoryFile, readMemoryFile } from "@space/runtime";

export interface MemoryGraphApiService {
  withSourceTopology?(snapshot: MemoryGraphSnapshot): Promise<MemoryGraphSnapshot>;
  getSnapshot(): Promise<{ snapshot: MemoryGraphSnapshot; isStale: boolean }>;
  getCachedSnapshot(): Promise<MemoryGraphSnapshot | null>;
  getArchiveSnapshot(): Promise<MemoryGraphSnapshot>;
  getArchiveSnapshotState?(): Promise<{ snapshot: MemoryGraphSnapshot; isStale: boolean }>;
  listAvailableMonths(): Promise<string[]>;
  getSourceContent(sourcePath: string): Promise<string>;
  invalidateCachedSnapshot(): Promise<void>;
}

interface CreateMemoryGraphServiceOptions {
  rootDir: string;
  indexPath: string;
  monthlyPath: string;
  now?: () => Date;
  buildArchiveSnapshot?: (input: { previousSnapshot: MemoryGraphSnapshot | null }) => Promise<MemoryGraphSnapshot>;
}

function isCurrentSnapshot(snapshot: MemoryGraphSnapshot | null): snapshot is MemoryGraphSnapshot {
  return Boolean(
    snapshot &&
    snapshot.version === 2 &&
    snapshot.layoutVersion === 2 &&
    snapshot.taxonomyVersion === 2 &&
    /^[a-f0-9]{64}$/.test(snapshot.revisionHash ?? "") &&
    snapshot.nodes.every((node) => node.position !== undefined)
  );
}

export function createMemoryGraphService(options: CreateMemoryGraphServiceOptions): MemoryGraphApiService {
  let snapshot: MemoryGraphSnapshot | null = null;
  let initialLoad: Promise<MemoryGraphSnapshot> | null = null;
  let graphModule: Promise<typeof import("@space/memory-graph")> | null = null;
  let invalidatedSourceHash: string | null = null;
  let archiveSnapshot: MemoryGraphSnapshot | null = null;
  let archiveBuild: Promise<MemoryGraphSnapshot> | null = null;
  const memoryDir = dirname(options.indexPath);
  const withSourceTopology = createMemorySourceTopology(options.indexPath);

  const loadGraphModule = () => {
    graphModule ??= import("@space/memory-graph");
    return graphModule;
  };
  // The persisted snapshot (28 MB, 49 MB for all months) was read and schema-parsed on every request: 0.4-0.9 s of blocked event
  // loop each (profile 2026-11-21). Parsed once per file identity; a write renames a new file in, so the next read parses again.
  const parsedSnapshots = new Map<string, { identity: string; read: Promise<MemoryGraphSnapshot | null> }>();
  const readPersistedSnapshot = async (filename = "snapshot.json"): Promise<MemoryGraphSnapshot | null> => {
    const graph = await loadGraphModule();
    const path = join(options.rootDir, filename);
    const info = await stat(path).catch(() => null);
    const identity = info ? `${info.ino}:${info.mtimeMs}:${info.size}` : "";
    const known = parsedSnapshots.get(path);
    if (info && known?.identity === identity) return known.read;
    const read = graph.createMemoryGraphSnapshotStore({ rootDir: options.rootDir, filename }).read();
    if (info) parsedSnapshots.set(path, { identity, read });
    else parsedSnapshots.delete(path);
    read.catch(() => { if (parsedSnapshots.get(path)?.read === read) parsedSnapshots.delete(path); });
    return read;
  };
  // A fresh install may not have its memory files yet: create them empty on first use instead of failing every view.
  let sourceFilesReady: Promise<void> | null = null;
  const ensureSourceFiles = (): Promise<void> => {
    sourceFilesReady ??= (async () => {
      await mkdir(memoryDir, { recursive: true, mode: 0o700 });
      await mkdir(dirname(options.monthlyPath), { recursive: true, mode: 0o700 });
      // Append mode never truncates a file another writer created meanwhile; 0660 like the canonical writers (shared-state.ts).
      await writeFile(options.indexPath, "", { flag: "a", mode: 0o660 });
      await writeFile(options.monthlyPath, "", { flag: "a", mode: 0o660 });
    })().catch((error: unknown) => { sourceFilesReady = null; throw error; });
    return sourceFilesReady;
  };
  const listMonthlyPaths = async (): Promise<string[]> => {
    await ensureSourceFiles();
    const entries = await readdir(memoryDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && MONTHLY_MEMORY_FILE_PATTERN.test(entry.name))
      .map((entry) => join(memoryDir, entry.name))
      .sort();
  };
  const readArchiveSources = async (): Promise<MemoryGraphSource[]> => {
    const monthlyPaths = await listMonthlyPaths();
    const [indexContent, ...monthlyContents] = await Promise.all([
      readMemoryFile(options.indexPath),
      ...monthlyPaths.map((path) => readMemoryFile(path))
    ]);
    return [
      { path: options.indexPath, kind: "INDEX", content: indexContent },
      ...monthlyPaths.map((path, index) => ({ path, kind: "MONTHLY" as const, content: monthlyContents[index]! }))
    ];
  };
  const buildAndPersistArchiveSnapshot = async (
    previousSnapshot: MemoryGraphSnapshot | null
  ): Promise<MemoryGraphSnapshot> => {
    const graph = await loadGraphModule();
    const store = graph.createMemoryGraphSnapshotStore({
      rootDir: options.rootDir,
      filename: graph.ALL_MONTHS_SNAPSHOT_FILENAME
    });
    if (options.buildArchiveSnapshot) {
      const built = await options.buildArchiveSnapshot({ previousSnapshot });
      await store.write(built);
      return built;
    }
    return buildSnapshotOutOfProcess(graph.ALL_MONTHS_SNAPSHOT_FILENAME);
  };
  // A build can take minutes, so it must never run on the API event loop: it runs in a child process and the request
  // only waits for its result. Also for one monthly file: a public install keeps all its memory in one (23/12: 3.8 min frozen).
  const buildSnapshotOutOfProcess = async (filename: string, monthlyPath?: string): Promise<MemoryGraphSnapshot> => {
    const graph = await loadGraphModule();
    await ensureSourceFiles();
    const cli = fileURLToPath(new URL("./archive-build-cli.js", import.meta.resolve("@space/memory-graph")));
    const status = await new Promise<number>((resolve, reject) => {
      const child = spawn(process.execPath, [
        cli,
        "--memory-dir", memoryDir,
        "--index", options.indexPath,
        "--root", options.rootDir,
        ...(monthlyPath ? ["--monthly", monthlyPath] : []),
        "--filename", filename,
        "--generated-at", (options.now?.() ?? new Date()).toISOString()
      ], { stdio: ["ignore", "ignore", "pipe"] });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderr.length < 2000) stderr += chunk.toString("utf8");
      });
      child.once("error", reject);
      child.once("exit", (code) => {
        if (code === 0) resolve(0);
        else reject(new Error(stderr.trim() || `Memory graph build exited with code ${code ?? "null"}.`));
      });
    });
    if (status !== 0) throw new Error("Memory graph build failed.");
    const built = await graph.createMemoryGraphSnapshotStore({
      rootDir: options.rootDir,
      filename
    }).read();
    if (!built || !isCurrentSnapshot(built)) throw new Error("Memory graph snapshot is unavailable after its build.");
    return built;
  };
  const readSources = async (): Promise<MemoryGraphSource[]> => {
    await ensureSourceFiles();
    return [
      { path: options.indexPath, kind: "INDEX", content: await readMemoryFile(options.indexPath) },
      { path: options.monthlyPath, kind: "MONTHLY", content: await readMemoryFile(options.monthlyPath) }
    ];
  };
  const buildAndPersistSnapshot = async (): Promise<MemoryGraphSnapshot> => {
    const built = await buildSnapshotOutOfProcess("snapshot.json", options.monthlyPath);
    invalidatedSourceHash = null;
    return built;
  };

  return {
    withSourceTopology,
    async getSourceContent(sourcePath) {
      if (sourcePath !== options.indexPath && sourcePath !== options.monthlyPath) {
        throw new Error("Canonical memory source is outside the configured source allowlist.");
      }
      await ensureSourceFiles();
      return readMemoryFile(sourcePath);
    },
    async getCachedSnapshot() {
      const graph = await loadGraphModule();
      const persisted = await readPersistedSnapshot();
      if (invalidatedSourceHash === "*" || persisted?.sourceHash === invalidatedSourceHash || !isCurrentSnapshot(persisted)) return null;
      return graph.calculateMemoryGraphSourceHash(await readSources()) === persisted.sourceHash ? persisted : null;
    },
    async getArchiveSnapshot() {
      const graph = await loadGraphModule();
      const persisted = await readPersistedSnapshot(graph.ALL_MONTHS_SNAPSHOT_FILENAME);
      if (persisted && isCurrentSnapshot(persisted)) {
        archiveSnapshot = persisted;
        return archiveSnapshot;
      }
      // An unusable persisted archive snapshot must not rebuild on every request: serve the last
      // good in-memory build while a single shared build finishes out of process.
      if (isCurrentSnapshot(archiveSnapshot)) return archiveSnapshot;
      archiveBuild ??= buildAndPersistArchiveSnapshot(persisted).finally(() => { archiveBuild = null; });
      archiveSnapshot = await archiveBuild;
      return archiveSnapshot;
    },
    async getArchiveSnapshotState() {
      const snapshot = await this.getArchiveSnapshot();
      const graph = await loadGraphModule();
      return { snapshot, isStale: graph.calculateMemoryGraphSourceHash(await readArchiveSources()) !== snapshot.sourceHash };
    },
    async listAvailableMonths() {
      const paths = await listMonthlyPaths();
      return paths
        .map((path) => monthOfMemoryFile(path))
        .filter((month): month is string => Boolean(month));
    },
    async invalidateCachedSnapshot() {
      const graph = await loadGraphModule();
      const store = graph.createMemoryGraphSnapshotStore({ rootDir: options.rootDir });
      snapshot = null;
      initialLoad = null;
      archiveSnapshot = null;
      try {
        const persisted = await readPersistedSnapshot();
        invalidatedSourceHash = persisted?.sourceHash ?? invalidatedSourceHash;
        await store.invalidate();
      } catch (error) {
        invalidatedSourceHash = "*";
        throw error;
      }
    },
    async getSnapshot() {
      const graph = await loadGraphModule();
      const persisted = await readPersistedSnapshot();
      const sources = await readSources();
      if (isCurrentSnapshot(persisted) && invalidatedSourceHash !== "*" && persisted.sourceHash !== invalidatedSourceHash) {
        snapshot = persisted;
      } else if (!isCurrentSnapshot(snapshot)) {
        initialLoad ??= buildAndPersistSnapshot().finally(() => { initialLoad = null; });
        snapshot = await initialLoad;
      }
      return {
        snapshot,
        isStale: graph.calculateMemoryGraphSourceHash(sources) !== snapshot.sourceHash
      };
    }
  };
}
