import type {
  GatewayAccount, GatewayAccountDetail, GatewayAccountUpdateRequest, GatewayApiKey, GatewayApiKeyCreateRequest, GatewayApiKeyCreatedResponse,
  GatewayApiKeyDetail, GatewayApiKeyUpdateRequest, GatewayCompressionStats, GatewayDashboard, GatewayDashboardRange, GatewayHealth, GatewayReport,
  GatewayRequestLog, GatewayRequestLogFacets, GatewayRequestLogFilter, GatewayRequestLogList, GatewaySettings, GatewaySettingsUpdateRequest, GatewayStatus,
  GatewayHeadroomHistory, GatewayHeadroomLifetime, GatewayHeadroomSession, GatewayAnthropicAdminStatus, GatewayAnthropicBillingReport, GatewayApiKeyProvider,
  GatewayPoolModels, GatewayAzureLimits, GatewayFreeLedger
} from "@space/contracts";
import { api, SpaceApiError } from "../../api.js";
import { announceGatewaySettings } from "./gateway-settings-events.js";
import { fetchSharedQuotaMetrics } from "../desktop-widgets/shared-quota-cache.js";

// Operator 17/12: switching a provider account on or off refreshes Resources and the Codex provider menu at once.
const requote = <T>(result: T): T => { void fetchSharedQuotaMetrics(true).catch(() => undefined); return result; };

type Connected = { status: "CONNECTED"; account: { id: string; label: string } };

