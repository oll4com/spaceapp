#!/usr/bin/env node
/**
 * SpaceApp Native Φ1-4 part 3 (Nous decision Α, 18/12): the Windows pane host. The server's packages/cli-host/src/main.ts runs
 * every CLI through `/bin/sh -c 'stty -isig; exec …'`, which ConPTY lacks; changing it would need the live Linux host's guarded
 * restart, so Windows gets this entry over the same registry and server, with a direct ConPTY spawn. Linux and macOS keep main.ts.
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

export const spawnConpty: CliHostSpawn = (spec) => {
  const [file, args] = conptyCommand(spec);
  return spawn(file, args, { name: "xterm-256color", cols: spec.cols, rows: spec.rows, cwd: spec.cwd, env: spec.env, useConpty: true });
};

const positive = (name: string, fallback: number) => Math.max(1, Number.parseInt(process.env[name] ?? "", 10) || fallback);

export async function startDesktopPaneHost(socketPath: string, spawnPty: CliHostSpawn = spawnConpty): Promise<CliHostServer> {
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
