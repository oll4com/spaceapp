import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, lstat, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import process from "node:process";
import { basename, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import {
  createFileRecord,
  hostSecretEntries,
  optionalBackupFiles,
  parseDatabaseEnvironment,
  readDatabaseUrl,
  requiredBackupFiles,
  runCommand,
  setTreeOwnership,
  temporalDatabases
} from "./portable-backup.mjs";

const backupNamePattern = /^spaceapp-backup-\d{8}T\d{9}Z$/;
const stagingName = ".spaceapp-restore-staging";
// The databases as they were before the restore, and the files the restore replaced, kept until it has finished.
const rollbackName = ".spaceapp-restore-rollback";
const previousName = ".spaceapp-restore-previous";
// The browser's profiles and recordings are volumes of their own mounted inside artifacts (INT5-C-F3): moving artifacts would
// take them into the folder a restore deletes, so artifacts is swapped one level down and these two are never moved.
const browserVolumes = ["browser-profiles", "browser-evidence"];
const restoreArgs = ["--no-owner", "--no-acl", "--single-transaction", "--exit-on-error"];
// Each database is restored into an emptied public schema instead of pg_restore --clean: tables a newer SpaceApp added that
// reference tables in the dump no longer block their drop, so a backup made by an older version restores (1.1.7 review,
// Claude F6). The pre-restore copy covers a restore that fails after the schema was emptied.
const emptySchemaSql = "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;";
const emptySchemaArgs = (databaseName) => ["--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1", `--dbname=${databaseName}`, `--command=${emptySchemaSql}`];
async function restoreDatabase(databaseName, dump, env) {
  await runCommand("psql", emptySchemaArgs(databaseName), { env });
  await runCommand("pg_restore", [...restoreArgs, `--dbname=${databaseName}`, dump], { env });
}
// Exit code of a restore that changed nothing or put everything back: the launcher may start SpaceApp again (1.1.8).
export const RESTORE_UNCHANGED_EXIT = 3;

/** A restore failure after which the installation is exactly as it was before the restore. */
export class RestoreUnchangedError extends Error {}

export async function selectLatestBackup(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory() && backupNamePattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const latest = candidates.at(-1);
  if (!latest) throw new Error("No portable SpaceApp backup was found.");
  return join(root, latest);
}

export async function selectBackup(root, backupId) {
  if (!backupNamePattern.test(backupId)) {
    throw new Error("Portable backup identifier is invalid.");
  }
  const backupRoot = resolve(root);
  const backupDirectory = resolve(backupRoot, backupId);
  if (!backupDirectory.startsWith(`${backupRoot}${sep}`)) {
    throw new Error("Portable backup path escaped the backup root.");
  }
  const backupStat = await lstat(backupDirectory);
  if (!backupStat.isDirectory() || backupStat.isSymbolicLink()) {
    throw new Error("Portable backup target must be a real directory.");
  }
  return backupDirectory;
}

export async function validateBackupManifest(backupDirectory) {
  if (!backupNamePattern.test(basename(backupDirectory))) {
    throw new Error("Portable backup directory name is invalid.");
  }
  const manifestPath = join(backupDirectory, "manifest.json");
  const manifestStat = await stat(manifestPath);
  if (!manifestStat.isFile() || manifestStat.size > 64 * 1024) {
    throw new Error("Portable backup manifest is invalid.");
  }
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  // Version 1 has the three required files; version 2 may add the Temporal database dumps.
  const names = typeof manifest?.files === "object" && manifest.files !== null ? Object.keys(manifest.files) : [];
  const allowed = manifest?.schemaVersion === 2 ? [...requiredBackupFiles, ...optionalBackupFiles] : requiredBackupFiles;
  if (
    manifest?.format !== "spaceapp-portable-backup" ||
    (manifest?.schemaVersion !== 1 && manifest?.schemaVersion !== 2) ||
    !Number.isFinite(Date.parse(manifest?.createdAt)) ||
    !requiredBackupFiles.every((name) => names.includes(name)) ||
    !names.every((name) => allowed.includes(name))
  ) {
    throw new Error("Portable backup manifest has an unsupported format.");
  }
  for (const name of names) {
    const expected = manifest.files[name];
    if (
      !expected ||
      !/^[a-f0-9]{64}$/.test(expected.sha256) ||
      !Number.isSafeInteger(expected.size) ||
      expected.size < 0
    ) {
      throw new Error(`Portable backup manifest entry ${name} is invalid.`);
    }
    const actual = await createFileRecord(join(backupDirectory, name));
    if (actual.sha256 !== expected.sha256 || actual.size !== expected.size) {
      throw new Error(`Portable backup checksum validation failed for ${name}.`);
    }
  }
  return manifest;
}

export async function restorePortableBackup(options = {}) {
  const state = { changed: false };
  try {
    return await restoreBackup(options, state);
  } catch (error) {
    // Anything that fails before the first database is restored leaves the installation untouched.
    if (state.changed || error instanceof RestoreUnchangedError) throw error;
    throw new RestoreUnchangedError(`${error instanceof Error ? error.message : String(error)} Nothing was changed.`);
  }
}

async function restoreBackup({
  env = process.env,
  stdout = process.stdout,
  inputRoot = "/backups",
  backupId = "",
  confirmation = "",
  dataRoot = "/var/lib/spaceapp",
  memoryRoot = "/var/lib/spaceapp/memory"
} = {}, state = { changed: false }) {
  if (confirmation !== "RESTORE") {
    throw new Error("Portable restore requires explicit RESTORE confirmation.");
  }
  const backupRoot = resolve(inputRoot);
  const backupDirectory = await selectBackup(backupRoot, backupId);
  const manifest = await validateBackupManifest(backupDirectory);
  await validateTarArchive(join(backupDirectory, "data.tar.gz"));
  await validateTarArchive(join(backupDirectory, "memory.tar.gz"));

  // Files are extracted next to the live data first and swapped in only after every database restored (external
  // review 2026-10-16). Each database restores in its own transaction, so before the first one the current databases
  // are copied aside: when a later database or the file swap fails, every database restored so far and the files go
  // back to how they were (run-spaceapp 1.1.7 review). Staging stays on each root's own filesystem: the memory root
  // can be a separate volume.
  const dataStaging = join(dataRoot, stagingName);
  const memoryStaging = join(memoryRoot, stagingName);
  const rollbackDirectory = join(dataRoot, rollbackName);
  const artifactsRoot = join(dataRoot, "artifacts");
  const stagedArtifacts = join(dataStaging, "artifacts");
  const restored = [];
  let swapped = null;
  let keepRollback = false;
  try {
    for (const [archive, staging] of [["data.tar.gz", dataStaging], ["memory.tar.gz", memoryStaging]]) {
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { mode: 0o700 });
      await runCommand("tar", [
        "--extract",
        "--gzip",
        `--file=${join(backupDirectory, archive)}`,
        `--directory=${staging}`,
        "--no-same-owner",
        "--no-same-permissions"
      ]);
    }

    const database = parseDatabaseEnvironment(await readDatabaseUrl(env));
    const postgresEnv = (databaseName) => ({ ...env, ...database.env, PGDATABASE: databaseName });
    const restores = [[database.databaseName, "database.dump"], ...optionalBackupFiles
      .filter((name) => manifest.files[name])
      .map((name) => [name.replace(/\.dump$/, ""), name])];
    const present = new Set([database.databaseName, ...(await runCommand("psql", [
      "--no-psqlrc", "--tuples-only", "--no-align",
      `--command=SELECT datname FROM pg_database WHERE datname IN (${temporalDatabases.map((name) => `'${name}'`).join(", ")}) ORDER BY datname`,
      ...database.args
    ], { env: postgresEnv(database.databaseName), capture: true })).split(/\r?\n/).filter((name) => temporalDatabases.includes(name))]);
    // Every database of the backup must exist here before anything changes: a backup with workflow history (Temporal) on an
    // installation without Temporal (profile small) is refused with the way forward (1.1.7 review, Claude F2).
    const absent = restores.map(([databaseName]) => databaseName).filter((databaseName) => !present.has(databaseName));
    if (absent.length) {
      throw new RestoreUnchangedError([
        `This backup holds workflow history (${absent.join(", ")}) that this installation has no database for: it runs without`,
        "workflows (profile small). Nothing was changed. Install the medium or large profile, for example",
        "'npx --yes run-spaceapp@latest install --profile medium', and run the restore again."
      ].join("\n"));
    }
    // Files a failed restore could not put back are the owner's only copy: never delete them to start another restore.
    for (const root of [dataRoot, artifactsRoot, memoryRoot]) {
      const left = await readdir(join(root, previousName)).catch(() => []);
      if (left.length) {
        throw new RestoreUnchangedError(`${join(root, previousName)} holds files an earlier restore could not put back. Move them back into ${root} (or delete the folder once they are not needed) and run the restore again. Nothing was changed.`);
      }
    }
    await rm(rollbackDirectory, { recursive: true, force: true });
    await mkdir(rollbackDirectory, { mode: 0o700 });
    for (const [databaseName] of restores) {
      if (!present.has(databaseName)) continue;
      await runCommand("pg_dump", [
        "--format=custom",
        "--no-owner",
        "--no-acl",
        `--file=${join(rollbackDirectory, `${databaseName}.dump`)}`,
        `--dbname=${databaseName}`
      ], { env: postgresEnv(databaseName) });
    }

    state.changed = true;
    try {
      for (const [databaseName, dump] of restores) {
        // Recorded before it changes: the schema is emptied before pg_restore, so a database whose restore fails needs its copy back too.
        restored.push(databaseName);
        await restoreDatabase(databaseName, join(backupDirectory, dump), postgresEnv(databaseName));
      }
      // The journal exists before the first move, so a swap that fails part way is undone too (1.1.9 in-app review, Codex #2).
      swapped = {};
      const nested = await stat(artifactsRoot).then((entry) => entry.isDirectory(), () => false);
      await swapEntries(dataRoot, dataStaging, new Set(["memory", stagingName, rollbackName, ...(nested ? ["artifacts"] : []), ...hostSecretEntries]), (swap) => { swapped.data = swap; });
      if (nested) {
        await mkdir(stagedArtifacts, { recursive: true });
        await swapEntries(artifactsRoot, stagedArtifacts, new Set(browserVolumes), (swap) => { swapped.artifacts = swap; });
        // The backup's recordings join the ones here, never over them; an undone restore leaves the copied ones (no loss).
        await cp(join(stagedArtifacts, "browser-evidence"), join(artifactsRoot, "browser-evidence"), { recursive: true, force: false })
          .catch((error) => { if (error.code !== "ENOENT") throw error; });
      }
      await swapEntries(memoryRoot, memoryStaging, new Set([stagingName]), (swap) => { swapped.memory = swap; });
    } catch (error) {
      const fileProblem = swapped ? await undoSwap(swapped).then(() => null, (undoError) => undoError) : null;
      const stillRestored = [];
      for (const databaseName of [...restored].reverse()) {
        if (!present.has(databaseName)) { stillRestored.push(databaseName); continue; }
        try {
          await restoreDatabase(databaseName, join(rollbackDirectory, `${databaseName}.dump`), postgresEnv(databaseName));
        } catch {
          stillRestored.push(databaseName);
        }
      }
      const reason = error instanceof Error ? error.message : String(error);
      if (!stillRestored.length && !fileProblem) {
        throw new RestoreUnchangedError(`Restore failed (${reason}). Every database and file was put back as it was before the restore.`);
      }
      keepRollback = true;
      const steps = stillRestored.map((databaseName) => present.has(databaseName)
        ? `psql --dbname=${databaseName} --command="${emptySchemaSql}" && pg_restore ${restoreArgs.join(" ")} --dbname=${databaseName} ${join(rollbackDirectory, `${databaseName}.dump`)}`
        : `(no copy: ${databaseName} did not exist before the restore)`);
      throw new Error([
        `Restore failed (${reason}) and could not be fully undone.`,
        ...stillRestored.map((databaseName) => `${databaseName} is at the backup's state, not at its state before the restore.`),
        ...(fileProblem ? [`The files could not be put back (${fileProblem.message}); the replaced files are in ${join(dataRoot, previousName)}, ${join(artifactsRoot, previousName)} and ${join(memoryRoot, previousName)}: move them back before running the restore again.`] : []),
        "To finish the restore instead, run the same restore again: it restores every database and the files from the backup.",
        "To put a database back as it was before the restore, run in the core container, with its database connection:",
        ...steps
      ].join("\n"));
    }
    for (const swap of Object.values(swapped)) await rm(swap.previous, { recursive: true, force: true });
  } finally {
    await rm(dataStaging, { recursive: true, force: true });
    await rm(memoryStaging, { recursive: true, force: true });
    if (!keepRollback) await rm(rollbackDirectory, { recursive: true, force: true });
  }
  await setTreeOwnership(dataRoot, 10001, 10001);
  stdout.write(`Backup restored: ${basename(backupDirectory)} (${manifest.createdAt})\n`);
  return backupDirectory;
}

