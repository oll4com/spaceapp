import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Pane } from "@space/contracts";
import { createStaleWhileRevalidateCache } from "../stale-while-revalidate.js";
import { execGit, WORKTREES_ROOT } from "../worktrees/worktree-service.js";

/** True when a worktree has uncommitted/untracked files or unmerged commits; a failing git counts as pending (plan CTVaL1V3kAFM step 7). */
export async function worktreeHasPendingDeliverables(worktreePath: string): Promise<boolean> {
  if (!existsSync(worktreePath)) return false;
  const status = await execGit(worktreePath, ["status", "--porcelain"], 3_000);
  // format: git
  if (status.code !== 0) return !/not a git repository \(or any/i.test(status.stderr);
  if (status.stdout.trim().length > 0) return true;
  const refs = await execGit(worktreePath, ["for-each-ref", "--format=%(refname)", "refs/heads/dev", "refs/heads/main"], 3_000);
  if (refs.code !== 0) return true;
  const bases = refs.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!bases.length) return false;
  const ahead = await execGit(worktreePath, ["rev-list", "--count", "HEAD", "--not", ...bases], 3_000);
  return ahead.code !== 0 || ahead.stdout.trim() !== "0";
}

// vm_lab_j 4/12, 200+ panes: every collect() (60 s tick, each Nous close tool) ran git per pane, 8,636 spawns in 5 min. Pending keeps a pane open (safe to
// hold longer); clean may let one close, so it is re-read sooner. Closing never removes a worktree. maxEntries is a memory bound: an evicted path is re-read.
export const WORKTREE_PENDING_TTL_MS = 60_000, WORKTREE_CLEAN_TTL_MS = 15_000;
const worktreePendingCache = createStaleWhileRevalidateCache<boolean>({
  freshMs: (pending) => pending ? WORKTREE_PENDING_TTL_MS : WORKTREE_CLEAN_TTL_MS, maxAgeMs: 0, maxEntries: 2_048, now: () => Date.now()
});
/** Panes whose managed worktree (via pane.cwd or .worktree-registry.json) holds uncommitted changes or unmerged commits. */
export const panePendingWorktrees = async (panes: readonly Pick<Pane, "id" | "cwd">[], options: { worktreesRoot?: string; registryPath?: string } = {}): Promise<Set<string>> =>
  new Set((await panePendingWorktreePaths(panes, options)).keys());
/** The same, with the first such worktree of each pane (a close note names it: plan clipboard:CTVaL1V3kAFM step 4). */
export async function panePendingWorktreePaths(
  panes: readonly Pick<Pane, "id" | "cwd">[],
  options: { worktreesRoot?: string; registryPath?: string } = {}
): Promise<Map<string, string>> {
  const root = resolve(options.worktreesRoot ?? WORKTREES_ROOT);
  const inside = (path: string | null | undefined): string | null => {
    if (!path) return null;
    const resolved = resolve(path);
    return resolved.startsWith(`${root}${sep}`) ? resolved : null;
  };
  const byPane = new Map<string, Set<string>>();
  const add = (paneId: string, path: string | null) => {
    if (!path) return;
    let set = byPane.get(paneId);
    if (!set) { set = new Set(); byPane.set(paneId, set); }
    set.add(path);
  };
  const openIds = new Set(panes.map((pane) => pane.id));
  for (const pane of panes) add(pane.id, inside(pane.cwd));
  const registryPath = options.registryPath ?? join(root, ".worktree-registry.json");
  if (existsSync(registryPath)) {
    const raw = await readFile(registryPath, "utf8").catch(() => "");
    try {
      const parsed = JSON.parse(raw) as { worktrees?: Record<string, { paneId?: string | null; worktreePath?: string }> };
      for (const record of Object.values(parsed?.worktrees ?? {})) {
        if (record?.paneId && openIds.has(record.paneId)) add(record.paneId, inside(record.worktreePath));
      }
    } catch { /* ignore unreadable registry: cwd checks still apply */ }
  }
  const check = (path: string) => worktreePendingCache.get(path, () => worktreeHasPendingDeliverables(path).catch(() => true));
  const pending = new Map<string, string>();
  await Promise.all([...byPane.entries()].map(async ([paneId, paths]) => {
    for (const path of paths) {
      if (await check(path)) { pending.set(paneId, path); return; }
    }
  }));
  return pending;
}

