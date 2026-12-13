import { cliAccountProfileRuntimeIds, type Pane } from "@space/contracts";
import { getSpaceRuntime } from "../../runtime/SpaceRuntime.js";

/** CLIs with account profiles: their panes pick an account ("main", a named profile or the Space Gateway pool). */
export function hasCliAccountProfiles(runtimeId: string | null | undefined): boolean {
  return Boolean(runtimeId) && (cliAccountProfileRuntimeIds as readonly string[]).includes(runtimeId!);
}

// Gemini kept its first key; every other CLI uses space.cli.<cli>.account-profile.
function storageKey(runtimeId: string): string {
  return runtimeId === "cli:gemini" ? "space.gemini.lastAccountProfileId" : `space.cli.${runtimeId.replace(/^cli:/, "")}.account-profile`;
}

/** The account this device last picked for a CLI's panes ("main" when none). */
export function readLastCliAccountProfileId(runtimeId: string): string {
  try {
    return getSpaceRuntime().platform.localStorage.getItem(storageKey(runtimeId)) || "main";
  } catch {
    return "main";
  }
}

export function writeLastCliAccountProfileId(runtimeId: string, profileId: string): void {
  try {
    getSpaceRuntime().platform.localStorage.setItem(storageKey(runtimeId), profileId);
  } catch {
    // Preference storage is optional.
  }
}

// The account a pane was opened for (the Job Copilot launch); its CLI takes it once, on its first start.
const newPaneAccounts = new Map<string, { runtimeId: string; profileId: string }>();

export function rememberNewPaneAccount(paneIds: readonly string[], runtimeId: string, profileId: string): void {
  for (const paneId of paneIds) newPaneAccounts.set(paneId, { runtimeId, profileId });
}

export function takeNewPaneAccount(paneId: string, runtimeId: string): string | null {
  const entry = newPaneAccounts.get(paneId);
  newPaneAccounts.delete(paneId);
  return entry?.runtimeId === runtimeId ? entry.profileId : null;
}

type CodexModelChoice = { modelId: string; reasoningEffort?: Pane["reasoningEffort"] };

/** The model and effort this device last ran on a Codex provider; a new pane and a switch to that provider start on it. */
export function readLastCodexModel(provider: string): CodexModelChoice | null {
  try {
    const saved = JSON.parse(getSpaceRuntime().platform.localStorage.getItem(`space.cli.codex.model.${provider}`) ?? "null") as Partial<CodexModelChoice> | null;
    return typeof saved?.modelId === "string" && saved.modelId
      ? { modelId: saved.modelId, ...(typeof saved.reasoningEffort === "string" ? { reasoningEffort: saved.reasoningEffort } : {}) }
      : null;
  } catch {
    return null;
  }
}

export function writeLastCodexModel(provider: string, { modelId, reasoningEffort }: { modelId: string; reasoningEffort?: string | null }): void {
  try {
    getSpaceRuntime().platform.localStorage.setItem(`space.cli.codex.model.${provider}`, JSON.stringify({ modelId, reasoningEffort }));
  } catch {
    // Preference storage is optional.
  }
}
