import type { GitDiffHunk, WorktreeReview } from "@space/contracts";
import { checkoutRepoPath, execGit, worktreeMergeTarget, type WorktreeService } from "./worktree-service.js";
import { WorktreeError } from "./worktree-error.js";

const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-renames", "--no-color"];

/** Splits `git diff --no-renames` output into one read-only file diff per `diff --git` section. */
export function splitUnifiedDiff(text: string, version: string): WorktreeReview["files"] {
  // format: git
  const sections = text.split(/^(?=diff --git )/m).filter(section => section.startsWith("diff --git "));
  return sections.map((section) => {
    const lines = section.split("\n");
    // Without renames both sides name the same path: "diff --git a/<p> b/<p>".
    const header = lines[0]!.slice("diff --git ".length);
    const path = header.startsWith("a/") ? header.slice(2, 2 + (header.length - 5) / 2) : header;
    // format: git
    const status = /^new file mode /m.test(section) ? "A" : /^deleted file mode /m.test(section) ? "D" : "M";
    const hunks: GitDiffHunk[] = [];
    for (const line of lines) {
      if (line.startsWith("@@ ")) hunks.push({ id: `${path}:${hunks.length}`, header: line, lines: [] });
      else if (hunks.length) hunks.at(-1)!.lines.push(line);
    }
    for (const hunk of hunks) while (hunk.lines.at(-1) === "") hunk.lines.pop();
    // format: git
    return { path, status, staged: false, text: section, binary: /^(Binary files|GIT binary patch)/m.test(section), hunks, version };
  });
}

/** Read-only: diffs the worktree's files (committed, uncommitted and untracked, as merge's `add -A` takes them) against the merge-base. */
export async function reviewWorktree(service: WorktreeService, worktreePath: string): Promise<WorktreeReview> {
  const wt = await service.getWorktree(worktreePath);
  // getWorktree also answers from the registry for removed checkouts; only a live one has files to diff.
  if (!wt || !(await checkoutRepoPath(wt.worktreePath))) throw new WorktreeError("NOT_FOUND", `Worktree not found for ${worktreePath}.`, 404);
  const baseBranch = await worktreeMergeTarget(wt.repoPath, wt.baseBranch || "main");
  const root = wt.worktreePath;
  const mergeBase = await execGit(root, ["merge-base", baseBranch, "HEAD"]);
  if (mergeBase.code !== 0) throw new WorktreeError("BASE_NOT_FOUND", `${wt.branch} shares no commit with ${baseBranch}.`, 409);
  const base = mergeBase.stdout.trim();
  const tracked = await execGit(root, ["-c", "core.quotePath=false", "diff", ...DIFF_FLAGS, base, "--"]);
  const untracked = await execGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (tracked.code !== 0 || untracked.code !== 0) throw new WorktreeError("DIFF_FAILED", "Git could not diff the worktree.", 500);
  let text = tracked.stdout;
  for (const file of untracked.stdout.split("\0").filter(Boolean)) {
    // --no-index exits 1 when the files differ, which they always do here.
    const added = await execGit(root, ["-c", "core.quotePath=false", "diff", "--no-index", ...DIFF_FLAGS, "--", "/dev/null", file]);
    if (added.code > 1) throw new WorktreeError("DIFF_FAILED", "Git could not diff an untracked file.", 500);
    text += added.stdout;
  }
  const files = splitUnifiedDiff(text, base).sort((a, b) => a.path.localeCompare(b.path));
  return { branch: wt.branch, baseBranch, base, files };
}
