import { gatewayModelDisabled } from "@space/contracts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { codexDirectParityCodexHome } from "./cli-parity.js";
import { codexAzureCatalogFile } from "./codex-azure-catalog.js";
import { codexAzureProfileId } from "./codex-azure-profile.js";

export type CatalogModel = { slug: string; efforts: string[]; defaultEffort: string | null };
type Choice = { modelId: string; reasoningEffort: string | null };

/** Models Codex lists for a provider: Azure's snapshot, or the Space Gateway catalog Codex caches. Unreadable gives none. */
export async function readCodexProviderCatalog(accountProfileId: string | null, disabled?: string[]): Promise<CatalogModel[]> {
  const file = accountProfileId === codexAzureProfileId ? codexAzureCatalogFile : join(codexDirectParityCodexHome, "models_cache.json");
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as { models?: Array<Record<string, unknown>> };
    return (raw.models ?? []).flatMap((row) => typeof row.slug === "string" && !gatewayModelDisabled(row.slug, disabled) && !gatewayModelDisabled((row.space_azure_identity as {model?:unknown})?.model, disabled) && row.visibility !== "hide" ? [{
      slug: row.slug,
      efforts: Array.isArray(row.supported_reasoning_levels) ? row.supported_reasoning_levels.flatMap((level) => typeof level?.effort === "string" ? [level.effort] : []) : [],
      defaultEffort: typeof row.default_reasoning_level === "string" ? row.default_reasoning_level : null
    }] : []);
  } catch {
    return [];
  }
}

const familyModel = (id: string) => {
  const match = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(id);
  return match ? { version: match[1]!.split(".").map(Number), family: match[2]! } : null;
};
const compareVersions = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/** A conversation keeps its model across a provider switch (operator 12/12): the same model, else the newest
 *  older one of its family (gpt-6.3-astra → gpt-6.2-astra), keeping the effort when that model offers it. */
export function carryCodexModel(from: Choice, catalog: readonly CatalogModel[]): Choice | null {
  let target = catalog.find((model) => model.slug === from.modelId);
  const source = target ? null : familyModel(from.modelId);
  if (source) {
    for (const model of catalog) {
      const candidate = familyModel(model.slug);
      if (candidate?.family !== source.family || compareVersions(candidate.version, source.version) > 0) continue;
      const best = target && familyModel(target.slug);
      if (!best || compareVersions(candidate.version, best.version) > 0) target = model;
    }
  }
  if (!target) return null;
  const reasoningEffort = from.reasoningEffort && target.efforts.includes(from.reasoningEffort) ? from.reasoningEffort : target.defaultEffort;
  return { modelId: target.slug, reasoningEffort };
}
