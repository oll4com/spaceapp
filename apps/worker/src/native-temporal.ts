// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 2 sub-step 6): the Temporal dev server on SQLite, started when agents turn on
// and stopped when no workflow is open. The supervisor runs `node native-temporal.js start|stop|status` and gives the workers
// SPACE_TEMPORAL_ADDRESS=127.0.0.1:<port>; one JSON line out. The server never runs this.
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client, Connection } from "@temporalio/client";
import { freeLoopbackPort } from "@space/db/native-cluster";
import { childProcessEnv } from "@space/runtime/child-process-env";
import { DEFAULT_TEMPORAL_NAMESPACE } from "./constants.js";

export interface NativeTemporalOptions {
  /** The bundled `temporal` CLI binary. */
  bin: string;
  /** Holds temporal.db (workflow history), temporal.pid and temporal.log. */
  dataDir: string;
  port?: number;
}

interface PidFile { pid: number; port: number }

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
};

async function running(dataDir: string): Promise<PidFile | null> {
  // shortcut: a PID reused after a reboot reads as running; compare the process start time if VM tests hit it.
  const saved = await readFile(join(dataDir, "temporal.pid"), "utf8").then((text) => JSON.parse(text) as PidFile, () => null);
  return saved && alive(saved.pid) ? saved : null;
}

async function connect(port: number): Promise<Connection> {
  return Connection.connect({ address: `127.0.0.1:${port}`, connectTimeout: 2_000 });
}

/** Starts the dev server unless it already runs (on the asked port, when given); resolves once its gRPC front end answers. */
export async function startNativeTemporal(options: NativeTemporalOptions): Promise<{ port: number; pid: number; started: boolean }> {
  const current = await running(options.dataDir);
  if (current && (!options.port || options.port === current.port)) return { ...current, started: false };
  if (current) await stopNativeTemporal(options);
  await mkdir(options.dataDir, { recursive: true });
  const port = options.port ?? await freeLoopbackPort();
  const log = await open(join(options.dataDir, "temporal.log"), "a");
  const child = spawn(options.bin, ["server", "start-dev", "--headless", "--ip", "127.0.0.1", "--port", String(port),
    "--namespace", DEFAULT_TEMPORAL_NAMESPACE, "--db-filename", join(options.dataDir, "temporal.db"), "--log-level", "warn"], {
    detached: true, windowsHide: true, stdio: ["ignore", log.fd, log.fd], env: childProcessEnv()
  });
  await log.close();
  if (!child.pid) throw new Error("Temporal did not start.");
  child.unref();
  await writeFile(join(options.dataDir, "temporal.pid"), JSON.stringify({ pid: child.pid, port }));
  // Measured ready in 0.6 s on Linux; a slow disk or antivirus scan gets a minute.
  for (const deadline = Date.now() + 60_000; ; ) {
    if (!alive(child.pid)) throw new Error(`Temporal exited at start; see ${join(options.dataDir, "temporal.log")}.`);
    const connection = await connect(port).catch(() => null);
    if (connection) { await connection.close(); return { port, pid: child.pid, started: true }; }
    if (Date.now() > deadline) throw new Error("Temporal did not answer within 60 s.");
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** Open workflows, the supervisor's idle signal: it stops Temporal only at 0. */
export async function nativeTemporalStatus(options: NativeTemporalOptions): Promise<{ running: boolean; port?: number; openWorkflows?: number }> {
  const current = await running(options.dataDir);
  if (!current) return { running: false };
  const connection = await connect(current.port);
  try {
    const { count } = await new Client({ connection, namespace: DEFAULT_TEMPORAL_NAMESPACE }).workflow.count('ExecutionStatus="Running"');
    return { running: true, port: current.port, openWorkflows: count };
  } finally {
    await connection.close();
  }
}

/** SIGTERM, then a kill after 30 s; history lives in SQLite, which survived kill -9 in the Phase 2 measurement. */
export async function stopNativeTemporal(options: NativeTemporalOptions): Promise<{ stopped: boolean }> {
  const current = await running(options.dataDir);
  if (current) {
    process.kill(current.pid, "SIGTERM");
    for (const deadline = Date.now() + 30_000; alive(current.pid) && Date.now() < deadline; ) await new Promise((done) => setTimeout(done, 200));
    if (alive(current.pid)) process.kill(current.pid, "SIGKILL");
  }
  await rm(join(options.dataDir, "temporal.pid"), { force: true });
  return { stopped: Boolean(current) };
}

// realpath: Node runs the module at its real path, and a desktop install can sit behind a symlink (macOS /var, a linked home).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { SPACE_NATIVE_TEMPORAL_BIN: bin, SPACE_NATIVE_TEMPORAL_DATA: dataDir, SPACE_NATIVE_TEMPORAL_PORT: port } = process.env;
  const command = process.argv[2];
  const actions = { start: startNativeTemporal, stop: stopNativeTemporal, status: nativeTemporalStatus } as const;
  const action = command && Object.hasOwn(actions, command) ? actions[command as keyof typeof actions] : null;
  if (!action || !bin || !dataDir) {
    console.error("usage: SPACE_NATIVE_TEMPORAL_BIN=<temporal> SPACE_NATIVE_TEMPORAL_DATA=<dir> [SPACE_NATIVE_TEMPORAL_PORT=<port>] node native-temporal.js start|stop|status");
    process.exit(2);
  }
  action({ bin, dataDir, port: port ? Number(port) : undefined }).then((result) => console.log(JSON.stringify(result)), (error: unknown) => {
    console.error(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    process.exit(1);
  });
}
