import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { nativeDatabaseUrl, startNativeCluster, stopNativeCluster } from "../src/native-cluster.js";
import { restoreNativePortableBackup, validateNativeRestoreBackup } from "../src/native-restore.js";

const root = await mkdtemp(join(tmpdir(), "space-native-restore-"));
afterAll(() => rm(root, { recursive: true, force: true }));

async function fakeBackup(name: string, unsafe = false): Promise<string> {
  const dir = join(root, name);
  const src = join(root, `${name}-src`);
  await mkdir(join(src, "nous-workspace"), { recursive: true });
  await writeFile(join(src, "nous-workspace", "a.txt"), "a");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "database.dump"), "not a dump");
  // GNU tar keeps a leading ../ only when told to; that is the archive a hostile backup would carry.
  execFileSync("tar", ["-czf", join(dir, "data.tar.gz"), "-C", src, ...(unsafe ? ["--transform", "s,^,../,"] : []), "nous-workspace"]);
  execFileSync("tar", ["-czf", join(dir, "memory.tar.gz"), "-C", src, "nous-workspace"]);
  const files: Record<string, { sha256: string; size: number }> = {};
  for (const file of ["database.dump", "data.tar.gz", "memory.tar.gz"]) {
    const bytes = await readFile(join(dir, file));
    files[file] = { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
  }
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ format: "spaceapp-portable-backup", schemaVersion: 2, createdAt: new Date().toISOString(), files }));
  return dir;
}

describe("native restore input checks", () => {
  it("accepts a well-formed backup and refuses a bad name, a changed file and an archive path leaving its folder", async () => {
    await expect(validateNativeRestoreBackup(await fakeBackup("spaceapp-backup-20261218T000000000Z"))).resolves.toBeUndefined();
    await expect(validateNativeRestoreBackup(await fakeBackup("backup-elsewhere"))).rejects.toThrow(/name is invalid/);
    const changed = await fakeBackup("spaceapp-backup-20261218T000000001Z");
    await writeFile(join(changed, "database.dump"), "changed");
    await expect(validateNativeRestoreBackup(changed)).rejects.toThrow(/checksum validation failed for database.dump/);
    await expect(validateNativeRestoreBackup(await fakeBackup("spaceapp-backup-20261218T000000002Z", true))).rejects.toThrow(/unsafe path/);
  });
});

// Needs Postgres 17 + pgvector server binaries (SPACE_TEST_PG_BIN=<bin dir>); the server CI has none, so it skips there.
const binDir = process.env.SPACE_TEST_PG_BIN;
describe.skipIf(!binDir)("native restore round trip", () => {
  it("carries a desktop's database, Space Memory and Nous folder into another desktop and keeps what it replaced", { timeout: 180_000 }, async () => {
    const password = randomBytes(16).toString("hex");
    const a = { binDir: binDir!, dataDir: join(root, "a", "data"), password };
    const b = { binDir: binDir!, dataDir: join(root, "b", "data"), password };
    try {
      const { port: portA } = await startNativeCluster(a);
      const client = new pg.Client({ connectionString: nativeDatabaseUrl(password, portA) });
      await client.connect();
      await client.query("CREATE TABLE native_bridge_probe (v text); INSERT INTO native_bridge_probe VALUES ('from-a')");
      await client.end();
      for (const [file, text] of [["docs/space_memory.md", "# a"], ["docs/space_memory_2026-12.md", "# a december"], ["var/nous-workspace/note.txt", "a"]]) {
        await mkdir(join(root, "a", file, ".."), { recursive: true });
        await writeFile(join(root, "a", file), text);
      }
      const previousPath = process.env.PATH;
      process.env.PATH = `${binDir}:${previousPath}`;
      process.env.SPACE_TRANSFER_DATABASE_URL = nativeDatabaseUrl(password, portA);
      // @ts-expect-error untyped .mjs script
      const { exportPortable } = await import("../../../scripts/space-portable-export.mjs");
      const { directory } = await exportPortable({ output: join(root, "out"), database: "space", docsRoot: join(root, "a", "docs"), varRoot: join(root, "a", "var"), repos: [] });
      process.env.PATH = previousPath;
      delete process.env.SPACE_TRANSFER_DATABASE_URL;

      const { port: portB } = await startNativeCluster(b);
      await mkdir(join(root, "b", "docs"), { recursive: true });
      await writeFile(join(root, "b", "docs", "space_memory_2026-11.md"), "# b only");
      const result = await restoreNativePortableBackup({ ...b, port: portB }, { backupDir: directory, docsRoot: join(root, "b", "docs"), varRoot: join(root, "b", "var") });
      expect(result).toMatchObject({ memoryFiles: ["space_memory.md", "months/space_memory_2026-12.md"], dataEntries: ["nous-workspace"] });
      const restored = new pg.Client({ connectionString: nativeDatabaseUrl(password, portB) });
      await restored.connect();
      expect((await restored.query("SELECT v FROM native_bridge_probe")).rows).toEqual([{ v: "from-a" }]);
      await restored.end();
      expect(await readFile(join(root, "b", "var", "nous-workspace", "note.txt"), "utf8")).toBe("a");
      expect(await readFile(join(result.previousFiles, "docs", "space_memory_2026-11.md"), "utf8")).toBe("# b only");
      await expect(readFile(join(root, "b", "docs", "space_memory_2026-11.md"))).rejects.toThrow();
    } finally {
      await stopNativeCluster(a).catch(() => undefined);
      await stopNativeCluster(b).catch(() => undefined);
    }
  });
});
