import { azureModelOptions, gatewayModelDisabled } from "@space/contracts";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { CodexAppServerSocketModelOption } from "@space/codex-app-server";
import { cliModelReasoningEffortSchema } from "./codex-model-settings.js";
import { codexDirectParityCodexHome } from "./cli-parity.js";

/** Codex holds its startup catalog in memory; only the operator's Azure model settings use the refreshed snapshot. */
export const codexAzureCatalogFile = join(codexDirectParityCodexHome,
  process.env.SPACE_INSTANCE === "dev" ? "azure-models.dev.json" : "azure-models.json");

export function createCodexAzureCatalog(file = codexAzureCatalogFile, policy: () => string[] = () => []) {
  let loaded: { policy: string; inode: number; modified: number; size: number; models: CodexAppServerSocketModelOption[] } | undefined;
  return async (native: CodexAppServerSocketModelOption[]) => {
    const disabled = policy(), key = JSON.stringify(disabled);
    const fallback = () => (loaded?.policy === key ? loaded.models : undefined) ?? azureModelOptions(native.filter(row => !gatewayModelDisabled(row.id, disabled)));
    try {
      // Size too: a quick replace can reuse the old inode within the same mtime tick (public suite 19/12).
      const { ino, mtimeMs, size } = await stat(file);
      if (ino !== loaded?.inode || mtimeMs !== loaded.modified || size !== loaded.size || key !== loaded.policy) {
        const raw = JSON.parse(await readFile(file, "utf8"));
        if (!Array.isArray(raw.models) || !raw.models.length) return fallback();
        const models: CodexAppServerSocketModelOption[] = [];
        const nativeDefault = native.find(model => model.isDefault)?.id;
        for (const row of raw.models) {
          if (typeof row?.slug !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row.slug) ||
              typeof row.display_name !== "string" || !Array.isArray(row.supported_reasoning_levels)) return fallback();
          const options: NonNullable<CodexAppServerSocketModelOption["reasoningOptions"]> = [];
          for (const option of row.supported_reasoning_levels) {
            const parsed = cliModelReasoningEffortSchema.safeParse(option?.effort);
            if (!parsed.success) return fallback();
            options.push({ reasoningEffort: parsed.data, description: typeof option.description === "string" ? option.description : undefined });
          }
          const efforts = options.map(option => option.reasoningEffort);
          const defaultEffort = row.default_reasoning_level;
          if (efforts.length ? !efforts.includes(defaultEffort) : defaultEffort != null && defaultEffort !== "none") return fallback();
          if (row.visibility === "hide" || gatewayModelDisabled(row.slug, disabled) || gatewayModelDisabled(row.space_azure_identity?.model, disabled)) continue;
          models.push({ id: row.slug, displayName: row.display_name, description: typeof row.description === "string" ? row.description : undefined,
            isDefault: row.is_default === true || (row.is_default === undefined && row.slug === nativeDefault), defaultReasoningEffort: defaultEffort ?? "none",
            supportedReasoningEfforts: efforts.length ? efforts : ["none"], reasoningOptions: options });
        }
        loaded = { policy:key, inode: ino, modified: mtimeMs, size, models: azureModelOptions(models) };
      }
    } catch { /* A missing or unreadable snapshot falls back to the live CLI's list. */ }
    return fallback();
  };
}

/** Only the probed capabilities cross to the Gateway; deployment availability still comes from the live resource. */
export async function readAzureCodexCapabilities(file = codexAzureCatalogFile) {
  const result: { id: string; model: string; version?: string; efforts: string[] }[] = [];
  try {
    const { models } = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(models)) return [];
    for (const row of models) {
      if (typeof row?.slug !== 'string' || !/^[\w][\w.-]*$/.test(row.slug) || !Array.isArray(row.supported_reasoning_levels)) continue;
      // Pre-identity snapshots are useful only for same-name deployments, never an alias.
      const identity = row.space_azure_identity === undefined ? {model:row.slug} : row.space_azure_identity;
      if (typeof identity?.model !== 'string' || (identity.version !== undefined && typeof identity.version !== 'string')) continue;
      const efforts = row.supported_reasoning_levels.map((level: {effort?: unknown} | null) => level?.effort);
      if (!efforts.every((effort: unknown) => cliModelReasoningEffortSchema.safeParse(effort).success)) continue;
      result.push({ id:row.slug, model:identity.model, version:identity.version, efforts:row.visibility === 'hide' ? [] : efforts });
    }
  } catch { return []; }
  return result;
}