/** Everything the Space Gateway workspace asks the Space API; tests pass their own. */
export interface SpaceGatewayClient {
  status(): Promise<GatewayStatus>;
  dashboard(range: GatewayDashboardRange): Promise<GatewayDashboard>;
  health(): Promise<GatewayHealth>;
  accounts(): Promise<{ data: GatewayAccount[] }>;
  accountDetail(accountId: string): Promise<GatewayAccountDetail>;
  setAccountPaused(accountId: string, paused: boolean): Promise<GatewayAccount>;
  updateAccount(accountId: string, patch: GatewayAccountUpdateRequest): Promise<GatewayAccount>;
  exportAccount(accountId: string): Promise<{ accountId: string; email: string | null; planType: string | null; status: string; authJson: string }>;
  keys(): Promise<{ data: GatewayApiKey[] }>;
  keyDetail(keyId: string): Promise<GatewayApiKeyDetail>;
  createKey(input: Partial<GatewayApiKeyCreateRequest> & { name: string }): Promise<GatewayApiKeyCreatedResponse>;
  updateKey(keyId: string, patch: GatewayApiKeyUpdateRequest): Promise<GatewayApiKey>;
  regenerateKey(keyId: string): Promise<GatewayApiKeyCreatedResponse>;
  deleteKey(keyId: string): Promise<{ id: string; deleted: true }>;
  logs(query: { limit?: number; cursor?: string | null; filter?: GatewayRequestLogFilter }): Promise<GatewayRequestLogList>;
  logDetail(logId: string): Promise<GatewayRequestLog>;
  logFacets(range: { from?: string; to?: string }): Promise<GatewayRequestLogFacets>;
  updateSettings(patch: GatewaySettingsUpdateRequest): Promise<GatewaySettings>;
  /** A new gateway worker reads the settings and takes over (LAN access). */
  reload(): Promise<{ status: string }>;
  startDeviceSignIn(): Promise<{ flowId: string; verificationUrl: string; userCode: string; intervalSeconds: number; expiresInSeconds: number }>;
  pollDeviceSignIn(flowId: string): Promise<{ status: "PENDING" | "EXPIRED" | "CONNECTED"; account?: { id: string; label: string } }>;
  startBrowserSignIn(): Promise<{ flowId: string; authorizationUrl: string }>;
  completeBrowserSignIn(flowId: string, callbackUrl: string): Promise<Connected>;
  importAuthJson(authJson: string): Promise<Connected>;
  startClaudeSignIn(): Promise<{ flowId: string; authorizationUrl: string }>;
  antigravityProfiles(): Promise<{ data: Array<{ profileId: string; email: string | null; inGateway: boolean }> }>;
  addOpenAiApiKey(input: { provider?: GatewayApiKeyProvider; apiKey?: string; useSpaceKey?: boolean; label?: string }): Promise<Connected>;
  importAntigravityProfile(profileId: string): Promise<Connected>;
  completeClaudeSignIn(flowId: string, code: string): Promise<Connected>;
  refreshUsage(accountId: string): Promise<{ status: string }>;
  testAccount(accountId: string): Promise<{ ok: boolean; model: string | null; status: number; latencyMs: number; error: string | null }>;
  deleteAccount(accountId: string): Promise<{ id: string; deleted: true }>;
  useResetCredit(accountId: string, idempotencyKey: string): Promise<{ outcome: string; windowsReset: number | string[] }>;
  report(from: string, to: string): Promise<GatewayReport>;
  compressionStats(hours: number): Promise<GatewayCompressionStats>;
  compressionSession(): Promise<GatewayHeadroomSession>;
  compressionLifetime(): Promise<GatewayHeadroomLifetime>;
  compressionHistory(): Promise<GatewayHeadroomHistory>;
  /** The operator's Anthropic Admin API key: its hint and last sync only; the key itself goes in once and never comes back. */
  anthropicAdmin(): Promise<GatewayAnthropicAdminStatus>;
  saveAnthropicAdminKey(adminKey: string): Promise<GatewayAnthropicAdminStatus>;
  removeAnthropicAdminKey(): Promise<{ removed: boolean }>;
  syncAnthropicBilling(): Promise<GatewayAnthropicAdminStatus>;
  /** Anthropic's bill for the last `days` UTC days, shown on the Claude API-key account. */
  anthropicBilling?(days: number): Promise<GatewayAnthropicBillingReport>;
  /** Every key pool's supported models (the API caches the gateway's live lists). */
  poolModels?(): Promise<GatewayPoolModels>;
  /** Each Azure account's model limits as the gateway last saw them. */
  azureLimits?(): Promise<GatewayAzureLimits>;
  /** The free-token ledger: per free or granted pool what was granted, spent and is left (nous_msg:d9b67550). */
  freeLedger?(): Promise<GatewayFreeLedger>;
  /** Starts an interactive verification browser session for an Antigravity account needing verification. */
  startAccountVerify?(accountId: string): Promise<{
    status: "STARTED" | "ALREADY_VERIFIED" | "NO_VALIDATION_URL" | "BROWSER_UNAVAILABLE";
    verifyId?: string;
    sessionId?: string;
    token?: string;
    viewport?: { width: number; height: number };
    currentUrl?: string;
    validationUrl?: string | null;
    message?: string | null;
  }>;
  accountVerifyStatus?(verifyId: string): Promise<{
    verifyId: string;
    accountId: string;
    active: boolean;
    currentUrl: string | null;
    completed: boolean;
    refreshed: boolean;
  }>;
  stopAccountVerify?(verifyId: string, refresh?: boolean): Promise<{ stopped: boolean }>;
  accountVerifyStreamUrl?(verifyId: string, token: string): string | null;
  sendAccountVerifyInput?(verifyId: string, input: Record<string, unknown>): Promise<{ ok: boolean }>;
}

