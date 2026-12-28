import { randomUUID } from "node:crypto";
import { managedAzureThread, managedPaneHash, managedThreadHash, type ManagedCodex } from "../space/managed-codex.js";
import { azurePilotCost, createAzureMetadataSource, pilotDeployment, type PilotDeployment } from "./azure-pilot-inventory.js";
import type { AzureRoom } from "../../azure-account-credits.js";
import { exactRequest, hasPrivateContext, keyHasRoomForModel, pilotCatalog } from "../space/codex-pilot.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { claudeModelFamily, gatewayModelDisabled, gatewayPoolModelFree, GATEWAY_FREE_GRANTS, GATEWAY_KEYLESS_KEY, GATEWAY_POOL_FREE_MODELS, NOUS_AZURE_MODEL, type GatewayFreeGrant, type GatewayProvider, type GatewaySettings } from "@space/contracts";
import type { GatewayAccountRecord, GatewayApiKeyRecord } from "@space/db";
import type { AccountPool } from "../../accounts/account-pool.js";
import { CODE_CLIENTS, detectClient, requestOrigin } from "../../client-detect.js";
import { gatewayError, gatewayErrors } from "../../errors.js";
import { claudeCostUsd, costUsd, priceForModel, type ModelPrice } from "../../pricing/pricing.js";
import { ClaudeStreamInspector, claudeResponseUsage, type ClaudeUsageTokens } from "../claude/stream.js";
import { isClaudeCodeRequest } from "../claude/api-key.js";
import { assertModelAllowed, checkKeyLimits, PolicyRejection } from "../../policy.js";
import { hashKey, header, readBounded } from "../../proxy-util.js";
import { accountScope } from "../account-pin.js";
import type { RequestLogWriter } from "../../request-log-writer.js";
import { selectAccount } from "../../router/balancer.js";
import { parseRetryAfter } from "../../router/retry.js";
import { GOOGLE_AI_KEY_PATTERN } from "../google-ai/embeddings.js";
import { LOCAL_CHAT, LOCAL_CHAT_PORT, localChatServer } from "../local/chat.js";
import type { GatewayRouteHelpers } from "../../server.js";
import type { ModelChecks } from "./model-checks.js";
import { rateLimitedPoolWait } from "./rate-limited-pool.js";
import { AzureToolEvidence, azureModelField } from "./azure-tool-evidence.js";
import { azureDeploymentPages, azureDeploymentReady } from "./azure-deployment-pages.js";
import { azureCodexRefusal, isUntypedAzureRefusal, requestedAzureCapability, withoutHostedWebSearch } from "./azure-codex-refusal.js";
import { createAzureUsageGate, type AzureGateConfig } from "./azure-usage-gate.js";
import { azureCodexCatalog, azureCodexRow, type AzureCodexCapability, azureDeploymentIdentity, azurePickerEfforts, azureResponseCapability, azureResponsesBody, azureVerifiedCapability, withoutForkedCustomTools } from "./azure-codex-catalog.js";
import { ChatRequestError, ChatStreamTranslator, chatToResponses, responseToChatCompletion } from "../codex/chat.js";
import { userServerRefusal, userServerUrlFrom } from "./user-server.js";
import { createAdminGuard } from "../../admin/codex-sign-in.js";
import { isForeignReasoningError, withoutEncryptedReasoning } from "../foreign-reasoning.js";
import { azureLimits } from "./azure-limits.js";
import { BEDROCK_KEY, BEDROCK_MODELS, bedrockKeyFrom, bedrockMessages, bedrockModel, bedrockModelRefused, CLOUD_CLAUDE_MODELS, UpstreamRefusal, VERTEX_KEY, vertexKeyFrom, vertexMessages,
  type ClaudePoolRequest, type ClaudePoolUpstream } from "./cloud-claude.js";

/**
 * API-key pools for OpenAI-compatible providers (operator decision 2026-10-12: key pools, no dialect translation).
 * A client points its OpenAI base URL at `/pools/<provider>/v1` with its gateway key; each request goes to one of
 * the provider keys in the pool, and moves to another key when one is rejected, out of credit, rate limited or
 * failing before any output. Bodies pass through unchanged: these providers speak the client's own dialect.
 */
export interface KeyPoolProvider {
  provider: Extract<GatewayProvider, "OPENAI_API" | "OPENROUTER" | "DEEPSEEK" | "GROQ" | "NVIDIA" | "CLOUDFLARE_AI" | "GOOGLE_AI" | "ADAPTION" | "AMD_TOKEN_LAB" | "INCEPTION" | "JINA" | "MIXEDBREAD" | "AGENTROUTER" | "FREEAI" | "AZURE_OPENAI" | "ZAI" | "SILICONFLOW" | "OVH" | "MISTRAL" | "BEDROCK" | "VERTEX" | "LOCAL" | "OLLAMA" | "LMSTUDIO">;
  label: string;
  /** With `{account}` in a URL the key is stored as `<account>:<token>`: the account fills the URL and only the token is sent (Cloudflare). */
  baseUrl: string;
  keyPattern: RegExp;
  /** A request that needs a valid key but spends nothing (the key check when it is added, and Test); a Claude pool's `messages` builds its own. */
  checkUrl?: string;
  /** A check sent as a POST of this JSON body, for a provider whose only key-checked request is a real one (a few tokens). */
  checkBody?: Record<string, unknown>;
  /** What the check's JSON answer must also hold, for a check whose status alone proves nothing. */
  checkOk?: (payload: unknown) => boolean;
  /** Statuses of a real-request check that still prove the key: the provider read it and then refused the request (a throttled key's 429). */
  checkAccepts?: readonly number[];
  /** A catalog that is not `<baseUrl>/models` in the OpenAI list shape (Cloudflare): its URL and its model ids (null: not the expected shape). */
  models?: { url: string; ids: (payload: unknown) => string[] | null; windows?: (payload: unknown) => Record<string, number> };
  /** Cooldown of a key the provider throttled without saying for how long. */
  cooldownSeconds?: number;
  /** Sends the calling client's own User-Agent: AgentRouter serves only the CLIs it knows, and the gateway never makes one up. */
  forwardsUserAgent?: boolean;
  /** A model that answers 410 or 404 leaves /models and auto until it answers 200 again (model-checks.ts; the free pools). */
  hidesDeadModels?: boolean;
  /** The header that carries the key instead of `authorization: Bearer` (Azure's `api-key`). */
  keyHeader?: string;
  /** The moment (ISO, UTC) a granted credit with a card behind it ends: from then the pool answers 402 and auto moves on (Azure). */
  creditUntil?: string;
  /** The stored key from what was pasted or kept in the Vault, when that holds more than the key (Azure: endpoint and key); null: none found. */
  keyFrom?: (pasted: string) => string | null;
  /** Needs no key (OVH's anonymous access): its one account holds GATEWAY_KEYLESS_KEY and no key header is sent. */
  keyless?: boolean;
  /** A Claude pool (Bedrock, Vertex): serves only `/messages` and builds each upstream request from the stored key (cloud-claude.ts). */
  messages?: (input: ClaudePoolRequest) => Promise<ClaudePoolUpstream>;
  /** The only models it sends and lists (Bedrock's and Vertex's Claude endpoints have no Models API). */
  fixedModels?: readonly string[];
  /** Spends a cloud credit with a card behind it: refused unless GATEWAY_FREE_GRANTS records the credit in dollars, and from 90% of it spent. */
  spendsGrant?: boolean;
  /** A server on this host started for the request's model (null: any installed one); answers its `/v1` base URL (the local model). */
  start?: (model: string | null) => Promise<string>;
  /**
   * A no-card pool whose granted credit (GATEWAY_FREE_GRANTS) also pays its priced paid models until `until`, within the 90% stop; its free
   * models never depend on it. Not spendsGrant/creditUntil: those would stop the free models too once the credit ends.
   */
  paidOnGrant?: { until: string; prices: Record<string, ModelPrice> };
  /** A granted credit for background, non-code work only (Mistral's free tier): BACKGROUND keys, never a coding agent. */
  backgroundOnly?: boolean;
  /** The fewest milliseconds between two requests the pool sends upstream (Mistral's free tier: about one a second); the rest wait their turn. */
  minIntervalMs?: number;
  /** The user's own server (Ollama, LM Studio): the stored key is its base URL (`{server}`), its address checked on every use, no redirects (user-server.ts). */
  userServer?: boolean;
}

