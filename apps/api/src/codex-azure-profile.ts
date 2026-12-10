import { basename } from "node:path";
import { promisify } from "node:util";
import { SpaceConflictError } from "@space/runtime";
import { codexDirectParityCommand } from "./cli-parity.js";
import { execFile } from "./safe-child-process.js";

export const codexAzureProfileId = "space-gateway-azure";
const run = promisify(execFile);

/** Probe the installed launcher before replacing the current conversation, including on a history resume. */
export async function assertCodexAzureReady(commandPath: string | null | undefined, operatorHost: boolean) {
  if (!operatorHost || !commandPath || basename(commandPath) !== codexDirectParityCommand) {
    throw new SpaceConflictError("Azure OpenAI is not configured on this Codex host.");
  }
  try {
    const { stdout } = await run(commandPath, ["azure-profile-ready"], { timeout: 5000, encoding: "utf8" });
    if (stdout.trim() === codexAzureProfileId) return;
  } catch { /* An older launcher rejects the readiness command. */ }
  throw new SpaceConflictError("The Codex launcher or Azure model catalog is not ready on this host. Your current conversation is unchanged.");
}
