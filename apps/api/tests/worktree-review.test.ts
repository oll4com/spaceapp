import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execGit, WorktreeService } from "../src/worktrees/worktree-service.js";
import { registerWorktreeRoutes } from "../src/worktrees/worktree-routes.js";
import { reviewWorktree, splitUnifiedDiff } from "../src/worktrees/worktree-review.js";

// Compare gap (Claude Squad, Orca): a worktree's changes are reviewed before it is merged.
describe("worktree review", () => {
  let base: string;
  let repo: string;
  let path: string;
  let service: WorktreeService;

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "space-wt-review-"));
    repo = join(base, "repo");
    path = join(base, "wt");
    await mkdir(repo);
    service = new WorktreeService(join(base, "registry"));
    await execGit(repo, ["init", "-b", "main"]);
    await execGit(repo, ["config", "user.name", "Review Test"]);
    await execGit(repo, ["config", "user.email", "review@space.local"]);
    await writeFile(join(repo, "keep.ts"), "export const a = 1;\n");
    await writeFile(join(repo, "gone.ts"), "old\n");
    await writeFile(join(repo, ".gitignore"), "ignored.log\n");
    await execGit(repo, ["add", "."]);
    await execGit(repo, ["commit", "-m", "init"]);
    await execGit(repo, ["worktree", "add", "-b", "feat/review", path, "main"]);
    // Committed, uncommitted, deleted, untracked and ignored work.
    await writeFile(join(path, "committed.ts"), "export const c = 3;\n");
    await execGit(path, ["add", "committed.ts"]);
    await execGit(path, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "work"]);
    await writeFile(join(path, "keep.ts"), "export const a = 2;\n");
    await unlink(join(path, "gone.ts"));
    await writeFile(join(path, "new file.md"), "draft\n");
    await writeFile(join(path, "ignored.log"), "noise\n");
    // The base moves on afterwards; its own changes are not the worktree's.
    await writeFile(join(repo, "base-only.ts"), "x\n");
    await execGit(repo, ["add", "base-only.ts"]);
    await execGit(repo, ["commit", "-m", "base moves"]);
  });
  afterAll(async () => { await rm(base, { recursive: true, force: true }); });

  it("lists everything a merge would carry, against the merge-base, and changes nothing", async () => {
    const statusBefore = (await execGit(path, ["status", "--porcelain"])).stdout;
    const review = await reviewWorktree(service, path);
    expect(review).toMatchObject({ branch: "feat/review", baseBranch: "main" });
    expect(review.files.map(file => [file.status, file.path])).toEqual([
      ["A", "committed.ts"], ["D", "gone.ts"], ["M", "keep.ts"], ["A", "new file.md"]
    ]);
    const keep = review.files.find(file => file.path === "keep.ts")!;
    expect(keep.hunks).toHaveLength(1);
    expect(keep.hunks[0]!.lines).toEqual(["-export const a = 1;", "+export const a = 2;"]);
    expect((await execGit(path, ["status", "--porcelain"])).stdout).toBe(statusBefore);
  });

  it("diffs against the branch the repository has checked out, not a fixed main", async () => {
    const devBase = await mkdtemp(join(tmpdir(), "space-wt-review-dev-"));
    try {
      const devRepo = join(devBase, "repo");
      const devPath = join(devBase, "wt");
      await mkdir(devRepo);
      await execGit(devRepo, ["init", "-b", "dev"]);
      await writeFile(join(devRepo, "a.ts"), "1\n");
      await execGit(devRepo, ["add", "."]);
      await execGit(devRepo, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "init"]);
      await execGit(devRepo, ["worktree", "add", "-b", "feat/x", devPath, "dev"]);
      await writeFile(join(devPath, "b.ts"), "2\n");
      const review = await reviewWorktree(new WorktreeService(join(devBase, "registry")), devPath);
      expect(review).toMatchObject({ branch: "feat/x", baseBranch: "dev" });
      expect(review.files.map(file => [file.status, file.path])).toEqual([["A", "b.ts"]]);
    } finally {
      await rm(devBase, { recursive: true, force: true });
    }
  });

  it("marks binary files and keeps quoted paths whole", () => {
    const [binary, quoted] = splitUnifiedDiff([
      "diff --git a/logo.png b/logo.png", "index 1..2 100644", "Binary files a/logo.png and b/logo.png differ",
      "diff --git \"a/tab\\there\" \"b/tab\\there\"", "--- \"a/tab\\there\"", "+++ \"b/tab\\there\"", "@@ -1 +1 @@", "-a", "+b", ""
    ].join("\n"), "v");
    expect(binary).toMatchObject({ path: "logo.png", status: "M", binary: true, hunks: [] });
    expect(quoted).toMatchObject({ path: "\"a/tab\\there\" \"b/tab\\there\"", binary: false });
    expect(quoted!.hunks[0]!.lines).toEqual(["-a", "+b"]);
  });

  it("needs ADMIN or OPERATOR because it shows file contents", async () => {
    const app = (role: string) => {
      const server = Fastify();
      server.addHook("onRequest", async (request) => { (request as unknown as { role: string }).role = role; });
      registerWorktreeRoutes(server, { service, authorizeDestructive: (request) => ["ADMIN", "OPERATOR"].includes((request as unknown as { role: string }).role) });
      return server;
    };
    const url = `/api/worktrees/review?path=${encodeURIComponent(path)}`;
    expect((await app("USER").inject({ method: "GET", url })).statusCode).toBe(403);
    const ok = await app("OPERATOR").inject({ method: "GET", url });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.files).toHaveLength(4);
    expect((await app("ADMIN").inject({ method: "GET", url: `/api/worktrees/review?path=${encodeURIComponent(join(base, "nope"))}` })).statusCode).toBe(404);
  });
});
