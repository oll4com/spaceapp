// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 2): the desktop's own Postgres 17 + pgvector cluster in the user's folder.
// The supervisor runs `node dist/native-cluster.js <command>`, passes the password from the OS keychain and reads one JSON line back.
import { execFile, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { appendFile, cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { uptime } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { childProcessEnv } from "@space/runtime";
import { applyPendingMigrations } from "./migration-runner.js";
import { loadMigrations } from "./migrations.js";

const execFileAsync = promisify(execFile);
const SUPERUSER = "space";
const DATABASE = "space";
// Technical bound: scheduled and pre-migration dumps kept; older ones are class-B records and go (record-retention rule).
export const NATIVE_BACKUPS_KEPT = 7;
// Small-machine settings (Phase 0 §7 budget 60–120 MB); TCP on loopback only, no Unix socket, logs rotate by weekday.
const NATIVE_SETTINGS = `
# SpaceApp Native
listen_addresses = '127.0.0.1'
unix_socket_directories = ''
max_connections = 60
shared_buffers = 32MB
max_wal_size = 256MB
logging_collector = on
log_directory = 'log'
log_filename = 'postgresql-%a.log'
log_truncate_on_rotation = on
log_rotation_age = 1d
log_rotation_size = 0
`;

export interface NativeClusterOptions {
  binDir: string;
  dataDir: string;
  password: string;
  /** A migrated data folder built by `template` on the same platform; copied instead of initdb + every migration. */
  templateDir?: string | null;
  backupsDir?: string | null;
  port?: number | null;
}

export interface NativeClusterStart {
  port: number;
  source: "existing" | "initdb" | "template";
  applied: string[];
  backup: string | null;
}

const bin = (options: NativeClusterOptions, name: string) => join(options.binDir, process.platform === "win32" ? `${name}.exe` : name);
const run = (options: NativeClusterOptions, name: string, args: string[], env: NodeJS.ProcessEnv = childProcessEnv()) =>
  execFileAsync(bin(options, name), args, { env, windowsHide: true, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });

export const nativeDatabaseUrl = (password: string, port: number, database = DATABASE) =>
  `postgresql://${SUPERUSER}:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}`;

export async function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address && typeof address === "object" ? resolve(address.port) : reject(new Error("No loopback port."))));
    });
  });
}

/** Creates the data folder once. Built beside it and renamed, so a crash or power cut never leaves a half-made cluster in place. */
export async function initNativeCluster(options: NativeClusterOptions): Promise<NativeClusterStart["source"]> {
  if (existsSync(join(options.dataDir, "PG_VERSION"))) return "existing";
  if (options.password.length < 16) throw new Error("The database password must be at least 16 characters.");
  const building = `${options.dataDir}.building`;
  await rm(building, { recursive: true, force: true });
  await mkdir(dirname(options.dataDir), { recursive: true });
  let source: "initdb" | "template" = "initdb";
  if (options.templateDir && existsSync(join(options.templateDir, "PG_VERSION"))) {
    await cp(options.templateDir, building, { recursive: true });
    await rm(join(building, "postmaster.pid"), { force: true });
    // Single-user mode: the template's throwaway password is replaced before any network listener exists.
    source = await singleUser(options, building, `ALTER ROLE ${SUPERUSER} PASSWORD ${pg.escapeLiteral(options.password)};`).then(() => "template" as const, async (error: Error) => {
      // An elevated Windows administrator: postgres --single refuses, initdb drops the rights itself, so only the first start is slower.
      if (!/administrative permissions/.test(error.message)) throw error;
      await rm(building, { recursive: true, force: true });
      return "initdb" as const;
    });
  }
  if (source === "initdb") {
    const pwfile = `${options.dataDir}.pw`;
    await writeFile(pwfile, options.password, { mode: 0o600 });
    try {
      await run(options, "initdb", ["-D", building, "-U", SUPERUSER, "-A", "scram-sha-256", `--pwfile=${pwfile}`, "-E", "UTF8", "--no-locale", "--no-instructions"]);
    } finally {
      await rm(pwfile, { force: true });
    }
    await appendFile(join(building, "postgresql.conf"), NATIVE_SETTINGS);
  }
  await rename(building, options.dataDir);
  return source;
}

