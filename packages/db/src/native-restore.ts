// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 2 sub-step 5): a server/Docker portable backup (manifest v1/v2,
// scripts/space-portable-export.mjs) restored into the desktop's cluster; the other way is that same export run on the desktop.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { cp, lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { childProcessEnv } from "@space/runtime/child-process-env";
import { applyPendingMigrations } from "./migration-runner.js";
import { loadMigrations } from "./migrations.js";
import { backupNativeCluster, nativeDatabaseUrl, type NativeClusterOptions } from "./native-cluster.js";

const execFileAsync = promisify(execFile);
const REQUIRED = ["database.dump", "data.tar.gz", "memory.tar.gz"];
// shortcut: a Docker 1.2 backup has its months joined in space_memory_monthly.md, which is not split here; split it by entry
// month when the first Docker-to-desktop move needs it (an internal server export carries months/ as they are).
const MEMORY_FILE = /^(?:space_memory|space_memory_\d{4}-\d{2})\.md$/;
// What the export carries under the data root: Nous's folder and, from space-transfer, Agent Files areas.
const DATA_ENTRY = /^(?:nous-workspace|artifacts\/[A-Za-z0-9_.-]+)$/;

export interface NativeRestoreInput {
  backupDir: string;
  docsRoot: string;
  varRoot: string;
}

export interface NativeRestoreResult {
  preRestoreDump: string;
  previousFiles: string;
  applied: string[];
  memoryFiles: string[];
  dataEntries: string[];
}

async function sha256(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** The backup is outside input: the manifest's format, every file's hash and size, and every archive path are checked first. */
export async function validateNativeRestoreBackup(backupDir: string): Promise<void> {
  if (!/^spaceapp-backup-\d{8}T\d{9}Z$/.test(basename(backupDir))) throw new Error("Portable backup directory name is invalid.");
  const manifest = JSON.parse(await readFile(join(backupDir, "manifest.json"), "utf8")) as { format?: unknown; schemaVersion?: unknown; files?: Record<string, { sha256?: unknown; size?: unknown }> };
  if (manifest.format !== "spaceapp-portable-backup" || (manifest.schemaVersion !== 1 && manifest.schemaVersion !== 2)) throw new Error("Portable backup manifest has an unsupported format.");
  for (const name of REQUIRED) {
    const expected = manifest.files?.[name];
    const actual = await stat(join(backupDir, name)).catch(() => null);
    if (!expected || !actual?.isFile() || actual.size !== expected.size || await sha256(join(backupDir, name)) !== expected.sha256) {
      throw new Error(`Portable backup checksum validation failed for ${name}.`);
    }
  }
  for (const archive of ["data.tar.gz", "memory.tar.gz"]) {
    const { stdout } = await execFileAsync("tar", ["-tzf", join(backupDir, archive)], { env: childProcessEnv(), windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    for (const entry of stdout.split(/\r?\n/).filter(Boolean)) {
      const path = entry.replace(/^\.\//, "");
      if (path.startsWith("/") || /^[A-Za-z]:/.test(path) || path.includes("\\") || path.split("/").includes("..")) throw new Error(`${archive} contains an unsafe path.`);
    }
  }
}

async function extract(archive: string, into: string): Promise<void> {
  await mkdir(into, { recursive: true });
  await execFileAsync("tar", ["-xzf", archive, "-C", into], { env: childProcessEnv(), windowsHide: true });
  // A link could point outside the desktop's folders once moved in; the export never writes one.
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(`The backup contains a link: ${entry.name}.`);
      if (entry.isDirectory()) await walk(join(dir, entry.name));
    }
  };
  await walk(into);
}

async function moveAside(from: string, to: string): Promise<boolean> {
  if (!(await lstat(from).then(() => true, () => false))) return false;
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to, { recursive: true, verbatimSymlinks: true });
  await rm(from, { recursive: true, force: true });
  return true;
}

/** Run with the API stopped. The database is restored into space_restore and migrated, and replaces `space` only then, so a
 * failed restore leaves the desktop as it was; the old database is dumped and the replaced files kept, both under backups/. */
export async function restoreNativePortableBackup(options: NativeClusterOptions & { port: number }, input: NativeRestoreInput): Promise<NativeRestoreResult> {
  await validateNativeRestoreBackup(input.backupDir);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
  const backups = options.backupsDir ?? join(dirname(options.dataDir), "backups");
  const staging = join(backups, `restore-staging-${stamp}`);
  const previousFiles = join(backups, `pre-restore-files-${stamp}`);
  await extract(join(input.backupDir, "memory.tar.gz"), join(staging, "memory"));
  await extract(join(input.backupDir, "data.tar.gz"), join(staging, "data"));
  const memoryFiles = [
    ...(await readdir(join(staging, "memory"))).filter((name) => MEMORY_FILE.test(name)),
    ...(await readdir(join(staging, "memory", "months")).catch(() => [] as string[])).filter((name) => MEMORY_FILE.test(name)).map((name) => `months/${name}`)
  ];
  const dataEntries = [
    ...(await readdir(join(staging, "data"))).filter((name) => name === "nous-workspace"),
    ...(await readdir(join(staging, "data", "artifacts")).catch(() => [] as string[])).map((name) => `artifacts/${name}`)
  ].filter((entry) => DATA_ENTRY.test(entry));

  const preRestoreDump = await backupNativeCluster(options, "pre-restore");
  const admin = new pg.Client({ connectionString: nativeDatabaseUrl(options.password, options.port).replace(/\/space$/, "/postgres") });
  await admin.connect();
  try {
    await admin.query("DROP DATABASE IF EXISTS space_restore WITH (FORCE)");
    await admin.query("CREATE DATABASE space_restore");
    let applied: string[] = [];
    try {
      await execFileAsync(join(options.binDir, process.platform === "win32" ? "pg_restore.exe" : "pg_restore"),
        ["-h", "127.0.0.1", "-p", String(options.port), "-U", "space", "-d", "space_restore", "--no-owner", "--no-acl", "--single-transaction", "--exit-on-error", join(input.backupDir, "database.dump")],
        { env: { ...childProcessEnv(), PGPASSWORD: options.password }, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      const restored = new pg.Client({ connectionString: nativeDatabaseUrl(options.password, options.port).replace(/\/space$/, "/space_restore") });
      await restored.connect();
      try {
        // A backup from an older server gets this build's newer migrations before it becomes the desktop's database.
        ({ applied } = await applyPendingMigrations(restored, await loadMigrations()));
      } finally {
        await restored.end();
      }
    } catch (error) {
      await admin.query("DROP DATABASE IF EXISTS space_restore WITH (FORCE)");
      throw error;
    }
    await admin.query("DROP DATABASE space WITH (FORCE)");
    await admin.query("ALTER DATABASE space_restore RENAME TO space");

    // Space Memory is replaced as a whole, so no month the backup lacks stays beside it.
    await mkdir(input.docsRoot, { recursive: true });
    for (const name of (await readdir(input.docsRoot)).filter((file) => MEMORY_FILE.test(file))) {
      await moveAside(join(input.docsRoot, name), join(previousFiles, "docs", name));
    }
    for (const name of memoryFiles) await cp(join(staging, "memory", name), join(input.docsRoot, basename(name)));
    for (const entry of dataEntries) {
      await moveAside(join(input.varRoot, entry), join(previousFiles, "var", entry));
      await cp(join(staging, "data", entry), join(input.varRoot, entry), { recursive: true });
    }
    return { preRestoreDump, previousFiles, applied, memoryFiles, dataEntries };
  } finally {
    await admin.end();
    await rm(staging, { recursive: true, force: true });
  }
}
