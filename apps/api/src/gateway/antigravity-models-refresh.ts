import { isGatewayFreePlan, type GatewayAccount } from "@space/contracts";
import { nousWindowUsed } from "../nous/tokens.js";

type Account = Pick<GatewayAccount, "id" | "provider" | "planType" | "status" | "quotaGroups">;

/**
 * Space Gateway hides an Antigravity model while no account has quota for it (pool-access.ts hasRoom, the same rule here), and the kept model list
 * is otherwise read once a day: an account whose quota is back reads it again. The first look after a start counts as back.
 */
export function createAntigravityModelsRefresh(refresh: () => Promise<unknown>, now = Date.now) {
  let room = new Set<string>();
  return (accounts: readonly Account[]) => {
    const spent = (window: NonNullable<Account["quotaGroups"]>[number]["primaryWindow"]) => (nousWindowUsed(window, now()) ?? 0) >= 100;
    const next = new Set(accounts.filter((account) => account.provider === "ANTIGRAVITY" && !["PAUSED", "DEACTIVATED", "REAUTH_REQUIRED"].includes(account.status)).flatMap((account) => (account.quotaGroups ?? [])
      .filter((group) => !spent(group.secondaryWindow) && (isGatewayFreePlan(account.planType) || !spent(group.primaryWindow))).map((group) => `${account.id} ${group.key}`)));
    const back = [...next].some((key) => !room.has(key));
    room = next;
    // shortcut: a failed read (the executor tries twice) waits for the next return or the daily read; retry here if Gemini goes missing after one.
    if (back) void refresh().catch(() => undefined);
  };
}
