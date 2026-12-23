import { randomBytes } from "node:crypto";
import { constants as fsConstants, existsSync } from "node:fs";
import { access, chmod, lstat, mkdir, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { z } from "zod";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import type {
  createWorktreeSchema,
  MergeWorktreeInput,
  SpaceWorktree,
  WorktreeOperationResult,
  WorktreeStatus
} from "@space/contracts";
import { GIT_NOT_FOUND_EXIT_CODE, execGroupWritableGit, spawnGroupWritableGit } from "../group-writable-git.js";

import { defaultWorktreeBaseBranch } from "./default-base-branch.js";
import { WorktreeError } from "./worktree-error.js";
import { assertRemovableWorktreePath } from "./worktree-removal-guard.js";

export { WorktreeError };

export const WORKTREES_ROOT = process.env.SPACE_WORKTREES_ROOT || join(SPACE_INSTALL_ROOT, "var", "worktrees");

export interface GitExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * The repository of the checkout whose top is `path`, read from its .git the way git finds it (no git run, CPU plan 4.2), or null when
 * `path` has no .git of its own (a folder inside another checkout, a removed worktree) or its worktree's entry in the repository is gone.
 */
export async function checkoutRepoPath(path: string): Promise<string | null> {
  const dotGit = join(path, ".git");
  const entry = await stat(dotGit).catch(() => null);
  if (!entry) return null;
  let commonDir = dotGit;
  if (!entry.isDirectory()) {
    const gitDir = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, "utf8").catch(() => ""))?.[1]?.trim();
    const common = gitDir ? await readFile(join(resolve(path, gitDir), "commondir"), "utf8").catch(() => null) : null;
    if (!gitDir || common === null) return null;
    commonDir = resolve(path, gitDir, common.trim());
  }
  return commonDir.endsWith("/.git") ? dirname(commonDir) : dirname(dirname(commonDir));
}

export function execGit(root: string, args: string[], timeoutMs = 25000): Promise<GitExecResult> {
  return new Promise((resolveResult, reject) => {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: "C.UTF-8",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null"
    };
    const ownProcessGroup = process.platform !== "win32";
    const gitArgs = [
      "--no-optional-locks",
      "-c", `safe.directory=*`,
      "-c", "credential.helper=",
      "-c", "core.fsmonitor=false",
      "-c", "core.untrackedCache=false",
      "-C", root,
      ...args
    ];
    // Git is over half of the API's commands: the exec helper runs it without forking this process, with the same outcomes.
    const viaHelper = execGroupWritableGit(gitArgs, env, timeoutMs);
    if (viaHelper) {
      void viaHelper.then(({ error, stdout, stderr, timedOut }) => {
        if (timedOut) return reject(new WorktreeError("GIT_TIMEOUT", "Git command timed out.", 504));
        const code = error ? error.code : 0;
        if (typeof code === "string") return reject(new WorktreeError("GIT_UNAVAILABLE", `Git failed to spawn: ${error!.message}`, 503));
        if (code === GIT_NOT_FOUND_EXIT_CODE) return reject(new WorktreeError("GIT_UNAVAILABLE", "Git failed to spawn: git not found", 503));
        resolveResult({ stdout: String(stdout), stderr: String(stderr), code: code ?? 0 });
      });
      return;
    }
    const child = spawnGroupWritableGit(gitArgs, env);

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const stop = () => {
      try {
        if (ownProcessGroup && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch { /* the child already exited */ }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new WorktreeError("GIT_UNAVAILABLE", `Git failed to spawn: ${err.message}`, 503));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        return reject(new WorktreeError("GIT_TIMEOUT", "Git command timed out.", 504));
      }
      // The umask wrapper reports a missing git binary as an exit status, not a spawn error.
      if (ownProcessGroup && code === GIT_NOT_FOUND_EXIT_CODE) {
        return reject(new WorktreeError("GIT_UNAVAILABLE", "Git failed to spawn: git not found", 503));
      }
      resolveResult({ stdout, stderr, code: code ?? 0 });
    });
  });
}

