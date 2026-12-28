import { azureDeploymentReady } from "./azure-deployment-pages.js";
import { readBounded } from "../../proxy-util.js";
import type { CostUsage } from "../../pricing/pricing.js";

// Public Azure-specific estimates; this feed can describe a model but can never make a deployment available.
export const AZURE_METADATA_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const REFRESH_MS = 60 * 60_000, RETRY_MS = 60_000;
const MAX_FEED_BYTES = 32 * 1024 * 1024; // Reject an oversized document; never use a partial price catalog.
const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const tokenLimit = (v: unknown) => positive(v) && Number.isSafeInteger(v) ? v : undefined;
type Rates = { above: number; input: number; output: number; cached: number };
export type AzureModelMetadata = { rates: Rates[]; efforts: string[]; reasoning?: boolean; input?: number; output?: number };

export function azureModelMetadata(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid Azure metadata feed");
  const models = new Map<string, AzureModelMetadata>();
  for (const [key, raw] of Object.entries(payload)) {
    if (!/^azure\/[\w.-]+$/.test(key) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    if (r.litellm_provider !== "azure" || !Array.isArray(r.supported_endpoints) || !r.supported_endpoints.includes("/v1/responses")) continue;
    const tiers = new Map<string, number>([["", 0]]);
    for (const field of Object.keys(r)) {
      const suffix = /^(?:input_|output_|cache_read_input_)cost_per_token(_above_(\d+(?:\.\d+)?)([km]?)_tokens)$/.exec(field);
      if (suffix) tiers.set(suffix[1]!, Number(suffix[2]) * (suffix[3] === "m" ? 1e6 : suffix[3] === "k" ? 1000 : 1));
    }
    const rates: Rates[] = [];
    for (const [suffix, above] of tiers) {
      const input = r[`input_cost_per_token${suffix}`], output = r[`output_cost_per_token${suffix}`], cached = r[`cache_read_input_token_cost${suffix}`];
      if (!positive(input) || !positive(output) || (cached !== undefined && (!Number.isFinite(cached) || Number(cached) < 0))) break;
      rates.push({ above, input, output, cached: typeof cached === "number" ? cached : input });
    }
    if (rates.length !== tiers.size) continue;
    const listed = Array.isArray(r.reasoning_effort_levels) ? r.reasoning_effort_levels.filter((e): e is string => typeof e === "string" && /^[\w][\w.-]*$/.test(e)) : [];
    const efforts = listed.length ? listed : Object.keys(r).flatMap(k => { const effort = /^supports_([\w.-]+)_reasoning_effort$/.exec(k)?.[1]; return effort && r[k] === true ? [effort] : []; });
    models.set(key.slice("azure/".length), { rates: rates.sort((a,b) => b.above - a.above), efforts,
      reasoning: typeof r.supports_reasoning === "boolean" ? r.supports_reasoning : undefined, input: tokenLimit(r.max_input_tokens), output: tokenLimit(r.max_output_tokens) });
  }
  return models;
}

export function azurePilotCost(usage: CostUsage | null, metadata?: AzureModelMetadata) {
  if (!metadata || usage?.inputTokens == null || usage.outputTokens == null) return null;
  const input = usage.inputTokens, cached = Math.max(0, Math.min(input, usage.cachedInputTokens ?? 0));
  const tier = metadata.rates.find(r => !r.above || input > r.above)!;
  return (input - cached) * tier.input + cached * tier.cached + usage.outputTokens * tier.output;
}

export function createAzureMetadataSource(fetchImpl: typeof fetch, now: () => number) {
  let cached = new Map<string, AzureModelMetadata>(), next = -Infinity, loading: Promise<typeof cached> | undefined;
  async function refresh() {
    try {
      const response = await fetchImpl(AZURE_METADATA_URL, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (!response.ok || Number(response.headers.get("content-length")) > MAX_FEED_BYTES) throw new Error("Azure model metadata unavailable");
      const text = await readBounded(response, MAX_FEED_BYTES + 1);
      if (Buffer.byteLength(text) > MAX_FEED_BYTES) throw new Error("Azure model metadata too large");
      cached = azureModelMetadata(JSON.parse(text)); next = now() + (cached.size ? REFRESH_MS : RETRY_MS);
    } catch { cached = new Map(); next = now() + RETRY_MS; }
    return cached;
  }
  return () => now() < next ? Promise.resolve(cached) : loading ??= refresh().finally(() => { loading = undefined; });
}

export type PilotDeployment = { metadata: AzureModelMetadata; model: string; version?: string };
export function pilotDeployment(row: Record<string, unknown>, models: Map<string, AzureModelMetadata>): PilotDeployment | undefined {
  if (typeof row.model !== "string" || !azureDeploymentReady(row)) return;
  const model = row.model, version = typeof row.version === "string" ? row.version : undefined;
  const metadata = (version && models.get(`${model}-${version}`)) || models.get(model);
  return metadata && { metadata, model, version };
}