function singleUser(options: NativeClusterOptions, dataDir: string, sql: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin(options, "postgres"), ["--single", "-D", dataDir, "-j", DATABASE], { env: childProcessEnv(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 && !/\bERROR:/.test(output) ? resolve() : reject(new Error(`postgres --single failed (${code}): ${output.slice(-2000)}`))));
    child.stdin.end(`${sql}\n\n`);
  });
}

/** Starts the cluster (initdb or template on first run), dumps it before pending migrations, then migrates. Postgres's own
 * postmaster.pid is the single-run lock, and WAL replay after a crash or power cut happens inside its start. */
export async function startNativeCluster(options: NativeClusterOptions): Promise<NativeClusterStart> {
  const source = await initNativeCluster(options);
  const port = options.port ?? await freeLoopbackPort();
  // Beside the data folder: inside it, the open log blocks crash recovery's fsync pass on Windows for 30 s (sharing violation).
  const startupLog = `${options.dataDir}.startup.log`;
  // The last postmaster's cmd.exe may still hold it for a moment on Windows (an unexplained failed restart, public-host 18/12).
  await rm(startupLog, { force: true, maxRetries: 10, retryDelay: 200 });
  await removeStalePidFile(options.dataDir);
  await pgCtlStart(options, ["start", "-D", options.dataDir, "-l", startupLog, "-w", "-t", "120", "-o", `-p ${port}`], startupLog);
  await ensureDatabase(options.password, port);
  const client = new pg.Client({ connectionString: nativeDatabaseUrl(options.password, port) });
  await client.connect();
  try {
    const migrations = await loadMigrations();
    const recorded = await client.query<{ id: string }>("SELECT id FROM space_schema_migrations").then((result) => new Set(result.rows.map((row) => row.id)), () => null);
    const pending = migrations.some((migration) => !recorded?.has(migration.id));
    const backup = recorded && pending ? await backupNativeCluster({ ...options, port }, "pre-migrate") : null;
    const { applied } = await applyPendingMigrations(client, migrations);
    return { port, source, applied, backup };
  } finally {
    await client.end();
  }
}

/** A postmaster.pid written before the machine's last boot is stale: no postmaster survives a reboot or power cut, and its
 * PID may now belong to another process of the user, which makes Postgres refuse to start. Line 3 is the start time. */
export async function removeStalePidFile(dataDir: string, bootTime = Date.now() / 1000 - uptime()): Promise<boolean> {
  const file = join(dataDir, "postmaster.pid");
  const started = Number(await readFile(file, "utf8").then((text) => text.split("\n")[2], () => undefined));
  if (!(started > 0) || started >= bootTime) return false;
  await rm(file, { force: true });
  return true;
}

/** On Windows the postmaster inherits pg_ctl's stdio handles and keeps them open, so a pipe never closes: wait for pg_ctl's exit. */
function pgCtlStart(options: NativeClusterOptions, args: string[], startupLog: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin(options, "pg_ctl"), args, { env: childProcessEnv(), stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) return resolve();
      void readFile(startupLog, "utf8").catch(() => "").then((log) => reject(new Error(`pg_ctl start failed (${code}): ${log.slice(-2000)}`)));
    });
  });
}

/** Created over the first connection, not in single-user mode, which an elevated Windows administrator cannot run; a crash
 * between initdb and this point only means the next start creates it. */
async function ensureDatabase(password: string, port: number): Promise<void> {
  const client = new pg.Client({ connectionString: nativeDatabaseUrl(password, port, "postgres") });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [DATABASE]);
    if (!rowCount) await client.query(`CREATE DATABASE ${DATABASE}`);
  } finally {
    await client.end();
  }
}

