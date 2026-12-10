import { cliAccountProfileIdSchema, type AntigravityUsageAccountList, type GatewayUsageWindow } from "@space/contracts";
import type { GatewayAccountRecord } from "@space/db";
import { outOfRotation } from "./account-rotation.js";

// The Gateway keeps windows after reset; they no longer describe the current period.
export function antigravityGatewaySample(account: GatewayAccountRecord, clock: number): NonNullable<AntigravityUsageAccountList["gatewayAccounts"]>[number] {
  function remaining(window?: GatewayUsageWindow) {
    return window?.usedPercent != null && window.resetAt && Date.parse(window.resetAt) > clock ? 100 - window.usedPercent : null;
  }
  function group(key: string, displayName: string) {
    const sample = account.quotaGroups?.find((item) => item.key === key);
    const fiveHourRemainingPercent = remaining(sample?.primaryWindow);
    const weeklyRemainingPercent = remaining(sample?.secondaryWindow);
    return { displayName, fiveHourRemainingPercent, weeklyRemainingPercent,
      fiveHourResetAt: fiveHourRemainingPercent != null ? sample?.primaryWindow.resetAt : null,
      weeklyResetAt: weeklyRemainingPercent != null ? sample?.secondaryWindow.resetAt : null };
  }
  const gemini = group("gemini", "Gemini Models");
  const claude = group("claude", "Claude and GPT models");
  const groups = [{ id: "gemini", ...gemini }, { id: "claude", ...claude }, { id: "gemini-argon-wtu", ...group("argon", "Gemini 4 Argon") }]
    .filter((item) => item.fiveHourRemainingPercent != null || item.weeklyRemainingPercent != null);
  const { status, planType } = account;
  const gatewayStatus = outOfRotation(account, clock) && (status === "PAUSED" || status === "DEACTIVATED" || status === "REAUTH_REQUIRED") ? status : undefined;
  const profile = account.source === "PROFILE_ADOPTION" ? cliAccountProfileIdSchema.safeParse(account.sourceRef) : null;
  return { id: account.id, ...(profile?.success ? { profileId: profile.data } : {}), label: account.alias ?? account.label, email: account.email,
    tier: planType === "free" ? "Free" : planType === "google-ai-pro" ? "Google AI Pro" : planType,
    status: gatewayStatus === "REAUTH_REQUIRED" ? "EXPIRED" : "CONNECTED", gatewayStatus, gemini, claude, ...(groups.length ? { groups } : {}), sampledAt: null };
}
