import type { GitFileChange, GitRemoteRepository, RepositoryProviderId } from "@space/contracts";

/** The provider's own new-pull-request page for `branch` into the default branch; the user reviews and submits it there. */
export function pullRequestDraftUrl(provider: RepositoryProviderId, repository: GitRemoteRepository, branch: string, title?: string | null, body?: string | null): string | null {
  const base = repository.defaultBranch;
  if (!branch || branch === base) return null;
  let web: URL;
  try { web = new URL(repository.webUrl); } catch { return null; }
  if (web.protocol !== "https:" && web.protocol !== "http:") return null;
  const root = web.href.replace(/\/+$/, "");
  const path = (name: string) => name.split("/").map(encodeURIComponent).join("/");
  const query = (params: Record<string, string | null | undefined>) =>
    new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => !!entry[1])).toString();
  switch (provider) {
    case "github": return `${root}/compare/${path(base)}...${path(branch)}?${query({ expand: "1", title, body })}`;
    case "gitea": case "forgejo": return `${root}/compare/${path(base)}...${path(branch)}`;
    case "gitlab": return `${root}/-/merge_requests/new?${query({ "merge_request[source_branch]": branch, "merge_request[target_branch]": base, "merge_request[title]": title, "merge_request[description]": body })}`;
    case "bitbucket": return `${root}/pull-requests/new?${query({ source: branch, dest: base })}`;
    case "azure-devops": return `${root}/pullrequestcreate?${query({ sourceRef: branch, targetRef: base })}`;
  }
}

/** Providers whose adapter has createPullRequest; the others only open their own page. */
export const createsPullRequests = (provider: RepositoryProviderId) => provider !== "bitbucket" && provider !== "azure-devops";

const verbs: Record<string, string> = { A: "Add", D: "Remove", R: "Rename" };
const verb = (file: GitFileChange) => verbs[file.status[0] ?? ""] ?? "Update";

/** A commit message drafted from the staged file list; the operator edits it before committing. */
export function draftCommitMessage(files: GitFileChange[]): string {
  if (files.length === 1) return `${verb(files[0]!)} ${files[0]!.path}`;
  if (!files.length) return "";
  const used = new Set(files.map(verb));
  const dirs = files.map(file => file.path.split("/").slice(0, -1));
  const common = dirs.reduce((shared, dir) => shared.filter((part, i) => dir[i] === part)).join("/");
  return `${used.size === 1 ? [...used][0] : "Update"} ${files.length} files${common ? ` in ${common}` : ""}\n\n${files.map(file => `- ${verb(file)} ${file.path}`).join("\n")}`;
}

/** A pull request title and body drafted from the branch's commits (newest first, as Git lists them). */
export function draftPullRequest(branch: string, commits: { subject: string; body: string }[]): { title: string; body: string } {
  if (commits.length === 1) return { title: commits[0]!.subject, body: commits[0]!.body };
  const words = (branch.split("/").pop() ?? branch).replace(/[-_]+/g, " ").trim();
  return { title: words.charAt(0).toUpperCase() + words.slice(1), body: [...commits].reverse().map(commit => `- ${commit.subject}`).join("\n") };
}
