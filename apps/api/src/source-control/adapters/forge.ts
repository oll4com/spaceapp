import type { CreateRemoteRepositoryInput, GitRemoteRepository, PullRequestComment, PullRequestDetail, PullRequestJob, PullRequestMergeMethod, PullRequestReviewEvent, PullRequestStatus, RepositoryIssue, RepositoryListInput, RepositoryProviderAdapter, RepositoryTarget, RepositoryTargetListInput } from "@space/contracts";
import { AdapterBase, array, invalid, numericId, object, permission, repositoryName, requiredTarget, segment, text } from "./base.js";
import { GitControlError } from "../errors.js";

// GitHub's mergeable_state; "unstable" is a failing or running check. A state it adds later counts as "rules", so it never merges.
const MERGE_BLOCKS: Record<string, PullRequestDetail["mergeBlock"]> = { clean: null, has_hooks: null, dirty: "conflicts", unstable: "checks", behind: "behind", draft: "draft", unknown: "computing" };

/** GitHub and the compatible Gitea/Forgejo APIs share mapping, never provider identity. */
export class ForgeAdapter extends AdapterBase implements RepositoryProviderAdapter {
  private async user() { return object(await this.data("/user")); }
  async identity() { const u = await this.user(); return { login: text(u.login), email: typeof u.email === "string" ? u.email : null }; }
  private map(value: unknown): GitRemoteRepository {
    const r = object(value); const disabled = r.archived === true || r.mirror === true;
    return { id: numericId(String(r.id)), fullName: text(r.full_name), cloneUrl: this.clone(text(r.clone_url)), webUrl: this.clone(text(r.html_url)),
      private: r.private === true, defaultBranch: typeof r.default_branch === "string" && r.default_branch || "main",
      permissions: { pull: r.permissions?.pull === true, push: !disabled && r.permissions?.push === true, admin: !disabled && r.permissions?.admin === true } };
  }
  async lookup(id: string) { return this.map(await this.data(`/repositories/${numericId(id)}`)); }
  async repository(fullName: string) { const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name."); return this.map(await this.data(`/repos/${parts.map(segment).join("/")}`)); }
  async repositories(page: number) { return (await this.list({ provider: this.provider, page })).data; }
  async list(input: RepositoryListInput) {
    let path = "/user/repos"; const alternates: string[] = [];
    if (input.targetId) {
      const target = await this.target(input.targetId); path = target.kind === "user" ? "/user/repos" : `/orgs/${segment(target.name)}/repos`;
      // GitHub's Link header names the organization by numeric ID.
      if (target.kind === "organization" && this.provider === "github") alternates.push(`/organizations/${numericId(target.id.slice("organization:".length))}/repos`);
    }
    // These list endpoints have no name filter, so a search scans pages until one has matches (bounded) and
    // returns the cursor of the last page it read; "Load more" continues from there.
    const params = { [this.provider === "github" ? "per_page" : "limit"]: 50 }, context = [input.targetId ?? null, input.query ?? ""];
    const owner = input.targetId?.startsWith("user:") ? text((await this.user()).login).toLowerCase() : null;
    const needle = input.query?.toLowerCase();
    let request: { page?: number; cursor?: string } = { page: input.page, cursor: input.cursor };
    const data: GitRemoteRepository[] = [];
    let page: Awaited<ReturnType<AdapterBase["page"]>> | undefined;
    for (let scanned = 0; scanned < (needle ? 10 : 1); scanned++) {
      page = await this.page(path, params, request, context, "array", alternates);
      data.push(...page.values.map(v => this.map(v)).filter(r => (!owner || r.fullName.split("/")[0]?.toLowerCase() === owner) && (!needle || r.fullName.toLowerCase().includes(needle))));
      if (data.length || !page.nextCursor) break;
      request = { cursor: page.nextCursor };
    }
    return this.result(page!, data);
  }
  private async organizationPermission(login: string, user: string): Promise<boolean> {
    if (this.provider !== "github") return object(await this.data(`/users/${segment(user)}/orgs/${segment(login)}/permissions`)).can_create_repository === true;
    const member = object(await this.data(`/user/memberships/orgs/${segment(login)}`));
    if (member.state !== "active") return false;
    if (member.role === "admin") return true;
    const org = object(await this.data(`/orgs/${segment(login)}`));
    return org.members_can_create_repositories === true || org.members_can_create_private_repositories === true || org.members_can_create_public_repositories === true;
  }
  async targets(input: RepositoryTargetListInput) {
    if (input.parentId) return this.result({ nextPage: null, nextCursor: null }, [] as RepositoryTarget[]);
    const user = await this.user(); const login = text(user.login);
    const page = await this.page("/user/orgs", { [this.provider === "github" ? "per_page" : "limit"]: 50 }, input, "targets");
    const data: RepositoryTarget[] = [];
    if (!input.cursor) data.push({ id: `user:${numericId(String(user.id))}`, provider: this.provider, kind: "user", name: login, canCreateRepository: true });
    for (const v of page.values) {
      const org = object(v); const name = text(org.login || org.username || org.name);
      let canCreateRepository = false;
      try { canCreateRepository = await this.organizationPermission(name, login); } catch (e) { if (!(e instanceof GitControlError) || ![403, 404].includes(e.statusCode)) throw e; }
      data.push({ id: `organization:${numericId(String(org.id))}`, provider: this.provider, kind: "organization", name, canCreateRepository });
    }
    return this.result(page, data);
  }
  private async target(id: string): Promise<RepositoryTarget> {
    // format: id-prefix
    if (!/^(user|organization):[1-9][0-9]*$/.test(id)) requiredTarget();
    let cursor: string | undefined;
    for (let i = 0; i < 1000; i++) {
      const page = await this.targets({ provider: this.provider, cursor }); const target = page.data.find(t => t.id === id); if (target) return target;
      if (!page.nextCursor) requiredTarget(); cursor = page.nextCursor;
    }
    return invalid("PROVIDER_LIMIT", "Target enumeration exceeded its limit.");
  }
  async createRepository(input: CreateRemoteRepositoryInput) {
    const name = repositoryName(input.name);
    const target = input.targetId ? await this.target(input.targetId) : null;
    if (target && !target.canCreateRepository) permission();
    if (target?.kind === "organization" && this.provider === "github") {
      const user = await this.user(); const member = object(await this.data(`/user/memberships/orgs/${segment(target.name)}`));
      const org = object(await this.data(`/orgs/${segment(target.name)}`));
      if (member.state !== "active" || member.role !== "admin" && org[input.private ? "members_can_create_private_repositories" : "members_can_create_public_repositories"] === false) permission();
      text(user.login);
    }
    return this.createRequest(target?.kind === "organization" ? `/orgs/${segment(target.name)}/repos` : "/user/repos", {
      name, private: input.private, auto_init: false, ...(this.provider === "github" ? {} : { default_branch: "main" })
    }, data => this.map(data));
  }
  async create(name: string, privateRepo: boolean) { return this.createRepository({ name, private: privateRepo }); }
  /** GitHub only: the newest pull request whose head is `branch` of this repository (forks are not searched), with its head's check runs. */
  async pullRequest(fullName: string, branch: string): Promise<PullRequestStatus | null> {
    const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    const repo = `/repos/${parts.map(segment).join("/")}`;
    const [pull] = array(await this.data(`${repo}/pulls`, "GET", undefined, { head: `${parts[0]}:${branch}`, state: "all", per_page: 1 }));
    if (pull === undefined) return null;
    const pr = object(pull);
    const checks = await this.checks(repo, text(object(pr.head).sha));
    return { number: Number(numericId(String(pr.number))), title: typeof pr.title === "string" ? pr.title : "", state: pr.merged_at ? "merged" : pr.state === "open" ? "open" : "closed",
      draft: pr.draft === true, url: this.clone(text(pr.html_url)), checks };
  }
  async createPullRequest(repository: Pick<GitRemoteRepository, "fullName" | "defaultBranch">, input: { branch: string; title: string; body: string }): Promise<PullRequestStatus> {
    const parts = repository.fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    const pr = object(await this.data(`/repos/${parts.map(segment).join("/")}/pulls`, "POST", { title: input.title, body: input.body, head: input.branch, base: repository.defaultBranch }));
    return { number: Number(numericId(String(pr.number))), title: input.title, state: "open", draft: pr.draft === true, url: this.clone(text(pr.html_url)), checks: null };
  }
  private pull(fullName: string, number: number) {
    const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    const repo = `/repos/${parts.map(segment).join("/")}`;
    return { repo, path: `${repo}/pulls/${numericId(String(number))}` };
  }
  private async everyPage(path: string) {
    const all: ReturnType<typeof object>[] = [];
    for (let page = 1; ; page++) {
      const values = array(await this.data(path, "GET", undefined, { per_page: 100, page })).map(object);
      all.push(...values);
      if (values.length < 100) return all;
    }
  }
  /** GitHub only: a pull request with its whole conversation, oldest first, and whether it can merge now. */
  async pullRequestDetail(fullName: string, number: number): Promise<PullRequestDetail> {
    const { repo, path } = this.pull(fullName, number);
    const pr = object(await this.data(path)), head = object(pr.head), base = object(pr.base), headSha = text(head.sha), url = this.clone(text(pr.html_url));
    // The repository inside a pull request answer leaves out its merge settings.
    const [repository, jobs, general, reviews, lines] = await Promise.all([this.data(repo).then(object), this.jobs(repo, headSha), this.everyPage(`${repo}/issues/${number}/comments`), this.everyPage(`${path}/reviews`), this.everyPage(`${path}/comments`)]);
    const entry = (value: ReturnType<typeof object>, anchor: string, rest: Partial<PullRequestComment> = {}): PullRequestComment => ({
      url: `${url}#${anchor}${numericId(String(value.id))}`, author: typeof value.user?.login === "string" ? value.user.login : "ghost", body: typeof value.body === "string" ? value.body : "",
      createdAt: text(value.created_at ?? value.submitted_at), verdict: null, path: null, line: null, ...rest });
    const comments = [
      ...general.map(c => entry(c, "issuecomment-")),
      // A review without text or verdict only groups line comments, which are listed themselves; PENDING is the user's own unsent draft.
      ...reviews.filter(r => r.state !== "PENDING" && (r.body || r.state !== "COMMENTED")).map(r => entry(r, "pullrequestreview-", { verdict: r.state })),
      ...lines.map(c => entry(c, "discussion_r", { path: text(c.path), line: typeof c.line === "number" ? c.line : null }))
    ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const state = pr.merged_at ? "merged" : pr.state === "open" ? "open" : "closed";
    const checks = jobs && this.summary(jobs);
    const block = MERGE_BLOCKS[String(pr.mergeable_state)];
    return { number, title: typeof pr.title === "string" ? pr.title : "", state, draft: pr.draft === true, url, checks, branch: text(head.ref), base: text(base.ref), headSha, comments, jobs,
      mergeMethods: ([["squash", repository.allow_squash_merge], ["merge", repository.allow_merge_commit], ["rebase", repository.allow_rebase_merge]] as const).filter(([, allowed]) => allowed === true).map(([method]) => method),
      mergeBlock: state !== "open" ? "closed" : pr.draft === true ? "draft" : checks?.failed || checks?.pending ? "checks" : block === undefined ? "rules" : block };
  }
  async reviewPullRequest(fullName: string, number: number, input: { sha: string; event: PullRequestReviewEvent; body: string }): Promise<void> {
    await this.data(`${this.pull(fullName, number).path}/reviews`, "POST", { commit_id: input.sha, event: input.event, body: input.body });
  }
  async rerunJob(fullName: string, jobId: number): Promise<void> {
    const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    await this.data(`/repos/${parts.map(segment).join("/")}/actions/jobs/${numericId(String(jobId))}/rerun`, "POST", {});
  }
  async mergePullRequest(fullName: string, number: number, input: { sha: string; method: PullRequestMergeMethod }): Promise<void> {
    const detail = await this.pullRequestDetail(fullName, number);
    if (detail.mergeBlock) throw new GitControlError("PULL_REQUEST_NOT_READY", "The pull request cannot merge now. Reload it to see why.", 409);
    // GitHub refuses with 409 when the branch moved past `sha`.
    await this.data(`${this.pull(fullName, number).path}/merge`, "PUT", { sha: input.sha, merge_method: input.method });
  }
  /** GitHub only: pull request `number`'s head commit and its check runs (Nous's failing-CI trigger). */
  async pullRequestChecks(fullName: string, number: number): Promise<{ sha: string; checks: PullRequestStatus["checks"] }> {
    const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    const repo = `/repos/${parts.map(segment).join("/")}`, sha = text(object(object(await this.data(`${repo}/pulls/${numericId(String(number))}`)).head).sha);
    return { sha, checks: await this.checks(repo, sha) };
  }
  /** GitHub only: open pull requests whose head branch is in this repository (Nous's failing-CI trigger for pushed local branches). */
  async openPullRequests(fullName: string): Promise<Array<RepositoryIssue & { branch: string }>> {
    const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    // shortcut: one page of 100 open pull requests (GitHub's page maximum); page if a repository keeps more open.
    return array(await this.data(`/repos/${parts.map(segment).join("/")}/pulls`, "GET", undefined, { state: "open", per_page: 100 })).map(object)
      .filter(pr => object(object(pr.head).repo).full_name === fullName)
      .map(pr => ({ number: Number(numericId(String(pr.number))), title: typeof pr.title === "string" ? pr.title : "", url: this.clone(text(pr.html_url)), pullRequest: true as const, branch: text(object(pr.head).ref) }));
  }
  private async checks(repo: string, sha: string): Promise<PullRequestStatus["checks"]> { const jobs = await this.jobs(repo, sha); return jobs && this.summary(jobs); }
  private summary(jobs: PullRequestJob[]): NonNullable<PullRequestStatus["checks"]> {
    const count = (state: PullRequestJob["state"]) => jobs.filter(job => job.state === state).length;
    return { passed: count("passed"), failed: count("failed"), pending: count("pending"), failedUrl: jobs.find(job => job.state === "failed")?.url ?? null };
  }
  /** Check runs of commit `sha`; null when the token may not read them. */
  private async jobs(repo: string, sha: string): Promise<PullRequestJob[] | null> {
    try {
      // shortcut: the first 100 check runs, the pull request page lists the rest; page if a repo runs more.
      const runs = array(object(await this.data(`${repo}/commits/${segment(sha)}/check-runs`, "GET", undefined, { per_page: 100 })).check_runs).map(object);
      return runs.map(run => ({
        id: Number(run.id), name: typeof run.name === "string" ? run.name : "",
        state: run.status !== "completed" ? "pending" : ["success", "neutral", "skipped"].includes(run.conclusion) ? "passed" : "failed",
        url: typeof run.html_url === "string" ? this.clone(run.html_url) : null, canRerun: run.status === "completed" && run.app?.slug === "github-actions"
      }));
    } catch (error) { if (!(error instanceof GitControlError) || ![403, 404].includes(error.statusCode)) throw error; return null; }
  }
  /** GitHub only: open issues, newest first; the issues API also returns pull requests, kept (marked) only for a label read (Nous's trigger). */
  async issues(fullName: string, label?: string): Promise<RepositoryIssue[]> {
    const parts = fullName.split("/"); if (parts.length !== 2) throw new GitControlError("INVALID_REPOSITORY", "Invalid repository name.");
    // shortcut: one page of 100 (GitHub's page maximum); the dock links to the repository's issues page for the rest.
    return array(await this.data(`/repos/${parts.map(segment).join("/")}/issues`, "GET", undefined, { state: "open", per_page: 100, labels: label })).map(object)
      .filter(issue => label !== undefined || issue.pull_request === undefined)
      .map(issue => ({ number: Number(numericId(String(issue.number))), title: typeof issue.title === "string" ? issue.title : "", url: this.clone(text(issue.html_url)),
        ...(typeof issue.created_at === "string" ? { createdAt: issue.created_at } : {}), ...(issue.pull_request === undefined ? {} : { pullRequest: true as const }) }));
  }
}
