import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  chmod,
  lchown,
  lstat,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import process from "node:process";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const backupNamePattern = /^spaceapp-backup-\d{8}T\d{9}Z$/;

export function createBackupId(now = new Date()) {
  return `spaceapp-backup-${now.toISOString().replace(/[-:.]/g, "")}`;
}

export function parseDatabaseEnvironment(connectionString) {
  const parsed = new URL(connectionString);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("SpaceApp database URL must use postgresql://.");
  }
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!parsed.hostname || !parsed.username || !databaseName || databaseName.includes("/")) {
    throw new Error("SpaceApp database URL is incomplete.");
  }
  const env = {
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || "5432",
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: databaseName
  };
  const sslMode = parsed.searchParams.get("sslmode");
  if (sslMode) env.PGSSLMODE = sslMode;
  return {
    databaseName,
    env,
    args: [`--dbname=${databaseName}`]
  };
}

export async function readDatabaseUrl(env = process.env) {
  if (env.SPACE_DATABASE_URL) return env.SPACE_DATABASE_URL;
  const file = env.SPACE_DATABASE_URL_FILE;
  if (!file) throw new Error("SPACE_DATABASE_URL or SPACE_DATABASE_URL_FILE is required.");
  const value = (await readFile(file, "utf8")).trim();
  if (!value) throw new Error("SpaceApp database URL secret is empty.");
  return value;
}

export async function createFileRecord(path) {
  const digest = createHash("sha256");
  // 1 MB pieces: a Windows folder reads 19 MB/s with them, 12 MB/s with the default 64 KB.
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
    digest.update(chunk);
  }
  return {
    sha256: digest.digest("hex"),
    size: (await stat(path)).size
  };
}

export async function runCommand(command, args, {
  env = process.env,
  capture = false,
  maxOutputBytes = 1024 * 1024
} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      shell: false,
      stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"]
    });
    let output = "";
    if (capture) {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        output += chunk;
        if (Buffer.byteLength(output, "utf8") > maxOutputBytes) {
          child.kill("SIGTERM");
          reject(new Error(`${command} output exceeded the safety limit.`));
        }
      });
    }
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`${command} failed (${code ?? signal}).`));
      }
    });
  });
}