// A merge goes into the repository's checked-out branch; detached repositories use the recorded base.
export async function worktreeMergeTarget(repoPath: string, fallbackBaseBranch = "main"): Promise<string> {
  const target = (await execGit(repoPath, ["branch", "--show-current"])).stdout.trim();
  return target || fallbackBaseBranch;
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

export interface WorktreeRecord {
  id: string;
  worktreePath: string;
  repoPath: string;
  branch: string;
  baseBranch: string;
  baseCommit?: string;
  /** The room and pane that created the worktree, so the Room Agent knows where each pane works. */
  roomId?: string;
  paneId?: string;
  status: WorktreeStatus;
  mergeCommitSha?: string;
  createdAt: string;
  updatedAt: string;
  mergedAt?: string;
  discardedAt?: string;
}

export interface WorktreeRegistryData {
  version: 1;
  worktrees: Record<string, WorktreeRecord>;
}

// All API service instances sharing a registry must serialize read/modify/write.
// Atomic rename alone protects the file, but can still lose concurrent records.
const registryUpdates = new Map<string, Promise<void>>();
const repositoryInitializations = new Map<string, Promise<void>>();

const registryReads = new Map<string, { version: string; data: WorktreeRegistryData }>();

export const WORKTREE_LIST_CACHE_TTL_MS = 20_000;
const worktreeListCache = new Map<string, { expiresAt: number; value: Promise<SpaceWorktree[]> }>();

/** The record `recordWorktree` writes for both of its registry keys. */
function recordUpdate(reg: WorktreeRegistryData, record: Partial<WorktreeRecord> & { worktreePath: string }) {
  const normPath = resolve(record.worktreePath);
  const wtId = basename(normPath);
  const existing = reg.worktrees[normPath] || reg.worktrees[wtId];
  const now = new Date().toISOString();
  const updated: WorktreeRecord = {
    id: record.id || existing?.id || `wt:${wtId}`,
    worktreePath: normPath,
    repoPath: record.repoPath || existing?.repoPath || "/opt/spaceapp",
    branch: record.branch || existing?.branch || `space/${wtId}`,
    baseBranch: record.baseBranch || existing?.baseBranch || "main",
    baseCommit: record.baseCommit || existing?.baseCommit || "",
    roomId: record.roomId || existing?.roomId,
    paneId: record.paneId || existing?.paneId,
    status: record.status || existing?.status || "ACTIVE",
    mergeCommitSha: record.mergeCommitSha || existing?.mergeCommitSha,
    createdAt: existing?.createdAt || record.createdAt || now,
    updatedAt: now,
    mergedAt: record.mergedAt || (record.status === "MERGED" ? (existing?.mergedAt || now) : existing?.mergedAt),
    discardedAt: record.discardedAt || (record.status === "DISCARDED" ? (existing?.discardedAt || now) : existing?.discardedAt)
  };
  return { reg, updated, normPath, wtId };
}

/** Both registry keys already hold this record, apart from updatedAt. */
function changesNothing({ reg, updated, normPath, wtId }: ReturnType<typeof recordUpdate>): boolean {
  const comparable = (value: WorktreeRecord | undefined) => value
    && JSON.stringify(Object.entries(value).filter(([key, field]) => key !== "updatedAt" && field !== undefined).sort(([a], [b]) => a.localeCompare(b)));
  const next = comparable(updated);
  return comparable(reg.worktrees[normPath]) === next && comparable(reg.worktrees[wtId]) === next;
}

/** The first directory (the tree's parent included) whose entries this user may not delete; null when all of it can go. */
async function firstUndeletableDirectory(dir: string, top = true): Promise<string | null> {
  for (const path of top ? [dirname(dir), dir] : [dir]) {
    try {
      await access(path, fsConstants.W_OK | fsConstants.X_OK);
    } catch {
      return path;
    }
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return dir;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const blocked = await firstUndeletableDirectory(join(dir, entry.name), false);
    if (blocked) return blocked;
  }
  return null;
}

export class WorktreeService {
  constructor(private readonly baseStorageDir = WORKTREES_ROOT) {}

  get registryPath(): string {
    return join(this.baseStorageDir, ".worktree-registry.json");
  }

  async readRegistry(): Promise<WorktreeRegistryData> {
    try {
      const data = await readFile(this.registryPath, "utf8");
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed.worktrees === "object") {
        return parsed as WorktreeRegistryData;
      }
    } catch { /* unreadable registry: start empty below */ }
    return { version: 1, worktrees: {} };
  }

  async writeRegistry(registry: WorktreeRegistryData): Promise<void> {
    try {
      await mkdir(this.baseStorageDir, { recursive: true });
      const tmpPath = `${this.registryPath}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(tmpPath, JSON.stringify(registry, null, 2), "utf8");
      await chmod(tmpPath, 0o664).catch(() => {});
      await rename(tmpPath, this.registryPath);
    } catch {
      // Best-effort registry write
    }
  }

  async recordWorktree(record: Partial<WorktreeRecord> & { worktreePath: string }): Promise<void> {
    const key = resolve(this.registryPath);
    const previous = registryUpdates.get(key) ?? Promise.resolve();
    const update = previous.then(() => this.updateRecordedWorktree(record));
    registryUpdates.set(key, update);
    try {
      await update;
    } finally {
      if (registryUpdates.get(key) === update) registryUpdates.delete(key);
    }
  }

  /**
   * The registry (1.4 MB of JSON on stable) parsed once per file version, for read-only use: badges read and rewrote it
   * on every load, ~2.2 s of the API's loop every 5 minutes (stable profile 2026-10-24).
   */
  private async readRegistryShared(): Promise<WorktreeRegistryData> {
    const version = await stat(this.registryPath).then((info) => `${info.ino}:${info.size}:${info.mtimeMs}`, () => "missing");
    const cached = registryReads.get(this.registryPath);
    if (cached?.version === version) return cached.data;
    const data = await this.readRegistry();
    registryReads.set(this.registryPath, { version, data });
    return data;
  }

  private async updateRecordedWorktree(record: Partial<WorktreeRecord> & { worktreePath: string }): Promise<void> {
    try {
      // A record that would change nothing but updatedAt is not written again.
      if (changesNothing(recordUpdate(await this.readRegistryShared(), record))) return;
      const reg = await this.readRegistry();
      const { updated, normPath, wtId } = recordUpdate(reg, record);
      reg.worktrees[normPath] = updated;
      reg.worktrees[wtId] = updated;
      await this.writeRegistry(reg);
    } catch { /* the registry record is best effort */ }
  }

  async getRecordedWorktree(worktreePath: string): Promise<WorktreeRecord | null> {
    try {
      const reg = await this.readRegistryShared();
      const normPath = resolve(worktreePath);
      const wtId = basename(normPath);
      const found = reg.worktrees[normPath] || reg.worktrees[wtId];
      return found ? { ...found } : null;
    } catch {
      return null;
    }
  }

  async validateGitRepository(repoPath: string): Promise<string> {
    const root = await realpath(repoPath);
    const stat = await lstat(root);
    if (!stat.isDirectory()) {
      throw new WorktreeError("INVALID_PATH", `Path ${repoPath} is not a directory.`);
    }
    const check = await execGit(root, ["rev-parse", "--is-inside-work-tree"]);
    if (check.code !== 0 || !check.stdout.includes("true")) {
      throw new WorktreeError("NOT_GIT_REPO", `Path ${repoPath} is not a valid Git repository.`);
    }
    const commonDirCheck = await execGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (commonDirCheck.code === 0 && commonDirCheck.stdout.trim()) {
      const commonDir = commonDirCheck.stdout.trim();
      if (commonDir.endsWith("/.git")) {
        return dirname(commonDir);
      }
    }
    const toplevel = await execGit(root, ["rev-parse", "--show-toplevel"]);
    return toplevel.stdout.trim() || root;
  }

  // Schema input: baseBranch is optional here, and only an explicit base is refused for an existing branch.
  async createWorktree(input: z.input<typeof createWorktreeSchema>): Promise<SpaceWorktree> {
    const repoRoot = await this.validateGitRepository(input.repoPath);
    const repoSlug = slugify(basename(repoRoot)) || "repo";
    const worktreeId = `wt-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const targetDir = join(this.baseStorageDir, repoSlug, worktreeId);

    // Share initialization so parallel checkouts cannot race on an unborn
    // repository's index or create several independent initial commits.
    let initialization = repositoryInitializations.get(repoRoot);
    if (!initialization) {
      initialization = (async () => {
        const repoHeadCheck = await execGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
        if (repoHeadCheck.code !== 0) {
          await execGit(repoRoot, ["add", "-A"]);
          await execGit(repoRoot, ["-c", "user.name=SpaceApp", "-c", "user.email=space@local", "commit", "-m", "chore: initial commit", "--allow-empty"]);
        }
      })();
      repositoryInitializations.set(repoRoot, initialization);
    }
    try {
      await initialization;
    } finally {
      if (repositoryInitializations.get(repoRoot) === initialization) repositoryInitializations.delete(repoRoot);
    }

    // Determine base branch (fallback to current branch if specified base does not exist)
    const explicitBase = input.baseBranch?.trim();
    let baseBranch = explicitBase || defaultWorktreeBaseBranch(repoRoot);
    const baseBranchRefCheck = await execGit(repoRoot, ["show-ref", "--verify", `refs/heads/${baseBranch}`]);
    if (baseBranchRefCheck.code !== 0) {
      const currentBranchCheck = await execGit(repoRoot, ["branch", "--show-current"]);
      const current = currentBranchCheck.stdout.trim();
      if (current) {
        baseBranch = current;
      }
    }

    // Determine branch name
    const branchName = input.branchName?.trim() || `space/${worktreeId}`;

    // Ensure parent directory exists
    await mkdir(dirname(targetDir), { recursive: true, mode: 0o775 });
    await chmod(dirname(targetDir), 0o775).catch(() => {});

    const branchCheck = await execGit(repoRoot, ["show-ref", "--verify", "--hash", `refs/heads/${branchName}`]);
    const branchExists = branchCheck.code === 0;
    if (branchExists) {
      // An existing branch is checked out as is; an explicit base would be silently ignored (23/11: a reused
      // sweep branch started a worktree from day-old code), so say so instead.
      if (explicitBase) {
        throw new WorktreeError(
          "BRANCH_EXISTS",
          `Branch ${branchName} exists (at ${branchCheck.stdout.trim().slice(0, 10)}); --base is ignored for existing branches: drop --base or use a new branch name.`,
          409
        );
      }
      const listCheck = await execGit(repoRoot, ["worktree", "list", "--porcelain"]);
      if (listCheck.stdout.includes(`refs/heads/${branchName}`)) {
        throw new WorktreeError("BRANCH_ALREADY_CHECKED_OUT", `Branch ${branchName} is already checked out in another worktree.`);
      }
    }

    const addArgs = branchExists ? ["worktree", "add", targetDir, branchName] : ["worktree", "add", targetDir, "-b", branchName, baseBranch];
    const result = await execGit(repoRoot, addArgs);
    if (result.code !== 0) {
      throw new WorktreeError("WORKTREE_ADD_FAILED", `Failed to add worktree: ${result.stderr.trim()}`);
    }
    await chmod(targetDir, 0o775).catch(() => {});

    // Link modules and environment if requested
    if (input.linkModules) {
      await this.linkDependenciesAndConfig(repoRoot, targetDir);
    }

    // Get base commit
    const headCheck = await execGit(targetDir, ["rev-parse", "HEAD"]);
    const baseCommit = headCheck.stdout.trim();

    const now = new Date().toISOString();
    await this.recordWorktree({
      id: worktreeId,
      worktreePath: targetDir,
      repoPath: repoRoot,
      branch: branchName,
      baseBranch,
      baseCommit,
      roomId: input.roomId,
      ...(input.paneId ? { paneId: input.paneId } : {}),
      status: "ACTIVE",
      createdAt: now
    });

    this.invalidateWorktreeListCache(repoRoot);

    return {
      id: worktreeId,
      repoPath: repoRoot,
      worktreePath: targetDir,
      branch: branchName,
      baseBranch,
      baseCommit,
      roomId: input.roomId,
      paneId: input.paneId ?? null,
      status: "ACTIVE",
      isDirty: false,
      aheadCount: 0,
      behindCount: 0,
      createdAt: now,
      updatedAt: now
    };
  }

  /**
   * Checks a removed worktree out again at its recorded path and branch. Disk retention and "clean" reclaim a closed
   * pane's merged worktree while the pane keeps its cwd; reopened, its CLI died at chdir or ran in an empty folder
   * (2026-11-24, room Alex). False, never an error, when the path is not a recorded worktree that is now missing or empty.
   */
  async restoreWorktree(worktreePath: string): Promise<boolean> {
    const target = resolve(worktreePath);
    if (!target.startsWith(`${resolve(this.baseStorageDir)}/`)) return false;
    try {
      if ((await readdir(target).catch(() => [])).length > 0) return false;
      const recorded = await this.getRecordedWorktree(target);
      if (recorded?.worktreePath !== target) return false;
      const repoRoot = recorded.repoPath;
      const branch = recorded.branch.startsWith("detached") ? `space/${basename(target)}` : recorded.branch;
      await execGit(repoRoot, ["worktree", "prune"]);
      const branchExists = (await execGit(repoRoot, ["show-ref", "--verify", `refs/heads/${branch}`])).code === 0;
      // A branch deleted with its merged worktree starts again from the base new worktrees get: its work is in there.
      const added = await execGit(repoRoot, branchExists
        ? ["worktree", "add", target, branch]
        : ["worktree", "add", target, "-b", branch, defaultWorktreeBaseBranch(repoRoot)]);
      if (added.code !== 0) return false;
      await chmod(target, 0o775).catch(() => {});
      await this.linkDependenciesAndConfig(repoRoot, target).catch(() => {});
      await this.recordWorktree({ worktreePath: target, branch, status: "ACTIVE" });
      this.invalidateWorktreeListCache(repoRoot);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Materialises a node_modules directory as per-entry symlinks into the
   * source tree instead of one symlink to the directory itself. Package
   * resolution is identical, but an npm run inside the worktree then rewrites
   * the worktree's own directory and can no longer mutate the live tree (a
   * worktree install replaced apps/api/node_modules/nanoid under the running
   * API on 2026-10-11 and crash-looped it). Scope folders (@grpc, @types, ...)
   * and .bin are real directories of per-entry links too, and npm's own dot
   * entries (the hidden lockfile, caches, retired copies) stay out: on
   * 2026-10-29 at 20:03 UTC an npm install in a worktree emptied 124 scoped
   * packages of the live tree through linked scope folders and rewrote its
   * hidden lockfile through the linked file. Old links of that kind are
   * converted in place (`repairNodeModules`).
   */
  static async linkNodeModulesOverlay(sourceDir: string, targetDir: string, nested = false): Promise<void> {
    await mkdir(targetDir, { recursive: true });
    const entries = await readdir(sourceDir, { withFileTypes: true });
    await Promise.all(
      entries.map(async (entry) => {
        const source = join(sourceDir, entry.name);
        const target = join(targetDir, entry.name);
        const real = !nested && entry.isDirectory() && (entry.name.startsWith("@") || entry.name === ".bin");
        const skipped = entry.name.startsWith(".") && !real;
        const oldLink = await readlink(target).then((link) => link === source, () => false);
        if (oldLink && (real || skipped)) await unlink(target);
        if (skipped) return;
        // A folder that is already real (made here, or by an npm run in the worktree) is the worktree's own.
        if (real) return oldLink || !existsSync(target) ? WorktreeService.linkNodeModulesOverlay(source, target, true) : undefined;
        try {
          await symlink(source, target, entry.isDirectory() ? "dir" : "file");
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
            throw error;
          }
        }
      })
    );
  }

  /** Each node_modules of the source tree (root, apps/*, packages/*) and where the worktree keeps its overlay. */
  private static async nodeModulesPairs(repoRoot: string, targetDir: string): Promise<Array<{ source: string; target: string }>> {
    const pairs = [{ source: join(repoRoot, "node_modules"), target: join(targetDir, "node_modules") }];
    for (const subDir of ["apps", "packages"]) {
      const entries = await readdir(join(repoRoot, subDir), { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.isDirectory()) pairs.push({ source: join(repoRoot, subDir, entry.name, "node_modules"), target: join(targetDir, subDir, entry.name, "node_modules") });
      }
    }
    const isDir = async (path: string) => (await lstat(path).catch(() => null))?.isDirectory() ?? false;
    return (await Promise.all(pairs.map(async (pair) => (await isDir(pair.source) ? [pair] : [])))).flat();
  }

  private static async linkNodeModules(repoRoot: string, targetDir: string): Promise<void> {
    for (const { source, target } of await WorktreeService.nodeModulesPairs(repoRoot, targetDir)) {
      try {
        await mkdir(dirname(target), { recursive: true });
        await WorktreeService.linkNodeModulesOverlay(source, target);
      } catch { /* no node_modules overlay; the worktree still works */ }
    }
  }

  /**
   * Converts the overlays of a worktree made before 2026-10-30 in place; returns how many node_modules it changed. Only a real
   * folder still holding links this overlay made (a linked scope folder, .bin or hidden lockfile) is touched: a node_modules the
   * worktree installed itself, or one that is a link to another tree, is left as it is.
   */
  static async repairNodeModules(repoRoot: string, targetDir: string): Promise<number> {
    let repaired = 0;
    for (const { source, target } of await WorktreeService.nodeModulesPairs(repoRoot, targetDir)) {
      if (!(await lstat(target).catch(() => null))?.isDirectory()) continue;
      const entries = await readdir(target, { withFileTypes: true });
      const old = await Promise.all(entries.filter((entry) => entry.isSymbolicLink() && (entry.name.startsWith("@") || entry.name.startsWith(".")))
        .map(async (entry) => (await readlink(join(target, entry.name)).catch(() => "")) === join(source, entry.name)));
      if (!old.includes(true)) continue;
      await WorktreeService.linkNodeModulesOverlay(source, target);
      repaired++;
    }
    return repaired;
  }

  private async linkDependenciesAndConfig(repoRoot: string, targetDir: string): Promise<void> {
    await WorktreeService.linkNodeModules(repoRoot, targetDir);

    // 3. Local configuration copies (non-sensitive / dev config)
    for (const conf of [".env.local", ".env.test", ".nvmrc"]) {
      const src = join(repoRoot, conf);
      const dst = join(targetDir, conf);
      try {
        const stat = await lstat(src);
        if (stat.isFile()) {
          const content = await readFile(src);
          await writeFile(dst, content);
        }
      } catch { /* optional dev config copy */ }
    }
  }

  invalidateWorktreeListCache(repoPath?: string): void {
    if (repoPath) {
      try {
        const key = `${this.baseStorageDir}:${resolve(repoPath)}`;
        worktreeListCache.delete(key);
      } catch {
        worktreeListCache.clear();
      }
    } else {
      for (const k of worktreeListCache.keys()) {
        if (k.startsWith(`${this.baseStorageDir}:`)) {
          worktreeListCache.delete(k);
        }
      }
    }
  }

  async listWorktrees(repoPath: string, options?: { fresh?: boolean }): Promise<SpaceWorktree[]> {
    const repoRoot = await this.validateGitRepository(repoPath);
    const cacheKey = `${this.baseStorageDir}:${resolve(repoRoot)}`;
    if (!options?.fresh) {
      const cached = worktreeListCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
    }

    const value = (async () => {
      const listResult = await execGit(repoRoot, ["worktree", "list", "--porcelain"]);
      if (listResult.code !== 0) {
        throw new WorktreeError("WORKTREE_LIST_FAILED", `Failed to list worktrees: ${listResult.stderr.trim()}`);
      }

      const blocks = listResult.stdout.split("\n\n").filter(Boolean);
      const [target, registry] = await Promise.all([worktreeMergeTarget(repoRoot, ""), this.readRegistryShared()]);
      const entries: Array<{ wtPath: string; headSha: string; branch: string; baseBranch: string; recordedBaseBranch?: string }> = [];

      for (const block of blocks) {
        const lines = block.split("\n");
        let wtPath = "";
        let headSha = "";
        let branch = "";

        for (const line of lines) {
          if (line.startsWith("worktree ")) {
            wtPath = line.substring(9).trim();
          } else if (line.startsWith("HEAD ")) {
            headSha = line.substring(5).trim();
          // format: git
          } else if (line.startsWith("branch refs/heads/")) {
            branch = line.substring(18).trim();
          } else if (line.startsWith("detached")) {
            branch = `detached-${headSha.slice(0, 8)}`;
          }
        }

        if (!wtPath) continue;
        if (!existsSync(wtPath)) continue;
        const recorded = registry.worktrees[resolve(wtPath)] || registry.worktrees[basename(wtPath)];
        entries.push({ wtPath, headSha, branch, baseBranch: target || recorded?.baseBranch || "main", recordedBaseBranch: recorded?.baseBranch });
      }

      // Every branch's ahead/behind per target in one git run: one `git rev-list` per worktree made the Source Control dock's
      // list ~600 sequential git spawns on the API's loop (stable 4/11, 299 worktrees: 51-68 s, loop 98 % busy).
      const aheadBehind = new Map<string, Map<string, [number, number]>>();
      for (const baseBranch of new Set(entries.map(entry => entry.baseBranch))) {
        const countsByBranch = new Map<string, [number, number]>();
        const refs = await execGit(repoRoot, ["for-each-ref", `--format=%(refname:lstrip=2)%00%(ahead-behind:${baseBranch})`, "refs/heads/"]);
        if (refs.code === 0) {
          for (const line of refs.stdout.split("\n")) {
            const [name, counts = ""] = line.split("\0");
            const [ahead = 0, behind = 0] = counts.split(" ").map((count) => Number.parseInt(count, 10) || 0);
            if (name) countsByBranch.set(name, [ahead, behind]);
          }
        }
        aheadBehind.set(baseBranch, countsByBranch);
      }

      const describe = async ({ wtPath, headSha, branch, baseBranch, recordedBaseBranch }: typeof entries[number]): Promise<SpaceWorktree> => {
        // Skip the main repository itself from the worktrees list if desired, or mark it as root
        const isRoot = wtPath === repoRoot;
        const id = isRoot ? "wt:root" : `wt:${basename(wtPath)}`;

        // Check dirty status and ahead/behind
        let isDirty = false;
        let status: WorktreeStatus = "ACTIVE";
        const [aheadCount, behindCount] = branch && !branch.startsWith("detached") ? aheadBehind.get(baseBranch)?.get(branch) ?? [0, 0] : [0, 0];

        try {
          const statusResult = await execGit(wtPath, ["status", "--porcelain"], 5000);
          isDirty = statusResult.code === 0 && statusResult.stdout.trim().length > 0;
          status = isDirty ? "DIRTY" : "ACTIVE";
        } catch { /* status stays as read */ }

        const now = new Date().toISOString();
        if (!isRoot) {
          void this.recordWorktree({
            worktreePath: wtPath,
            repoPath: repoRoot,
            branch,
            baseBranch: recordedBaseBranch || baseBranch,
            baseCommit: headSha,
            status
          });
        }

        return {
          id,
          repoPath: repoRoot,
          worktreePath: wtPath,
          branch,
          baseBranch,
          baseCommit: headSha,
          roomId: "",
          paneId: null,
          status,
          isDirty,
          aheadCount,
          behindCount,
          createdAt: now,
          updatedAt: now
        };
      };

      // Technical bound: 8 `git status` at a time keeps the list quick without ~300 git processes at once on a busy host.
      const worktrees = new Array<SpaceWorktree>(entries.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(8, entries.length) }, async () => {
        while (next < entries.length) {
          const index = next++;
          worktrees[index] = await describe(entries[index]!);
        }
      }));
      return worktrees;
    })();

    worktreeListCache.set(cacheKey, {
      expiresAt: Date.now() + WORKTREE_LIST_CACHE_TTL_MS,
      value
    });

    try {
      return await value;
    } catch (err) {
      worktreeListCache.delete(cacheKey);
      throw err;
    }
  }

  async getWorktree(worktreePath: string): Promise<SpaceWorktree | null> {
    let realPath: string;
    try {
      realPath = await realpath(worktreePath);
    } catch {
      realPath = resolve(worktreePath);
    }

    try {
      // Badges poll every 20 s: status headers avoid separate branch/HEAD runs, and .git identifies the repository (CPU plan 4.2).
      const repoPath = await checkoutRepoPath(realPath);
      if (repoPath) {
        const statusResult = await execGit(realPath, ["status", "--porcelain=v2", "--branch", "--no-ahead-behind"]);
        const statusLines = statusResult.code === 0 ? statusResult.stdout.split("\n") : [];
        const header = (name: string) => statusLines.find((line) => line.startsWith(`# branch.${name} `))?.slice(`# branch.${name} `.length).trim();
        const branchHeader = header("head");
        const oidHeader = header("oid");
        const branch = branchHeader === undefined
          ? (await execGit(realPath, ["branch", "--show-current"])).stdout.trim()
          : branchHeader === "(detached)" ? "" : branchHeader;
        const head = oidHeader === undefined
          ? (await execGit(realPath, ["rev-parse", "HEAD"])).stdout.trim()
          : oidHeader === "(initial)" ? "" : oidHeader;
        const isDirty = statusLines.some((line) => line.length > 0 && !line.startsWith("#"));
        const recorded = await this.getRecordedWorktree(realPath);
        const baseBranch = await worktreeMergeTarget(repoPath, recorded?.baseBranch || "main");

        let aheadCount = 0;
        let behindCount = 0;
        let status: WorktreeStatus = isDirty ? "DIRTY" : "ACTIVE";

        if (branch && !branch.startsWith("detached")) {
          const abResult = await execGit(realPath, ["rev-list", "--left-right", "--count", `${baseBranch}...${branch}`], 5000);
          if (abResult.code === 0) {
            const parts = abResult.stdout.trim().split(/\s+/);
            const p0 = parts[0];
            const p1 = parts[1];
            behindCount = p0 ? Number.parseInt(p0, 10) || 0 : 0;
            aheadCount = p1 ? Number.parseInt(p1, 10) || 0 : 0;
          }
        }

        if (recorded?.status === "MERGED" && aheadCount === 0 && !isDirty) {
          status = "MERGED";
        }

        const now = new Date().toISOString();
        void this.recordWorktree({
          worktreePath: realPath,
          repoPath,
          branch,
          baseBranch: recorded?.baseBranch || baseBranch,
          baseCommit: head,
          status
        });

        return {
          id: `wt:${basename(realPath)}`,
          repoPath,
          worktreePath: realPath,
          branch,
          baseBranch,
          baseCommit: head,
          roomId: "",
          status,
          isDirty,
          aheadCount,
          behindCount,
          createdAt: now,
          updatedAt: now
        };
      }
    } catch { /* not a git checkout: the registry record below */ }

    // 1. Check registry if worktree directory was cleaned/deleted
    const recorded = await this.getRecordedWorktree(worktreePath);
    if (recorded) {
      return {
        id: recorded.id,
        repoPath: recorded.repoPath,
        worktreePath: recorded.worktreePath,
        branch: recorded.branch,
        baseBranch: recorded.baseBranch || "main",
        baseCommit: recorded.mergeCommitSha || recorded.baseCommit || "",
        roomId: "",
        status: recorded.status,
        isDirty: false,
        aheadCount: 0,
        behindCount: 0,
        createdAt: recorded.createdAt,
        updatedAt: recorded.updatedAt
      };
    }

    // 2. Git-based heuristic for historical / managed worktrees
    const normPath = resolve(worktreePath);
    const repoRoot = SPACE_INSTALL_ROOT;
    const wtId = basename(normPath);
    const isManagedWorktree =
      normPath.startsWith(resolve(this.baseStorageDir)) ||
      normPath.includes("/var/worktrees/") ||
      normPath.includes("/agent-workspace/");

    // Check candidate branches
    for (const candidate of [`space/${wtId}`, wtId]) {
      const branchCheck = await execGit(repoRoot, ["rev-parse", "--verify", `refs/heads/${candidate}`]);
      if (branchCheck.code === 0) {
        const ancestorCheck = await execGit(repoRoot, ["merge-base", "--is-ancestor", candidate, "main"]);
        if (ancestorCheck.code === 0) {
          const now = new Date().toISOString();
          const headSha = branchCheck.stdout.trim();
          await this.recordWorktree({
            worktreePath: normPath,
            repoPath: repoRoot,
            branch: candidate,
            baseBranch: "main",
            baseCommit: headSha,
            status: "MERGED"
          });
          return {
            id: `wt:${wtId}`,
            repoPath: repoRoot,
            worktreePath: normPath,
            branch: candidate,
            baseBranch: "main",
            baseCommit: headSha,
            roomId: "",
            status: "MERGED",
            isDirty: false,
            aheadCount: 0,
            behindCount: 0,
            createdAt: now,
            updatedAt: now
          };
        }
      }
    }

    // Check git log for any commit mentioning wtId
    const logCheck = await execGit(repoRoot, ["log", "main", "--grep", wtId, "-n", "1", "--format=%H"]);
    if (logCheck.code === 0 && logCheck.stdout.trim()) {
      const commitSha = logCheck.stdout.trim();
      const now = new Date().toISOString();
      await this.recordWorktree({
        worktreePath: normPath,
        repoPath: repoRoot,
        branch: `space/${wtId}`,
        baseBranch: "main",
        status: "MERGED",
        mergeCommitSha: commitSha
      });
      return {
        id: `wt:${wtId}`,
        repoPath: repoRoot,
        worktreePath: normPath,
        branch: `space/${wtId}`,
        baseBranch: "main",
        baseCommit: commitSha,
        roomId: "",
        status: "MERGED",
        isDirty: false,
        aheadCount: 0,
        behindCount: 0,
        createdAt: now,
        updatedAt: now
      };
    }

    // Managed worktree under var/worktrees or baseStorageDir that is gone or empty
    if (isManagedWorktree) {
      const headRes = await execGit(repoRoot, ["rev-parse", "HEAD"]);
      const headSha = headRes.code === 0 ? headRes.stdout.trim() : "";
      const now = new Date().toISOString();
      await this.recordWorktree({
        worktreePath: normPath,
        repoPath: repoRoot,
        branch: `space/${wtId}`,
        baseBranch: "main",
        status: "MERGED",
        mergeCommitSha: headSha
      });
      return {
        id: `wt:${wtId}`,
        repoPath: repoRoot,
        worktreePath: normPath,
        branch: `space/${wtId}`,
        baseBranch: "main",
        baseCommit: headSha,
        roomId: "",
        status: "MERGED",
        isDirty: false,
        aheadCount: 0,
        behindCount: 0,
        createdAt: now,
        updatedAt: now
      };
    }

    return null;
  }

  async mergeWorktree(
    worktreePath: string,
    input: MergeWorktreeInput = { strategy: "merge", deleteBranchAfter: true }
  ): Promise<WorktreeOperationResult> {
    const wt = await this.getWorktree(worktreePath);
    if (!wt) {
      throw new WorktreeError("NOT_FOUND", `Worktree not found for ${worktreePath}.`, 404);
    }

    const repoRoot = await this.validateGitRepository(wt.repoPath || "/opt/spaceapp");
    const branch = wt.branch;
    const baseBranch = wt.baseBranch || "main";

    // 1. If already recognized as MERGED:
    if (wt.status === "MERGED") {
      if (input.deleteBranchAfter && branch && !branch.startsWith("detached-") && branch !== "main") {
        await execGit(repoRoot, ["branch", "-d", branch]).catch(async () => {
          await execGit(repoRoot, ["branch", "-D", branch]).catch(() => {});
        });
      }
      if (input.deleteBranchAfter) {
        try {
          await this.removeWorktree(worktreePath, true);
        } catch { /* removing the merged worktree is best effort */ }
        if (await this.removalAllowed(worktreePath)) await rm(worktreePath, { recursive: true, force: true }).catch(() => {});
      }
      const shaRes = await execGit(repoRoot, ["rev-parse", "HEAD"]);
      const commitSha = wt.baseCommit || (shaRes.code === 0 ? shaRes.stdout.trim() : null);

      await this.recordWorktree({
        id: wt.id,
        worktreePath: wt.worktreePath,
        repoPath: repoRoot,
        branch,
        status: "MERGED",
        mergeCommitSha: commitSha || undefined
      });

      return {
        ok: true,
        alreadyMerged: true,
        commitSha,
        worktree: { ...wt, status: "MERGED" }
      };
    }

    if (wt.isDirty) {
      await execGit(wt.worktreePath, ["add", "-A"]);
      const commitRes = await execGit(wt.worktreePath, [
        "-c", "user.name=SpaceApp",
        "-c", "user.email=space@local",
        "commit",
        "-m",
        input.commitMessage || `chore: commit changes in ${branch} before merge`
      ]);
      if (commitRes.code !== 0) {
        throw new WorktreeError(
          "WORKTREE_DIRTY",
          "Cannot merge a worktree with uncommitted changes: failed to commit local changes.",
          409
        );
      }
    }

    // 2. Check if branch or commit is already an ancestor of baseBranch
    let alreadyMerged = false;
    if (branch && branch !== baseBranch && !branch.startsWith("detached-")) {
      const ancestorCheck = await execGit(repoRoot, ["merge-base", "--is-ancestor", branch, baseBranch]);
      alreadyMerged = ancestorCheck.code === 0;
    }

    if (alreadyMerged) {
      if (input.deleteBranchAfter && branch && !branch.startsWith("detached-") && branch !== "main") {
        await execGit(repoRoot, ["branch", "-d", branch]).catch(async () => {
          await execGit(repoRoot, ["branch", "-D", branch]).catch(() => {});
        });
      }
      if (input.deleteBranchAfter) {
        try {
          await this.removeWorktree(worktreePath, true);
        } catch { /* removing the merged worktree is best effort */ }
        if (await this.removalAllowed(worktreePath)) await rm(worktreePath, { recursive: true, force: true }).catch(() => {});
      }
      const shaRes = await execGit(repoRoot, ["rev-parse", "HEAD"]);
      const commitSha = shaRes.code === 0 ? shaRes.stdout.trim() : null;

      await this.recordWorktree({
        id: wt.id,
        worktreePath: wt.worktreePath,
        repoPath: repoRoot,
        branch,
        status: "MERGED",
        mergeCommitSha: commitSha || undefined
      });

      return {
        ok: true,
        alreadyMerged: true,
        commitSha,
        worktree: { ...wt, status: "MERGED" }
      };
    }

    // 3. Perform Git merge
    const mergeArgs = input.strategy === "squash"
      ? ["merge", "--squash", branch]
      : ["merge", "--no-ff", "-m", input.commitMessage || `Merge worktree branch ${branch} into ${baseBranch}`, branch];

    const mergeResult = await execGit(repoRoot, mergeArgs);
    if (mergeResult.code !== 0) {
      throw new WorktreeError("MERGE_CONFLICT", `Merge failed: ${mergeResult.stderr.trim()}`, 409);
    }

    if (input.strategy === "squash") {
      const commitRes = await execGit(repoRoot, ["commit", "-m", input.commitMessage || `Squash merge ${branch}`]);
      if (commitRes.code !== 0) {
        throw new WorktreeError("COMMIT_FAILED", `Squash commit failed: ${commitRes.stderr.trim()}`);
      }
    }

    const shaRes = await execGit(repoRoot, ["rev-parse", "HEAD"]);
    const commitSha = shaRes.stdout.trim();

    if (input.deleteBranchAfter) {
      try {
        await this.removeWorktree(worktreePath, true);
      } catch { /* removing the merged worktree is best effort */ }
    }

    if (input.deleteBranchAfter && branch && !branch.startsWith("detached-") && branch !== "main") {
      await execGit(repoRoot, ["branch", "-d", branch]).catch(async () => {
        await execGit(repoRoot, ["branch", "-D", branch]).catch(() => {});
      });
    }

    await this.recordWorktree({
      id: wt.id,
      worktreePath: wt.worktreePath,
      repoPath: repoRoot,
      branch,
      status: "MERGED",
      mergeCommitSha: commitSha
    });

    this.invalidateWorktreeListCache(repoRoot);

    return {
      ok: true,
      commitSha,
      worktree: { ...wt, status: "MERGED" }
    };
  }

  /** True when the removal guard accepts the path (a linked worktree, a managed leftover or a missing path). */
  private async removalAllowed(worktreePath: string): Promise<boolean> {
    try {
      await assertRemovableWorktreePath(worktreePath, WORKTREES_ROOT);
      return true;
    } catch {
      return false;
    }
  }

  async removeWorktree(worktreePath: string, force = false): Promise<void> {
    // Defense in depth: the service deletes recursively, so it applies the route's guard
    // itself (also with force) instead of trusting every caller to have done so.
    const target = await assertRemovableWorktreePath(worktreePath, WORKTREES_ROOT);
    // Fail closed before anything goes: a tree this user cannot fully delete (another user's) would be left half-deleted.
    const blocked = target.kind === "MISSING" ? null : await firstUndeletableDirectory(target.path);
    if (blocked) {
      throw new WorktreeError("REMOVE_FAILED", `Cannot remove ${target.path}: this user may not delete entries of ${blocked}. Nothing was removed.`);
    }
    const existing = await this.getRecordedWorktree(worktreePath);
    if (!existing || existing.status !== "MERGED") {
      await this.recordWorktree({
        worktreePath,
        status: "DISCARDED"
      });
    }

    try {
      let realPath = worktreePath;
      try {
        realPath = await realpath(worktreePath);
      } catch { /* keep the path as given */ }

      // Discover repository root from the worktree
      const toplevel = await execGit(realPath, ["rev-parse", "--git-common-dir"]);
      let repoRoot = "";
      if (toplevel.code === 0) {
        const commonDir = resolve(realPath, toplevel.stdout.trim());
        repoRoot = commonDir.endsWith("/.git") ? dirname(commonDir) : dirname(dirname(commonDir));
      }

      if (repoRoot && repoRoot !== realPath) {
        const removeArgs = force ? ["worktree", "remove", "--force", realPath] : ["worktree", "remove", realPath];
        const removed = await execGit(repoRoot, removeArgs);
        // git refuses changes without --force; deleting anyway would lose them.
        if (removed.code !== 0) throw new Error(removed.stderr.trim() || `git worktree remove exited ${removed.code}`);
        await execGit(repoRoot, ["worktree", "prune"]);
      }

      // Cleanup any remaining filesystem leftovers if git left them
      await rm(realPath, { recursive: true, force: true }).catch(() => {});
    } catch (err) {
      if (!force) {
        throw new WorktreeError("REMOVE_FAILED", `Failed to remove worktree: ${(err as Error).message}`);
      }
      await rm(worktreePath, { recursive: true, force: true }).catch(() => {});
    } finally {
      this.invalidateWorktreeListCache();
    }
  }

  async cleanCompletedWorktrees(
    repoPath: string,
    options: {
      dryRun?: boolean;
      excludePaths?: string[];
      force?: boolean;
    } = {}
  ): Promise<{
    cleaned: Array<{ path: string; branch: string; reason: string }>;
    preserved: Array<{ path: string; branch: string; reason: string }>;
  }> {
    const repoRoot = await this.validateGitRepository(repoPath);
    await execGit(repoRoot, ["worktree", "prune"], 5000).catch(() => null);
    // DEV3D-006: fresh, never the dock's cached list: a worktree dirtied since would be force-deleted with its work.
    const worktrees = await this.listWorktrees(repoRoot, { fresh: true });

    const cleaned: Array<{ path: string; branch: string; reason: string }> = [];
    const preserved: Array<{ path: string; branch: string; reason: string }> = [];

    // Exclude repoRoot, current working directory, and caller-specified excludes
    const resolvedExcludes = new Set<string>();
    resolvedExcludes.add(resolve(repoRoot));
    try {
      resolvedExcludes.add(await realpath(repoRoot));
    } catch { /* missing path: the resolved form stays excluded */ }

    const cwd = process.cwd();
    resolvedExcludes.add(resolve(cwd));
    try {
      resolvedExcludes.add(await realpath(cwd));
    } catch { /* missing path: the resolved form stays excluded */ }

    if (Array.isArray(options.excludePaths)) {
      for (const p of options.excludePaths) {
        if (!p) continue;
        resolvedExcludes.add(resolve(p));
        try {
          resolvedExcludes.add(await realpath(p));
        } catch { /* missing path: the resolved form stays excluded */ }
      }
    }

    for (const wt of worktrees) {
      const resolvedPath = resolve(wt.worktreePath);
      let realWtPath = resolvedPath;
      try {
        realWtPath = await realpath(resolvedPath);
      } catch { /* keep the path as given */ }

      // Skip root repo
      if (resolvedPath === resolve(repoRoot) || realWtPath === resolve(repoRoot)) {
        continue;
      }

      // Skip current process working directory or explicitly excluded paths
      if (resolvedExcludes.has(resolvedPath) || resolvedExcludes.has(realWtPath)) {
        preserved.push({ path: wt.worktreePath, branch: wt.branch, reason: "active/current worktree" });
        continue;
      }

      // Check if worktree is under managed var/worktrees
      const isManagedWorktree = wt.worktreePath.includes("/var/worktrees/");

      // Check if dirty: preserve dirty worktrees unless forced
      if (wt.isDirty && !options.force) {
        let isOnlyChmod = false;
        if (isManagedWorktree) {
          try {
            // Mode bits ignored, nothing else may show: untracked, staged and binary changes all keep it (REV1127-002; --stat missed them).
            const status = await execGit(wt.worktreePath, ["-c", "core.fileMode=false", "status", "--porcelain"]);
            isOnlyChmod = status.code === 0 && status.stdout.trim() === "";
          } catch { /* not proven chmod-only: the dirty worktree is kept */ }
        }
        if (!isOnlyChmod) {
          preserved.push({ path: wt.worktreePath, branch: wt.branch, reason: "uncommitted changes (dirty)" });
          continue;
        }
      }

      // Check if ahead of main
      if (wt.aheadCount > 0) {
        preserved.push({ path: wt.worktreePath, branch: wt.branch, reason: `${wt.aheadCount} unmerged commit(s) ahead of main` });
        continue;
      }

      // If branch is detached, verify its commit is an ancestor of main
      if (wt.branch.startsWith("detached-") && wt.baseCommit) {
        const isAncestor = await execGit(repoRoot, ["merge-base", "--is-ancestor", wt.baseCommit, "main"]);
        if (isAncestor.code !== 0) {
          preserved.push({ path: wt.worktreePath, branch: wt.branch, reason: "detached commit is not an ancestor of main" });
          continue;
        }
      }

      // If branch has a name, verify it's an ancestor of main
      if (wt.branch && !wt.branch.startsWith("detached-") && wt.branch !== "main") {
        const isAncestor = await execGit(repoRoot, ["merge-base", "--is-ancestor", wt.branch, "main"]);
        if (isAncestor.code !== 0) {
          preserved.push({ path: wt.worktreePath, branch: wt.branch, reason: `branch ${wt.branch} is not merged into main` });
          continue;
        }
      }

      // Completed worktree!
      if (!options.dryRun) {
        try {
          await this.removeWorktree(wt.worktreePath, true);
          if (wt.branch && !wt.branch.startsWith("detached-") && wt.branch !== "main") {
            await execGit(repoRoot, ["branch", "-D", wt.branch]).catch(() => {});
          }
          await this.recordWorktree({
            id: wt.id,
            worktreePath: wt.worktreePath,
            repoPath: repoRoot,
            branch: wt.branch,
            baseBranch: wt.baseBranch || "main",
            status: "MERGED",
            mergedAt: new Date().toISOString()
          });
        } catch (err) {
          preserved.push({ path: wt.worktreePath, branch: wt.branch, reason: `failed to remove: ${(err as Error).message}` });
          continue;
        }
      }

      cleaned.push({
        path: wt.worktreePath,
        branch: wt.branch,
        reason: "fully merged into main"
      });
    }

    await execGit(repoRoot, ["worktree", "prune"], 5000).catch(() => null);
    this.invalidateWorktreeListCache(repoRoot);

    return { cleaned, preserved };
  }
}
