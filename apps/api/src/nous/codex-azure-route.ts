import { AZURE_DEPLOYMENT, readManagedCatalog, type ManagedCatalog } from "../gateway/managed-codex-catalog.js";
import type { Pane } from "@space/contracts";
import { quotaPool, runtimeOfType } from "./quota-handover.js";

/**
 * Operator 15/12 «ανοιξε codex με azure provider»: a Codex pane on Space Gateway's managed catalog runs an Azure OpenAI deployment on Azure
 * (q-20261216-064202-1dab), so such a pane draws on the Azure pool, not on the Codex subscription; an explicit ask never falls back to another CLI.
 */
export const AZURE_POOL = "gateway-azure_openai";
type Model = { id: string; description?: string | null };
type Rooms = ReadonlyArray<{ key: string; name?: string; accounts: number; api?: { exhausted: boolean } | null }>;

/** Whether the catalogue lists this model as an Azure OpenAI deployment. */
export const azureRow = (models: readonly Model[] | null | undefined, id: string | null | undefined): boolean =>
  Boolean(id && models?.some((model) => model.id === id && model.description?.startsWith(AZURE_DEPLOYMENT)));

/** The Codex model id of a modelId given as the OpenCode form (space-gateway-azure/<deployment>) or bare. */
export const codexAzureModel = (modelId: string): string => modelId.replace(/^space-gateway-azure\//, "");

/** space_open_panes Codex with a modelId: the model, or why it does not open (the catalog must list it as Azure and an Azure account must serve). */
export async function codexAzureOpen(types: string[], modelId: string, rooms: Rooms, catalog: () => Promise<ManagedCatalog> = readManagedCatalog): Promise<{ model: string } | { refusal: string }> {
  if (types.some((type) => ["opencode", "open code"].includes(type.trim().toLowerCase()))) return { refusal: "A modelId opens either OpenCode or Codex panes: open them in two space_open_panes calls. Nothing was opened." };
  const model = codexAzureModel(modelId), listed = await catalog().catch(() => ({ status: "unavailable", models: [] } as ManagedCatalog));
  const azure = listed.models.filter((row) => row.description?.startsWith(AZURE_DEPLOYMENT)).map((row) => row.id);
  const nothing = "Nothing was opened and no other CLI or model was chosen: tell the operator this reason.";
  if (listed.status !== "managed") return { refusal: `Codex on Azure OpenAI is not available: Space Gateway's managed Codex catalog is ${listed.status}. ${nothing}` };
  // 19/12 (engproj:blGXUAJlHEh0): the Gateway's catalog keeps one row per slug, the Codex subscription's first, so an Azure deployment of the same name is not listed as Azure.
  const native = listed.models.some((row) => row.id === model) ? ` It lists ${model} only as a Codex subscription model, so Codex cannot be pinned to its Azure deployment.` : "";
  if (!azure.includes(model)) return { refusal: `${model} is not an Azure OpenAI deployment in the Codex catalog${azure.length ? ` (Azure models: ${azure.join(", ")})` : " (it lists none)"}.${native} ${nothing}` };
  const pool = rooms.find((room) => room.key === AZURE_POOL);
  if (!pool || pool.accounts <= 0) return { refusal: `Codex on Azure OpenAI is not available: Azure OpenAI has no serving account in Space Gateway. ${nothing}` };
  if (pool.api?.exhausted) return { refusal: `Codex on Azure OpenAI is not available: the Azure OpenAI credit is at its stop. ${nothing}` };
  return { model };
}

type RoomsRead = () => Promise<Rooms> | undefined;
const readRooms = async (rooms: RoomsRead): Promise<Rooms> => await Promise.resolve().then(rooms).catch(() => undefined) ?? [];

/** space_open_panes: null unless Codex panes are asked with a modelId; then their Azure model or why none opens. */
export async function codexOpenPlan(types: string[], modelId: string | undefined, rooms: RoomsRead): Promise<{ model: string } | { refusal: string } | null> {
  return modelId && types.some((type) => runtimeOfType(type) === "cli:codex") ? codexAzureOpen(types, modelId, await readRooms(rooms)) : null;
}

/** space_set_pane_model's pool: a Codex pane on an Azure deployment of its catalogue (before its CLI lists one, of the managed catalog) draws on Azure. */
export async function codexModelPool(runtimeId: string | null | undefined, modelId: string, models: readonly Model[] | undefined, rooms: RoomsRead): Promise<string | null> {
  if (runtimeId !== "cli:codex") return quotaPool(runtimeId, modelId);
  const azure = models?.length ? azureRow(models, modelId) : !("refusal" in await codexAzureOpen(["codex"], modelId, await readRooms(rooms)));
  return azure ? AZURE_POOL : quotaPool(runtimeId, modelId);
}

/** Panes' pools with Codex panes on an Azure deployment (their own catalogue says so) on the Azure pool. */
export async function codexLivePools(panes: Pane[], base: (panes: Pane[]) => Promise<Array<string | null>>,
  inspect: (pane: Pane) => Promise<{ modelId?: string | null; models?: readonly Model[] }>): Promise<Array<string | null>> {
  const pools = await base(panes);
  return Promise.all(pools.map(async (pool, index) => pool !== "codex" ? pool
    : await inspect(panes[index]!).then((observed) => azureRow(observed.models, observed.modelId) ? AZURE_POOL : pool, () => pool)));
}
