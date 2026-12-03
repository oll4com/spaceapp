// Code scanning js/path-injection 651-655 (goal e803a663): a USER's database discovery and SQLite files stay inside the projects root.
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DatabasesService } from "../src/databases/databases-service.js";
import { resolveInsideRoot } from "../src/project-paths.js";

const user = { id: "user:u1", role: "USER" } as never;
const admin = { id: "user:operator", role: "ADMIN" } as never;
let base = "";
let projects = "";
let outside = "";
const service = new DatabasesService();
const sqlite = (filename: string) => ({ name: "t", engine: "SQLITE", filename } as never);

beforeAll(async () => {
  base = await mkdtemp("/tmp/space-db-confine-");
  projects = join(base, "projects");
  outside = join(base, "projects-evil");
  await mkdir(join(projects, "app"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(projects, "app", "app.db"), "x");
  await writeFile(join(outside, "space.db"), "x");
  await symlink(outside, join(projects, "app", "escape"));
  service.projectsRoot = projects;
});
afterAll(() => rm(base, { recursive: true, force: true }));

describe("resolveInsideRoot", () => {
  it("accepts the root and paths below it, refuses a sibling with the same prefix, a symlink out, relative paths and NUL", async () => {
    expect(await resolveInsideRoot(projects, projects)).toBe(projects);
    expect(await resolveInsideRoot(join(projects, "app", "new.db"), projects)).toBe(join(projects, "app", "new.db"));
    expect(await resolveInsideRoot(join(outside, "space.db"), projects)).toBeNull();
    expect(await resolveInsideRoot(join(projects, "app", "escape", "space.db"), projects)).toBeNull();
    expect(await resolveInsideRoot(join(projects, "..", "projects-evil"), projects)).toBeNull();
    expect(await resolveInsideRoot("app/app.db", projects)).toBeNull();
    expect(await resolveInsideRoot(`${projects}/a\0b`, projects)).toBeNull();
    expect(await resolveInsideRoot(join(projects, "app"), "")).toBeNull();
  });
});

describe("DatabasesService path confinement", () => {
  it.each([
    [".space", "directory", "databases.json", '[{"engine":"POSTGRES","name":"Outside database"}]'],
    [".space/databases.json", "file", "databases.json", '[{"engine":"POSTGRES","name":"Outside database"}]'],
    [".env", "file", "config.env", "DATABASE_URL=postgres://user@outside/private"],
    ["compose.yml", "file", "compose.yml", "services: postgres"],
    ["prisma", "directory", "hidden.db", "x"],
    ["data", "directory", "hidden.db", "x"],
    ["db", "directory", "hidden.db", "x"],
    ["linked.db", "file", "hidden.db", "x"]
  ])("discovery confines the %s child even when the project itself is inside the root", async (entry, kind, filename, content) => {
    const project = await mkdtemp(join(projects, "child-"));
    const external = await mkdtemp(join(outside, "child-"));
    await writeFile(join(external, filename), content);
    await mkdir(join(project, ".space"), { recursive: true });
    if (entry === ".space") await rm(join(project, ".space"), { recursive: true });
    await symlink(kind === "directory" ? external : join(external, filename), join(project, entry));

    expect(await service.discoverDatabases(project, user)).toEqual([]);
    expect(await service.discoverDatabases(project, admin)).toHaveLength(1);
  });

  it("discovery still follows child symlinks that stay inside the projects root", async () => {
    const project = await mkdtemp(join(projects, "inside-"));
    const config = join(projects, "shared.env");
    await writeFile(config, "DATABASE_URL=postgres://user@inside/project");
    await symlink(config, join(project, ".env"));

    expect(await service.discoverDatabases(project, user)).toEqual([
      expect.objectContaining({ host: "inside", database: "project", source: ".env" })
    ]);
  });

  it("discovery scans a USER's project but nothing outside the projects root; an ADMIN may scan anywhere", async () => {
    expect((await service.discoverDatabases(join(projects, "app"), user)).map((d) => d.filename)).toEqual([join(projects, "app", "app.db")]);
    expect(await service.discoverDatabases(outside, user)).toEqual([]);
    expect(await service.discoverDatabases(join(projects, "app", "escape"), user)).toEqual([]);
    expect((await service.discoverDatabases(outside, admin)).map((d) => d.filename)).toEqual([join(outside, "space.db")]);
  });

  it("a USER cannot open a SQLite file outside the projects root, directly or through a symlink", async () => {
    await expect(service.testNewConnection(sqlite(join(outside, "space.db")), user)).rejects.toThrow(/inside the projects folder/);
    await expect(service.testNewConnection(sqlite(join(projects, "app", "escape", "space.db")), user)).rejects.toThrow(/inside the projects folder/);
    await expect(service.testNewConnection(sqlite(join(projects, "app", "app.db")), user)).resolves.toBeDefined();
  });
});
