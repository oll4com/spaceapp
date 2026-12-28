import { basename } from "node:path";
import { promisify } from "node:util";
import { SpaceConflictError } from "@space/runtime";
import { codexDirectParityCommand } from "./cli-parity.js";
import { execFile } from "./safe-child-process.js";

export const codexAzureProfileId = "space-gateway-azure";
// The provider menu's pins: one Azure resource or one ChatGPT account of Space Gateway (operator 17/12), by its gw_account id.
// format: id-prefix
const pinnedProfile = /^space-gateway-(azure|chatgpt)-([0-9a-f]{32})$/;
/** Azure, pooled or one pinned resource: Azure's catalog, readiness and TPM throttles apply. */
export const isCodexAzureProfile = (id: string | null | undefined) => id === codexAzureProfileId || pinnedProfile.exec(id ?? "")?.[1] === "azure";
/** A Codex profile the pane keeps (Azure or a pin); null is the Space Gateway pool. */
export const isCodexProviderProfile = (id: string | null | undefined) => id === codexAzureProfileId || pinnedProfile.test(id ?? "");
/** The launcher's --profile for a session (deploy/codex-vscode-parity). */
export function codexProfileArgs(id: string | null | undefined): string[] {
  const pin = pinnedProfile.exec(id ?? "");
  if (pin) return ["--profile", `${pin[1] === "azure" ? "azure" : "gateway"}@${pin[2]}`];
  return id === codexAzureProfileId ? ["--profile", "azure"] : [];
}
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