const userServer = { baseUrl: "{server}/v1", checkUrl: "{server}/v1/models", keyPattern: /^https?:\/\/[^\s?#@]+$/, keyFrom: userServerUrlFrom,
  keyless: true, userServer: true, cooldownSeconds: 30 } as const;
/** No redirects for a user's own server: a redirect could lead past userServerRefusal's address check. */
const redirectFor = (entry: KeyPoolProvider): RequestRedirect => (entry.userServer ? "error" : "follow");
/** Why a user server's URL is refused now, as a check result (null: allowed, or not a user server). */
async function refusedServer(entry: KeyPoolProvider, url: string): Promise<{ ok: false; status: number; detail: string } | null> {
  const reason = entry.userServer ? await userServerRefusal(url) : null;
  return reason ? { ok: false, status: 403, detail: `address refused: ${reason}` } : null;
}

const rows = (value: unknown): Record<string, unknown>[] | null =>
  Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object") : null;
const field = (value: unknown, key: string): unknown => (value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined);
const stringsOf = (list: Record<string, unknown>[] | null, key: string) => list?.flatMap((row) => (typeof row[key] === "string" ? [row[key] as string] : [])) ?? null;
// Space names its Azure EU Data Zone deployments with a -eu suffix.
const azureDeploymentAllowed = (id: string) => !/-eu$/i.test(id);

/**
 * The free tiers (operator 5/11 14:34 BKK: only 100% free, no card), as their docs stated on 5/11, which the cooldowns rely on:
 * - Groq: per model about 30 requests a minute, 1,000-14,400 a day and token caps (openai/gpt-oss-20b: 1,000 a day, 8,000 tokens a minute);
 *   a 429 carries Retry-After and "try again in …".
 * Left out: GitHub Models (retired by GitHub on 30/7/2026; models.github.ai answers every request with 200 "OK") and Cerebras (its API
 * needs a payment method, against the operator's no-card rule).
 * - NVIDIA (build.nvidia.com): about 40 requests a minute; `/v1/models` answers without a key, so the check lists the key's NVCF functions.
 *   Free-tier chat can take over 2 minutes: the pool sets no timeout of its own (Node's fetch waits up to 300 s for a non-streamed answer's
 *   headers, a stream has no cap). Some catalog models are end of life and answer 410 (a per-model refusal, never the key's fault).
 * - Cloudflare Workers AI: 10,000 neurons a day, reset at 00:00 UTC; the key is `<32-hex account id>:<API token>`.
 * - Gemini API free tier (6/11, goal d844e0cc): Flash models only (gemini-3-flash-preview, 3.1-flash-lite, 3.5-flash answered 200; Pro has no
 *   free quota, 2.5 is closed to new keys; 17/11: no Pro request ever reached the key in the logs, so Pro chat goes to the Antigravity pool, the
 *   rest of Pro is refused), through Google's OpenAI-compatible endpoint, which takes AI Studio's `AIza…` and `AQ.…` keys as Bearer.
 *   shortcut: Gemini's 429 is per model but cools the whole key, move to per-model cooldowns when Gemini carries real traffic.
 * - Adaption Labs (6/11): 1,500 granted credits (1 credit = $1, never expire, no card on file), vLLM behind an OpenAI-compatible API; on 6/11
 *   deepseek-v4-flash answered in under a second, glm-5.2 timed out (504 after 60 s); on 22/12 only deepseek-v4.1-flash-1017 still answers.
 * - AMD Token Lab (6/11): granted points, no card on file, OpenAI-compatible; DeepSeek-V4-Flash answered on 6/11, `/models` spends nothing.
 * - Inception Labs and Jina AI (7/11, granted free tokens: 100M and 10M): both answer `/models` without any key (proves nothing), and their
 *   only key-checked lists refused the real keys on stable (Inception's batches 403, Jina's classifiers 500), so the check is one tiny real
 *   request (a 1-token chat, a one-word embedding), 401 to a wrong key. Jina serves embeddings and rerank only (no chat route on /pools/space).
 * - Mixedbread (7/11, $5 granted): embeddings only, no /models; the check lists the key's files. AgentRouter (7/11, $149.78 granted): a
 *   third-party relay (it sees prompts) on new-api, checked on its billing endpoint; it answered "unauthorized client detected" to a plain
 *   server request on 7/11 even for /models, and the gateway does not pose as another client to get past that. Neither is probed daily.
 * A 429 cools only that key: for Retry-After's seconds, else the "try again in" of its message, else until 00:00 UTC when it names a daily
 * cap, else `cooldownSeconds`; the pool moves to the next key and the Space provider's auto to the next route.
 * - Z.AI, SiliconFlow and OVHcloud AI Endpoints (7/11, new-signups.md): Z.AI's and SiliconFlow's accounts have no card, so each pool sends and
 *   lists only its free models (GATEWAY_POOL_FREE_MODELS; SiliconFlow went $0.0001 into overdraft from one paid probe). OVH answers without a
 *   key, 2 requests a minute per IP. None is probed daily (a probe would spend SiliconFlow's paid models and use up OVH's two a minute).
 */
export const keyPoolProviders: Record<"openai" | "openrouter" | "deepseek" | "groq" | "nvidia" | "cloudflare" | "gemini" | "adaption" | "amd" | "inception" | "jina" | "mixedbread" | "agentrouter" | "freeai" | "azure" | "zai" | "siliconflow" | "ovh" | "mistral" | "bedrock" | "vertex" | "local" | "ollama" | "lmstudio", KeyPoolProvider> = {
  openai: { provider: "OPENAI_API", label: "OpenAI", baseUrl: "https://api.openai.com/v1", keyPattern: /^sk-[A-Za-z0-9_-]{20,300}$/,
    checkUrl: "https://api.openai.com/v1/models" },
  openrouter: { provider: "OPENROUTER", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", keyPattern: /^sk-or-[A-Za-z0-9_-]{20,300}$/,
    checkUrl: "https://openrouter.ai/api/v1/key" },
  deepseek: { provider: "DEEPSEEK", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", keyPattern: /^sk-[A-Za-z0-9_-]{20,300}$/,
    checkUrl: "https://api.deepseek.com/user/balance" },
  groq: { provider: "GROQ", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", keyPattern: /^gsk_[A-Za-z0-9]{20,200}$/,
    checkUrl: "https://api.groq.com/openai/v1/models", cooldownSeconds: 60, hidesDeadModels: true },
  nvidia: { provider: "NVIDIA", label: "NVIDIA", baseUrl: "https://integrate.api.nvidia.com/v1", keyPattern: /^nvapi-[A-Za-z0-9_-]{20,200}$/,
    checkUrl: "https://api.nvcf.nvidia.com/v2/nvcf/functions", cooldownSeconds: 60, hidesDeadModels: true },
  cloudflare: { provider: "CLOUDFLARE_AI", label: "Cloudflare Workers AI", baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1",
    keyPattern: /^[a-f0-9]{32}:[A-Za-z0-9_-]{30,80}$/,
    // The account's own catalog checks the token, the account id and the Workers AI permission at once, and spends nothing.
    checkUrl: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/models/search?task=Text%20Generation&per_page=1",
    checkOk: (payload) => field(payload, "success") === true,
    // shortcut: one page of 100 (39 text models on 5/11), page through result_info when Cloudflare lists more.
    models: { url: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/models/search?task=Text%20Generation&per_page=100",
      ids: (payload) => stringsOf(rows(field(payload, "result")), "name"),
      // Each model's window (its `context_window` property), listed as `context_window` like Groq's rows for the Space provider's limits.
      windows: (payload) => Object.fromEntries((rows(field(payload, "result")) ?? []).flatMap((row) => {
        const value = Number(rows(row.properties)?.find((property) => property.property_id === "context_window")?.value);
        return typeof row.name === "string" && value > 0 ? [[row.name, value]] : [];
      })) }, cooldownSeconds: 60, hidesDeadModels: true },
  gemini: { provider: "GOOGLE_AI", label: "Google AI", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyPattern: GOOGLE_AI_KEY_PATTERN, checkUrl: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    // Its OpenAI list names models `models/<id>`; chat takes the bare id.
    models: { url: "https://generativelanguage.googleapis.com/v1beta/openai/models",
      ids: (payload) => stringsOf(rows(field(payload, "data")), "id")?.map((id) => id.replace(/^models\//, "")) ?? null }, cooldownSeconds: 60, hidesDeadModels: true },
  adaption: { provider: "ADAPTION", label: "Adaption Labs", baseUrl: "https://api.prod.adaptionlabs.ai/api/v1", keyPattern: /^pt_live_[A-Za-z0-9_-]{20,200}$/,
    checkUrl: "https://api.prod.adaptionlabs.ai/api/v1/models", cooldownSeconds: 60, hidesDeadModels: true },
  amd: { provider: "AMD_TOKEN_LAB", label: "AMD Token Lab", baseUrl: "https://api.tokenlab.amd.com/v1", keyPattern: /^tl-[A-Za-z0-9_-]{20,200}$/,
    checkUrl: "https://api.tokenlab.amd.com/v1/models", cooldownSeconds: 60, hidesDeadModels: true },
  inception: { provider: "INCEPTION", label: "Inception Labs", baseUrl: "https://api.inceptionlabs.ai/v1", keyPattern: /^sk_[A-Za-z0-9_-]{20,300}$/,
    // mercury-2 answers 404 model_not_found to the granted key (stable 7/11: the key never joined); a wrong key is 401 before any model check,
    // so a throttled 429 proves the key too (the free tier's per-minute cap).
    checkUrl: "https://api.inceptionlabs.ai/v1/chat/completions", checkAccepts: [429],
    checkBody: { model: "mercury-3", messages: [{ role: "user", content: "Hi" }], max_tokens: 1 }, cooldownSeconds: 60, hidesDeadModels: true },
  jina: { provider: "JINA", label: "Jina AI", baseUrl: "https://api.jina.ai/v1", keyPattern: /^jina_[A-Za-z0-9_-]{20,300}$/,
    checkUrl: "https://api.jina.ai/v1/embeddings", checkBody: { model: "jina-embeddings-v3", input: ["ok"] }, cooldownSeconds: 60,
    // Its catalog says "jina-ai/jina-embeddings-v3"; embeddings and rerank take the bare id.
    models: { url: "https://api.jina.ai/v1/models", ids: (payload) => stringsOf(rows(field(payload, "data")), "id")?.map((id) => id.replace(/^jina-ai\//, "")) ?? null } },
  // shortcut: Mixedbread's key prefix is not documented, so any token shape passes and the check decides; pin it once a key is seen.
  mixedbread: { provider: "MIXEDBREAD", label: "Mixedbread", baseUrl: "https://api.mixedbread.com/v1", keyPattern: /^[A-Za-z0-9_-]{20,300}$/,
    checkUrl: "https://api.mixedbread.com/v1/files", cooldownSeconds: 60 },
  agentrouter: { provider: "AGENTROUTER", label: "AgentRouter", baseUrl: "https://agentrouter.org/v1", keyPattern: /^sk-[A-Za-z0-9]{20,300}$/,
    checkUrl: "https://agentrouter.org/v1/dashboard/billing/subscription", cooldownSeconds: 60, forwardsUserAgent: true },
  // shortcut: Free.ai answers chat and /models without any key and refuses none (7/11), so its check proves nothing and its key shape is
  // unknown; pin both once Free.ai refuses a wrong key somewhere.
  freeai: { provider: "FREEAI", label: "Free.ai", baseUrl: "https://api.free.ai/v1", keyPattern: /^[A-Za-z0-9_.-]{16,300}$/,
    checkUrl: "https://api.free.ai/v1/models", cooldownSeconds: 60,
    // `{models: [{id, type}]}`: its self-hosted chat models only; external models (`self_hosted: false`) are not served by its chat endpoint.
    models: { url: "https://api.free.ai/v1/models", ids: (payload) => stringsOf(rows(field(payload, "models"))?.filter((row) => row.type === "chat" && row.self_hosted !== false) ?? null, "id") } },
  // Azure OpenAI (7/11, nous_msg:32dc26ee): `<resource>:<key>`, the v1 API at the resource's own host with its `api-key` header. A model is a
  // deployment name, so the list is the resource's deployments (v1's /models lists every base model it could deploy).
  azure: { provider: "AZURE_OPENAI", label: "Azure OpenAI", baseUrl: "https://{account}.openai.azure.com/openai/v1",
    keyPattern: /^[a-z0-9][a-z0-9-]{1,62}:[A-Za-z0-9]{32,100}$/, keyHeader: "api-key",
    // Microsoft for Startups credit ends 4/8/2027 04:44 UTC (plan clipboard:dkmX-VVYx-SX T3a); the rest of that day a card would pay.
    // Operator 9/12: coding agents in CLI panes may use it too (was backgroundOnly); spendsGrant keeps Claude Code out and stops at 90% of the credit.
    creditUntil: "2027-08-04T04:44:00Z", cooldownSeconds: 60, spendsGrant: true,
    checkUrl: "https://{account}.openai.azure.com/openai/v1/models",
    models: { url: "https://{account}.openai.azure.com/openai/deployments?api-version=2022-12-01",
      ids: (payload) => stringsOf(rows(field(payload, "data"))?.filter(azureDeploymentReady) ?? null, "id")?.filter(azureDeploymentAllowed) ?? null },
    keyFrom: azureKeyFrom },
  // shortcut: Z.AI's key shape (`<id>.<secret>`) is not pinned, so the check decides; pin it once a key is seen.
  zai: { provider: "ZAI", label: "Z.AI", baseUrl: "https://api.z.ai/api/paas/v4", keyPattern: /^[A-Za-z0-9_.-]{20,300}$/,
    checkUrl: "https://api.z.ai/api/paas/v4/models", cooldownSeconds: 60,
    // Z.ai startup program $300 (6/12/2026-5/1/2027, engproj:L3NF2xO5VGD4): its day may end on Beijing time (UTC+8, unconfirmed), so stop 12:40 UTC.
    // List prices per 1M (docs.z.ai pricing, 7/12/2026); Z.ai reports no cost, so a paid model without a price here is never sent.
    paidOnGrant: { until: "2027-01-05T12:40:00Z", prices: Object.fromEntries(([
      ["glm-5.4", 1.4, 0.26, 4.4], ["glm-5.3", 1.4, 0.26, 4.4], ["glm-5.3-flash", 0.15, 0.03, 0.5], ["glm-5.3-flashx", 0.37, 0.075, 1.25],
      ["glm-5.2", 1.4, 0.26, 4.4], ["glm-5.1", 1.4, 0.26, 4.4], ["glm-5", 1, 0.2, 3.2], ["glm-4.7", 0.6, 0.11, 2.2], ["glm-4.6", 0.6, 0.11, 2.2],
      ["glm-4.7-flashx", 0.07, 0.01, 0.4], ["glm-4.5", 0.6, 0.11, 2.2], ["glm-4.5-x", 2.2, 0.45, 8.9], ["glm-4.5-air", 0.2, 0.03, 1.1],
      ["glm-4.5-airx", 1.1, 0.22, 4.5], ["glm-4.6v", 0.3, 0.05, 0.9], ["glm-4.6v-flashx", 0.04, 0.004, 0.4], ["glm-4.5v", 0.6, 0.11, 1.8]
    ] as const).map(([id, input, cached, output]) => [id, { input_per_1m: input, cached_input_per_1m: cached, output_per_1m: output }])) } },
  // /v1/user/info answers 410 (code 20092, deprecated) since 11/2026; /v1/models needs the key (401 without) and spends nothing.
  siliconflow: { provider: "SILICONFLOW", label: "SiliconFlow", baseUrl: "https://api.siliconflow.com/v1", keyPattern: /^sk-[A-Za-z0-9]{20,300}$/,
    checkUrl: "https://api.siliconflow.com/v1/models", cooldownSeconds: 60 },
  // Mistral La Plateforme's free tier (7/11): every model, rate limited (a 429 cools the key), no card; its catalog needs the key (401 without).
  mistral: { provider: "MISTRAL", label: "Mistral", baseUrl: "https://api.mistral.ai/v1", keyPattern: /^[A-Za-z0-9_-]{24,200}$/,
    checkUrl: "https://api.mistral.ai/v1/models", checkAccepts: [429], cooldownSeconds: 30, hidesDeadModels: true,
    // Operator goal 6af25723 (7/12): background, non-code work only, about one request a second.
    backgroundOnly: true, minIntervalMs: 1000 },
  ovh: { provider: "OVH", label: "OVHcloud AI Endpoints", baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
    keyPattern: new RegExp(`^${GATEWAY_KEYLESS_KEY}$`), keyless: true, checkUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/models", cooldownSeconds: 60 },
  // Claude on the clouds' credits (plan clipboard:qIOxhbvXfHyT step 3): Bedrock waits on AWS Activate (case 179368413500454), Vertex on Google for
  // Startups. The key check is an empty Messages request: 400 (no messages) after the key is read, so it spends nothing; a throttled 429 proves it too.
  // shortcut: a cloud that validates the body before the key would pass a wrong key here; its first real request (401) then takes the key out.
  bedrock: { provider: "BEDROCK", label: "Claude on Amazon Bedrock", baseUrl: "https://bedrock-runtime.{region}.amazonaws.com/anthropic/v1", keyPattern: BEDROCK_KEY,
    keyFrom: bedrockKeyFrom, messages: bedrockMessages, fixedModels: BEDROCK_MODELS, spendsGrant: true, cooldownSeconds: 60,
    checkBody: { model: "claude-haiku-4-5", max_tokens: 1, messages: [] }, checkAccepts: [400, 429] },
  vertex: { provider: "VERTEX", label: "Claude on Google Vertex AI", baseUrl: "https://aiplatform.googleapis.com/v1", keyPattern: VERTEX_KEY,
    keyFrom: vertexKeyFrom, messages: vertexMessages, fixedModels: CLOUD_CLAUDE_MODELS, spendsGrant: true, cooldownSeconds: 60,
    checkBody: { model: "claude-haiku-5-5", max_tokens: 1, messages: [] }, checkAccepts: [400, 429] },
  // SpaceApp Model (plan 20261203-spaceapp-model step 7): llama-server on this host's CPU (local/chat.ts), keyless; adding its account is the switch.
  local: { provider: "LOCAL", label: "SpaceApp Model (local)", baseUrl: `http://127.0.0.1:${LOCAL_CHAT_PORT}/v1`, keyPattern: new RegExp(`^${GATEWAY_KEYLESS_KEY}$`),
    keyless: true, fixedModels: Object.keys(LOCAL_CHAT.models), start: (model) => localChatServer.start(model) },
  // The user's own Ollama / LM Studio (plan clipboard:ProxdWUf5jYV step 1α): both serve the OpenAI API under /v1; adding a server's account is the switch.
  ollama: { provider: "OLLAMA", label: "Ollama", ...userServer },
  lmstudio: { provider: "LMSTUDIO", label: "LM Studio", ...userServer }
};

/** Azure's portal shows Endpoint and Key apart: `https://<resource>.openai.azure.com/` (or `.cognitiveservices.`) and its first key-shaped word. */
export function azureKeyFrom(pasted: string): string | null {
  if (/^[a-z0-9][a-z0-9-]{1,62}:[A-Za-z0-9]{32,100}$/.test(pasted)) return pasted;
  // format: url
  const resource = /https:\/\/([a-z0-9][a-z0-9-]{1,62})\.(?:openai|cognitiveservices)\.azure\.com/i.exec(pasted)?.[1]?.toLowerCase();
  const key = /(?<![A-Za-z0-9])[A-Za-z0-9]{32,100}(?![A-Za-z0-9])/.exec(pasted)?.[0];
  return resource && key ? `${resource}:${key}` : null;
}
/** The key's header: Bearer, the provider's own (Azure's `api-key`), or none (OVH's anonymous access). */
const keyHeaders = (entry: KeyPoolProvider, token: string): Record<string, string> =>
  entry.keyless ? {} : entry.keyHeader ? { [entry.keyHeader]: token } : { authorization: `Bearer ${token}` };

/** The URL and Bearer token for a stored key: `<account>:<token>` fills `{account}` (Cloudflare); any other key goes as it is. */
export function poolUpstream(url: string, apiKey: string): { url: string; token: string } {
  if (url.includes("{server}")) return { url: url.replaceAll("{server}", apiKey), token: "" };
  if (!url.includes("{account}")) return { url, token: apiKey };
  const at = apiKey.indexOf(":");
  return { url: url.replaceAll("{account}", apiKey.slice(0, at)), token: apiKey.slice(at + 1) };
}

/** A pool's model ids as its catalog lists them through one key (the daily probe and the supported-models list), or the HTTP status. */
export async function catalogIds(entry: KeyPoolProvider, apiKey: string, fetchImpl: typeof fetch, baseUrl = entry.baseUrl, disabledModels: string[] = [], onAzure?: (rows: Record<string, unknown>[]) => void): Promise<{ ids: string[] } | { status: number }> {
  if (entry.fixedModels) return { ids: [...entry.fixedModels] };
  const catalog = poolUpstream(entry.models?.url ?? `${baseUrl}/models`, apiKey);
  const refused = await refusedServer(entry, catalog.url);
  if (refused) return { status: refused.status };
  const listed = await fetchImpl(catalog.url, { headers: { ...keyHeaders(entry, catalog.token), accept: "application/json" }, signal: AbortSignal.timeout(20_000),
    redirect: redirectFor(entry) });
  if (!listed.ok) return { status: listed.status };
  let payload: unknown = null;
  try { payload = JSON.parse(await readBounded(listed, 16 * 1024 * 1024)); } catch { /* not JSON: no ids */ }
  if (entry.provider === "AZURE_OPENAI") {
    const {data} = await azureDeploymentPages(payload, catalog.url, async page => {
      const response = await fetchImpl(page, {headers: keyHeaders(entry, catalog.token), redirect: "error", signal: AbortSignal.timeout(20_000)});
      if (!response.ok) throw new Error("Incomplete Azure deployment list.");
      return JSON.parse(await readBounded(response, 16 * 1024 * 1024));
    });
    onAzure?.(data);
    payload = {data:data.filter(row => !gatewayModelDisabled(row.model, disabledModels))};
  }
  const ids = entry.models ? entry.models.ids(payload) : stringsOf(rows(field(payload, "data")), "id");
  // A pool without a card: its free models first (Z.AI's own list leaves them out), then the paid ones it lists.
  const free = GATEWAY_POOL_FREE_MODELS[entry.provider] ?? [];
  return ids ? { ids: [...new Set([...free, ...ids])] } : { status: 502 };
}
/** A daily quota by the provider's own id of it: OpenRouter's, Groq's RPD and TPD, 86400 seconds. */
const DAILY_CAP = /free-models-per-day|\bRPD\b|\bTPD\b|86400/;
/** Workers AI: the day's free neurons are spent. */
const CLOUDFLARE_DAILY_SPENT = "4006";
/** Seconds of a key's 429 cooldown (see the registry's note); undefined leaves it to the balancer (the message's "try again in", else its backoff). */
export function poolCooldownSeconds(entry: KeyPoolProvider, retryAfter: string | null, message: string, nowMs: number, retryAfterMs?: string | null, code?: unknown): number | undefined {
  const header = Number(retryAfter);
  if (retryAfter && Number.isFinite(header) && header > 0) return header;
  const date = retryAfter && Number.isNaN(header) ? Date.parse(retryAfter) : NaN;
  if (date > nowMs) return (date - nowMs) / 1000;
  const milliseconds = Number(retryAfterMs);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds / 1000;
  if (parseRetryAfter(message) !== null) return undefined;
  if (DAILY_CAP.test(message) || String(code) === CLOUDFLARE_DAILY_SPENT) return Math.ceil((Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate() + 1) - nowMs) / 1000);
  return entry.cooldownSeconds;
}

export type KeyPoolSlug = keyof typeof keyPoolProviders;
/** A provider error saying the key has no credit (OpenAI: code credit_balance_exhausted or insufficient_quota, type insufficient_quota). */
const outOfCredit = (error: { code?: unknown; type?: unknown } | undefined) =>
  Boolean(error) && (["insufficient_quota", "credit_balance_exhausted"].includes(String(error!.code)) || error!.type === "insufficient_quota");
/** A 403 saying the account's access period ended (AMD Token Lab: code access_expired), not a bad key. */
const accessExpired = (error: { code?: unknown; type?: unknown }) => error.code === "access_expired" || error.type === "access_expired";
// OpenCode keeps Sol on Global Standard, using the next Sol generation's independent capacity on a 429.
const AZURE_GLOBAL_SOL = ["gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-sol", "gpt-5.6-sol"];

/** Hold Azure's opening status events so a 200 carrying an immediate rate-limit or foreign-encrypted-content error can be retried before output. */
export async function azureStreamHead(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<{ chunks: Uint8Array[]; rateLimited: string | null; foreignEncrypted?: true }> {
  const decoder = new TextDecoder();
  const chunks: Uint8Array[] = [];
  let heldBytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { chunks, rateLimited: null };
    chunks.push(value);
    heldBytes += value.byteLength;
    text += decoder.decode(value, { stream: true });
    const lines = text.split("\n");
    text = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      try {
        const event = JSON.parse(line.slice(5)) as { type?: string; error?: { code?: unknown; message?: unknown }; response?: { error?: { code?: unknown; message?: unknown } } };
        if (event.type === "response.created" || event.type === "response.in_progress") continue;
        const error = event.error ?? event.response?.error;
        if (error?.code === "rate_limit_exceeded") {
          return { chunks, rateLimited: typeof error.message === "string" && error.message ? error.message.slice(0, 300) : "rate_limit_exceeded" };
        }
        // Azure's in-stream refusal of another provider's encrypted content carries no code (12/12).
        if (error && (error.code == null || isForeignReasoningError(error.code))) return { chunks, rateLimited: null, foreignEncrypted: true };
      } catch { /* Leave an unrecognized event to the client. */ }
      return { chunks, rateLimited: null };
    }
    if (heldBytes > 1024 * 1024) return { chunks, rateLimited: null };
  }
}

export const keyPoolSlugFor = (provider: GatewayProvider): KeyPoolSlug | null =>
  (Object.entries(keyPoolProviders).find(([, entry]) => entry.provider === provider)?.[0] as KeyPoolSlug | undefined) ?? null;

/** Whether a key works, by the provider's free check request. */
export async function checkPoolKey(entry: KeyPoolProvider, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; status: number; detail?: string; accessExpired?: boolean }> {
  try {
    const built = entry.messages ? await entry.messages({ apiKey, body: entry.checkBody ?? {}, streaming: false, headers: {}, fetchImpl }) : null;
    const { url, token } = poolUpstream(entry.start ? `${await entry.start(null)}/models` : entry.checkUrl ?? "", apiKey);
    const refused = await refusedServer(entry, url);
    if (refused) return refused;
    const response = await fetchImpl(built?.url ?? url, { signal: AbortSignal.timeout(15_000), redirect: redirectFor(entry),
      ...(entry.checkBody ? { method: "POST", body: built?.body ?? JSON.stringify(entry.checkBody) } : {}),
      headers: { ...(built?.headers ?? keyHeaders(entry, token)), accept: "application/json", ...(entry.checkBody ? { "content-type": "application/json" } : {}) } });
    if (!response.ok) {
      // The provider's own reason (7/12: Inception's 402 and AMD's 403 showed only the status), the key never echoed.
      const text = await response.text().catch(() => "");
      const detail = providerMessage(text)?.replaceAll(apiKey, "[key]");
      return { ok: Boolean(entry.checkAccepts?.includes(response.status)), status: response.status, ...(detail ? { detail } : {}),
        ...(response.status === 403 && accessExpired(providerError(text)) ? { accessExpired: true } : {}) };
    }
    if (!entry.checkOk) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: true, status: response.status };
    }
    return { ok: entry.checkOk(await response.json().catch(() => null)), status: response.status };
  } catch (error) {
    return { ok: false, status: error instanceof UpstreamRefusal ? error.status : 0 };
  }
}

/** An error body's error object: OpenAI's `{error}`, or Cloudflare's `{errors: [...]}`; Gemini wraps its error in a one-element array. */
function providerError(text: string): { code?: unknown; type?: unknown; message?: unknown } {
  try {
    const json = JSON.parse(text) as unknown;
    const parsed = (Array.isArray(json) ? json[0] : json) as { error?: { code?: unknown }; errors?: Array<{ code?: unknown }> } | null;
    return parsed?.error ?? parsed?.errors?.[0] ?? {};
  } catch { return {}; }
}

/** An error body's message (OpenAI `{error}`, Cloudflare `{errors: [...]}`, Gemini's one-element array, FastAPI `{detail}`), at most 300 characters. */
function providerMessage(text: string): string | null {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return text.trim().slice(0, 300) || null; }
  const body = (Array.isArray(json) ? json[0] : json) as { error?: unknown; errors?: Array<{ message?: unknown }>; detail?: unknown; message?: unknown } | null;
  const error = body?.error ?? body?.errors?.[0];
  const message = typeof error === "string" ? error : (error as { message?: unknown } | undefined)?.message ?? body?.detail ?? body?.message;
  return typeof message === "string" && message.trim() ? message.trim().slice(0, 300) : null;
}

const usageNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null);

export interface PoolUsage { inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null; costUsd: number | null }

/**
 * Token usage from a Chat Completions or Responses payload (`usage` at the top or inside `response`), with the
 * cost in USD when the provider reports it (OpenRouter's `usage.cost`).
 */
export function readPoolUsage(payload: unknown): PoolUsage | null {
  const holder = payload && typeof payload === "object" ? payload as Record<string, unknown> : null;
  const response = holder?.response && typeof holder.response === "object" ? holder.response as Record<string, unknown> : null;
  const usage = (holder?.usage ?? response?.usage) as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== "object") return null;
  const details = (usage.prompt_tokens_details ?? usage.input_tokens_details) as Record<string, unknown> | undefined;
  return {
    // Jina's rerank answers only total_tokens (all of it input).
    inputTokens: usageNumber(usage.prompt_tokens ?? usage.input_tokens ?? usage.total_tokens),
    outputTokens: usageNumber(usage.completion_tokens ?? usage.output_tokens),
    cachedInputTokens: usageNumber(details?.cached_tokens),
    costUsd: typeof usage.cost === "number" && Number.isFinite(usage.cost) && usage.cost >= 0 && usage.cost < 1000 ? usage.cost : null
  };
}

/**
 * Azure bills a deployment at OpenAI's list price; a Data Zone deployment (our "-eu" names) costs 10% more (OpenAI pricing page, 12/12).
 * Step log 12/12: unpriced, 6,209 Azure requests in 7 days logged no cost, so the $200 credit stop counted $0 against about $195 spent.
 */
export function azureCostUsd(usage: PoolUsage | null, deployment: string): number | null {
  const eu = deployment.endsWith("-eu");
  const cost = costUsd(usage, eu ? deployment.slice(0, -3) : deployment, null);
  return cost === null ? null : eu ? cost * 1.1 : cost;
}

/** A Claude pool's usage: input counts the cache reads and writes too (as the Claude routes log it), and the cost at Anthropic's list price. */
function claudePoolUsage(usage: ClaudeUsageTokens, model: string): PoolUsage {
  const cost = claudeCostUsd(usage, model);
  return { inputTokens: usage.inputTokens === null ? null : usage.inputTokens + (usage.cacheReadInputTokens ?? 0) + (usage.cacheCreationInputTokens ?? 0),
    outputTokens: usage.outputTokens, cachedInputTokens: usage.cacheReadInputTokens,
    // shortcut: Anthropic's list price +10% (the clouds' regional premium) for every request so the credit cap errs early; use each cloud's billed cost once a credit lands.
    costUsd: cost === null ? null : cost * 1.1 };
}
/**
 * A credit pool stops at 90% of its grant spent: a technical bound, because its spend is a list-price estimate and the request log reaches the
 * daily sums about a second late, so the rest absorbs requests in flight and price drift and the card is never charged.
 */
const CREDIT_STOP = 0.9;
/** A shared credit's billing reading counts for this long: other services' spend on it is unseen in between (Azure's whole profile burns about $30 a day). */
const SHARED_READING_MAX_AGE_MS = 7 * 86_400_000;
// shortcut: a fixed rest, as a Bedrock refusal names no reset; read its retry-after if Bedrock starts sending one.
const OVERFLOW_REST_MS = 10 * 60_000;
/** The Bedrock model a Claude Code request overflows to: Haiku and Sonnet calls on Sonnet, the rest (code work) on Opus. */
export const bedrockOverflowModel = (model: string) => (["sonnet", "haiku"].includes(claudeModelFamily(model) ?? "") ? "claude-sonnet-5-5" : "claude-opus-5-5");

interface PoolCreditOptions {
  now?: () => number;
  settings: () => Promise<GatewaySettings>;
  /** The credit grants (GATEWAY_FREE_GRANTS) and what a provider has spent since a day (the gateway's daily sums); without them a credit pool refuses. */
  grants?: Partial<Record<GatewayProvider, GatewayFreeGrant>>; creditSpent?: (provider: GatewayProvider, sinceDay: string) => Promise<number>;
  /** The newest billing reading of a shared credit (GatewayFreeGrant.sharedUsd: Azure's, readAzureCredit); without one the pool keeps its own amount stop. */
  sharedCredit?: () => Promise<{ day: string; leftUsd: number } | null>;
  /** The most expensive UTC day of a provider's spend (one account's when accountId is set) since a day; without it the freeze reserve is the 10% stop alone. */
  peakDaySpent?: (provider: GatewayProvider, accountId: string | null, sinceDay: string) => Promise<number>;
}

export function createPoolCreditPolicy(options: PoolCreditOptions) {
  const now = options.now ?? Date.now;
  /** Whether a no-card pool's grant may pay this paid model now (before its cutoff and priced); the credit itself is checked apart. */
  const paidGrantOpen = (entry: KeyPoolProvider, model: string) =>
    Boolean(entry.paidOnGrant && now() < Date.parse(entry.paidOnGrant.until) && priceForModel(model, entry.paidOnGrant.prices));

  /** Operator 18/12 (plan clipboard:OLqBct7wdPbD): a credit freezes with max(10% of its grant, 3 x its most expensive day) left, before a card pays. */
  async function freezeReserve(grantUsd: number, provider: GatewayProvider, accountId: string | null, since: string) {
    const peak = await options.peakDaySpent?.(provider, accountId, since).catch(() => 0) ?? 0;
    return Math.max(grantUsd * (1 - CREDIT_STOP), 3 * peak);
  }

  /** Why a credit pool may not spend now (code and message), or null. */
  async function creditRefusal(entry: KeyPoolProvider): Promise<[string, string] | null> {
    const grant = (options.grants ?? GATEWAY_FREE_GRANTS)[entry.provider];
    if (!grant?.amount || grant.unit !== "usd" || !options.creditSpent) {
      return ["credit_not_recorded", `${entry.label} has no credit recorded in Space Gateway; a card would pay, so it sends nothing there.`];
    }
    if (grant.validUntil && new Date(now()).toISOString().slice(0, 10) > grant.validUntil) {
      return ["credit_expired", `${entry.label}'s credit ended on ${grant.validUntil}; past it a card pays, so Space Gateway stopped using it.`];
    }
    const reading = grant.sharedUsd ? await options.sharedCredit?.().catch(() => null) : null;
    if (grant.sharedUsd && reading && now() - Date.parse(reading.day) <= SHARED_READING_MAX_AGE_MS) {
      // Billing lags a day or more: the pool's own spend since the reading's day comes off again, so it errs early.
      const left = reading.leftUsd - await options.creditSpent(entry.provider, reading.day);
      const reserve = await freezeReserve(grant.sharedUsd, entry.provider, null, grant.since);
      return left <= reserve ? ["credit_spent", `${entry.label}'s shared $${grant.sharedUsd} credit has about $${left.toFixed(2)} left; Space Gateway freezes it with $${reserve.toFixed(2)} left (10% of the credit or 3 days of its costliest day) so the card is never charged.`] : null;
    }
    const spent = await options.creditSpent(entry.provider, grant.since);
    const reserve = await freezeReserve(grant.amount, entry.provider, null, grant.since);
    if (spent >= grant.amount - reserve) {
      return ["credit_spent", grant.sharedUsd
        ? `${entry.label} has spent about $${spent.toFixed(2)} of Space Gateway's own $${grant.amount} stop, used while no billing reading of the shared $${grant.sharedUsd} credit is under ${SHARED_READING_MAX_AGE_MS / 86_400_000} days old; Space Gateway freezes it with $${reserve.toFixed(2)} left so the card is never charged.`
        : `${entry.label} has spent about $${spent.toFixed(2)} of its $${grant.amount} credit; Space Gateway freezes it with $${reserve.toFixed(2)} left (10% of the credit or 3 days of its costliest day) so the card is never charged.`];
    }
    if (entry.provider !== "BEDROCK") return null;
    const cap = (await options.settings()).bedrockDailyCapUsd;
    const today = await options.creditSpent(entry.provider, new Date(now()).toISOString().slice(0, 10));
    return today >= cap * CREDIT_STOP
      ? ["daily_cap_reached", `${entry.label} has spent about $${today.toFixed(2)} today of its $${cap} daily cap; Space Gateway stops at ${CREDIT_STOP * 100}% until tomorrow (UTC).`] : null;
  }
  return { paidGrantOpen, creditRefusal, freezeReserve };
}

export function registerKeyPoolRoutes(app: FastifyInstance, helpers: GatewayRouteHelpers, options: PoolCreditOptions & {
  pools: Partial<Record<KeyPoolSlug, AccountPool>>; logs: RequestLogWriter;
  fetchImpl?: typeof fetch; maxAccountAttempts?: number; baseUrls?: Partial<Record<KeyPoolSlug, string>>;
  settleKeyUsage?: (keyId: string, usage: { inputTokens: number; outputTokens: number; costMicros: number; model: string | null; at: string }) => Promise<void>;
  managedAzure?: ManagedCodex["azure"];
  dailyProbe?: (inventories: Map<GatewayProvider, string[]>) => Promise<void>;
  checks?: ModelChecks; internalToken?: string | null;
  nousPoolKey?: () => Promise<GatewayApiKeyRecord | undefined>;
  /** Gemini Pro's chat on the Antigravity pool (images-route.ts); without it the GOOGLE_AI pool refuses Pro. */
  geminiProChat?: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  azureCodexCapabilities?: () => Promise<Map<string, AzureCodexCapability>>;
  azureRoom?: (ids: string[], now: number) => Promise<Map<string, AzureRoom>>;
  /** Azure accounts whose every new call needs a credit hold (azure-usage-gate.ts), and each account's Gateway spend on a UTC day. */
  azureGate?: AzureGateConfig; accountSpent?: (accountId: string, day: string) => Promise<number>;
}) {
  const { paidGrantOpen, creditRefusal, freezeReserve } = createPoolCreditPolicy(options);
  const fetchImpl = options.fetchImpl ?? fetch;
  const hidden = (entry: KeyPoolProvider, model: string, settings: GatewaySettings) => gatewayModelDisabled(model, settings.disabledModels) || Boolean(entry.hidesDeadModels && options.checks?.isDead(entry.provider, model));
  const now = options.now ?? Date.now;
  const maxAttempts = options.maxAccountAttempts ?? 3;
  const gate = createAzureUsageGate(options.azureGate ?? {}, { room: options.azureRoom, todaySpent: options.accountSpent, now });
  const azureMetadata = createAzureMetadataSource(fetchImpl, now);
  const INVENTORY_REUSE_MS = 30_000; // A fresh list is fetched on menu open; a following turn can reuse it.
  type PilotEntry = PilotDeployment & { observed?: string[] | "unsupported"; observedAt?: number };
  const observation = (row?: PilotEntry) => row && ((Array.isArray(row.observed) && row.observed.length > 0) ||
    (row.observedAt !== undefined && now() - row.observedAt < INVENTORY_REUSE_MS)) ? row.observed : undefined;
  type AccountInventory = Map<string, PilotEntry>;
  const verified = new Map<string, { at: number; resource: string; rows: AccountInventory }>();
  async function pilotInventory(account: GatewayAccountRecord, pool: AccountPool, binding: AzureRoom, fresh: boolean): Promise<AccountInventory> {
    const credential = (await pool.credentials(account)).accessToken;
    const resource = credential.split(":", 1)[0]?.toLowerCase();
    if (!resource || (binding.resource && binding.resource !== resource)) return new Map();
    const saved = verified.get(account.id);
    // A Responses call immediately following its live list can reuse that same verified resource inventory.
    if (!fresh && saved?.resource === resource && now() - saved.at < INVENTORY_REUSE_MS) return saved.rows;
    const metadata = await azureMetadata();
    const entry = keyPoolProviders.azure, {url, token} = poolUpstream(entry.models!.url, credential);
    const load = async (page: string) => {
      const response = await fetchImpl(page, { headers: keyHeaders(entry, token), redirect: "error", signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error("Azure resource inventory unavailable");
      return JSON.parse(await readBounded(response, 16 * 1024 * 1024));
    };
    try {
      const inventory: AccountInventory = new Map();
      const {data} = await azureDeploymentPages(await load(url), url, load);
      for (const row of data) {
        if (typeof row.id !== "string" || !azureDeploymentAllowed(row.id)) continue;
        const deployment = pilotDeployment(row, metadata);
        if (!deployment) continue;
        const old = saved?.resource === resource ? saved.rows.get(row.id) : undefined;
        // A single upstream refusal is not a permanent property of a deployment version.
        inventory.set(row.id, old?.model === deployment.model && old.version === deployment.version
          ? { ...deployment, observed: observation(old), observedAt: old.observedAt } : deployment);
      }
      verified.set(account.id, {resource, at: now(), rows: inventory});
      return inventory;
    } catch { verified.delete(account.id); return new Map(); }
  }
  const azureEfforts = new Map<string, string[]>();
  const azureRates = azureLimits(now);
  const identities = new Map<string, Map<string, Record<string, unknown>>>();
  function rememberDeployments(account: string, data: Record<string, unknown>[]) {
    const seen = new Map<string, Record<string, unknown>>();
    for (const row of data) {
      if (typeof row.id !== 'string') continue;
      const previous = identities.get(account)?.get(row.id);
      if (previous && (previous.model !== row.model || previous.version !== row.version)) azureEfforts.delete(`${account}:${row.id}`);
      seen.set(row.id, { id: row.id, model: row.model, version: row.version });
    }
    identities.set(account, seen);
  }
  const directProbes = async () => options.azureCodexCapabilities?.().catch(() => undefined);

  /** Gateway key + project → until when Claude Code's Bedrock reserve is not tried for it (claudeOverflow). */
  const overflowRests = new Map<string, number>();
  const nextSlot = new Map<GatewayProvider, number>();
  /** The verified Azure accounts left above their own freeze reserve (azureCreditRoom keeps the 10% stop; this adds 3 x the account's costliest day). */
  async function accountsAboveReserve(room: Map<string, AzureRoom>) {
    const since = (options.grants ?? GATEWAY_FREE_GRANTS).AZURE_OPENAI?.since;
    if (!since) return room;
    const kept = new Map<string, AzureRoom>();
    for (const [id, r] of room) {
      if (r.leftUsd === undefined || !(r.fraction > 0) || r.leftUsd > await freezeReserve(r.leftUsd / r.fraction, "AZURE_OPENAI", id, since)) kept.set(id, r);
    }
    return kept;
  }
  /** Waits for the pool's next free slot (minIntervalMs); slots are handed out in arrival order. */
  async function paced(entry: KeyPoolProvider) {
    if (!entry.minIntervalMs) return;
    const at = Math.max(now(), nextSlot.get(entry.provider) ?? 0);
    nextSlot.set(entry.provider, at + entry.minIntervalMs);
    if (at > now()) await new Promise((resolve) => setTimeout(resolve, at - now()));
  }

  function poolFor(request: FastifyRequest, reply: FastifyReply, fixed?: KeyPoolSlug): { slug: KeyPoolSlug; entry: KeyPoolProvider; pool: AccountPool; baseUrl: string } | null {
    const slug = fixed ?? (request.params as { provider?: string }).provider as KeyPoolSlug;
    const entry = keyPoolProviders[slug];
    const pool = entry ? options.pools[slug] : undefined;
    if (!entry || !pool) {
      void reply.code(404).send(gatewayError("unknown_pool", "Space Gateway has no key pool with this name.", "invalid_request_error"));
      return null;
    }
    return { slug, entry, pool, baseUrl: (options.baseUrls?.[slug] ?? entry.baseUrl).replace(/\/+$/, "") };
  }

  /** The next key: round robin over usable keys in the gateway key's scope (or one key, for single-account routing). */
  async function nextAccount(pool: AccountPool, settings: GatewaySettings, scope: Set<string> | null, tried: Set<string>, room?: Map<string, AzureRoom>) {
    const accounts = (await pool.accounts()).filter((account) => (!scope || scope.has(account.id)) && !tried.has(account.id));
    if (room) {
      for (const account of accounts.filter(a => room.has(a.id)).sort((a, b) => room.get(b.id)!.fraction - room.get(a.id)!.fraction)) {
        const state = pool.toBalancerState(account);
        if (state.status === "REAUTH_REQUIRED") continue;
        const eligible = selectAccount([state], { now: now() / 1000, allowBackoffFallback: false });
        pool.absorb(state);
        if (eligible.account) return account;
      }
      return undefined;
    }
    const states = accounts.map((account) => pool.toBalancerState(account));
    const result = selectAccount(states, { now: now() / 1000, routingStrategy: settings.routingStrategy === "SINGLE_ACCOUNT" ? "SINGLE_ACCOUNT" : "ROUND_ROBIN" });
    for (const state of states) pool.absorb(state);
    return result.account ? accounts.find((account) => account.id === result.account!.accountId) : undefined;
  }

  /** Whether the provider's free check clears the key; a check that got no verdict (unreachable, throttled, 5xx) never condemns it. */
  const keyPasses = async (entry: KeyPoolProvider, pool: AccountPool, account: GatewayAccountRecord) => {
    const { ok, status } = await checkPoolKey(entry, (await pool.credentials(account)).accessToken, fetchImpl);
    return ok || status === 0 || status === 429 || status >= 500;
  };
  /** AgentRouter's 401 to a key that passes its check refuses the calling client, not the key: a 502 the caller fails over from, the key untouched. */
  const clientRefusal = async (entry: KeyPoolProvider, pool: AccountPool, account: GatewayAccountRecord, status: number) =>
    entry.forwardsUserAgent && status === 401 && await keyPasses(entry, pool, account)
    ? { status: 502, text: JSON.stringify(gatewayError("upstream_client_refused", `${entry.label} serves only the clients it knows and refused this one.`)) } : null;
  const clientAgent = (entry: KeyPoolProvider, request: FastifyRequest): Record<string, string> =>
    entry.forwardsUserAgent && request.headers["user-agent"] ? { "user-agent": String(request.headers["user-agent"]) } : {};

  /** Marks a key by the upstream's answer; returns whether another key may be tried. */
  async function recordFailure(entry: KeyPoolProvider, pool: AccountPool, account: GatewayAccountRecord, status: number, text: string,
    headers: Headers | null): Promise<boolean> {
    const error = providerError(text);
    const message = typeof error.message === "string" ? error.message.slice(0, 300) : `HTTP ${status}`;
    // A rejected key leaves rotation until it is added again; a 403 can be about one model, so the key stays usable.
    if (status === 401) { await pool.refreshRejectedToken(account, "token_invalidated"); return true; }
    // AMD Token Lab's 403 access_expired (6/12): the account's access period ended, the key is fine; out until the provider adds points.
    if (status === 403 && accessExpired(error)) { await pool.markQuotaExceeded(account, { message, resetsInSeconds: 24 * 3600 }); return true; }
    if (status === 403) {
      // One model outside the plan (Mistral Large on the free tier, 11/12) is not a dead key: ask the provider's free check first.
      if (!(await keyPasses(entry, pool, account))) await pool.markPermanentFailure(account, "token_invalidated", false);
      return true;
    }
    if (status === 402 || outOfCredit(error)) {
      // Out of credit: the key stays out of rotation for a day, or until the operator tops it up and tests it.
      await pool.markQuotaExceeded(account, { message, resetsInSeconds: 24 * 3600 });
      return true;
    }
    // Z.AI's 1305 "temporarily overloaded" is that model's load, not the key's limit (8/12: glm-4.7-flash's took glm-5.4 out with the key).
    if (status === 429 && entry.provider === "ZAI" && String(error.code) === "1305") return false;
    if (status === 429) {
      await pool.markRateLimited(account, { message, resetsInSeconds: poolCooldownSeconds(entry, headers?.get("retry-after") ?? null, message, now(), headers?.get("retry-after-ms"), error.code) });
      return true;
    }
    if (status >= 500) { pool.markTransientError(account.id); return true; }
    return false;
  }

  /** `overflow`: the Claude route hands an already authenticated Claude Code request to this pool (claudeOverflow). */
  type PoolPath = "chat/completions" | "responses" | "embeddings" | "rerank" | "messages";
  async function forward(request: FastifyRequest, reply: FastifyReply, path: PoolPath, overflow?: KeyPoolSlug, pilot = false) {
    // request.id can come from the client's x-request-id; a credit hold needs an id only this server makes.
    const holdId = randomUUID();
    try { return await forwardOnce(request, reply, path, holdId, overflow, pilot); } finally { gate.release(holdId); }
  }
  async function forwardOnce(request: FastifyRequest, reply: FastifyReply, path: PoolPath, holdId: string, overflow?: KeyPoolSlug, pilot = false) {
    if (!overflow && !(await helpers.authenticate(request, reply))) return reply;
    const target = overflow ? { slug: overflow, entry: keyPoolProviders[overflow], pool: options.pools[overflow]!,
      baseUrl: (options.baseUrls?.[overflow] ?? keyPoolProviders[overflow].baseUrl).replace(/\/+$/, "") } : poolFor(request, reply, pilot ? "azure" : undefined);
    if (!target) return reply;
    const { entry, pool } = target;
    let baseUrl = target.baseUrl;
    if (Boolean(entry.messages) !== (path === "messages")) {
      return reply.code(404).send(gatewayError("unknown_route", `${entry.label}'s pool does not serve /${path}.`, "invalid_request_error"));
    }
    // Operator rule 7/11 (nous_msg:21ec89e5): the cloud credits never serve Claude Code, which runs on the Claude subscriptions alone;
    // operator YES 8/12 (nous_msg:523e0988): except Bedrock as the reserve once the Claude subscriptions are spent (claudeOverflow only).
    if (entry.spendsGrant && isClaudeCodeRequest(request.headers) && !overflow) {
      return reply.code(403).send(gatewayError("client_not_allowed", `${entry.label} does not serve Claude Code; Claude Code runs on the Claude subscriptions.`, "invalid_request_error"));
    }
    // Operator rule 13/11 14:38 BKK (space_memory:1d4a68e62b204390bf49f5f4): granted pools serve only helper panes' non-code work, never code.
    if (entry.backgroundOnly) {
      const client = detectClient(request.headers);
      if (isClaudeCodeRequest(request.headers) || (client && CODE_CLIENTS.has(client))) {
        return reply.code(403).send(gatewayError("client_not_allowed", `${entry.label} serves background, non-code work only, never a coding agent.`, "invalid_request_error"));
      }
      if (request.gatewayApiKey!.trafficClass !== "BACKGROUND") {
        return reply.code(403).send(gatewayError("key_not_allowed", `${entry.label} serves only BACKGROUND keys.`, "invalid_request_error"));
      }
    }
    if (entry.creditUntil && now() >= Date.parse(entry.creditUntil)) {
      return reply.code(402).send(gatewayError("credit_expired", `${entry.label}'s credit ended on ${entry.creditUntil}; past it a card pays, so Space Gateway stopped using it.`));
    }
    const key = request.gatewayApiKey!;
    const startedAt = now();
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body) ? { ...(request.body as Record<string, unknown>) } : null;
    if (!body) return reply.code(400).send(gatewayError("invalid_request", "The request body must be a JSON object.", "invalid_request_error"));
    if (key.enforcedModel) body.model = key.enforcedModel;
    const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : null;
    if (!model) return reply.code(400).send(gatewayError("invalid_request", "Missing required field: model.", "invalid_request_error"));
    const isAzure = entry.provider === "AZURE_OPENAI";
    if (pilot && !exactRequest(request)) return reply.code(400).send(gatewayError("invalid_request", "The sponsored route requires exact-model policy."));
    if (pilot && ((body.service_tier != null && !["auto", "default"].includes(String(body.service_tier))) || body.speed != null)) return reply.code(400).send(gatewayError("invalid_request", "Credit routing requires standard speed."));
    if (isAzure && !azureDeploymentAllowed(model)) {
      return reply.code(403).send(gatewayError("model_not_allowed", "Space uses Azure Global deployments only; select the model without the -eu suffix.", "invalid_request_error"));
    }
    // Azure chat (10/12, engproj:pCopJmoEgYBh, probed live): gpt-6.2-astra and -sol refuse effort 'none' and refuse function tools on
    // chat/completions at any other effort, so 'none' is dropped (the model's default) and a chat with tools goes to /responses and back.
    const viaResponses = isAzure && path === "chat/completions" && Array.isArray(body.tools) && body.tools.length > 0;
    if (isAzure && body.reasoning_effort === "none") delete body.reasoning_effort;
    let upstreamBody = body;
    if (viaResponses) {
      try { upstreamBody = { ...chatToResponses(body), stream: body.stream === true }; } catch (error) {
        if (error instanceof ChatRequestError) return reply.code(400).send(gatewayError("invalid_request", error.message, "invalid_request_error"));
        throw error;
      }
    }
    // The AI Studio key has no free Pro quota (logs 17/11) and no card may pay for one: Pro never reaches it, chat falls back to Antigravity.
    if (entry.provider === "GOOGLE_AI" && /-pro(?:-|$)/.test(model)) {
      if (path === "chat/completions" && options.geminiProChat) return options.geminiProChat(request, reply);
      return reply.code(403).send(gatewayError("model_not_free", `${entry.label} has no free Gemini Pro; Pro runs on the Antigravity pool through /pools/gemini/v1/chat/completions only.`, "invalid_request_error"));
    }
    // A fast-mode `speed` has no list price for every model, so a credit pool takes standard speed only.
    if (entry.fixedModels && (!entry.fixedModels.includes(model) || body.speed !== undefined)) {
      return reply.code(400).send(gatewayError("model_not_listed", `${entry.label} sends only ${entry.fixedModels.join(", ")}, at standard speed.`, "invalid_request_error"));
    }
    if (entry.spendsGrant && !pilot) {
      const refused = await creditRefusal(entry);
      if (refused) return reply.code(402).send(gatewayError(refused[0], refused[1]));
    }
    const free = GATEWAY_POOL_FREE_MODELS[entry.provider];
    if (free && !free.includes(model) && paidGrantOpen(entry, model)) {
      const refused = await creditRefusal(entry);
      if (refused) return reply.code(402).send(gatewayError(refused[0], refused[1]));
    } else if (free && !free.includes(model)) {
      return reply.code(403).send(gatewayError("model_not_free", `${entry.label} has no card behind it, so Space Gateway sends it only its free models: ${free.join(", ")}.`, "invalid_request_error"));
    }
    try {
      assertModelAllowed(key, model);
      checkKeyLimits(key, model, new Date(startedAt).toISOString());
    } catch (error) {
      if (error instanceof PolicyRejection) return reply.code(error.statusCode).send(error.envelope);
      throw error;
    }
    const settings = await options.settings();
    if (pilot && !settings.providerOrder.some(r => r.route === "AZURE_OPENAI" && r.enabled)) return reply.code(403).send(gatewayError("route_disabled", "Azure OpenAI is off in the Gateway provider order."));
    const requestId = request.id;
    const streaming = body.stream === true;
    const scope = accountScope(key, request);
    const managedHash = pilot ? managedAzureThread(request, options.internalToken) : undefined;
    const owner = managedHash && await options.managedAzure?.get(managedHash);
    const boundScope = owner ? new Set(!scope || scope.has(owner) ? [owner] : []) : scope;
    if (pilot && hasPrivateContext(body) && !owner) return reply.code(managedHash ? 409 : 400).send(gatewayError("provider_bound_context", "No verified Azure owner for this continuation."));
    const tried = new Set<string>();
    const credited = pilot ? await options.azureRoom?.((await pool.accounts()).map(a => a.id), startedAt).catch(() => undefined) : undefined;
    const room = credited && await accountsAboveReserve(credited);
    if (pilot && credited?.size && !room?.size) return reply.code(402).send(gatewayError("credit_freeze_reserve", "Every Azure account is down to its freeze reserve (10% of its credit or 3 days of its costliest day); Space Gateway stops before a card pays."));
    if (pilot && !room?.size) return reply.code(402).send(gatewayError("azure_credit_unavailable", "No Azure account has verified sponsorship credit available for automatic routing."));
    let servedDeployment: PilotEntry | undefined;
    let refusedDeployment: PilotEntry | undefined;
    let confirmedOnResource = false;
    const solIndex = isAzure && !pilot && (path === "responses" || path === "chat/completions") && detectClient(request.headers) === "OpenCode"
      ? AZURE_GLOBAL_SOL.indexOf(model) : -1;
    const globalSol = solIndex >= 0;
    const direct = isAzure && !pilot && (request.query as { space_effort_probe?: string })?.space_effort_probe !== "1"
      ? await directProbes() : undefined;
    const azureDeployments = [model];
    // Stored references may point to a response owned by the original deployment; only replay self-contained input.
    const input = upstreamBody.input;
    const storedContext = upstreamBody.previous_response_id || upstreamBody.conversation ||
      (Array.isArray(input) && input.some((item) => item?.type === "item_reference"));
    if (globalSol && !key.enforcedModel && !storedContext) {
      for (const fallback of AZURE_GLOBAL_SOL.slice(solIndex + 1)) {
        if (key.allowedModels.length && !key.allowedModels.includes(fallback)) continue;
        try {
          checkKeyLimits(key, fallback, new Date(startedAt).toISOString());
          if (!gatewayModelDisabled(fallback, settings.disabledModels)) azureDeployments.push(fallback);
        } catch (error) {
          if (!(error instanceof PolicyRejection)) throw error;
        }
      }
    }
    // The model the upstream is sent, logged and priced (Bedrock sends a held 5.5 model's fallback, which costs more).
    let sent = model;
    let directIdentity: { model: string; version?: string } | undefined;
    let azureResponseModel: string | null = null;
    let azureTool: AzureToolEvidence | undefined;
    const origin = requestOrigin(request);
    const thread = isAzure && origin.clientName === "Codex CLI" && origin.project?.startsWith("pane:")
      ? header(request, "session_id") ?? header(request, "x-codex-session-id") ?? (typeof body.prompt_cache_key === "string" ? body.prompt_cache_key : null)
      : null;
    const codexThreadHash = thread ? hashKey(JSON.stringify([origin.project, thread])) : null;
    let sentEffort: string | null = null;
    // Direct Azure falls back to the hourly LiteLLM Azure metadata when a deployment is absent from the static snapshot.
    async function azureDirectCost(usage: PoolUsage | null): Promise<number | null> {
      const staticCost = azureCostUsd(usage, sent);
      if (staticCost !== null || !usage || usage.inputTokens === null || usage.outputTokens === null) return staticCost;
      const metadata = await azureMetadata();
      const base = sent.endsWith("-eu") ? sent.slice(0, -3) : sent;
      const targetModel = directIdentity?.model ?? base;
      const entryMeta = (directIdentity?.version && metadata.get(`${targetModel}-${directIdentity.version}`)) || metadata.get(targetModel);
      const dynamicCost = azurePilotCost(usage, entryMeta);
      return dynamicCost === null ? null : sent.endsWith("-eu") ? dynamicCost * 1.1 : dynamicCost;
    }
    const log = (account: GatewayAccountRecord | null, status: "success" | "error", errorCode: string | null, usage: PoolUsage | null,
      firstTokenAt: number | null, errorMessage?: string, directCost?: number | null) => {
      // The provider's own figure first; OpenAI models fall back to the OpenAI list prices. Unknown stays unknown.
      const cost = usage?.costUsd ?? (entry.provider === "OPENAI_API" ? costUsd(usage, model, null)
        : entry.provider === "AZURE_OPENAI" ? (pilot ? azurePilotCost(usage, servedDeployment?.metadata) : directCost !== undefined ? directCost : azureCostUsd(usage, sent))
        : entry.paidOnGrant ? costUsd(usage, model, null, entry.paidOnGrant.prices) : null);
      options.logs.add({
        requestId, requestedAt: new Date(startedAt).toISOString(), provider: entry.provider, accountId: account?.id ?? null, apiKeyId: key.id, model: sent,
        reasoningEffort: sentEffort, serviceTier: null, transport: "http", upstreamTransport: "http", status, errorCode, errorMessage, latencyMs: now() - startedAt,
        firstTokenMs: firstTokenAt === null ? null : firstTokenAt - startedAt, inputTokens: usage?.inputTokens ?? null,
        cachedInputTokens: usage?.cachedInputTokens ?? null, outputTokens: usage?.outputTokens ?? null, reasoningTokens: null, costUsd: cost,
        compressionTokensSaved: null, stickyKind: null, stickyKeyHash: null, ...origin, azureResponseModel, codexThreadHash,
        ...(status === "success" ? azureTool?.logFields() : undefined)
      });
      if (account) gate.settle(account.id, holdId, usage ? cost : 0);
      if (usage && options.settleKeyUsage) {
        void options.settleKeyUsage(key.id, { inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, costMicros: Math.round((cost ?? 0) * 1e6), model: globalSol ? sent : model,
          at: new Date(startedAt).toISOString() }).catch(() => undefined);
      }
    };
    const controller = new AbortController();
    (pilot ? reply.raw : request.raw).once("close", () => { if (!reply.raw.writableEnded) controller.abort(); });
    // A chat answer tells whether the model lives (only 410, 404 and 200 count; the store writes only a change).
    const note = (status: number, reason: string | null) => {
      if (path === "chat/completions" && entry.hidesDeadModels) void options.checks?.record(entry.provider, model, status, reason?.slice(0, 300) ?? null).catch(() => undefined);
    };
    type Failure = { status: number; text: string; retryHeaders?: Headers; account?: GatewayAccountRecord; azureRefusal?: {account: GatewayAccountRecord; detail: string} };
    let last: Failure | null = null;
    let azureLimit: Failure | null = null;
    let deploymentIndex = 0;
    let effortRejected = false;
    let retryAccount: GatewayAccountRecord | undefined;
    const nextAzureDeployment = (account: GatewayAccountRecord) => {
      if (deploymentIndex + 1 < azureDeployments.length) {
        deploymentIndex += 1;
        retryAccount = account;
      }
    };
    for (let accountAttempts = 0; retryAccount || accountAttempts < (room?.size ?? maxAttempts);) {
      const account = retryAccount ?? await nextAccount(pool, settings, boundScope, tried, room);
      if (entry.provider === "BEDROCK") sent = bedrockModel(model);
      if (!account) break;
      if (!retryAccount) {
        accountAttempts += 1;
        deploymentIndex = 0;
        azureLimit = null;
      }
      retryAccount = undefined;
      if (isAzure) sent = azureDeployments[deploymentIndex]!;
      // The local model starts only once its account (the switch) exists; an explicit base URL (tests, a server run apart) is used as it is.
      if (entry.start && !options.baseUrls?.[target.slug]) {
        try { baseUrl = await entry.start(model); } catch (error) {
          log(account, "error", "model_unavailable", null, null);
          return reply.code(503).send(gatewayError("model_unavailable", error instanceof Error ? error.message : `${entry.label} did not start.`));
        }
      }
      tried.add(account.id);
      if (pilot) {
        servedDeployment = (await pilotInventory(account, pool, room!.get(account.id)!, false).catch(() => undefined))?.get(model);
        if (!servedDeployment || gatewayModelDisabled(servedDeployment.model, settings.disabledModels) || (refusedDeployment && (servedDeployment.model !== refusedDeployment.model || servedDeployment.version !== refusedDeployment.version))) continue;
        const observed = observation(servedDeployment);
        if (observed === "unsupported") continue;
        const effort = (body.reasoning as {effort?: string} | null)?.effort;
        if (effort && (observed ? !observed.includes(effort) : servedDeployment.metadata.reasoning === false)) { effortRejected = true; continue; }
      }
      // No hold, no call, and no fallback to another Azure account (operator 16/12: no automatic move to EXAMPLECO).
      const noHold = isAzure ? await gate.admit(account.id, holdId, account.label) : null;
      if (noHold) {
        log(account, "error", noHold[0], null, null, noHold[1]);
        return reply.code(402).send(gatewayError(noHold[0], noHold[1]));
      }
      pool.markSelected(account.id, reply.raw);
      let upstream: Response;
      try {
        const apiKey = (await pool.credentials(account)).accessToken;
        let deployment = isAzure && !pilot ? identities.get(account.id)?.get(sent) : undefined;
        // After a cold start an alias must be resolved on this account before applying exclusions, even for a raw probe.
        if (isAzure && !pilot && !deployment && settings.disabledModels.length) {
          await catalogIds(entry, apiKey, fetchImpl, baseUrl, settings.disabledModels, rows => rememberDeployments(account.id, rows));
          deployment = identities.get(account.id)?.get(sent);
          if (!deployment) continue;
        }
        if (isAzure && !pilot) directIdentity = deployment ? azureDeploymentIdentity(deployment) ?? undefined : undefined;
        if (gatewayModelDisabled(deployment?.model, settings.disabledModels)) return reply.code(403).send(gatewayError("model_not_allowed", "This model is disabled in Space Gateway."));
        const snapshot = direct?.get(sent);
        const bound = room?.get(account.id)?.resource;
        if (bound && bound !== apiKey.split(":", 1)[0]?.toLowerCase()) continue;
        const outgoing = sent === model ? upstreamBody : { ...upstreamBody, model: sent };
        const built = entry.messages ? await entry.messages({ apiKey, body: outgoing, streaming, headers: request.headers, fetchImpl }) : null;
        const { url, token } = poolUpstream(`${baseUrl}/${viaResponses ? "responses" : path}`, apiKey);
        const refused = await refusedServer(entry, url);
        if (refused) {
          last = { status: refused.status, text: JSON.stringify(gatewayError("upstream_address_refused", `${entry.label}: ${refused.detail}.`)) };
          continue;
        }
        await paced(entry);
        // A user's own server gets 120 s to answer with headers (a stream may then run on); the rest keep Node's own wait.
        const headerWait = new AbortController();
        const headerTimer = entry.userServer ? setTimeout(() => headerWait.abort(), 120_000) : null;
        const rawProbe = (request.query as {space_effort_probe?: string} | undefined)?.space_effort_probe === "1";
        const responseBody = !pilot && !rawProbe && isAzure && (path === "responses" || viaResponses)
          ? azureResponsesBody(path === "responses" ? withoutForkedCustomTools(outgoing) : outgoing, azureEfforts.get(`${account.id}:${sent}`) ?? (deployment && snapshot?.efforts.length ? azureVerifiedCapability(deployment, snapshot) : undefined)) : outgoing;
        if (isAzure) {
          const effort = (responseBody.reasoning as {effort?: unknown} | null)?.effort;
          sentEffort = typeof effort === "string" && /^[a-z][a-z0-9_-]{0,19}$/.test(effort) ? effort : null;
        }
        upstream = await fetchImpl(built?.url ?? url, {
          method: "POST", body: built?.body ?? JSON.stringify(responseBody), redirect: redirectFor(entry),
          signal: entry.userServer ? AbortSignal.any([controller.signal, headerWait.signal]) : controller.signal,
          headers: { ...(built?.headers ?? keyHeaders(entry, token)), "content-type": "application/json", accept: streaming ? "text/event-stream" : "application/json",
            // Mixedbread answers an empty 400 to an x-request-id that is no UUID (stable 7/11); the gateway's ids are req_<hex>.
            ...(entry.provider === "MIXEDBREAD" ? {} : { "x-request-id": requestId }),
            ...clientAgent(entry, request),
            ...(entry.provider === "OPENROUTER" ? { "x-title": "Space Gateway" } : {}) }
        });
        if (headerTimer) clearTimeout(headerTimer);
      } catch (error) {
        if (controller.signal.aborted) return reply;
        if (error instanceof UpstreamRefusal) {
          last = { status: error.status, text: error.text };
          if (await recordFailure(entry, pool, account, error.status, error.text, null)) continue;
          break;
        }
        pool.markTransientError(account.id);
        last = { status: 502, text: JSON.stringify(gatewayError("upstream_unavailable", `${entry.label} is unreachable.`)) };
        if (pilot) break;
        continue;
      }
      if (isAzure) azureRates.note(account, sent, upstream);
      if (!upstream.ok) {
        const text = await readBounded(upstream);
        let azureError: Parameters<typeof azureResponseCapability>[0] & { type?: unknown } | undefined;
        if (isAzure) {
          try { azureError = JSON.parse(text)?.error; } catch { /* Azure may return a non-JSON rejection. */ }
        }
        const azureValidation = isAzure && path === "responses" && upstream.status === 400;
        const incompatible = azureValidation ? azureCodexRefusal(azureError) : null;
        const unchangedRetry = incompatible && pilot && upstreamBody === body && !controller.signal.aborted && requestedAzureCapability(body, incompatible.param);
        if (unchangedRetry) {
          refusedDeployment = servedDeployment;
          // Confirm an intermittent pre-output rejection once on its original resource before caching a negative or trying a peer.
          if (!confirmedOnResource && incompatible.confirmOnResource) {
            confirmedOnResource = true;
            retryAccount = await nextAccount(pool, settings, new Set([account.id]), new Set(), room);
            if (retryAccount) {
              last = { status: upstream.status, text, azureRefusal: { account, detail: incompatible.detail } };
              continue;
            }
          }
        }
        if (azureValidation) {
          const capability = azureResponseCapability(azureError ?? null);
          const known = servedDeployment ?? verified.get(account.id)?.rows.get(sent);
          if (known && capability !== undefined) { known.observed = capability; known.observedAt = now(); }
          if (!pilot && Array.isArray(capability)) azureEfforts.set(`${account.id}:${sent}`, capability);
        }
        const stripped = upstream.status !== 400 ? null : isForeignReasoningError(azureError?.code) ? withoutEncryptedReasoning(upstreamBody)
          : isAzure && isUntypedAzureRefusal(azureError) ? withoutHostedWebSearch(upstreamBody) : null;
        if (stripped) {
          // Once per request: the same account and deployment without the other provider's reasoning items (foreign-reasoning.ts) or web search.
          // shortcut: a deployment without web search pays one rejected call per request; remember it per deployment if that shows in latency.
          upstreamBody = stripped;
          retryAccount = account;
          continue;
        }
        const refused = await clientRefusal(entry, pool, account, upstream.status);
        last = refused ?? { status: upstream.status, text };
        if (last.status === 429) { last.retryHeaders = upstream.headers; last.account = account; }
        note(last.status, last.text);
        if (refused) break;
        if (incompatible) {
          last.azureRefusal = { account, detail: incompatible.detail };
          if (unchangedRetry && !owner && !hasPrivateContext(body)) continue;
          break;
        }
        // Bedrock's 403 about a model (5.5 at quota 0) leaves the key in rotation; a held model retries once on its fallback with the same key.
        const modelRefusal = entry.provider === "BEDROCK" && upstream.status === 403 && await keyPasses(entry, pool, account) ? bedrockModelRefused(sent) : null;
        if (modelRefusal === "fallback") { retryAccount = account; continue; }
        if (modelRefusal) break;
        if (upstream.status === 404 && azureError?.code === "DeploymentNotFound") {
          if (azureLimit) {
            last = azureLimit;
            nextAzureDeployment(account);
          }
          continue;
        }
        if (upstream.status === 429 && isAzure && !outOfCredit(azureError ?? undefined)) {
          azureLimit = last;
          nextAzureDeployment(account);
          continue;
        }
        // A 410 (an end-of-life model) and other request errors are the model's or the request's, never the key's: passed through as is.
        if (await recordFailure(entry, pool, account, upstream.status, text, upstream.headers) && !(pilot && upstream.status >= 500)) continue;
        break;
      }
      const contentType = upstream.headers.get("content-type") ?? "application/json";
      const reader = contentType.includes("text/event-stream") && upstream.body ? upstream.body.getReader() : null;
      // Azure can fail a stream at its TPM limit before sending output; retry without exposing that stream.
      const head = reader && isAzure ? await azureStreamHead(reader) : null;
      if (reader && head?.rateLimited) {
        void reader.cancel().catch(() => undefined);
        last = azureLimit = { status: 429, text: JSON.stringify(gatewayError("rate_limit_exceeded", head.rateLimited, "rate_limit_error")), retryHeaders: upstream.headers, account };
        nextAzureDeployment(account);
        continue;
      }
      const strippedStream = head?.foreignEncrypted ? withoutEncryptedReasoning(upstreamBody) : null;
      if (reader && strippedStream) {
        void reader.cancel().catch(() => undefined);
        upstreamBody = strippedStream;
        retryAccount = account;
        continue;
      }
      void pool.markSuccess(account.id).catch(() => undefined);
      void pool.touch(account.id, new Date(startedAt).toISOString()).catch(() => undefined);
      note(200, null);
      if (codexThreadHash && path === "responses") azureTool = new AzureToolEvidence(codexThreadHash, upstream);
      const reportedModel = globalSol ? sent : model;
      // A pinned or pooled Azure profile records its owner too, or the managed pool refuses that history after a provider switch (18/12 409).
      const ownerHash = managedHash ?? (isAzure && path === "responses" ? managedThreadHash(request, key) : null);
      if (ownerHash) options.managedAzure?.set(ownerHash,account.id);
      const paneHash = isAzure && path === "responses" ? managedPaneHash(request, key) : null;
      if (paneHash) options.managedAzure?.set(paneHash,account.id);
      if (!reader) {
        let text = await upstream.text();
        let usage: PoolUsage | null = null;
        try {
          const payload: unknown = JSON.parse(text);
          if (isAzure) azureResponseModel = azureModelField(payload);
          azureTool?.complete(payload);
          usage = entry.messages ? claudePoolUsage(claudeResponseUsage(payload), sent) : readPoolUsage(payload);
          if (viaResponses) text = JSON.stringify(responseToChatCompletion(payload as Record<string, unknown>, reportedModel, Math.floor(startedAt / 1000)));
        } catch { /* passed through as is */ }
        const directCost = isAzure && !pilot ? await azureDirectCost(usage) : undefined;
        log(account, "success", null, usage, null, undefined, directCost);
        if (globalSol) reply.header("x-space-model", sent);
        return reply.code(upstream.status).header("content-type", contentType).header("x-request-id", requestId).send(text);
      }
      // A stream passes through as it arrives; its last usage-bearing event is logged.
      reply.hijack();
      reply.raw.writeHead(200, { "content-type": contentType, "cache-control": "no-cache", "x-request-id": requestId, "x-accel-buffering": "no",
        ...(globalSol ? { "x-space-model": sent } : {}) });
      const held = head?.chunks ?? [];
      const decoder = new TextDecoder();
      let pending = "";
      let usage: PoolUsage | null = null;
      let firstTokenAt: number | null = null;
      let failed: string | null = null;
      let quotaMessage: string | null = null;
      // A Claude pool's stream is Anthropic SSE: its usage comes in message_start and message_delta.
      const claude = entry.messages ? new ClaudeStreamInspector() : null;
      const translator = viaResponses ? new ChatStreamTranslator(reportedModel, Math.floor(startedAt / 1000), (body.stream_options as { include_usage?: unknown } | undefined)?.include_usage === true) : null;
      try {
        for (;;) {
          const { done, value } = held.length ? { done: false as const, value: held.shift()! } : await reader.read();
          if (done) { if (translator) reply.raw.write(translator.finish()); break; }
          if (firstTokenAt === null) firstTokenAt = now();
          reply.raw.write(translator ? translator.push(value) : value);
          if (claude) { claude.push(value); continue; }
          pending += decoder.decode(value, { stream: true });
          const lines = pending.split("\n");
          pending = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            // format: source-code
            if (!/usage|insufficient_quota|credit_balance_exhausted|rate_limit_exceeded/.test(line)
              && !(isAzure && line.includes('"model"'))
              // format: source-code
              && !(azureTool && /"(?:response\.(?:created|output_item\.done|completed|failed|incomplete)|error)"/.test(line))) continue;
            try {
              type StreamError = { code?: unknown; type?: unknown; message?: unknown };
              const event = JSON.parse(line.slice(5).trim()) as { error?: StreamError; response?: { error?: StreamError } };
              azureTool?.event(event);
              if (isAzure) azureResponseModel = azureModelField(event.response) ?? azureModelField(event) ?? azureResponseModel;
              usage = readPoolUsage(event) ?? usage;
              // OpenAI answers 200 and fails the stream for a key without credit (29/10, every Nous turn on the OpenAI pool):
              // event "error" {error: {code: credit_balance_exhausted}}, then response.failed {response: {error: {type: insufficient_quota}}}.
              const error = event.error ?? event.response?.error;
              if (outOfCredit(error)) quotaMessage = typeof error!.message === "string" ? error!.message.slice(0, 300) : String(error!.code ?? error!.type);
              // Azure answers 200 and fails the stream at its per-deployment TPM (10/12); logged, the key stays (other deployments are free).
              else if (error?.code === "rate_limit_exceeded") failed ??= "rate_limit_exceeded";
            } catch { /* not JSON */ }
          }
          if (pending.length > 1024 * 1024) pending = "";
        }
      } catch {
        failed = controller.signal.aborted ? "client_closed" : "stream_incomplete";
      }
      reply.raw.end();
      if (claude) {
        usage = claudePoolUsage(claude.usage, sent);
        if (claude.status === "failed") failed ??= claude.errorType ?? "stream_error";
      }
      if (quotaMessage) {
        failed ??= "insufficient_quota";
        await pool.markQuotaExceeded(account, { message: quotaMessage, resetsInSeconds: 24 * 3600 }).catch(() => undefined);
      }
      const directCost = isAzure && !pilot ? await azureDirectCost(usage) : undefined;
      log(account, failed ? "error" : "success", failed, usage, firstTokenAt, undefined, directCost);
      return reply;
    }
    const missingRetryHint = last?.status === 429 && !last.retryHeaders?.has("retry-after") && !last.retryHeaders?.has("retry-after-ms");
    if (!room && ((!last && tried.size === 0) || missingRetryHint)) {
      const scoped = await pool.balancerStates(account => !boundScope || boundScope.has(account.id));
      const wait = rateLimitedPoolWait(scoped, now() / 1000);
      if (wait !== null) {
        reply.header("retry-after", String(wait));
        if (!last) {
          log(null, "error", "rate_limit_exceeded", null, null);
          return reply.code(429).header("x-request-id", requestId).send(gatewayError("rate_limit_exceeded", `${entry.label} is rate limited. Try again in ${wait}s.`, "rate_limit_error"));
        }
      }
    }
    log(last?.azureRefusal?.account ?? last?.account ?? null, "error", last ? `http_${last.status}` : effortRejected ? "unsupported_effort" : "no_accounts", null, null, last?.azureRefusal?.detail);
    if (last) {
      for (const name of ["retry-after", "retry-after-ms"]) {
        const value = last.retryHeaders?.get(name);
        if (value) reply.header(name, value);
      }
      return reply.code(last.status).header("content-type", "application/json").header("x-request-id", requestId).send(last.text);
    }
    if (effortRejected) return reply.code(400).send(gatewayError("unsupported_effort", "No eligible deployment accepts the requested reasoning effort."));
    return reply.code(503).send(gatewayErrors.noAccounts());
  }

  app.post("/pools/:provider/v1/chat/completions", (request, reply) => forward(request, reply, "chat/completions"));
  app.post("/pools/azure/v1/sponsored/responses", (request, reply) => forward(request, reply, "responses", undefined, true));
  app.post("/pools/:provider/v1/responses", (request, reply) => forward(request, reply, "responses"));
  // Embeddings and rerank (Jina AI, 7/11; OpenAI-shaped embeddings on the other pools too).
  app.post("/pools/:provider/v1/embeddings", (request, reply) => forward(request, reply, "embeddings"));
  app.post("/pools/:provider/v1/rerank", (request, reply) => forward(request, reply, "rerank"));
  // The Claude pools' Anthropic Messages API (Bedrock, Vertex).
  app.post("/pools/:provider/v1/messages", (request, reply) => forward(request, reply, "messages"));

  /**
   * The Claude route's reserve (operator YES 8/12): a Claude Code request the Claude subscriptions cannot take goes to Bedrock while its route is on
   * in the provider order, it has a key and its credit and daily cap have room. False (nothing sent) when it cannot, so the Claude route answers.
   */
  async function claudeOverflow(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    const pool = options.pools.bedrock;
    if (!pool || !(await options.settings()).providerOrder.some((item) => item.route === "BEDROCK" && item.enabled)) return false;
    const bucket = `${request.gatewayApiKey?.id ?? ""}\n${requestOrigin(request).project ?? ""}`;
    if ((overflowRests.get(bucket) ?? 0) > now()) return false;
    overflowRests.delete(bucket);
    if (!(await pool.accounts()).length || await creditRefusal(keyPoolProviders.bedrock)) return false;
    // A key scoped to providers without bedrock (Nous Cloud customer keys) never reaches the reserve, as authenticate would refuse /pools/bedrock.
    const scope = request.gatewayApiKey?.allowedProviders;
    if (scope?.length && !scope.includes("bedrock")) return false;
    const { speed: _speed, ...body } = request.body as Record<string, unknown>;
    request.body = { ...body, model: bedrockOverflowModel(String(body.model ?? "")) };
    await forward(request, reply, "messages", "bedrock");
    // 10/12 05:08-05:27Z: a held pane overflowed on every request and Bedrock answered 400 each time (7,017 in 20 min); a refused overflow rests that pane's reserve.
    if (reply.statusCode >= 400) overflowRests.set(bucket, now() + OVERFLOW_REST_MS);
    return true;
  }
  /**
   * Nous Live's realtime voice (plan clipboard:f5TgJ4IIJF1m, nous_msg:7f739948): a one-use Gemini Live token minted with the pool's next key,
   * the caller's setup (model, voice, system prompt, tools) locked inside it, so the phone talks to Google directly and no key leaves the gateway.
   */
  app.post("/pools/:provider/v1/live/token", async (request, reply) => {
    if (!(await helpers.authenticate(request, reply))) return reply;
    const target = poolFor(request, reply);
    if (!target) return reply;
    const { entry, pool } = target;
    if (entry.provider !== "GOOGLE_AI") return reply.code(404).send(gatewayError("unknown_route", `${entry.label}'s pool has no live tokens.`, "invalid_request_error"));
    const setup = (request.body as { setup?: unknown } | null)?.setup;
    const model = setup && typeof setup === "object" && !Array.isArray(setup) && typeof (setup as { model?: unknown }).model === "string"
      ? (setup as { model: string }).model.replace(/^models\//, "") : "";
    if (!model) return reply.code(400).send(gatewayError("invalid_request", "A setup object with its model is required.", "invalid_request_error"));
    const key = request.gatewayApiKey!;
    const startedAt = now();
    try {
      assertModelAllowed(key, model);
      checkKeyLimits(key, model, new Date(startedAt).toISOString());
    } catch (error) {
      if (error instanceof PolicyRejection) return reply.code(error.statusCode).send(error.envelope);
      throw error;
    }
    const origin = new URL(target.baseUrl).origin;
    const log = (account: GatewayAccountRecord | null, status: "success" | "error", errorCode: string | null) => options.logs.add({
      requestId: request.id, requestedAt: new Date(startedAt).toISOString(), provider: entry.provider, accountId: account?.id ?? null, apiKeyId: key.id, model,
      reasoningEffort: null, serviceTier: null, transport: "http", upstreamTransport: "websocket", status, errorCode, latencyMs: now() - startedAt, firstTokenMs: null,
      inputTokens: null, cachedInputTokens: null, outputTokens: null, reasoningTokens: null, costUsd: null, compressionTokensSaved: null, stickyKind: null,
      stickyKeyHash: null, ...requestOrigin(request) });
    const settings = await options.settings();
    const scope = accountScope(key, request);
    const tried = new Set<string>();
    let last: { status: number; text: string } | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const account = await nextAccount(pool, settings, scope, tried);
      if (!account) break;
      tried.add(account.id);
      // Technical: the token opens one session within a minute and lives 30 minutes (Google's default and limit for a Live session's token).
      const minted = await pool.credentials(account).then((credentials) => fetchImpl(`${origin}/v1alpha/auth_tokens`, { method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { "x-goog-api-key": credentials.accessToken, "content-type": "application/json" },
        body: JSON.stringify({ uses: 1, expireTime: new Date(startedAt + 30 * 60_000).toISOString(), newSessionExpireTime: new Date(startedAt + 60_000).toISOString(),
          bidiGenerateContentSetup: setup }) })).catch(() => null);
      if (!minted) { pool.markTransientError(account.id); last = { status: 502, text: JSON.stringify(gatewayError("upstream_unavailable", `${entry.label} is unreachable.`)) }; continue; }
      const text = await readBounded(minted);
      if (!minted.ok) {
        last = { status: minted.status, text };
        if (await recordFailure(entry, pool, account, minted.status, text, minted.headers)) continue;
        break;
      }
      let token = "";
      try { token = String((JSON.parse(text) as { name?: unknown }).name ?? ""); } catch { /* checked below */ }
      if (!token) { last = { status: 502, text: JSON.stringify(gatewayError("upstream_invalid", `${entry.label} answered no token.`)) }; break; }
      void pool.markSuccess(account.id).catch(() => undefined);
      void pool.touch(account.id, new Date(startedAt).toISOString()).catch(() => undefined);
      log(account, "success", null);
      return { token, model, expiresAt: new Date(startedAt + 30 * 60_000).toISOString(),
        websocketUrl: `${origin.replace(/^http/, "ws")}/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}` };
    }
    log(null, "error", last ? `http_${last.status}` : "no_accounts");
    if (last) return reply.code(last.status).header("content-type", "application/json").send(last.text);
    return reply.code(503).send(gatewayErrors.noAccounts());
  });

  // Every pool's supported models through its first active key (the Gateway accounts view and the Nous programs rows; the API caches them).
  const guard = createAdminGuard(options.internalToken ?? null);
  app.post("/__space-gateway/admin/azure-limits", async (request, reply) => (await guard(request, reply)) ? { data: azureRates.list() } : reply);
  app.post("/__space-gateway/admin/pool-models", async (request, reply) => {
    if (!(await guard(request, reply))) return reply;
    const settings = await options.settings();
    const inventories = new Map<GatewayProvider, string[]>();
    const asked = (request.body as { providers?: unknown } | null)?.providers;
    const slugs = (Object.keys(keyPoolProviders) as KeyPoolSlug[]).filter((slug) => options.pools[slug] && (!Array.isArray(asked) || asked.includes(keyPoolProviders[slug].provider)));
    const data = await Promise.all(slugs.map(async (slug) => {
      const entry = keyPoolProviders[slug], pool = options.pools[slug]!;
      const accounts = await pool.accounts().catch(() => null);
      if (!accounts) return { provider: entry.provider, models: null, error: "Account inventory unavailable." };
      const account = accounts.find(candidate => candidate.status === "ACTIVE");
      if (!account) return { provider: entry.provider, models: null, error: "No active key." };
      const listed = await pool.credentials(account).then(({accessToken}) => catalogIds(entry, accessToken, fetchImpl, (options.baseUrls?.[slug] ?? entry.baseUrl).replace(/\/+$/, ""), settings.disabledModels, rows => rememberDeployments(account.id, rows)))
        .catch(() => ({ status: 0 }));
      if ("ids" in listed) inventories.set(entry.provider, listed.ids);
      return "ids" in listed ? { provider: entry.provider, models: listed.ids.filter((id) => !hidden(entry, id, settings)), error: null }
        : { provider: entry.provider, models: null, error: listed.status ? `${entry.label} answered HTTP ${listed.status} to its model list.` : `${entry.label} could not be reached.` };
    }));
    if ((request.body as {daily?: unknown})?.daily === true) void options.dailyProbe?.(inventories).catch(() => app.log.warn("Daily pool checks deferred."));
    return { data, fetchedAt: new Date(now()).toISOString() };
  });
  async function poolModels(request: FastifyRequest, reply: FastifyReply, target: NonNullable<ReturnType<typeof poolFor>>, key: GatewayApiKeyRecord, codex: boolean, requiredModel?: string) {
    const settings = await options.settings();
    const scope = accountScope(key, request);
    const tried = new Set<string>();
    const aggregateAzure = target.entry.provider === "AZURE_OPENAI" && !requiredModel;
    const sponsored = aggregateAzure && pilotCatalog(request);
    const resources = aggregateAzure ? new Set((await target.pool.accounts()).filter(a => (!scope || scope.has(a.id)) && a.status !== "PAUSED" && a.status !== "DEACTIVATED").map(a => a.id)) : null;
    if (sponsored) {
      const [balances, probes] = await Promise.all([
        options.azureRoom?.((await target.pool.accounts()).map(a => a.id), now()).catch(() => undefined),
        codex ? options.azureCodexCapabilities?.().catch(() => undefined) : undefined
      ]);
      const inventory = new Map<string, {row: PilotEntry; efforts: string[]}>();
      while (balances && !isClaudeCodeRequest(request.headers) && (!target.entry.creditUntil || now() < Date.parse(target.entry.creditUntil))) {
        const account = await nextAccount(target.pool, settings, resources, tried, balances);
        if (!account) break;
        tried.add(account.id);
        const listed = await pilotInventory(account, target.pool, balances.get(account.id)!, true).catch(() => undefined);
        for (const [id, candidate] of listed ?? []) {
          if (hidden(target.entry, id, settings) || gatewayModelDisabled(candidate.model, settings.disabledModels) || candidate.observed === "unsupported" || (key.enforcedModel && key.enforcedModel !== id) || (key.allowedModels.length && !key.allowedModels.includes(id)) || !keyHasRoomForModel(key, id, now())) continue;
          if (inventory.has(id)) continue;
          const probe = probes?.get(id);
          // During a redeploy partial price flags are not an alternative to an exact capability observation.
          if (codex && options.azureCodexCapabilities && !candidate.observed && !azureVerifiedCapability(candidate, probe)) continue;
          const efforts = azurePickerEfforts(candidate, probe);
          if (codex && !efforts.length) continue;
          inventory.set(id, {row:candidate, efforts});
        }
      }
      const entries = [...inventory].sort(([a], [b]) => a.localeCompare(b));
      const limits = (row: PilotEntry) => ({ ...(row.metadata.input ? {max_input_tokens: row.metadata.input} : {}), ...(row.metadata.output ? {max_output_tokens: row.metadata.output} : {}) });
      reply.header("cache-control", "no-store");
      return codex ? { models: entries.map(([id, {row, efforts}], i) => ({ ...azureCodexRow(id, i, efforts), ...limits(row) })) }
        : { object: "list", data: entries.map(([id, {row}]) => ({ id, object: "model", owned_by: target.entry.label, ...limits(row) })) };
    }
    const probes = target.entry.provider === "AZURE_OPENAI" && codex ? await directProbes() : undefined;
    const capability = (account: string, row: Record<string, unknown>) => azureEfforts.get(`${account}:${row.id}`) ?? azureVerifiedCapability(row, probes?.get(String(row.id)));
    const inventory = new Map<string, { row: Record<string, unknown>; levels: string[] | 'unsupported' | undefined; identity: ReturnType<typeof azureDeploymentIdentity> }>();
    let listed = false, resourceLists = 0;
    for (let attempt = 0; attempt < (resources?.size ?? maxAttempts); attempt += 1) {
      const account = await nextAccount(target.pool, settings, resources ?? scope, tried);
      if (!account) break;
      tried.add(account.id);
      if (target.entry.fixedModels) return { object: "list", data: target.entry.fixedModels.filter(id => !hidden(target.entry, id, settings)).map((id) => ({ id, object: "model", owned_by: target.entry.label })) };
      try {
        const catalog = target.entry.models;
        const credential = (await target.pool.credentials(account)).accessToken;
        const { url, token } = poolUpstream(catalog?.url ?? `${target.baseUrl}/models`, credential);
        const fetchPage = (page: string) => fetchImpl(page, { headers: { ...keyHeaders(target.entry, token), accept: "application/json", ...clientAgent(target.entry, request) },
          ...(aggregateAzure ? { redirect: "error" as const } : {}), signal: AbortSignal.timeout(20_000) });
        const upstream = await fetchPage(url);
        const text = await readBounded(upstream, 16 * 1024 * 1024);
        const free = GATEWAY_POOL_FREE_MODELS[target.entry.provider];
        if (upstream.ok && free) {
          // While the credit holds, the catalog's priced paid models too.
          let paid: string[] = [];
          if (target.entry.paidOnGrant && now() < Date.parse(target.entry.paidOnGrant.until) && !(await creditRefusal(target.entry))) {
            try { paid = (stringsOf(rows(field(JSON.parse(text), "data")), "id") ?? []).filter((id) => !free.includes(id) && paidGrantOpen(target.entry, id)); } catch { /* not JSON: free only */ }
          }
          return { object: "list", data: [...free, ...paid].filter(id => !hidden(target.entry, id, settings)).map((id) => ({ id, object: "model", owned_by: target.entry.label })) };
        }
        if (upstream.ok && !catalog) {
          let list: { data?: unknown } | null = null;
          try { list = JSON.parse(text) as { data?: unknown }; } catch { /* passed through as is */ }
          if (list && Array.isArray(list.data)) {
            return { ...list, data: list.data.filter((row: { id?: unknown }) => !(typeof row?.id === "string" && hidden(target.entry, row.id, settings))) };
          }
          return reply.code(200).header("content-type", upstream.headers.get("content-type") ?? "application/json").send(text);
        }
        if (upstream.ok) {
          // Cloudflare's `result[].name` in the OpenAI list shape.
          let ids: string[] | null = null;
          let payload: unknown;
          let windows: Record<string, number> = {};
          try {
            payload = JSON.parse(text);
            if (aggregateAzure) payload = await azureDeploymentPages(payload, url, async page => {
              const response = await fetchPage(page);
              if (!response.ok) throw new Error("Incomplete Azure deployment list.");
              return JSON.parse(await readBounded(response, 16 * 1024 * 1024));
            });
            if (aggregateAzure) rememberDeployments(account.id, rows(field(payload, "data")) ?? []);
            ids = catalog!.ids(payload); windows = catalog!.windows?.(payload) ?? {};
          } catch { /* No authoritative inventory. */ }
          if (!ids) return reply.code(502).send(gatewayError("upstream_invalid", `${target.entry.label} answered its model catalog in an unknown shape.`));
          let visible = ids.filter((id) => !hidden(target.entry, id, settings));
          if (target.entry.provider === "AZURE_OPENAI") {
            const allowed = key.allowedModels;
            const enforced = key.enforcedModel;
            visible = visible.filter(id => (!enforced || enforced === id) && (!allowed.length || allowed.includes(id)));
          }
          if (aggregateAzure) {
            const permitted = new Set(visible);
            for (const row of rows(field(payload, "data")) ?? []) {
              if (typeof row.id !== "string") continue;
              if (!permitted.has(row.id) || gatewayModelDisabled(row.model, settings.disabledModels) || !azureDeploymentReady(row)) continue;
              const levels = capability(account.id, row);
              const previous = inventory.get(row.id);
              const identity = azureDeploymentIdentity(row);
              if (!previous) inventory.set(row.id, { row, levels, identity });
              else {
                if (JSON.stringify(previous.levels) !== JSON.stringify(levels)) previous.levels = undefined;
                if (previous.identity?.model !== identity?.model || previous.identity?.version !== identity?.version) previous.identity = null;
              }
            }
            resourceLists++;
            continue;
          }
          if (target.entry.provider === "AZURE_OPENAI" && codex) {
            listed = true;
            if (requiredModel && !visible.includes(requiredModel)) continue;
            const permitted = new Set(visible);
            const deployments = (rows(field(payload, "data")) ?? []).filter(row => typeof row.id === "string" && permitted.has(row.id) && !gatewayModelDisabled(row.model, settings.disabledModels) && azureDeploymentReady(row));
            const levels = new Map(deployments.map(row => [row.id, capability(account.id, row)]));
            return { models: azureCodexCatalog(deployments, id => levels.get(id)) };
          }
          return { object: "list", data: visible.map((id) => ({ id, object: "model", owned_by: target.entry.label, ...(windows[id] ? { context_window: windows[id] } : {}) })) };
        }
        const refused = await clientRefusal(target.entry, target.pool, account, upstream.status);
        if (refused) return reply.code(refused.status).header("content-type", "application/json").send(refused.text);
        if (!(await recordFailure(target.entry, target.pool, account, upstream.status, text, upstream.headers))) {
          return reply.code(upstream.status).header("content-type", "application/json").send(text);
        }
      } catch {
        target.pool.markTransientError(account.id);
      }
    }
    if (resources && resourceLists > 0) {
      // An incomplete pool must not make the refresher delete deployments from an unreachable resource.
      if (resourceLists !== resources.size) return reply.code(503).send(gatewayError("catalog_incomplete", "Could not list every scoped Azure resource."));
      const sorted = [...inventory.entries()].sort(([a], [b]) => a.localeCompare(b));
      if (codex) return { models: azureCodexCatalog(sorted.map(([, { row }]) => row), id => inventory.get(id)?.levels) };
      return { object: "list", space_azure_inventory_complete: resourceLists === resources.size, space_azure_raw_effort_probe: true, data: sorted.map(([id, { levels, identity }]) => ({ id, object: "model", owned_by: target.entry.label, space_azure_responses: levels, space_azure_identity: identity })) };
    }
    if (listed) return { models: [] };
    return reply.code(503).send(gatewayErrors.noAccounts());
  }

  // The provider's model catalog through any usable key, so clients can list models from the pool URL.
  app.get<{ Querystring: { client_version?: string; space_picker?: string } }>("/pools/:provider/v1/models", async (request, reply) => {
    if (!(await helpers.authenticate(request, reply))) return reply;
    const target = poolFor(request, reply);
    if (!target) return reply;
    const key = request.gatewayApiKey!, { entry } = target;
    if (request.query.space_picker !== "1") return poolModels(request, reply, target, key, Boolean(request.query.client_version));
    // A mixed or paid list is not an opt-in. Only free/granted models or an explicit key model scope may be auto-added.
    const azure = entry.provider === "AZURE_OPENAI";
    const result = await poolModels(request, reply, target, key, azure);
    if (reply.sent) return reply;
    const listed = rows(field(result, azure ? "models" : "data"));
    if (!listed) return reply.code(502).send(gatewayError("upstream_invalid", "No provider model list."));
    const data = listed.flatMap(row => {
      const id = azure ? row.slug : row.id;
      if (typeof id !== "string" || (key.enforcedModel && key.enforcedModel !== id) || (key.allowedModels.length && !key.allowedModels.includes(id)) || !keyHasRoomForModel(key, id, now())) return [];
      const eligible = entry.provider !== "GOOGLE_AI" && (entry.hidesDeadModels || entry.spendsGrant || paidGrantOpen(entry, id) ||
        gatewayPoolModelFree(entry.provider, id) === true || key.enforcedModel === id || key.allowedModels.includes(id));
      const efforts = azure ? rows(row.supported_reasoning_levels)?.map(level => level.effort) :
        field(row.reasoning, "supported_efforts") ?? field(row.reasoning, "supportedEfforts") ?? row.reasoning_effort_levels;
      return [{id, eligible: !!eligible, output_modalities: row.output_modalities, reasoning_effort_levels: efforts}];
    });
    return {space_picker: true, data};
  });

  // Nous's API gets the catalog through the runner's scope; the runner alone needs the bearer key.
  app.post<{ Params: { provider: string } }>("/__space-gateway/admin/nous-models/:provider", async (request, reply) => {
    if (!(await guard(request, reply))) return reply;
    if (request.params.provider !== "azure") return reply.code(404).send(gatewayErrors.noAccounts());
    const key = await options.nousPoolKey?.();
    if (!key?.isActive || !key.accountScopeEnabled || (key.expiresAt && Date.parse(key.expiresAt) <= now())) {
      return reply.code(403).send(gatewayErrors.inactiveApiKey());
    }
    if (key.allowedProviders?.length && !key.allowedProviders.includes("azure")) return reply.code(403).send(gatewayErrors.providerNotAllowed("azure"));
    const target = poolFor(request, reply);
    if (!target) return reply;
    if (target.entry.creditUntil && now() >= Date.parse(target.entry.creditUntil)) {
      return reply.code(402).send(gatewayError("credit_expired", `${target.entry.label}'s credit has expired.`));
    }
    const refused = await creditRefusal(target.entry);
    if (refused) return reply.code(402).send(gatewayError(refused[0], refused[1]));
    return poolModels(request, reply, target, key, true, NOUS_AZURE_MODEL);
  });
  return { claudeOverflow };
}
