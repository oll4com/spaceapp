#!/usr/bin/env node
/**
 * SpaceApp Native Φ1-4 part 3 (Nous decision Α, 18/12): the Windows pane host. The server's packages/cli-host/src/main.ts runs
 * every CLI through `/bin/sh -c 'stty -isig; exec …'`, which ConPTY lacks; changing it would need the live Linux host's guarded
 * restart, so Windows gets this entry over the same registry and server, with a direct ConPTY spawn, and macOS with its own stty path. Linux keeps main.ts.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node-pty";
import { CliHostSessionRegistry, createCliHostServer, defaultPaneHostSocket, type CliHostServer, type CliHostSpawn,
  type CliHostSpawnSpec } from "@space/cli-host";
import { cmdLauncherLine } from "./windows-cli.js";

/** What ConPTY starts: the CLI itself, or a `.cmd` launcher through cmd.exe (CreateProcess runs only executables). */
export function conptyCommand(spec: Pick<CliHostSpawnSpec, "command" | "args">, exists?: (path: string) => boolean): [string, string[] | string] {
  // shortcut: no ISIG to turn off under ConPTY; a CLI in raw mode reads Ctrl-C as 0x03 itself. Upgrade if one dies on Ctrl-C.
  const line = cmdLauncherLine(spec.command, spec.args, exists);
  return line === null ? [spec.command, spec.args] : ["cmd.exe", line];
}

// The API builds the pane's environment for a POSIX host: without these variables a Windows program (Node among them) ends at once
// with code 1, its PATH joins folders with ":", and its SHELL and temporary folders are POSIX paths.
const WINDOWS_VARIABLES = ["PATH", "TEMP", "TMP", "SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "USERPROFILE", "USERNAME", "HOMEDRIVE",
  "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles", "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS", "OS"];

/** The pane's environment with this computer's own Windows variables in place of the POSIX ones. */
export function conptyEnvironment(env: CliHostSpawnSpec["env"], host: NodeJS.ProcessEnv = process.env): CliHostSpawnSpec["env"] {
  const { SHELL: _shell, TMPDIR: _tmpdir, ...pane } = env;
  return { ...pane, ...Object.fromEntries(WINDOWS_VARIABLES.filter((name) => host[name] !== undefined).map((name) => [name, host[name]])) };
}

export const spawnConpty: CliHostSpawn = (spec) => {
  const [file, args] = conptyCommand(spec);
  const pty = spawn(file, args, { name: "xterm-256color", cols: spec.cols, rows: spec.rows, cwd: spec.cwd, env: conptyEnvironment(spec.env), useConpty: true });
  const resize = pty.resize.bind(pty);
  // node-pty throws on a pty that has exited, and the pane then shows that instead of the CLI's own last message.
  pty.resize = (cols, rows) => { try { resize(cols, rows); } catch { /* exited */ } };
  return pty;
};

/** macOS: as the server's node-pty-spawn.ts, whose /usr/bin/stty does not exist there (that file waits for a guarded host restart). */
export const spawnMac: CliHostSpawn = (spec) => spawn("/bin/sh", ["-c", '/bin/stty -isig; exec "$@"', "space-cli-host", spec.command, ...spec.args],
  { name: "xterm-256color", cols: spec.cols, rows: spec.rows, cwd: spec.cwd, env: spec.env });

const positive = (name: string, fallback: number) => Math.max(1, Number.parseInt(process.env[name] ?? "", 10) || fallback);

export async function startDesktopPaneHost(socketPath: string, spawnPty: CliHostSpawn = process.platform === "win32" ? spawnConpty : spawnMac): Promise<CliHostServer> {
  const inactiveSessionMs = positive("SPACE_CLI_HOST_INACTIVE_SESSION_MS", 30 * 60_000);
  const registry = new CliHostSessionRegistry({ spawn: spawnPty, outputBufferBytes: positive("SPACE_CLI_HOST_OUTPUT_BUFFER_BYTES", 8 * 1024 * 1024),
    inactiveSessionMs, terminalSessionRetentionMs: positive("SPACE_CLI_HOST_TERMINAL_RETENTION_MS", 3 * 60_000) });
  const server = await createCliHostServer({ socketPath, registry });
  const sweep = setInterval(() => { registry.reapInactiveSessions(Date.now(), inactiveSessionMs); registry.sweepStaleSessions(); }, 60_000);
  sweep.unref();
  // As main.ts: the server closes first so no exit events reach the API, then the CLIs go.
  return { socketPath: server.socketPath, close: async () => { clearInterval(sweep); await server.close(); registry.terminateAll(); } };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const server = await startDesktopPaneHost(process.env.SPACE_CLI_HOST_SOCKET || defaultPaneHostSocket("codex"));
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => void server.close().finally(() => process.exit(0)));
  process.stderr.write(`desktop-pane-host ready socket=${server.socketPath} pid=${process.pid}\n`);
}