export const defaultGatewayClient: SpaceGatewayClient = {
  status: () => api.gatewayStatus(),
  dashboard: (range) => api.gatewayDashboard(range),
  health: () => api.gatewayHealth(),
  accounts: () => api.gatewayAccounts(),
  accountDetail: (accountId) => api.gatewayAccountDetail(accountId),
  setAccountPaused: (accountId, paused) => api.setGatewayAccountPaused(accountId, paused).then(requote),
  updateAccount: (accountId, patch) => api.updateGatewayAccount(accountId, patch).then((account) => (patch.paused === undefined ? account : requote(account))),
  exportAccount: (accountId) => api.exportGatewayAccount(accountId),
  keys: () => api.gatewayApiKeys(),
  keyDetail: (keyId) => api.gatewayApiKeyDetail(keyId),
  createKey: (input) => api.createGatewayApiKey(input),
  updateKey: (keyId, patch) => api.updateGatewayApiKey(keyId, patch),
  regenerateKey: (keyId) => api.regenerateGatewayApiKey(keyId),
  deleteKey: (keyId) => api.deleteGatewayApiKey(keyId),
  logs: (query) => api.gatewayRequestLogs(query),
  logDetail: (logId) => api.gatewayRequestLog(logId),
  logFacets: (range) => api.gatewayRequestLogFacets(range),
  updateSettings: (patch) => api.updateGatewaySettings(patch).then((settings) => { announceGatewaySettings(settings); return settings; }),
  reload: () => api.reloadGateway(),
  startDeviceSignIn: () => api.startGatewayCodexDeviceSignIn(),
  pollDeviceSignIn: (flowId) => api.pollGatewayCodexDeviceSignIn(flowId),
  startBrowserSignIn: () => api.startGatewayCodexBrowserSignIn(),
  completeBrowserSignIn: (flowId, callbackUrl) => api.completeGatewayCodexBrowserSignIn(flowId, callbackUrl),
  importAuthJson: (authJson) => api.importGatewayCodexAuthJson(authJson),
  startClaudeSignIn: () => api.startGatewayClaudeSignIn(),
  antigravityProfiles: () => api.gatewayAntigravityProfiles(),
  addOpenAiApiKey: (input) => api.addGatewayOpenAiApiKey(input),
  importAntigravityProfile: (profileId) => api.importGatewayAntigravityProfile(profileId),
  completeClaudeSignIn: (flowId, code) => api.completeGatewayClaudeSignIn(flowId, code),
  refreshUsage: (accountId) => api.refreshGatewayAccountUsage(accountId),
  testAccount: (accountId) => api.testGatewayAccount(accountId),
  deleteAccount: (accountId) => api.deleteGatewayAccount(accountId).then(requote),
  useResetCredit: (accountId, idempotencyKey) => api.useGatewayResetCredit(accountId, idempotencyKey),
  report: (from, to) => api.gatewayReport(from, to),
  compressionStats: (hours) => api.gatewayCompressionStats(hours),
  compressionSession: () => api.gatewayCompressionSession(),
  compressionLifetime: () => api.gatewayCompressionLifetime(),
  compressionHistory: () => api.gatewayCompressionHistory(),
  anthropicAdmin: () => api.gatewayAnthropicAdmin(),
  saveAnthropicAdminKey: (adminKey) => api.saveGatewayAnthropicAdminKey(adminKey),
  removeAnthropicAdminKey: () => api.removeGatewayAnthropicAdminKey(),
  syncAnthropicBilling: () => api.syncGatewayAnthropicBilling(),
  anthropicBilling: (days) => api.gatewayAnthropicBilling(days),
  poolModels: () => api.gatewayPoolModels(),
  azureLimits: () => api.gatewayAzureLimits(),
  freeLedger: () => api.gatewayFreeLedger(),
  startAccountVerify: (accountId) => api.startGatewayAccountVerify(accountId),
  accountVerifyStatus: (verifyId) => api.gatewayAccountVerifyStatus(verifyId),
  stopAccountVerify: (verifyId, refresh) => api.stopGatewayAccountVerify(verifyId, refresh),
  accountVerifyStreamUrl: (verifyId, token) => api.gatewayAccountVerifyStreamUrl(verifyId, token),
  sendAccountVerifyInput: (verifyId, input) => api.gatewayAccountVerifyInput(verifyId, input)
};

export function errorText(reason: unknown, fallback: string) {
  if (reason instanceof SpaceApiError && reason.plainMessage) return reason.plainMessage;
  return reason instanceof Error && reason.message ? reason.message : fallback;
}