export async function validateTarArchive(path) {
  const child = spawn("tar", ["--list", "--gzip", `--file=${path}`], { stdio: ["ignore", "pipe", "inherit"] });
  let unsafe = false;
  // Line by line, never held whole: a 4 MB cap on the listing refused every backup past about 40,000 files.
  const scan = async () => {
    for await (const entry of createInterface({ input: child.stdout })) {
      const normalized = entry.replace(/^\.\//, "");
      if (normalized.startsWith("/") || normalized.split("/").includes("..")) unsafe = true;
    }
  };
  const [[code, signal]] = await Promise.all([once(child, "close"), scan()]);
  if (code !== 0) throw new Error(`tar failed (${code ?? signal}).`);
  if (unsafe) throw new Error("Portable backup archive contains an unsafe path.");
}

// Moves the current entries of root aside into root/.spaceapp-restore-previous and the staged ones in; every move is
// recorded in the journal handed to begin before it starts, so undoSwap can reverse a swap that failed part way.
async function swapEntries(root, staging, preserved, begin) {
  const previous = join(root, previousName);
  const swap = { root, previous, movedOut: [], movedIn: [] };
  begin(swap);
  await rm(previous, { recursive: true, force: true });
  await mkdir(previous, { mode: 0o700 });
  for (const entry of await readdir(root)) {
    if (preserved.has(entry) || entry === previousName) continue;
    await rename(join(root, entry), join(previous, entry));
    swap.movedOut.push(entry);
  }
  for (const entry of await readdir(staging)) {
    if (preserved.has(entry)) continue;
    await rename(join(staging, entry), join(root, entry));
    swap.movedIn.push(entry);
  }
}

async function undoSwap({ data, artifacts, memory }) {
  for (const swap of [memory, artifacts, data].filter(Boolean)) {
    for (const entry of swap.movedIn) await rm(join(swap.root, entry), { recursive: true, force: true });
    for (const entry of swap.movedOut) await rename(join(swap.previous, entry), join(swap.root, entry));
    await rm(swap.previous, { recursive: true, force: true });
  }
}

function parseArguments(argv) {
  let inputRoot = "/backups";
  let backupId = "";
  let confirmation = "";
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--input" && argv[index + 1]) {
      inputRoot = argv[index + 1];
      index += 1;
      continue;
    }
    if (argument === "--backup-id" && argv[index + 1]) {
      backupId = argv[index + 1];
      index += 1;
      continue;
    }
    if (argument === "--confirm" && argv[index + 1]) {
      confirmation = argv[index + 1];
      index += 1;
      continue;
    }
    throw new Error("Usage: portable-restore.mjs --input /backups --backup-id <id> --confirm RESTORE");
  }
  return { inputRoot, backupId, confirmation };
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  try {
    await restorePortableBackup(parseArguments(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : "Portable restore failed."}\n`);
    process.exitCode = error instanceof RestoreUnchangedError ? RESTORE_UNCHANGED_EXIT : 1;
  }
}
