import { gatewayModelDisabled } from "@space/contracts";
import type { GatewayApiKeyRecord } from "@space/db";
import { gatewayError, type GatewayErrorEnvelope } from "./errors.js";

/**
 * API-key request policy, after codex-lb `app/modules/proxy/request_policy.py` (MIT, Soju06/codex-lb):
 * enforced model and reasoning effort, model allowlist, allowed reasoning efforts (`ultra` goes upstream as `max`)
 * and the fast speed tier sent upstream as `priority`.
 */
export class PolicyRejection extends Error {
  constructor(readonly statusCode: number, readonly envelope: GatewayErrorEnvelope) {
    super(envelope.error.message);
  }
}

const wireEffortAliases: Record<string, string> = { ultra: "max" };
const omittedServiceTiers = new Set(["auto", "default"]);

type Body = Record<string, unknown>;

function reasoningOf(body: Body): Record<string, unknown> | null {
  return body.reasoning && typeof body.reasoning === "object" && !Array.isArray(body.reasoning) ? body.reasoning as Record<string, unknown> : null;
}

export interface PolicyResult {
  body: Body;
  model: string | null;
  /** The effort the client chose (before wire aliasing), for logs and limits. */
  reasoningEffort: string | null;
  requestedServiceTier: string | null;
  serviceTier: string | null;
}

/**
 * Codex models the ChatGPT accounts no longer serve ("not supported when using Codex with a ChatGPT account", checked 2026-10-27) and the
 * current model to ask instead. Operator rule 4/12 (space_memory:88f3f39e): never served by another model; the call fails naming the successor.
 * shortcut: a hand-kept table, extend it when the catalog drops another model a client still names.
 */
export const RETIRED_CODEX_MODELS: Record<string, string> = { "gpt-5.5": "gpt-5.6-sol", "gpt-5.4": "gpt-5.6-sol", "gpt-5.4-mini": "gpt-5.6-luna" };

export function applyRequestPolicy(input: Body, key: GatewayApiKeyRecord | null, options: { fastTier?: string; disabledModels?: string[] } = {}): PolicyResult {
  const body: Body = { ...input };
  if (key?.enforcedModel) body.model = key.enforcedModel;
  const asked = typeof body.model === "string" && body.model.trim() ? body.model.trim() : null;
  assertModelAllowed(key, asked, options.disabledModels);
  const successor = asked ? RETIRED_CODEX_MODELS[asked] : undefined;
  if (successor) throw new PolicyRejection(400, gatewayError("model_retired",
    `${asked} is retired on the ChatGPT accounts; ask ${successor} by name. Space Gateway never answers with another model in its place.`, "invalid_request_error"));
  const model = asked;

  let reasoning = reasoningOf(body);
  if (key?.enforcedReasoningEffort) {
    reasoning = { ...(reasoning ?? {}), effort: key.enforcedReasoningEffort };
  }
  const requestedEffort = typeof reasoning?.effort === "string" && reasoning.effort.trim() ? reasoning.effort.trim().toLowerCase() : null;
  if (key && requestedEffort !== null && key.allowedReasoningEfforts.length > 0 && !key.allowedReasoningEfforts.includes(requestedEffort as never)) {
    throw new PolicyRejection(403, gatewayError("reasoning_effort_not_allowed",
      `This API key does not have access to reasoning effort '${requestedEffort}'`, "invalid_request_error"));
  }
  if (reasoning && requestedEffort !== null) {
    body.reasoning = { ...reasoning, effort: wireEffortAliases[requestedEffort] ?? requestedEffort };
  } else if (reasoning) {
    body.reasoning = reasoning;
  }

  const rawTier = typeof body.service_tier === "string" ? body.service_tier.trim().toLowerCase() : null;
  let serviceTier: string | null = rawTier;
  if (rawTier === "fast") serviceTier = options.fastTier ?? "priority";
  if (serviceTier !== null && omittedServiceTiers.has(serviceTier)) serviceTier = null;
  if (serviceTier === null) delete body.service_tier;
  else body.service_tier = serviceTier;

  return { body, model, reasoningEffort: requestedEffort, requestedServiceTier: rawTier, serviceTier };
}

/** `gpt-image` is the Design pane's id for GPT Image (DESIGN_ENGINE_MODELS); `gpt-image-2` names the model the tool runs. */
export const IMAGE_MODELS = { "gemini-3.1-flash-image": "ANTIGRAVITY", "gemini-3-pro-image": "ANTIGRAVITY", "gpt-image": "CODEX", "gpt-image-2": "CODEX" } as const;
export type ImageModel = keyof typeof IMAGE_MODELS;

/**
 * The provider a request reaches, as a key's allowedProviders names it (plan clipboard:yw_pvUb_616N): a key-pool slug, or a Space route in
 * lower case (`/images/v1/generate` maps to its image model's provider). Null for a path no provider list covers (embeddings, transcription), which a scoped key may not use.
 * keyOnlyClaude: the loopback /pools/space hand-off to the paid Claude API key (header plus the internal token).
 */
