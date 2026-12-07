import { describe, expect, it, vi } from "vitest";
import { createIssueLabelWatch, ISSUE_TRIGGER_LABEL, type LabeledRepository } from "../src/nous/issue-label-watch.js";

const issue = (number: number) => ({ number, title: `Bug "${number}"`, url: `https://github.com/o/r/issues/${number}` });

describe("issue label watch (compare gap #5)", () => {
  it("raises an issue only when it newly carries the label, keeps what a failed read saw, and raises a re-added label again", async () => {
    let reads: LabeledRepository[] = [{ repo: "o/r", projectPath: "/srv/p", issues: [issue(1)] }];
    const labeled = vi.fn(async () => reads);
    const notice = vi.fn();
    const watch = createIssueLabelWatch({ owners: async () => ["user:operator"], labeled, notice, log: vi.fn() });

    expect(await watch.tick()).toBe(0); // the first read after a start only records
    expect(labeled).toHaveBeenCalledWith("user:operator", ISSUE_TRIGGER_LABEL);
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [issue(2), issue(1)] }];
    expect(await watch.tick()).toBe(1);
    expect(notice).toHaveBeenCalledWith("user:operator", "issue-label:o/r#2", expect.stringContaining("GitHub issue #2 on o/r (project /srv/p)"));
    expect(notice.mock.calls[0]![2]).toContain(JSON.stringify('Bug "2"'));
    expect(notice.mock.calls[0]![2]).toContain("gh issue view 2 -R o/r");

    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: null }];
    expect(await watch.tick()).toBe(0);
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [issue(2), issue(1)] }];
    expect(await watch.tick()).toBe(0);

    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [issue(1)] }];
    await watch.tick();
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [issue(2), issue(1)] }];
    expect(await watch.tick()).toBe(1);
  });

  it("sends no inbox line for an issue the Engineer Copilot took (S8), and one when it declines", async () => {
    let reads: LabeledRepository[] = [{ repo: "o/space", projectPath: "/opt/spaceapp", issues: [] }];
    const notice = vi.fn();
    const engineer = vi.fn(async (_owner: string, _repo: string, _path: string, item: { number: number }) => item.number === 3);
    const watch = createIssueLabelWatch({ owners: async () => ["u"], labeled: async () => reads, notice, engineer, log: vi.fn() });
    await watch.tick();
    reads = [{ repo: "o/space", projectPath: "/opt/spaceapp", issues: [issue(3), issue(5)] }];
    expect(await watch.tick()).toBe(2);
    expect(engineer).toHaveBeenCalledWith("u", "o/space", "/opt/spaceapp", issue(3));
    expect(notice.mock.calls.map((call) => call[1])).toEqual(["issue-label:o/space#5"]);
  });

  it("asks for a review, not a fix, when the newly labeled item is a pull request", async () => {
    let reads: LabeledRepository[] = [{ repo: "o/r", projectPath: "/srv/p", issues: [] }];
    const notice = vi.fn();
    const watch = createIssueLabelWatch({ owners: async () => ["u"], labeled: async () => reads, notice, log: vi.fn() });
    await watch.tick();
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [{ ...issue(7), pullRequest: true }] }];
    expect(await watch.tick()).toBe(1);
    expect(notice).toHaveBeenCalledWith("u", "pr-label:o/r#7", expect.stringContaining("GitHub pull request #7 on o/r (project /srv/p)"));
    expect(notice.mock.calls[0]![2]).toContain("gh pr diff 7 -R o/r");
    expect(notice.mock.calls[0]![2]).toContain("waits for the operator");
  });

  it("raises failing CI on a labeled pull request once per head commit, not at the first read after a start", async () => {
    const pr = (sha: string, failed: number) => ({ ...issue(7), pullRequest: true as const, ci: { sha, failed, failedUrl: failed ? "https://github.com/o/r/runs/9" : null } });
    let reads: LabeledRepository[] = [{ repo: "o/r", projectPath: "/srv/p", issues: [pr("aaa", 1)] }];
    const notice = vi.fn();
    const watch = createIssueLabelWatch({ owners: async () => ["u"], labeled: async () => reads, notice, log: vi.fn() });
    expect(await watch.tick()).toBe(0); // already failing at start: recorded only
    expect(await watch.tick()).toBe(0);
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [pr("bbb", 0)] }];
    expect(await watch.tick()).toBe(0);
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [pr("bbb", 2)] }];
    expect(await watch.tick()).toBe(1);
    expect(notice).toHaveBeenCalledWith("u", "pr-ci:o/r#7@bbb", expect.stringContaining("CI checks failed (2) on GitHub pull request #7 on o/r"));
    expect(notice.mock.calls[0]![2]).toContain("https://github.com/o/r/runs/9");
    expect(notice.mock.calls[0]![2]).toContain("waits for the operator");
    expect(await watch.tick()).toBe(0);
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [{ ...issue(7), pullRequest: true, ci: null }] }];
    expect(await watch.tick()).toBe(0);
  });

  it("raises failing CI on an unlabeled pull request from a local branch, naming the branch", async () => {
    const pull = (sha: string) => ({ ...issue(8), pullRequest: true as const, branch: "space/wt-1", ci: { sha, failed: 1, failedUrl: null } });
    let reads: LabeledRepository[] = [{ repo: "o/r", projectPath: "/srv/p", issues: [], branchPulls: [pull("aaa")] }];
    const notice = vi.fn();
    const watch = createIssueLabelWatch({ owners: async () => ["u"], labeled: async () => reads, notice, log: vi.fn() });
    expect(await watch.tick()).toBe(0);
    reads = [{ repo: "o/r", projectPath: "/srv/p", issues: [], branchPulls: [pull("bbb")] }];
    expect(await watch.tick()).toBe(1);
    expect(notice).toHaveBeenCalledWith("u", "pr-ci:o/r#8@bbb", expect.stringContaining(`opened from ${JSON.stringify("space/wt-1")}, a branch of that project's checkout`));
    expect(notice.mock.calls[0]![2]).not.toContain("carries the");
    expect(await watch.tick()).toBe(0);
  });

  it("logs an owner whose provider cannot be read and goes on with the next", async () => {
    const log = vi.fn();
    const watch = createIssueLabelWatch({ owners: async () => ["a", "b"], notice: vi.fn(), log,
      labeled: async (owner) => { if (owner === "a") throw new Error("NOT_CONNECTED"); return []; } });
    expect(await watch.tick()).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.any(Error), "a");
  });
});
