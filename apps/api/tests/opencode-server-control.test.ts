import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpenCodeServerControlResolver } from "../src/opencode-server-control.js";

const roots: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function stateRoot(mapping?: Record<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), "opencode-control-"));
  roots.push(root);
  await mkdir(join(root, "opencode", "space-cli-sessions"), { recursive: true });
  await writeFile(join(root, "opencode", "space-shared-server.env"), "OPENCODE_SERVER_USERNAME=space\nOPENCODE_SERVER_PASSWORD=pw\n");
  if (mapping) await writeFile(join(root, "opencode", "space-cli-sessions", "cli_s1.json"), JSON.stringify(mapping));
  return root;
}

describe("OpenCode server control resolver", () => {
  it("reads a session's mapping on the shared server", async () => {
    const root = await stateRoot({ nativeSessionId: "ses_abc123", updatedAt: "2026-10-31T00:00:00.000Z" });
    const { readOpenCodeServerControlFromMapping } = createOpenCodeServerControlResolver({ opencodeStateRoot: root });
    await expect(readOpenCodeServerControlFromMapping("cli:s1", root)).resolves.toMatchObject({
      spaceSessionId: "cli:s1", nativeSessionId: "ses_abc123", serverUsername: "space", updatedAt: "2026-10-31T00:00:00.000Z"
    });
  });

  it("ignores a mapping without a native session id, and a missing one", async () => {
    const root = await stateRoot({ nativeSessionId: "not-a-session" });
    const { readOpenCodeServerControlFromMapping } = createOpenCodeServerControlResolver({ opencodeStateRoot: root });
    await expect(readOpenCodeServerControlFromMapping("cli:s1", root)).resolves.toBeNull();
    await expect(readOpenCodeServerControlFromMapping("cli:other", root)).resolves.toBeNull();
  });

  it("refuses when the session has neither a control file nor a mapping", async () => {
    const root = await stateRoot();
    const { resolveOpenCodeServerControl } = createOpenCodeServerControlResolver({ opencodeStateRoot: root });
    await expect(resolveOpenCodeServerControl({ sessionId: "cli:s1", cwd: "/etc" } as any))
      .rejects.toMatchObject({ errorCode: "OPENCODE_SESSION_CONTROL_UNAVAILABLE" });
  });

  it("reads a team user's pane from that user's own files, never from the address or redirects they write", async () => {
    const root = await stateRoot();
    const userRoot = await stateRoot({ nativeSessionId: "ses_mapped" });
    for (const [base, sessionId, nativeSessionId] of [[userRoot, "cli:u1", "ses_user"], [root, "cli:s1", "ses_owner"]] as const) {
      await mkdir(join(base, "opencode", "space-cli-control"), { recursive: true });
      await writeFile(join(base, "opencode", "space-cli-control", `${sessionId.replace(":", "_")}.json`), JSON.stringify({ version: 1,
        spaceSessionId: sessionId, nativeSessionId, serverHost: "postgres", serverPort: 5432, serverUsername: "opencode", serverPassword: "pw" }));
    }
    const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetched);
    const { resolveOpenCodeServerControl } = createOpenCodeServerControlResolver({ opencodeStateRoot: root,
      userHost: async (paneId) => paneId === "pane:u" ? { stateRoot: userRoot, serverHost: "spaceapp-cli-bob-1a2b3c" } : null });
    await expect(resolveOpenCodeServerControl({ paneId: "pane:u", sessionId: "cli:u1", cwd: "/workspaces" } as never))
      .resolves.toMatchObject({ nativeSessionId: "ses_user", serverHost: "spaceapp-cli-bob-1a2b3c", serverPort: 47047 });
    expect(fetched.mock.calls.every(([url, init]) => url.startsWith("http://spaceapp-cli-bob-1a2b3c:47047/") && init.redirect === "error")).toBe(true);
    expect(fetched).toHaveBeenCalled();
    // Neither the owner's control file nor the owner's shared server answers for a user's pane.
    await expect(resolveOpenCodeServerControl({ paneId: "pane:u", sessionId: "cli:s1", cwd: "/workspaces" } as never))
      .rejects.toMatchObject({ errorCode: "OPENCODE_SESSION_CONTROL_UNAVAILABLE" });
    await expect(resolveOpenCodeServerControl({ paneId: "pane:owner", sessionId: "cli:s1", cwd: "/etc" } as never))
      .resolves.toMatchObject({ nativeSessionId: "ses_owner", serverHost: "postgres", serverPort: 5432 });
  });
});
