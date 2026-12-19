// SpaceApp Native: a public install asks a credential agent on <run>/credentials.sock for CLI logins (createPublicCredentialHost);
// the Docker image runs its own, the desktop runs this one on the owner's CLIs. One JSON request line in, one JSON answer line out.
import { chmodSync, lstatSync, realpathSync, unlinkSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { childProcessEnv } from "./child-process-env.js";
import { execFile } from "./safe-child-process.js";
import { credentialAgentSocket } from "./windows-cli.js";

// shortcut: only the login checks the desktop adapter answers; Nous turns, OpenCode text and credential-install answer
// "bad-request" until the adapter runs them (Phase 4, later slices).
const actions = new Set(["credential-status", "credential-observation", "credential-smoke"]);
const wrapper = /^[a-z][a-z0-9-]{0,40}-vscode-parity$/;
const ACTION_TIMEOUT_MS = 190_000;

export interface CredentialAnswer { exitCode: number; stdout: string }

export function runCredentialAction(request: unknown, commandPath: string): Promise<CredentialAnswer> {
  const { command, action, ...extra } = (request ?? {}) as Record<string, unknown>;
  if (typeof command !== "string" || !wrapper.test(command) || typeof action !== "string" || !actions.has(action) || Object.keys(extra).length) {
    return Promise.resolve({ exitCode: 64, stdout: "FAILED bad-request\n" });
  }
  return new Promise((resolve) => {
    execFile(join(commandPath, command), [action], { env: childProcessEnv(), encoding: "utf8", timeout: ACTION_TIMEOUT_MS, maxBuffer: 16 * 1024 }, (error, stdout) => {
      const code = (error as { code?: unknown } | null)?.code;
      resolve({ exitCode: !error ? 0 : typeof code === "number" ? code : 1, stdout: String(stdout ?? "").slice(0, 4096) });
    }).stdin?.end();
  });
}

export async function startDesktopCredentialAgent(socketPath: string, commandPath: string): Promise<Server> {
  const stale = (() => { try { return lstatSync(socketPath); } catch { return null; } })();
  if (stale?.isSocket()) unlinkSync(socketPath);
  else if (stale) throw new Error(`Refusing to replace non-socket path ${socketPath}.`);
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    let body = "";
    let started = false;
    socket.setEncoding("utf8");
    socket.setTimeout(ACTION_TIMEOUT_MS + 20_000, () => socket.destroy());
    socket.on("error", () => undefined);
    const start = async () => {
      if (started) return;
      started = true;
      let request: unknown = null;
      try { request = JSON.parse(body.split("\n", 1)[0] ?? ""); } catch { /* answered as a bad request */ }
      socket.end(`${JSON.stringify(await runCredentialAction(request, commandPath))}\n`);
    };
    socket.on("data", (chunk: string) => {
      if (started) return;
      body += chunk;
      if (body.length > 64 * 1024) socket.destroy();
      else if (body.includes("\n")) void start();
    });
    socket.on("end", () => void start());
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(socketPath, resolve));
  // A Windows pipe has an ACL, not a mode; its name is new at every launch.
  if (process.platform !== "win32") chmodSync(socketPath, 0o600);
  return server;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const paneHostSocket = process.env.SPACE_CLI_HOST_SOCKET;
  const commandPath = process.env.SPACE_CLI_COMMAND_PATH;
  if (!paneHostSocket || !commandPath) {
    process.stderr.write("desktop credential agent: SPACE_CLI_HOST_SOCKET and SPACE_CLI_COMMAND_PATH are required\n");
    process.exit(2);
  }
  // The API looks for the agent next to the pane host socket.
  startDesktopCredentialAgent(credentialAgentSocket(paneHostSocket), commandPath).catch((error: Error) => {
    process.stderr.write(`desktop credential agent: ${error.message}\n`);
    process.exit(1);
  });
}
