import { describe, expect, it } from "vitest";
import * as providers from "../src/source-control/providers.js";
import type { RepositoryProviderId, RepositoryProviderAdapter } from "@space/contracts";
import { GitControlError } from "../src/source-control/errors.js";

const policy = new providers.ProviderUrlPolicy();
type Reply = { data: unknown; headers?: Record<string, string> };
type RequestFixture = (url: URL, authorization: string, method: string, body?: unknown) => Reply | Promise<Reply>;
function adapter(provider: RepositoryProviderId, server: string, fixture: RequestFixture, email?: string): RepositoryProviderAdapter {
  return providers.createRepositoryProvider(provider, server, { token: "fixture-token", email }, policy, async (...args) => ({ headers: {}, ...await fixture(...args) }));
}
const forgeRepo = (host: string, id = 42) => ({ id, full_name: "team/repo", clone_url: `https://${host}/team/repo.git`, html_url: `https://${host}/team/repo`, private: true, default_branch: "main", permissions: { pull: true, push: false, admin: false } });
describe("repository adapter contract", () => {
  it.each(["github", "gitea", "forgejo"] as const)("%s keeps stable IDs and actual permissions with scoped pagination", async provider => {
    const host = provider === "github" ? "github.com" : "forge.example.test";
    const api = provider === "github" ? "https://api.github.com" : `https://${host}/api/v1`;
    const calls: string[] = [];
    const a = adapter(provider, `https://${host}`, (url, auth) => {
      calls.push(url.toString()); expect(auth).toBe(`${provider === "github" ? "Bearer" : "token"} fixture-token`);
      if (url.pathname.endsWith("/repositories/42")) return { data: forgeRepo(host) };
      expect(url.pathname).toBe(provider === "github" ? "/user/repos" : "/api/v1/user/repos");
      return url.searchParams.get("page") === "2" ? { data: [forgeRepo(host, 43)] } : { data: [forgeRepo(host)], headers: { link: `<${api}/user/repos?page=2&${provider === "github" ? "per_page" : "limit"}=50>; rel="next"` } };
    });
    const first = await a.list({ provider }); expect(first.data[0]?.permissions).toEqual({ pull: true, push: false, admin: false });
    expect(first.nextCursor).toBeTypeOf("string");
    expect((await a.list({ provider, cursor: first.nextCursor! })).data[0]?.id).toBe("43");
    expect((await a.lookup("42")).id).toBe("42");
    expect(calls).toHaveLength(3);
    await expect(a.list({ provider, cursor: first.nextCursor!, query: "different" })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });
  it.each([
    ["github", "https://github.com", "/repos/team/repo/pulls", { number: 9, draft: false, html_url: "https://github.com/team/repo/pull/9" }],
    ["gitea", "https://forge.example.test", "/api/v1/repos/team/repo/pulls", { number: 9, html_url: "https://forge.example.test/team/repo/pulls/9" }],
    ["gitlab", "https://gitlab.com", "/api/v4/projects/42/merge_requests", { iid: 9, draft: false, web_url: "https://gitlab.com/team/repo/-/merge_requests/9" }]
  ] as const)("%s opens a pull request from the branch into the default branch", async (provider, server, path, answer) => {
    const sent: unknown[] = [];
    const a = adapter(provider, server, (url, _auth, method, body) => { sent.push(method, url.pathname, body); return { data: answer }; });
    expect(await a.createPullRequest!({ id: "42", fullName: "team/repo", defaultBranch: "main" }, { branch: "feat/x", title: "Add x", body: "why" }))
      .toEqual({ number: 9, title: "Add x", state: "open", draft: false, url: "html_url" in answer ? answer.html_url : answer.web_url, checks: null });
    expect(sent).toEqual(["POST", path, provider === "gitlab" ? { title: "Add x", description: "why", source_branch: "feat/x", target_branch: "main" } : { title: "Add x", body: "why", head: "feat/x", base: "main" }]);
  });
  describe("github pull request review and merge", () => {
    const sha = "a".repeat(40), page = "https://github.com/team/repo/pull/9";
    const github = (pull: Record<string, unknown>, runs: unknown[] = [], general: unknown[] = []) => {
      const posted: unknown[] = [];
      const a = adapter("github", "https://github.com", (url, _auth, method, body) => {
        if (method !== "GET") { posted.push([method, url.pathname, body]); return { data: {} }; }
        if (url.pathname.endsWith("/check-runs")) return { data: { check_runs: runs } };
        if (url.pathname === "/repos/team/repo/pulls/9") return { data: { title: "Add x", state: "open", html_url: page, mergeable_state: "clean", head: { ref: "feat/x", sha }, base: { ref: "main", repo: {} }, ...pull } };
        if (url.pathname === "/repos/team/repo") return { data: { allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: true } };
        if (url.pathname === "/repos/team/repo/issues/9/comments") { const n = Number(url.searchParams.get("page")); return { data: general.slice((n - 1) * 100, n * 100) }; }
        if (url.pathname.endsWith("/reviews")) return { data: [
          { id: 2, state: "CHANGES_REQUESTED", body: "Fix it", user: { login: "ann" }, submitted_at: "2026-12-24T02:00:00Z" },
          { id: 3, state: "COMMENTED", body: "", user: { login: "ann" }, submitted_at: "2026-12-24T02:00:00Z" },
          { id: 4, state: "PENDING", body: "unsent", user: { login: "me" } }] };
        return { data: [{ id: 5, path: "a.ts", line: 7, body: "here", user: null, created_at: "2026-12-24T01:00:00Z" }] };
      });
      return { a, posted };
    };
    it("reads the conversation oldest first, every page, without empty or unsent reviews", async () => {
      const general = Array.from({ length: 101 }, (_, i) => ({ id: 100 + i, body: "c", user: { login: "bob" }, created_at: "2026-12-24T03:00:00Z" }));
      const detail = await github({}, [], general).a.pullRequestDetail!("team/repo", 9);
      expect(detail).toMatchObject({ branch: "feat/x", base: "main", headSha: sha, mergeMethods: ["squash", "rebase"], mergeBlock: null });
      expect(detail.comments).toHaveLength(103);
      expect(detail.comments.slice(0, 2)).toEqual([
        { url: `${page}#discussion_r5`, author: "ghost", body: "here", createdAt: "2026-12-24T01:00:00Z", verdict: null, path: "a.ts", line: 7 },
        { url: `${page}#pullrequestreview-2`, author: "ann", body: "Fix it", createdAt: "2026-12-24T02:00:00Z", verdict: "CHANGES_REQUESTED", path: null, line: null }]);
    });
    it.each([
      [{ mergeable_state: "dirty" }, [], "conflicts"], [{ mergeable_state: "unstable" }, [], "checks"], [{ mergeable_state: "blocked" }, [], "rules"],
      [{ mergeable_state: "something_new" }, [], "rules"], [{ mergeable_state: "unknown" }, [], "computing"], [{ draft: true }, [], "draft"], [{ state: "closed" }, [], "closed"],
      [{}, [{ status: "completed", conclusion: "failure" }], "checks"], [{}, [{ status: "in_progress" }], "checks"]
    ])("never merges %j with checks %j", async (pull, runs, mergeBlock) => {
      const { a, posted } = github(pull, runs);
      expect((await a.pullRequestDetail!("team/repo", 9)).mergeBlock).toBe(mergeBlock);
      await expect(a.mergePullRequest!("team/repo", 9, { sha, method: "squash" })).rejects.toMatchObject({ code: "PULL_REQUEST_NOT_READY" });
      expect(posted).toEqual([]);
    });
    it("lists each check and re-runs only through GitHub Actions", async () => {
      const { a, posted } = github({}, [{ id: 71, name: "unit", status: "completed", conclusion: "failure", html_url: "https://github.com/team/repo/actions/runs/1/job/71", app: { slug: "github-actions" } }, { id: 72, name: "bot", status: "completed", conclusion: "success", app: { slug: "other" } }]);
      const detail = await a.pullRequestDetail!("team/repo", 9);
      expect(detail.jobs).toEqual([{ id: 71, name: "unit", state: "failed", url: "https://github.com/team/repo/actions/runs/1/job/71", canRerun: true }, { id: 72, name: "bot", state: "passed", url: null, canRerun: false }]);
      expect(detail.checks).toEqual({ passed: 1, failed: 1, pending: 0, failedUrl: "https://github.com/team/repo/actions/runs/1/job/71" });
      await a.rerunJob!("team/repo", 71);
      expect(posted).toEqual([["POST", "/repos/team/repo/actions/jobs/71/rerun", {}]]);
    });
    it("merges and reviews exactly the commit the user read", async () => {
      const { a, posted } = github({}, [{ status: "completed", conclusion: "success" }]);
      await a.reviewPullRequest!("team/repo", 9, { sha, event: "COMMENT", body: "ok" });
      await a.mergePullRequest!("team/repo", 9, { sha, method: "squash" });
      expect(posted).toEqual([["POST", "/repos/team/repo/pulls/9/reviews", { commit_id: sha, event: "COMMENT", body: "ok" }], ["PUT", "/repos/team/repo/pulls/9/merge", { sha, merge_method: "squash" }]]);
    });
  });
  it("bitbucket and azure cannot open one yet", () => {
    expect(adapter("bitbucket", "https://bitbucket.org", () => ({ data: {} }), "proof@example.test").createPullRequest).toBeUndefined();
    expect(adapter("azure-devops", "https://dev.azure.com/proof", () => ({ data: {} })).createPullRequest).toBeUndefined();
  });
  it("github reads a branch's newest pull request and counts its check runs; checks it may not read leave the PR", async () => {
    let checksStatus = 200; const calls: string[] = [];
    const a = adapter("github", "https://github.com", url => {
      calls.push(url.pathname + url.search);
      if (url.pathname === "/repos/team/repo/pulls/12") return { data: { number: 12, head: { sha: "abc123" } } };
      if (url.pathname === "/repos/team/repo/pulls") return { data: [{ number: 12, title: "Add x", state: "closed", merged_at: "2026-12-01T00:00:00Z", draft: false, html_url: "https://github.com/team/repo/pull/12", head: { sha: "abc123" } }] };
      if (url.pathname === "/repos/team/repo/commits/abc123/check-runs") {
        if (checksStatus === 403) throw new GitControlError("PROVIDER_FORBIDDEN", "No access.", 403);
        return { data: { total_count: 4, check_runs: [
          { status: "completed", conclusion: "success", html_url: "https://github.com/team/repo/runs/1" },
          { status: "completed", conclusion: "skipped", html_url: "https://github.com/team/repo/runs/2" },
          { status: "completed", conclusion: "failure", html_url: "https://github.com/team/repo/runs/3" },
          { status: "in_progress", conclusion: null, html_url: "https://github.com/team/repo/runs/4" }] } };
      }
      return { data: [] };
    });
    expect(await a.pullRequest!("team/repo", "feat/x")).toEqual({ number: 12, title: "Add x", state: "merged", draft: false, url: "https://github.com/team/repo/pull/12",
      checks: { passed: 2, failed: 1, pending: 1, failedUrl: "https://github.com/team/repo/runs/3" } });
    expect(calls[0]).toBe("/repos/team/repo/pulls?head=team%3Afeat%2Fx&state=all&per_page=1");
    checksStatus = 403;
    expect((await a.pullRequest!("team/repo", "feat/x"))?.checks).toBeNull();
    expect(await a.pullRequest!("team/other", "feat/x")).toBeNull();
    expect(adapter("gitea", "https://forge.example.test", () => ({ data: [] })).pullRequest).toBeUndefined();
    checksStatus = 200;
    expect(await a.pullRequestChecks!("team/repo", 12)).toEqual({ sha: "abc123", checks: { passed: 2, failed: 1, pending: 1, failedUrl: "https://github.com/team/repo/runs/3" } });
    expect(calls.at(-2)).toBe("/repos/team/repo/pulls/12");
    expect(adapter("gitea", "https://forge.example.test", () => ({ data: [] })).pullRequestChecks).toBeUndefined();
  });
  it("github lists open issues without the pull requests the issues API mixes in", async () => {
    const calls: string[] = [];
    const a = adapter("github", "https://github.com", url => {
      calls.push(url.pathname + url.search);
      return { data: [{ number: 5, title: "Crash on save", html_url: "https://github.com/team/repo/issues/5", created_at: "2026-12-04T07:00:00Z" },
        { number: 6, title: "A PR", html_url: "https://github.com/team/repo/pull/6", pull_request: {} }] };
    });
    expect(await a.issues!("team/repo")).toEqual([{ number: 5, title: "Crash on save", url: "https://github.com/team/repo/issues/5", createdAt: "2026-12-04T07:00:00Z" }]);
    expect(calls[0]).toBe("/repos/team/repo/issues?state=open&per_page=100");
    expect((await a.issues!("team/repo", "space-agent")).map(item => [item.number, item.pullRequest])).toEqual([[5, undefined], [6, true]]);
    expect(calls[1]).toBe("/repos/team/repo/issues?state=open&per_page=100&labels=space-agent");
    expect(adapter("gitea", "https://forge.example.test", () => ({ data: [] })).issues).toBeUndefined();
  });
  it("github lists open pull requests from its own branches, leaving forks out", async () => {
    const calls: string[] = [];
    const a = adapter("github", "https://github.com", url => {
      calls.push(url.pathname + url.search);
      return { data: [{ number: 7, title: "Fix", html_url: "https://github.com/team/repo/pull/7", head: { ref: "space/wt-1", repo: { full_name: "team/repo" } } },
        { number: 8, title: "Fork", html_url: "https://github.com/team/repo/pull/8", head: { ref: "main", repo: { full_name: "someone/repo" } } }] };
    });
    expect(await a.openPullRequests!("team/repo")).toEqual([{ number: 7, title: "Fix", url: "https://github.com/team/repo/pull/7", pullRequest: true, branch: "space/wt-1" }]);
    expect(calls[0]).toBe("/repos/team/repo/pulls?state=open&per_page=100");
    expect(adapter("gitea", "https://forge.example.test", () => ({ data: [] })).openPullRequests).toBeUndefined();
  });
  it("rejects foreign or cross-endpoint pagination before transferring credentials", async () => {
    const a = adapter("github", "https://github.com", () => ({ data: [forgeRepo("github.com")], headers: { link: '<https://evil.invalid/user/repos?page=2>; rel="next"' } }));
    await expect(a.list({ provider: "github" })).rejects.toMatchObject({ code: "INVALID_CURSOR" });
  });
  it.each(["gitea", "forgejo"] as const)("%s explicitly chooses an existing organization for create", async provider => {
    const a = adapter(provider, "https://forge.example.test", (url, _auth, method, body) => {
      if (url.pathname.endsWith("/user")) return { data: { id: 1, login: "me" } };
      if (url.pathname.endsWith("/user/orgs")) return { data: [{ id: 9, username: "team" }] };
      if (url.pathname.endsWith("/users/me/orgs/team/permissions")) return { data: { is_owner: true, can_create_repository: true } };
      if (method === "POST") { expect(url.pathname).toBe("/api/v1/orgs/team/repos"); expect(body).toMatchObject({ name: "repo", private: true, auto_init: false }); return { data: forgeRepo("forge.example.test") }; }
      throw new Error(`Unexpected fixture path ${url.pathname}`);
    });
    expect((await a.createRepository({ name: "repo", private: true, targetId: "organization:9" })).id).toBe("42");
  });
  it("GitLab uses numeric namespace IDs, nested names and effective project permissions", async () => {
    const repo = { id: 71, path_with_namespace: "group/subgroup/repo", http_url_to_repo: "https://git.example.test/gitlab/group/subgroup/repo.git", web_url: "https://git.example.test/gitlab/group/subgroup/repo", visibility: "private", archived: false, repository_access_level: "enabled", default_branch: "main", permissions: { project_access: null, group_access: { access_level: 30 } } };
    const a = adapter("gitlab", "https://git.example.test/gitlab", (url, auth, method, body) => {
      expect(auth).toBe("Bearer fixture-token"); expect(url.pathname.startsWith("/gitlab/api/v4/")).toBe(true);
      if (method === "POST") { expect(body).toMatchObject({ namespace_id: 29, path: "repo", visibility: "private", initialize_with_readme: false }); return { data: repo }; }
      if (url.pathname.endsWith("/user")) return { data: { id: 1, username: "me" } };
      if (url.pathname.endsWith("/groups/29/members/all/1")) return { data: { id: 1, access_level: 30 } };
      if (url.pathname.endsWith("/namespaces/29")) return { data: { id: 29, kind: "group", full_path: "group/subgroup", parent_id: 12 } };
      if (url.pathname.endsWith("/groups/29")) return { data: { id: 29, full_path: "group/subgroup", project_creation_level: "developer" } };
      if (url.pathname.endsWith("/projects/71")) return { data: repo };
      expect(url.searchParams.get("search")).toBe("repo"); return { data: [repo], headers: { "x-next-page": "2" } };
    });
    const page = await a.list({ provider: "gitlab", query: "repo", targetId: "29" }); expect(page.nextPage).toBe(2);
    expect(page.data[0]).toMatchObject({ id: "71", fullName: "group/subgroup/repo", permissions: { pull: true, push: true, admin: false } });
    expect((await a.lookup("71")).fullName).toBe("group/subgroup/repo");
    expect((await a.createRepository({ name: "repo", private: true, targetId: "29" })).id).toBe("71");
  });
  it("Bitbucket separates email API auth from Git login and requires an existing project", async () => {
    const a = adapter("bitbucket", "https://bitbucket.org", () => ({ data: {} }), "person@example.invalid");
    await expect(a.createRepository({ name: "repo", private: true })).rejects.toMatchObject({ code: "TARGET_REQUIRED" });
    expect(providers.repositoryGitLogin("bitbucket", "person")).toBe("x-bitbucket-api-token-auth");
  });
  it.each([
    ["gitlab", "https://git.example.test/base", "https://git.example.test/other/team/repo.git"],
    ["azure-devops", "https://dev.azure.com/owned", "https://dev.azure.com/foreign/project/_git/repo"],
    ["github", "https://github.com", "https://token@github.com/team/repo.git"],
    ["bitbucket", "https://bitbucket.org", "https://bitbucket.org/team/repo.git?token=x"]
  ] as const)("%s rejects clone URL boundary mismatch", async (id, server, url) => {
    const a = adapter(id, server, () => ({ data: {} }), "person@example.invalid");
    await expect(a.validateCloneUrl(url)).rejects.toMatchObject({ code: "REMOTE_MISMATCH" });
  });
});

describe("adapter create identity and personal namespace regressions", () => {
  const r = { id: 88, path_with_namespace: "me/repo", http_url_to_repo: "https://gitlab.com/me/repo.git", web_url: "https://gitlab.com/me/repo", visibility: "private", default_branch: "main" };
  it("lists a personal GitLab namespace using its username instead of treating the namespace ID as a group", async () => {
    const a = adapter("gitlab", "https://gitlab.com", url => {
      if (url.pathname === "/api/v4/namespaces/77") return { data: { id: 77, kind: "user", path: "me", full_path: "me" } };
      expect(url.pathname).toBe("/api/v4/users/me/projects"); return { data: [{ ...r, permissions: { project_access: { access_level: 50 }, group_access: null } }] };
    });
    expect((await a.list({ provider: "gitlab", targetId: "77" })).data[0]?.id).toBe("88");
  });
  it("returns a confirmed GitLab create identity before any fallible permission refresh", async () => {
    let posted = false;
    const a = adapter("gitlab", "https://gitlab.com", (url, _auth, method) => {
      if (posted) throw new Error("Post-create permission refresh unavailable");
      if (method === "POST") { posted = true; return { data: r }; }
      expect(url.pathname).toBe("/api/v4/user"); return { data: { id: 1, username: "me", can_create_project: true } };
    });
    const result = await a.createRepository({ name: "repo", private: true });
    expect(result).toMatchObject({ id: "88", permissions: { push: false, admin: false } });
  });
});
