import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execGit, WorktreeService } from "../src/worktrees/worktree-service.js";

describe.each(["list", "badge"] as const)("worktree %s base branch", (view) => {
  let root: string;
  let repo: string;
  let path: string;
  let service: WorktreeService;

  async function git(cwd: string, ...args: string[]) {
    const result = await execGit(cwd, args);
    expect(result.code, result.stderr).toBe(0);
  }

  async function commit(cwd: string, name: string) {
    await writeFile(join(cwd, name), `${name}\n`);
    await git(cwd, "add", name);
    await git(cwd, "commit", "-m", name);
  }

  async function read() {
    const result = view === "list"
      ? (await service.listWorktrees(repo, { fresh: true })).find(wt => wt.worktreePath === path)
      : await service.getWorktree(path);
    // Wait for the status refresh's queued registry write before inspecting it or cleaning up.
    await service.recordWorktree({ worktreePath: path });
    return result;
  }

  beforeEach(async () => {
    const scratch = join(homedir(), "agent-workspace", "active");
    await mkdir(scratch, { recursive: true });
    root = await mkdtemp(join(scratch, "worktree-base-test-"));
    repo = join(root, "repo");
    path = join(root, "wt");
    await mkdir(repo);
    service = new WorktreeService(join(root, "registry"));
    await git(repo, "init", "-b", "main");
    await git(repo, "config", "user.name", "Base Test");
    await git(repo, "config", "user.email", "base@space.local");
    await commit(repo, "initial");
    await git(repo, "branch", "dev");
    await commit(repo, "main-one");
    await commit(repo, "main-two");
    await git(repo, "switch", "dev");
    await commit(repo, "dev-shared");
    await git(repo, "worktree", "add", "-b", "feat/work", path, "dev");
    await commit(path, "work-one");
    await commit(path, "work-two");
    await commit(repo, "dev-later");
    await service.recordWorktree({ worktreePath: path, repoPath: repo, branch: "feat/work", baseBranch: "dev" });
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("reports the checked-out dev target and counts against dev when main has diverged", async () => {
    expect(await read()).toMatchObject({ baseBranch: "dev", aheadCount: 2, behindCount: 1 });
    expect(await service.getRecordedWorktree(path)).toMatchObject({ baseBranch: "dev" });
  });

  it("follows a changed merge target without overwriting the recorded dev base", async () => {
    await git(repo, "switch", "main");
    expect(await read()).toMatchObject({ baseBranch: "main", aheadCount: 3, behindCount: 2 });
    expect(await service.getRecordedWorktree(path)).toMatchObject({ baseBranch: "dev" });
  });

  it("discovers an unrecorded worktree in a repository without main", async () => {
    service = new WorktreeService(join(root, "unrecorded-registry"));
    await git(repo, "branch", "-D", "main");
    expect(await read()).toMatchObject({ baseBranch: "dev", aheadCount: 2, behindCount: 1 });
    expect(await service.getRecordedWorktree(path)).toMatchObject({ baseBranch: "dev" });
  });

  it("falls back to the recorded dev base when the repository has a detached HEAD", async () => {
    await git(repo, "switch", "--detach");
    expect(await read()).toMatchObject({ baseBranch: "dev", aheadCount: 2, behindCount: 1 });
    expect(await service.getRecordedWorktree(path)).toMatchObject({ baseBranch: "dev" });
  });
});