export function requestProvider(path: string, anthropicVersion: boolean, keyOnlyClaude: boolean, model?: string | null): string | null {
  const pool = /^\/pools\/([a-z0-9_-]+)\//.exec(path)?.[1];
  if (pool) return pool;
  if (/^\/v1\/messages(?:\/|$)/.test(path)) return keyOnlyClaude ? "claude_opencode" : "claude";
  // /pools/space lists CLAUDE_OPENCODE's models through the same hand-off as its messages (space-pool.ts forwardHeaders).
  if (path === "/v1/models") return keyOnlyClaude ? "claude_opencode" : anthropicVersion ? "claude" : "codex";
  // format: url
  if (/^\/(?:v1\/(?:responses|chat\/completions)|backend-api\/codex)(?:\/|$)/.test(path)) return "codex";
  // The pooled Antigravity model calls a key reaches (antigravity-proxy.ts antigravityKeyTenant).
  // format: url
  if (/^\/v1internal:(?:generateContent|streamGenerateContent)$/.test(path)) return "antigravity";
  if (path === "/images/v1/generate") {
    return model && Object.hasOwn(IMAGE_MODELS, model) ? IMAGE_MODELS[model as ImageModel].toLowerCase() : null;
  }
  return null;
}

/** A key with a model allowlist serves only those models; a request that names no model is not an exception. */
export function assertModelAllowed(key: GatewayApiKeyRecord | null, model: string | null, disabledModels?: string[]): void {
  if (gatewayModelDisabled(model, disabledModels)) throw new PolicyRejection(403, gatewayError("model_not_allowed", "This model is disabled in Space Gateway.", "invalid_request_error"));
  if (key && key.allowedModels.length > 0 && (model === null || !key.allowedModels.includes(model))) {
    throw new PolicyRejection(403, gatewayError("model_not_allowed", model === null ? "This API key needs a model it has access to"
      : `This API key does not have access to model '${model}'`, "invalid_request_error"));
  }
}

/**
 * Usage a key has spent that its stored limits do not show yet: requests still running and settlements still being written.
 * shortcut: per gateway process (a reload's draining worker keeps its own); a DB reservation would also cover that window.
 */
const pendingByKey = new Map<string, { inFlight: number; costMicros: number; inputTokens: number; outputTokens: number }>();
const costReserveMicros = Math.max(0, Number(process.env.SPACE_GATEWAY_COST_RESERVE_MICROS ?? 200_000) || 0);

function pendingOf(keyId: string) {
  let pending = pendingByKey.get(keyId);
  if (!pending) pendingByKey.set(keyId, pending = { inFlight: 0, costMicros: 0, inputTokens: 0, outputTokens: 0 });
  return pending;
}

function dropIfIdle(keyId: string) {
  const pending = pendingByKey.get(keyId);
  if (pending && pending.inFlight <= 0 && pending.costMicros <= 0 && pending.inputTokens <= 0 && pending.outputTokens <= 0) pendingByKey.delete(keyId);
}

/** Counts a request as running until the returned release is called (once is enough; later calls do nothing). */
export function trackKeyRequest(keyId: string): () => void {
  pendingOf(keyId).inFlight += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pendingOf(keyId).inFlight -= 1;
    dropIfIdle(keyId);
  };
}

/** Keeps a settlement's usage counted until the write that stores it has finished. */
export async function trackKeySettlement(keyId: string, usage: { inputTokens: number; outputTokens: number; costMicros: number },
  write: () => Promise<void>): Promise<void> {
  const pending = pendingOf(keyId);
  pending.costMicros += usage.costMicros; pending.inputTokens += usage.inputTokens; pending.outputTokens += usage.outputTokens;
  try {
    await write();
  } finally {
    const after = pendingOf(keyId);
    after.costMicros -= usage.costMicros; after.inputTokens -= usage.inputTokens; after.outputTokens -= usage.outputTokens;
    dropIfIdle(keyId);
  }
}

function pendingValue(limit: GatewayApiKeyRecord["limits"][number], pending: ReturnType<typeof pendingOf> | undefined): number {
  if (!pending || limit.modelFilter !== null) return 0;
  switch (limit.limitType) {
    // Every other running request holds a reserve, so parallel requests cannot all pass a nearly spent cost cap.
    case "COST_USD": return pending.costMicros + Math.max(0, pending.inFlight - 1) * costReserveMicros;
    case "TOTAL_TOKENS": return pending.inputTokens + pending.outputTokens;
    case "INPUT_TOKENS": return pending.inputTokens;
    case "OUTPUT_TOKENS": return pending.outputTokens;
    // The other running requests; this one is already counted in inFlight (server.ts tracks it before the route).
    case "REQUESTS": return Math.max(0, pending.inFlight - 1);
    default: return 0;
  }
}

/** Rejects a request once one of the key's limits for this model is used up in its current window, pending usage included. */
export function checkKeyLimits(key: GatewayApiKeyRecord | null, model: string | null, nowIso: string): void {
  if (!key) return;
  const pending = pendingByKey.get(key.id);
  for (const limit of key.limits) {
    if (limit.modelFilter !== null && limit.modelFilter !== model) continue;
    if (limit.resetAt <= nowIso) continue;
    if (limit.currentValue + pendingValue(limit, pending) >= limit.maxValue) {
      const kind = limit.limitType.toLowerCase();
      const amount = (value: number) => limit.limitType === "COST_USD" ? `$${(value / 1e6).toFixed(2)}` : String(value);
      // Names key and cap, and the wait in the words gatewayQuotaStop reads, so Space resumes or hands over the stopped pane.
      const wait = Math.max(1, Math.ceil((Date.parse(limit.resetAt) - Date.parse(nowIso)) / 1000));
      throw new PolicyRejection(429, gatewayError("rate_limit_exceeded",
        `API key ${kind} ${limit.limitWindow.toLowerCase()} limit exceeded${limit.modelFilter ? ` for model ${limit.modelFilter}` : ""}`
        + ` (key "${key.name}": ${amount(limit.currentValue)} used of its ${amount(limit.maxValue)} cap; an admin raises it in Space Gateway > API keys). Try again in ${wait}s`,
        "rate_limit_error", "gateway_key"));
    }
  }
}
