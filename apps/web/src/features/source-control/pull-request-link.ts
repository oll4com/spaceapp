import type { GitRemoteRepository, RepositoryProviderId } from "@space/contracts";

/** The provider's own new-pull-request page for `branch` into the default branch; the operator reviews and submits it there, Space posts nothing. */
export function pullRequestDraftUrl(provider: RepositoryProviderId, repository: GitRemoteRepository, branch: string, title?: string | null): string | null {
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
    case "github": return `${root}/compare/${path(base)}...${path(branch)}?${query({ expand: "1", title })}`;
    case "gitea": case "forgejo": return `${root}/compare/${path(base)}...${path(branch)}`;
    case "gitlab": return `${root}/-/merge_requests/new?${query({ "merge_request[source_branch]": branch, "merge_request[target_branch]": base, "merge_request[title]": title })}`;
    case "bitbucket": return `${root}/pull-requests/new?${query({ source: branch, dest: base })}`;
    case "azure-devops": return `${root}/pullrequestcreate?${query({ sourceRef: branch, targetRef: base })}`;
  }
}
