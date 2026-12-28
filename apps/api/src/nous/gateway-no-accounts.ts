import { gatewayProviderSchema, type GatewayLogStatusCategory, type GatewayProvider } from "@space/contracts";
import type { GatewayAdminService } from "../gateway/gateway-service.js";
import { RUN_FAILED } from "../space-lines.js";

const NO_ACCOUNTS = "No accounts are available in Space Gateway";
export const NO_ACCOUNTS_MESSAGE = `${NO_ACCOUNTS}.`;
const NO_ACCOUNTS_IN = new RegExp(`\\bno_accounts\\b|\\b${NO_ACCOUNTS}\\b`, "i");
const BLOCK_PREFIX = "Space Gateway no_accounts for ";
const POOL_PROVIDER: Record<string, GatewayProvider> = {
  azure: "AZURE_OPENAI", openai: "OPENAI_API", amd: "AMD_TOKEN_LAB", cloudflare: "CLOUDFLARE_AI", gemini: "GOOGLE_AI"
};

export function gatewayNoAccounts(error: unknown): boolean {
  return typeof error === "string" && NO_ACCOUNTS_IN.test(error);
}

export function failedGatewayModel(detail: { error?: string | undefined; modelId?: string | null | undefined }, configured: string | null | undefined) {
  if (!gatewayNoAccounts(detail.error)) return null;
  const model = detail.modelId;
  if (!model || configured?.endsWith(`/${model}`)) return configured || model || "OpenCode";
  return model;
}

export function gatewayBlockSummary(model: string) {
  return `${BLOCK_PREFIX}${model}. This pane cannot take work on that model until the route recovers. Use another available pane.`;
}

export function reportedGatewayModel(summary: string, current: string | null | undefined) {
  if (summary.startsWith(BLOCK_PREFIX)) return summary.slice(BLOCK_PREFIX.length).split(". ")[0] ?? null;
  // Reports written before immediate Gateway feedback only named the error.
  return summary.startsWith(RUN_FAILED) && gatewayNoAccounts(summary) ? current ?? "OpenCode" : null;
}

function gatewayRoute(modelId: string) {
  const match = /^space-gateway-([\w-]+)\/(.+)$/.exec(modelId);
  const provider = match && gatewayProviderSchema.safeParse(POOL_PROVIDER[match[1]!] ?? match[1]!.toUpperCase());
  return provider?.success ? { provider: provider.data, model: match![2]! } : null;
}

/** The gateway key OpenCode panes and the daily picker probe use (space-gateway-cli-clients.mjs). */
const OPENCODE_KEY = "opencode-free-pools";
/** One daily picker probe plus its timer's jitter. */
const ROUTE_PROOF_MS = 26 * 3_600_000;

/**
 * Operator 21/12 (nous_msg:2b6e5ec9): whether OpenCode's own key got an answer on this model in the last 26 h and its newest request found an account.
 * Only OpenCode's key counts: Codex answered on Azure for ten days while OpenCode could not. An unread log is closed: OpenCode cannot answer without the Gateway either.
 */
export async function openCodeRouteServes(admin: (Pick<GatewayAdminService, "listApiKeys" | "listRequestLogs"> & Partial<Pick<GatewayAdminService, "paneProviderAvailability">>) | undefined, modelId: string, now = Date.now()): Promise<boolean> {
  if (!admin) return true; // an install without Space Gateway has no such log
  const route = gatewayRoute(modelId);
  if (!route) return false;
  try {
    const key = (await admin.listApiKeys()).data.find((entry) => entry.name === OPENCODE_KEY);
    if (!key) return false;
    const newest = async (statuses: GatewayLogStatusCategory[]) => (await admin.listRequestLogs({ limit: 1, filter: {
      providers: [route.provider], models: [route.model], apiKeyIds: [key.id], statuses, from: new Date(now - ROUTE_PROOF_MS).toISOString()
    } })).data[0];
    const last = await newest(["SUCCESS", "RATE_LIMITED", "QUOTA", "ERROR"]);
    if (!last || last.status === "success") return Boolean(last);
    if (last.errorCode === "no_accounts") return false;
    // The pool's timed refusal (every account rate limited) ends with the limit, not at the next answered request.
    if (last.errorCode === "rate_limit_exceeded" && !last.accountId && !(await admin.paneProviderAvailability?.())?.[modelId.split("/")[0]!]?.available) return false;
    return (await newest(["SUCCESS"]))?.status === "success";
  } catch { return false; }
}

export const routeClosedText = (model: string) => `Space Gateway does not serve ${model} to OpenCode now: no answered OpenCode request in the last 26 h, or its newest one found no account. `
  + "Do not retry it; it opens again when its rate limit ends or after its next answered request (checked daily).";

/** A later request must have actually run on this provider and model, even when the Gateway log lacks the pane id. */
export async function gatewayModelRecovered(admin: Pick<GatewayAdminService, "listRequestLogs"> | undefined, modelId: string, since: string | null) {
  const route = gatewayRoute(modelId);
  const failedAt = Date.parse(since ?? "");
  if (!admin || !route || !Number.isFinite(failedAt)) return false;
  const { provider, model } = route;
  const latest = await admin.listRequestLogs({ limit: 1, filter: {
    providers: [provider], models: [model], from: new Date(failedAt + 1).toISOString()
  } }).then(page => page.data[0]).catch(() => null);
  return latest?.status === "success" && latest.provider === provider && latest.model === model && Date.parse(latest.requestedAt) > failedAt;
}
