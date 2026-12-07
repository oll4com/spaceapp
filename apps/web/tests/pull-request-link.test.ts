import { describe, expect, it } from "vitest";
import type { GitRemoteRepository } from "@space/contracts";
import { draftCommitMessage, draftPullRequest, pullRequestDraftUrl } from "../src/features/source-control/pull-request-link.js";

const repo = (webUrl: string): GitRemoteRepository => ({ id: "1", fullName: "proof/repo", cloneUrl: `${webUrl}.git`, webUrl, private: true, defaultBranch: "main", permissions: { pull: true, push: true, admin: true } });

describe("pullRequestDraftUrl", () => {
  it("opens each provider's own new pull request page for the branch into the default branch", () => {
    expect(pullRequestDraftUrl("github", repo("https://github.com/proof/repo/"), "feat/a b", "Add a & b"))
      .toBe("https://github.com/proof/repo/compare/main...feat/a%20b?expand=1&title=Add+a+%26+b");
    expect(pullRequestDraftUrl("gitea", repo("https://git.example/proof/repo"), "feat/x")).toBe("https://git.example/proof/repo/compare/main...feat/x");
    expect(pullRequestDraftUrl("gitlab", repo("https://gitlab.com/proof/repo"), "feat/x", null))
      .toBe("https://gitlab.com/proof/repo/-/merge_requests/new?merge_request%5Bsource_branch%5D=feat%2Fx&merge_request%5Btarget_branch%5D=main");
    expect(pullRequestDraftUrl("bitbucket", repo("https://bitbucket.org/proof/repo"), "x")).toBe("https://bitbucket.org/proof/repo/pull-requests/new?source=x&dest=main");
    expect(pullRequestDraftUrl("azure-devops", repo("https://dev.azure.com/o/p/_git/repo"), "x")).toBe("https://dev.azure.com/o/p/_git/repo/pullrequestcreate?sourceRef=x&targetRef=main");
  });

  it("offers nothing on the default branch or for a web address that is not http(s)", () => {
    expect(pullRequestDraftUrl("github", repo("https://github.com/proof/repo"), "main")).toBeNull();
    expect(pullRequestDraftUrl("github", repo("javascript:alert(1)"), "feat/x")).toBeNull();
    expect(pullRequestDraftUrl("github", repo("not a url"), "feat/x")).toBeNull();
  });
});

describe("change drafts", () => {
  it("drafts a commit message from staged files", () => {
    expect(draftCommitMessage([])).toBe("");
    expect(draftCommitMessage([{ path: "docs/a.md", status: "D", originalPath: null }])).toBe("Remove docs/a.md");
    expect(draftCommitMessage([{ path: "a/b/x.ts", status: "A", originalPath: null }, { path: "a/c.ts", status: "A", originalPath: null }])).toBe("Add 2 files in a\n\n- Add a/b/x.ts\n- Add a/c.ts");
    expect(draftCommitMessage([{ path: "x.ts", status: "M", originalPath: null }, { path: "y/z.ts", status: "R", originalPath: "z.ts" }])).toBe("Update 2 files\n\n- Update x.ts\n- Rename y/z.ts");
  });

  it("drafts a pull request: one commit is its own title and body, several list oldest first under the branch name", () => {
    expect(draftPullRequest("feat/x", [{ subject: "Add x", body: "Because" }])).toEqual({ title: "Add x", body: "Because" });
    expect(draftPullRequest("fix/login_redirect-loop", [{ subject: "B", body: "" }, { subject: "A", body: "" }])).toEqual({ title: "Login redirect loop", body: "- A\n- B" });
    expect(draftPullRequest("feat/x", [])).toEqual({ title: "X", body: "" });
  });

  it("puts the drafted body on the provider pages that take one", () => {
    expect(pullRequestDraftUrl("github", repo("https://github.com/proof/repo"), "x", "T", "a\nb")).toBe("https://github.com/proof/repo/compare/main...x?expand=1&title=T&body=a%0Ab");
    expect(pullRequestDraftUrl("gitlab", repo("https://gitlab.com/proof/repo"), "x", "T", "B"))
      .toBe("https://gitlab.com/proof/repo/-/merge_requests/new?merge_request%5Bsource_branch%5D=x&merge_request%5Btarget_branch%5D=main&merge_request%5Btitle%5D=T&merge_request%5Bdescription%5D=B");
  });
});
