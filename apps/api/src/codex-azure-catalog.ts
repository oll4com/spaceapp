import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { CodexAppServerSocketModelOption } from "@space/codex-app-server";
import { cliModelReasoningEffortSchema } from "./codex-model-settings.js";
import { codexDirectParityCodexHome } from "./cli-parity.js";

/** Codex holds its startup catalog in memory; only the operator's Azure model settings use the refreshed snapshot. */
export const codexAzureCatalogFile = join(codexDirectParityCodexHome,
  process.env.SPACE_INSTANCE === "dev" ? "azure-models.dev.json" : "azure-models.json");

export function createCodexAzureCatalog(file = codexAzureCatalogFile) {
  let loaded: { inode: number; modified: number; models: CodexAppServerSocketModelOption[] } | undefined;
  return async (native: CodexAppServerSocketModelOption[]) => {
    try {
      const { ino, mtimeMs } = await stat(file);
      if (ino !== loaded?.inode || mtimeMs !== loaded.modified) {
        const raw = JSON.parse(await readFile(file, "utf8"));
        if (!Array.isArray(raw.models) || !raw.models.length) return loaded?.models ?? native;
        const models: CodexAppServerSocketModelOption[] = [];
        for (const row of raw.models) {
          if (typeof row?.slug !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row.slug) ||
              typeof row.display_name !== "string" || !Array.isArray(row.supported_reasoning_levels)) return loaded?.models ?? native;
          const options: NonNullable<CodexAppServerSocketModelOption["reasoningOptions"]> = [];
          for (const option of row.supported_reasoning_levels) {
            const parsed = cliModelReasoningEffortSchema.safeParse(option?.effort);
            if (!parsed.success) return loaded?.models ?? native;
            options.push({ reasoningEffort: parsed.data, description: typeof option.description === "string" ? option.description : undefined });
          }
          const efforts = options.map(option => option.reasoningEffort);
          const defaultEffort = row.default_reasoning_level;
          if (efforts.length ? !efforts.includes(defaultEffort) : defaultEffort != null && defaultEffort !== "none") return loaded?.models ?? native;
          if (row.visibility === "hide") continue;
          models.push({ id: row.slug, displayName: row.display_name, description: typeof row.description === "string" ? row.description : undefined,
            isDefault: row.slug === "gpt-5-mini", defaultReasoningEffort: defaultEffort ?? "none",
            supportedReasoningEfforts: efforts.length ? efforts : ["none"], reasoningOptions: options });
        }
        if (models.length) loaded = { inode: ino, modified: mtimeMs, models };
      }
    } catch { /* A missing or unreadable snapshot falls back to the live CLI's list. */ }
    return loaded?.models ?? native;
  };
}