export async function stopNativeCluster(options: NativeClusterOptions): Promise<void> {
  if (!existsSync(join(options.dataDir, "postmaster.pid"))) return;
  await run(options, "pg_ctl", ["stop", "-D", options.dataDir, "-m", "fast", "-w", "-t", "120"]);
}

/** pg_dump custom format; the password goes in the environment, never argv (process lists). */
export async function backupNativeCluster(options: NativeClusterOptions & { port: number }, label = "scheduled"): Promise<string> {
  const dir = options.backupsDir ?? join(dirname(options.dataDir), "backups");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `space-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}-${label}.dump`);
  await run(options, "pg_dump", ["-h", "127.0.0.1", "-p", String(options.port), "-U", SUPERUSER, "-d", DATABASE, "-Fc", "-f", file],
    { ...childProcessEnv(), PGPASSWORD: options.password });
  const dumps = (await readdir(dir)).filter((name) => /^space-\d{8}T\d{6}-[a-z-]+\.dump$/.test(name)).sort();
  for (const old of dumps.slice(0, Math.max(0, dumps.length - NATIVE_BACKUPS_KEPT))) await rm(join(dir, old), { force: true });
  return file;
}

/** CI: a migrated data folder for one platform, shipped so the first launch copies it instead of running every migration. */
export async function buildNativeTemplate(options: NativeClusterOptions): Promise<void> {
  if (existsSync(options.dataDir)) throw new Error(`${options.dataDir} already exists.`);
  await startNativeCluster({ ...options, templateDir: null });
  await stopNativeCluster(options);
  await rm(join(options.dataDir, "log"), { recursive: true, force: true });
  await rm(`${options.dataDir}.startup.log`, { force: true });
}

function optionsFromEnv(env: NodeJS.ProcessEnv): NativeClusterOptions {
  const need = (name: string) => env[name] || (() => { throw new Error(`${name} is required.`); })();
  return {
    binDir: need("SPACE_NATIVE_PG_BIN"),
    dataDir: need("SPACE_NATIVE_PG_DATA"),
    password: need("SPACE_NATIVE_DB_PASSWORD"),
    templateDir: env.SPACE_NATIVE_PG_TEMPLATE || null,
    backupsDir: env.SPACE_NATIVE_PG_BACKUPS || null,
    port: env.SPACE_NATIVE_PG_PORT ? Number(env.SPACE_NATIVE_PG_PORT) : null
  };
}

async function main(command: string | undefined): Promise<unknown> {
  const options = optionsFromEnv(process.env);
  if (command === "start") return startNativeCluster(options);
  if (command === "stop") return stopNativeCluster(options).then(() => ({ stopped: true }));
  if (command === "backup") {
    if (!options.port) throw new Error("SPACE_NATIVE_PG_PORT (the running cluster's port) is required.");
    return { backup: await backupNativeCluster({ ...options, port: options.port }) };
  }
  if (command === "restore") {
    const [backupDir, docsRoot, varRoot] = process.argv.slice(3);
    if (!options.port || !backupDir || !docsRoot || !varRoot) throw new Error("Usage: native-cluster.js restore <backup dir> <docs root> <var root> (SPACE_NATIVE_PG_PORT set).");
    const { restoreNativePortableBackup } = await import("./native-restore.js");
    return restoreNativePortableBackup({ ...options, port: options.port }, { backupDir, docsRoot, varRoot });
  }
  if (command === "template") return buildNativeTemplate(options).then(() => ({ template: options.dataDir }));
  throw new Error("Usage: native-cluster.js start|stop|backup|restore|template (settings in SPACE_NATIVE_* environment).");
}

// realpath: Node runs the module at its real path, and a desktop install can sit behind a symlink (macOS /var, a linked home).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv[2]).then((result) => console.log(JSON.stringify(result)), (error: unknown) => {
    console.error(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    process.exitCode = 1;
  });
}
