import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { NOUS_MODEL_AA_CATEGORIES, type CouncilModel, type GatewayPoolModels, type LiveAudioProviderDescriptor, type Model, type NousModelInput, type NousModelRow, type NousModelsView } from "@space/contracts";
import { NOUS_MODEL_RANKING_PATH } from "@space/gateway";
import { voiceTranscriptionModelOptions } from "../voice-transcription.js";

/** The daily ranking's row (scripts/space-nous-model-ranking.mjs); only the fields this view reads. */
interface RankedModel { id: string; provider: string; model: string; score?: number | null; ms?: number | null; ok?: boolean; aa?: Record<string, unknown> }
interface Ranking { checkedAt?: string; artificialAnalysis?: string; models?: RankedModel[]; aaCatalog?: AaCatalog | null }
/** Artificial Analysis' categories by normalized slug, as the daily ranking saved them. */
type AaCatalog = Record<string, Record<string, unknown>>;
/** Typed sources beyond the ranking: the CLI catalog (Council), each key pool's listed models and Codex's input modalities by model slug. */
export interface NousModelsExtra { council?: CouncilModel[]; pools?: GatewayPoolModels["data"]; modalities?: ReadonlyMap<string, { inputModalities: string[] | null }> }
type VoiceProvider = Pick<LiveAudioProviderDescriptor, "id" | "displayName" | "models"> & { configured: boolean };

const AA = new Set<string>(NOUS_MODEL_AA_CATEGORIES);
const aaOf = (aa: Record<string, unknown> | undefined): NousModelRow["aa"] =>
  Object.fromEntries(Object.entries(aa ?? {}).filter(([key, value]) => AA.has(key) && typeof value === "number"));

const slugOf = (id: string) => (id.split("/").pop() ?? id).toLowerCase().replace(/[^a-z0-9]/g, "");
// AA lists reasoning models only per effort (claude-fable-5-2-medium); these are its slug suffixes, ids not prose.
const AA_EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"];

/** The model's own AA slug, else the best of its effort variants per category, else the longest AA slug it starts with. */
export function aaFor(catalog: AaCatalog, model: string): Record<string, unknown> {
  const id = slugOf(model);
  if (catalog[id]) return catalog[id];
  const variants = AA_EFFORTS.map((effort) => catalog[id + effort]).filter((variant) => variant !== undefined);
  if (variants.length) {
    const best: Record<string, number> = {};
    for (const variant of variants) for (const [key, value] of Object.entries(variant)) if (typeof value === "number") best[key] = Math.max(best[key] ?? value, value);
    return best;
  }
  let match = "";
  for (const slug of Object.keys(catalog)) if (id.startsWith(slug) && slug.length > match.length) match = slug;
  return match ? catalog[match]! : {};
}

/** Nous › Models (operator 20/12): every model SpaceApp offers, gateway pools from the daily ranking, providers' models and the voice models, one list. */
export function nousModelsView(ranking: Ranking | null, models: Model[], voice: VoiceProvider[], extra: NousModelsExtra = {}): NousModelsView {
  const catalog = ranking?.aaCatalog ?? null;
  const scores = (model: string, own?: Record<string, unknown>) => aaOf(catalog ? aaFor(catalog, model) : own);
  // shortcut: a model with no typed modalities (pools, CLIs other than Codex) shows as text; upgrade when their listings carry input modalities.
  const inputs = (model: string, typed: NousModelInput[] = ["text"]): NousModelInput[] => {
    const listed = extra.modalities?.get(model.split("/").pop() ?? model)?.inputModalities?.filter((input): input is NousModelInput => input === "text" || input === "image" || input === "audio");
    return listed?.length ? listed : typed;
  };
  const rows: NousModelRow[] = (ranking?.models ?? []).map((entry) => ({
    id: entry.id, name: entry.model, provider: entry.provider, source: "gateway", inputs: inputs(entry.model),
    available: entry.ok === true && (entry.score ?? 0) > 0, check: entry.score ?? null, ms: entry.ms ?? null, aa: scores(entry.model, entry.aa)
  }));
  const ranked = new Set((ranking?.models ?? []).map((entry) => `${entry.provider.replace(/^space-gateway-/, "")}:${entry.model}`));
  for (const pool of extra.pools ?? []) for (const model of pool.models ?? []) if (!ranked.has(`${pool.provider}:${model}`)) rows.push({
    id: `pool:${pool.provider}:${model}`, name: model, provider: `space-gateway-${pool.provider}`, source: "gateway", inputs: inputs(model),
    available: pool.error === null, check: null, ms: null, aa: scores(model) });
  for (const model of extra.council ?? []) rows.push({ id: model.id, name: model.displayName, provider: model.providerId, source: "cli",
    inputs: inputs(model.id), available: model.available, check: null, ms: null, aa: scores(model.id) });
  for (const model of models) rows.push({ id: `${model.providerId}:${model.id}`, name: model.displayName, provider: model.providerId, source: "provider",
    inputs: inputs(model.id, ["text", ...(model.supportsVision ? ["image" as const] : []), ...(model.supportsRealtime ? ["audio" as const] : [])]),
    available: model.status === "VERIFIED", check: null, ms: null, aa: scores(model.id) });
  const voiceIds = new Set<string>();
  for (const provider of voice) for (const model of provider.models) {
    voiceIds.add(model.id);
    rows.push({ id: `${provider.id}:${model.id}`, name: model.label, provider: provider.displayName, source: "voice",
      inputs: ["audio", ...(model.capabilities.vision ? ["image" as const] : [])], available: provider.configured, check: null, ms: null, aa: {} });
  }
  // shortcut: transcription options outside the live registry show as available; upgrade when voice settings report each one's readiness.
  for (const id of voiceTranscriptionModelOptions) if (!voiceIds.has(id)) rows.push({ id: `transcription:${id}`, name: id, provider: "Voice input", source: "voice",
    inputs: ["audio"], available: true, check: null, ms: null, aa: {} });
  return { checkedAt: ranking?.checkedAt ?? null, artificialAnalysis: ranking?.artificialAnalysis ?? null, models: rows };
}

export function registerNousModelsRoute(app: FastifyInstance, deps: {
  routeOptions: Record<string, unknown>; owner(request: FastifyRequest): Promise<string>;
  models(): Promise<Model[]>; voice(): Promise<{ providers: VoiceProvider[] }>; rankingPath?: string;
  council?(): Promise<CouncilModel[]>; pools?(): Promise<GatewayPoolModels["data"]>; modalities?(): Promise<NousModelsExtra["modalities"]>;
}): void {
  app.get("/api/nous/models", deps.routeOptions, async (request) => {
    await deps.owner(request);
    // No ranking yet (a new box) is an empty gateway list, never an error; a corrupt file still fails loudly.
    const ranking = await readFile(deps.rankingPath ?? NOUS_MODEL_RANKING_PATH, "utf8").then((text) => JSON.parse(text) as Ranking,
      (error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
    // An extra source that fails (gateway down) drops its rows, never the whole tab.
    const optional = <T>(load?: () => Promise<T>) => load ? load().catch((error: unknown) => { request.log.warn({ err: error }, "Nous › Models source failed"); return undefined; }) : undefined;
    const [models, voice, council, pools, modalities] = await Promise.all([deps.models(), deps.voice(), optional(deps.council), optional(deps.pools), optional(deps.modalities)]);
    return nousModelsView(ranking, models, voice.providers, { council, pools, modalities });
  });
}
