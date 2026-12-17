import { gatewayProviderSchema, type GatewayProvider } from "@space/contracts";
import type { GatewayAdminService } from "../gateway/gateway-service.js";

export const NO_ACCOUNTS_MESSAGE = "No accounts are available in Space Gateway.";
const BLOCK_PREFIX = "Space Gateway no_accounts for ";
const POOL_PROVIDER: Record<string, GatewayProvider> = {
  azure: "AZURE_OPENAI", openai: "OPENAI_API", amd: "AMD_TOKEN_LAB", cloudflare: "CLOUDFLARE_AI", gemini: "GOOGLE_AI"
};

export function gatewayNoAccounts(error: unknown): boolean {
  return typeof error === "string" && /\bno_accounts\b|\bNo accounts are available in Space Gateway\b/i.test(error);
}

// A quoted error in the task or an earlier answer must not disable a healthy composer.
export function openCodeNoAccountsScreen(text: string): boolean {
  const lines = text.split("\n").map(line => line.trim().replace(/^[┃│▣■□]\s*/, "")).filter(Boolean);
  const error = lines.findLastIndex(line => /^Error:\s*(?:No accounts are available in Space Gateway\.?|no_accounts)$/i.test(line));
  if (error < 0) return false;
  return lines.slice(error + 1).every(line => /^(?:(?:Build|Plan)\s+·|shift\+tab\s+agents|ctrl\+p\s+commands|[›>]$|Ask anything$)/i.test(line));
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
  return /^Run failed \d+ min ago: /.test(summary) && gatewayNoAccounts(summary) ? current ?? "OpenCode" : null;
}

/** A later request must have actually run on this provider and model, even when the Gateway log lacks the pane id. */
export async function gatewayModelRecovered(admin: Pick<GatewayAdminService, "listRequestLogs"> | undefined, modelId: string, since: string | null) {
  const match = /^space-gateway-([\w-]+)\/(.+)$/.exec(modelId);
  const failedAt = Date.parse(since ?? "");
  if (!admin || !match || !Number.isFinite(failedAt)) return false;
  const slug = match[1]!;
  const provider = gatewayProviderSchema.safeParse(POOL_PROVIDER[slug] ?? slug.toUpperCase());
  if (!provider.success) return false;
  const model = match[2]!;
  const latest = await admin.listRequestLogs({ limit: 1, filter: {
    providers: [provider.data], models: [model], from: new Date(failedAt + 1).toISOString()
  } }).then(page => page.data[0]).catch(() => null);
  return latest?.status === "success" && latest.provider === provider.data && latest.model === model && Date.parse(latest.requestedAt) > failedAt;
}