// pg_dump writes 4 KB at a time, and each write to a Windows folder in Docker Desktop is a slow round trip (measured
// 1.7 MB/s against 29 MB/s in 1 MB writes) while the writers are paused. The stream joins the waiting pieces.
// The checksum is of what was sent, taken on the way: reading 9 GB back took 12 more minutes of that pause.
export async function runCommandToFile(command, args, path, { env = process.env } = {}) {
  const child = spawn(command, args, { env, shell: false, stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} failed (${code ?? signal}).`)));
  });
  const digest = createHash("sha256");
  let size = 0;
  await Promise.all([exited, pipeline(child.stdout, async function* (chunks) {
    for await (const chunk of chunks) {
      digest.update(chunk);
      size += chunk.length;
      yield chunk;
    }
  }, createWriteStream(path, { highWaterMark: 8 * 1024 * 1024 }))]);
  if ((await stat(path)).size !== size) throw new Error(`${path} was not written completely.`);
  return { sha256: digest.digest("hex"), size };
}

// Integration secrets kept in the data root stay on their host: backups leave them out and a
// restore keeps the current ones, so a backup never carries the Google OAuth client or bot tokens.
export const hostSecretEntries = ["google-oauth.json", "telegram"];

// Temporal's own databases (temporalio/auto-setup defaults) exist only with the workflows profile. They are
// dumped with the app database so a restore brings back workflow histories of the same moment.
export const temporalDatabases = ["temporal", "temporal_visibility"];
export const requiredBackupFiles = ["database.dump", "data.tar.gz", "memory.tar.gz"];
// The writers are paused during the dumps: a paused process that holds a table lock would block pg_dump, and with it the
// whole installation, without end. pg_dump gives up after two minutes of waiting for a lock instead; the backup then fails
// and the launcher resumes the writers (1.1.7 review, Claude T1).
export const dumpLockWait = "--lock-wait-timeout=120000";
export const optionalBackupFiles = temporalDatabases.map((name) => `${name}.dump`);

export async function createPortableBackup({
  env = process.env,
  stdout = process.stdout,
  now = new Date(),
  backupRoot = "/backups",
  dataRoot = "/var/lib/spaceapp",
  memoryRoot = "/var/lib/spaceapp/memory"
} = {}) {
  const backupId = createBackupId(now);
  if (!backupNamePattern.test(backupId)) throw new Error("Generated backup identifier is invalid.");
  await mkdir(backupRoot, { recursive: true, mode: 0o700 });
  const backupRootStat = await stat(backupRoot);
  const target = join(backupRoot, backupId);
  await mkdir(target, { mode: 0o700 });

  try {
    const database = parseDatabaseEnvironment(await readDatabaseUrl(env));
    const databaseDump = join(target, "database.dump");
    const dataArchive = join(target, "data.tar.gz");
    const memoryArchive = join(target, "memory.tar.gz");
    const postgresEnv = { ...env, ...database.env };

    const files = {};
    files["database.dump"] = await runCommandToFile("pg_dump", [
      "--format=custom",
      "--no-owner",
      "--no-acl",
      dumpLockWait,
      ...database.args
    ], databaseDump, { env: postgresEnv });
    const present = (await runCommand("psql", [
      "--no-psqlrc", "--tuples-only", "--no-align",
      `--command=SELECT datname FROM pg_database WHERE datname IN (${temporalDatabases.map((name) => `'${name}'`).join(", ")}) ORDER BY datname`,
      ...database.args
    ], { env: postgresEnv, capture: true })).split(/\r?\n/).filter((name) => temporalDatabases.includes(name));
    for (const name of present) {
      files[`${name}.dump`] = await runCommandToFile("pg_dump", [
        "--format=custom",
        "--no-owner",
        "--no-acl",
        dumpLockWait,
        `--dbname=${name}`
      ], join(target, `${name}.dump`), { env: { ...postgresEnv, PGDATABASE: name } });
    }
    files["data.tar.gz"] = await runCommandToFile("tar", [
      "--create",
      "--gzip",
      "--file=-",
      `--directory=${dataRoot}`,
      "--exclude=./memory",
      "--exclude=./.spaceapp-restore-staging",
      "--exclude=./.spaceapp-restore-rollback",
      "--exclude=./.spaceapp-restore-previous",
      "--exclude=./artifacts/.spaceapp-restore-previous",
      "--exclude=./artifacts/browser-profiles",
      "--exclude=./browser-profiles",
      ...hostSecretEntries.map((name) => `--exclude=./${name}`),
      "."
    ], dataArchive);
    files["memory.tar.gz"] = await runCommandToFile("tar", [
      "--create",
      "--gzip",
      "--file=-",
      `--directory=${memoryRoot}`,
      "--exclude=./.spaceapp-restore-staging",
      "--exclude=./.spaceapp-restore-previous",
      "."
    ], memoryArchive);

    const manifest = {
      format: "spaceapp-portable-backup",
      schemaVersion: 2,
      createdAt: now.toISOString(),
      appVersion: env.SPACE_APP_VERSION || env.npm_package_version || "unknown",
      files
    };
    await writeFile(
      join(target, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600, flag: "wx" }
    );
    await setTreeOwnership(target, backupRootStat.uid, backupRootStat.gid);
    stdout.write(`Backup created: ${backupId}\n`);
    return target;
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}

export async function setTreeOwnership(path, uid, gid) {
  const item = await lstat(path);
  if (item.isDirectory()) {
    for (const entry of await readdir(path)) {
      await setTreeOwnership(join(path, entry), uid, gid);
    }
    await chmod(path, 0o700);
  } else if (!item.isSymbolicLink()) {
    // chmod follows a link: Chromium's dangling SingletonLock failed a restore after its data was in (review 2026-12-24).
    await chmod(path, 0o600);
  }
  try {
    await lchown(path, uid, gid);
  } catch (error) {
    if (error?.code !== "EPERM" && error?.code !== "EINVAL") throw error;
  }
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  await createPortableBackup().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Portable backup failed."}\n`);
    process.exitCode = 1;
  });
}
