import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Swaps a folder for a link exactly while the checked path is opened, then puts it back.
const race = vi.hoisted(() => ({ during: undefined as undefined | { target: string; before: () => Promise<void>; after: () => Promise<void> } }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: async (...args: Parameters<typeof actual.open>) => {
    const swap = race.during;
    if (!swap || args[0] !== swap.target) return actual.open(...args);
    race.during = undefined;
    await swap.before();
    try { return await actual.open(...args); } finally { await swap.after(); }
  } };
});
const { openWorkspacePath } = await import("../workspace-filesystem.js");

let fixture: string;
beforeEach(async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), "space-native-race-"));
  vi.stubEnv("SPACE_LOCAL_AUTH_SECRET", "x".repeat(32));
  vi.stubEnv("SPACE_API_HOST", "127.0.0.1");
});
afterEach(async () => { race.during = undefined; vi.unstubAllEnvs(); vi.restoreAllMocks(); await rm(fixture, { recursive: true, force: true }); });

it.each([["darwin", "file"], ["darwin", "folder"], ["win32", "file"], ["win32", "folder"]] as const)(
  "on %s refuses a %s whose parent was a link only during the open", async (platform, kind) => {
    vi.spyOn(process, "platform", "get").mockReturnValue(platform);
    const [root, active, parked, outside] = ["ws", "ws/active", "ws/parked", "outside"].map((name) => path.join(fixture, name)) as [string, string, string, string];
    for (const folder of [active, outside]) {
      await mkdir(path.join(folder, "folder"), { recursive: true });
      await writeFile(path.join(folder, "file"), folder);
    }
    const target = path.join(active, kind);
    const reached = vi.fn();
    race.during = {
      target,
      before: async () => { reached(); await rename(active, parked); await symlink(outside, active); },
      after: async () => { await rm(active); await rename(parked, active); }
    };
    await expect(openWorkspacePath(root, target, kind === "folder")).rejects.toMatchObject({ code: "PATH_UNSAFE" });
    expect(reached).toHaveBeenCalledOnce();
    await (await openWorkspacePath(root, target, kind === "folder")).close();
  });
