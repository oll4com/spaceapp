import { readFile } from "node:fs/promises";
import type { NousRootAction } from "@space/contracts";
import { redactMemoryText, SpaceConflictError } from "@space/runtime";
import { execFile } from "./safe-child-process.js";

// Root work through deploy/space-guard, which checks the protection PIN's grant itself (docs/agents/protection-pin.md).

/** The server's name in the guard's grants: this one, or `remote` when root listed it under `hosts` here. */
export async function rootGuardHost(remote?: string, path = "/etc/space-guard.json"): Promise<string> {
  let config: { host: string; hosts?: string[] };
  try { config = JSON.parse(await readFile(path, "utf8")) as typeof config; } catch { throw new SpaceConflictError("space-guard is not installed on this server; nothing ran."); }
  if (remote && !config.hosts?.includes(remote)) throw new SpaceConflictError(`space-guard on ${remote} is not connected to this server; nothing ran.`);
  return remote ?? config.host;
}

/** On another server the key's forced command is the guard itself, which splits this one line back into its arguments. */
export function rootGuardCommand(action: NousRootAction, args: readonly string[], remote?: string): [string, string[]] {
  if (!remote) return ["/usr/bin/sudo", ["-n", "/usr/local/sbin/space-guard", action, ...args]];
  return ["/usr/bin/ssh", ["-F", "/etc/space-guard.ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30",
    remote, [action, ...args].map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(" ")]];
}

/** Runs one action as root and returns its exit code and the end of its output (a decision's outcome holds 2,000 characters). */
export async function runRootGuard(action: NousRootAction, args: readonly string[], grant: unknown, remote?: string): Promise<{ code: number; text: string }> {
  const [file, argv] = rootGuardCommand(action, args, remote);
  const { code, output } = await new Promise<{ code: number; output: string }>((resolve) => {
    // Not promisify(execFile): that one runs in the exec helper, which gives no stdin for the grant.
    const child = execFile(file, argv, { timeout: 960_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => resolve(error ? { code: typeof error.code === "number" ? error.code : 1, output: stdout + stderr || error.message } : { code: 0, output: stdout + stderr }));
    // A command that ends before it reads the grant (no connection) says so with its exit code; the callback answers.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(JSON.stringify(grant ?? null));
  });
  const clean = redactMemoryText(output.trim());
  return { code, text: `Exit code ${code}.${clean.length > 1_500 ? ` The last 1500 of ${clean.length} characters (send the output to a file to keep it all):` : ""}\n${clean.slice(-1_500)}` };
}
