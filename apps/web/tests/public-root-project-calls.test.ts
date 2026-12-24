import { WEB_INSTALL_ROOT } from "@space/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { noteServerModules } from "../src/features/pane-visibility/server-modules.js";
import { ensureProjectFolder } from "../src/features/rooms-dock/room-catalog.js";
import { createWorktree } from "../src/features/worktrees/worktree-client.js";

const calls = vi.hoisted((): string[] => []);
vi.mock("../src/api.js", () => ({ api: { ensureProject: async () => { calls.push("/api/projects/ensure"); } } }));

afterEach(() => { noteServerModules({ publicInstall: false }); vi.unstubAllGlobals(); });

// 23/12, public 1.3.1: opening a pane answered 403 (projects/ensure) and 400 (worktrees) for a room without its own project.
it("asks for a project folder or a worktree only where a room has a project of its own", async () => {
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (init?.method === "POST") calls.push(String(url));
    return new Response(JSON.stringify({ data: { worktreePath: "/w" } }));
  });
  const open = async (repoPath: string) => {
    calls.length = 0;
    await ensureProjectFolder(repoPath);
    await createWorktree({ repoPath, roomId: "room:a", baseBranch: "main", linkModules: true }).catch(() => undefined);
    return calls;
  };

  noteServerModules({ publicInstall: true });
  expect(await open(WEB_INSTALL_ROOT)).toEqual([]);
  expect(await open("/home/me/app")).toEqual(["/api/projects/ensure", "/api/worktrees"]);
  // Space's own server: the install root is a repository there and its panes get worktrees.
  noteServerModules({ publicInstall: false });
  expect(await open(WEB_INSTALL_ROOT)).toContain("/api/worktrees");
});
