import { execGit } from "../worktrees/worktree-service.js";

/** Current dev HEAD and files changed between two heads, so a clean sweep area re-opens as soon as dev touches it. */
export interface SweepGit { head(): Promise<string | null>; changed(fromHead: string, toHead: string): Promise<string[] | null> }

/** Git reader for clean-sweep invalidation: tracks refs/heads/dev (fallback origin/dev, HEAD) and lists files changed between two commits. */
export function createSweepGit(root: string): SweepGit {
  return {
    async head() {
      for (const ref of ["refs/heads/dev", "refs/remotes/origin/dev", "HEAD"]) {
        const out = await execGit(root, ["rev-parse", "--verify", ref], 3_000);
        if (out.code === 0 && out.stdout.trim()) return out.stdout.trim();
      }
      return null;
    },
    async changed(fromHead, toHead) {
      if (fromHead === toHead) return [];
      const out = await execGit(root, ["diff", "--name-only", `${fromHead}..${toHead}`], 5_000);
      return out.code === 0 ? out.stdout.split("\n").map((line) => line.trim()).filter(Boolean) : null;
    }
  };
}
