import { isGatewayFreePlan } from "@space/contracts";
import type { GatewayAccountRecord, GatewayRepository } from "@space/db";
import type { AccountPool } from "../../accounts/account-pool.js";
import { startAccountUsagePoller } from "../../accounts/usage-poller.js";
import { CodeAssistError, fetchQuotaSummary, loadCodeAssist, type AntigravityGroupUsage, type AntigravityQuotaGroup } from "./code-assist.js";

const FIVE_HOURS_MINUTES = 300;
const WEEK_MINUTES = 7 * 24 * 60;

/** Stores each quota group (Gemini, Claude/GPT) of an Antigravity account under its own quota key. */
export async function storeAntigravityUsage(repository: GatewayRepository, accountId: string, groups: Record<AntigravityQuotaGroup, AntigravityGroupUsage>) {
  const windows = [];
  for (const [quotaKey, usage] of Object.entries(groups)) {
    if (usage.fiveHourUsedPercent !== null) {
      windows.push({ quotaKey, window: "PRIMARY" as const, usedPercent: usage.fiveHourUsedPercent, resetAt: usage.fiveHourResetAt, windowMinutes: FIVE_HOURS_MINUTES });
    }
    if (usage.weeklyUsedPercent !== null) {
      windows.push({ quotaKey, window: "SECONDARY" as const, usedPercent: usage.weeklyUsedPercent, resetAt: usage.weeklyResetAt, windowMinutes: WEEK_MINUTES });
    }
  }
  if (windows.length > 0) await repository.saveUsageWindows(accountId, windows);
}

export async function refreshAntigravityAccountUsage(input: { repository: GatewayRepository; pool: AccountPool; account: GatewayAccountRecord; fetchImpl?: typeof fetch }) {
  const credentials = await input.pool.credentials(input.account, { allowFreePlan: true });
  let account = input.account;
  let project = credentials.upstreamAccountId;
  let verify: string | undefined;
  if (isGatewayFreePlan(account.planType) || !project) {
    const info = await loadCodeAssist(credentials.accessToken, { fetchImpl: input.fetchImpl });
    project = info.project ?? project;
    verify = info.verifyRequired;
    account = await input.pool.recordPlanType(account, info.planType);
  }
  // 17/12: four free accounts answered "Verify your account" for days while their card read Active; the reason now shows until Google serves the quota again.
  const reason = verify ? verifyReason(verify) : null;
  if (account.status === "ACTIVE" && (reason ? account.statusReason !== reason : account.statusReason?.endsWith(VERIFY_TAIL))) {
    await input.repository.recordAccountState(account.id, { status: "ACTIVE", statusReason: reason, blockedUntil: null });
    input.pool.invalidate();
  }
  // A free plan's quota read is best effort: when Google refuses it the account still serves, only without usage numbers.
  const free = isGatewayFreePlan(account.planType);
  const groups = await fetchQuotaSummary(credentials.accessToken, project, { fetchImpl: input.fetchImpl })
    .catch((error: unknown) => { if (free && error instanceof CodeAssistError) return error; throw error; });
  if (groups instanceof CodeAssistError) {
    // 17/12: kept windows read 0% used once their reset passed ("Resetting now"), so Space moved a pane onto spent Gemini; a refused read is no number.
    const kept = (account.quotaGroups ?? []).filter((group) => group.primaryWindow.usedPercent !== null || group.secondaryWindow.usedPercent !== null);
    if (groups.statusCode < 500 && kept.length) {
      await input.repository.saveUsageWindows(account.id, kept.flatMap((group) => (["PRIMARY", "SECONDARY"] as const).map((window) => ({ quotaKey: group.key, window, usedPercent: null, resetAt: null, windowMinutes: null }))));
      input.pool.invalidate();
    }
    return null;
  }
  await storeAntigravityUsage(input.repository, account.id, groups);
  input.pool.invalidate();
  return groups;
}

const VERIFY_TAIL = "complete Google's verification.";
/** The account test's words, without the address (the card can hide emails). */
export const verifyReason = (message: string) => `Google: ${message} Sign in to this account at accounts.google.com and ${VERIFY_TAIL}`;

export function startAntigravityUsagePoller(input: { repository: GatewayRepository; pool: AccountPool; intervalMs: number; fetchImpl?: typeof fetch;
  onError?: (accountId: string, error: unknown) => void }) {
  return startAccountUsagePoller({
    pool: input.pool, intervalMs: input.intervalMs, onError: input.onError, includeFreePaused: true,
    refresh: (account) => refreshAntigravityAccountUsage({ repository: input.repository, pool: input.pool, account, fetchImpl: input.fetchImpl }),
    isAuthError: (error) => error instanceof CodeAssistError && (error.statusCode === 401 || error.statusCode === 403),
    isTokenRejected: (error) => error instanceof CodeAssistError && error.statusCode === 401
  });
}
