import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Windows and macOS open "var" as "VAR" too (Windows also as "VAR~1"): lstat and realpath answer as they do there.
const own = (target: unknown) => String(target).replace(/\/(VAR|VAR~1)(?=\/|$)/, "/var");
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, lstat: (target: string) => actual.lstat(own(target)), realpath: (target: string) => actual.realpath(own(target)) };
});
const { createEntry, deleteEntry, renameEntry, writeFileContent } = await import("../files-service.js");

const user = { id: "operator", email: "operator@example.test", role: "ADMIN" as const };
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "space-native-names-"));
  await mkdir(path.join(root, "var"));
  await writeFile(path.join(root, "var", "keep.txt"), "KEEP");
  await writeFile(path.join(root, "a.txt"), "A");
  vi.stubEnv("HOME", root); // a CLI's TMPDIR can sit inside the real ~/.codex, which is refused anyway
  vi.stubEnv("SPACE_VAR_DIR", path.join(root, "var"));
});
afterEach(async () => { vi.unstubAllEnvs(); vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

it.each(["var", "VAR", "VAR~1", "VAR/keep.txt"])("Admin mode never deletes, moves or renames over the server's own folder as %s", async (name) => {
  const target = path.join(root, name), base = { mode: "admin" as const, user, workspaceRoot: root };
  await expect(deleteEntry({ ...base, targetPath: target, recursive: true })).rejects.toMatchObject({ statusCode: 403 });
  await expect(renameEntry({ ...base, oldPath: target, newPath: path.join(root, "moved") })).rejects.toMatchObject({ statusCode: 403 });
  await expect(renameEntry({ ...base, oldPath: path.join(root, "a.txt"), newPath: target })).rejects.toMatchObject({ statusCode: 403 });
  expect(await readFile(path.join(root, "var", "keep.txt"), "utf8")).toBe("KEEP");
});

it("on Windows refuses to change a file through a stream name", async () => {
  vi.spyOn(process, "platform", "get").mockReturnValue("win32");
  const base = { mode: "admin" as const, user, workspaceRoot: root, targetPath: path.join(root, "a.txt:hidden") };
  await expect(writeFileContent({ ...base, content: "x" })).rejects.toMatchObject({ code: "PATH_DENIED" });
  await expect(createEntry({ ...base, type: "file" })).rejects.toMatchObject({ code: "PATH_DENIED" });
  expect((await readdir(root)).sort()).toEqual(["a.txt", "var"]);
});

it("Admin mode deletes and renames files in a pane's folder, never the panes' root, a sibling in var or a link's target there", async () => {
  const panes = path.join(root, "var", "cli-workspaces"), room = path.join(panes, "room-1"), base = { mode: "admin" as const, user, workspaceRoot: root };
  vi.stubEnv("SPACE_CLI_WORKSPACE_ROOT", panes);
  await mkdir(room, { recursive: true });
  for (const name of ["a.txt", "b.txt"]) await writeFile(path.join(room, name), name);
  await symlink(path.join(root, "var"), path.join(room, "out"));
  await deleteEntry({ ...base, targetPath: path.join(room, "a.txt") });
  await renameEntry({ ...base, oldPath: path.join(room, "b.txt"), newPath: path.join(room, "c.txt") });
  for (const target of [panes, path.join(room, "..", "..", "keep.txt"), path.join(room, "out", "keep.txt"), path.join(root, "VAR", "keep.txt")])
    await expect(deleteEntry({ ...base, targetPath: target, recursive: true })).rejects.toMatchObject({ statusCode: 403 });
  await expect(renameEntry({ ...base, oldPath: path.join(room, "c.txt"), newPath: path.join(root, "var", "keep.txt") })).rejects.toMatchObject({ statusCode: 403 });
  expect(await readFile(path.join(root, "var", "keep.txt"), "utf8")).toBe("KEEP");
  expect((await readdir(room)).sort()).toEqual(["c.txt", "out"]);
});
