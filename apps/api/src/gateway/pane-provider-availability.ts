import { GATEWAY_FREE_GRANTS, GATEWAY_POOL_FREE_MODELS, type GatewayApiBudgetPace, type GatewayPaneAvailability } from "@space/contracts";
import type { GatewayAccountRecord, GatewayRepository } from "@space/db";
import { createPoolCreditPolicy, keyPoolProviders, readAzureCredit } from "@space/gateway";
import { buildFreeLedger } from "./free-ledger.js";

function canServe(account: GatewayAccountRecord, now: number) {
  const limited = account.status === "RATE_LIMITED" || account.status === "QUOTA_EXCEEDED";
  // The router recovers an expired limit on the next request, which the picker must let through.
  if (account.status !== "ACTIVE" && !(limited && Date.parse(account.blockedUntil ?? "") <= now)) return false;
  return [account.primaryWindow, account.secondaryWindow].every(window =>
    (window.usedPercent ?? 0) < 100 || Date.parse(window.resetAt ?? "") <= now);
}

export async function paneProviderAvailability(repository: GatewayRepository, budget: () => Promise<GatewayApiBudgetPace | null>, now: number): Promise<GatewayPaneAvailability> {
  const since = Object.values(GATEWAY_FREE_GRANTS).map(grant => grant.since).sort()[0]!;
  const [accounts, checks, usage, pace] = await Promise.all([
    repository.listAccounts(), repository.listModelChecks(), repository.providerDailyUsage(since), budget().catch(() => null)
  ]);
  const ready = accounts.filter(account => canServe(account, now));
  const credits = createPoolCreditPolicy({
    now: () => now, settings: () => repository.getSettings(), sharedCredit: readAzureCredit,
    creditSpent: async (provider, day) => usage.filter(row => row.provider === provider && row.day >= day).reduce((sum, row) => sum + row.costUsd, 0)
  });
  const ledger = buildFreeLedger({ accounts, usage, now, poolModels: null });
  const result: GatewayPaneAvailability = {
    // The native Claude provider is scoped to the API account, even when Max subscriptions have room.
    "space-gateway-claude": { available: !pace?.stop && (pace?.remainingUsd ?? 1) > 0 &&
      ready.some(account => account.provider === "CLAUDE" && account.source === "API_KEY") }
  };
  for (const [slug, entry] of Object.entries(keyPoolProviders)) {
    const provider = entry.provider;
    const state: GatewayPaneAvailability[string] = { available: ready.some(account => account.provider === provider) };
    result[`space-gateway-${slug}`] = state;
    if (!state.available) continue;
    if (entry.spendsGrant) {
      state.available = !(entry.creditUntil && now >= Date.parse(entry.creditUntil)) && !(await credits.creditRefusal(entry));
    } else if (!entry.paidOnGrant) {
      state.available = ledger.rows.find(row => row.provider === provider)?.left !== 0;
    }
    const free = GATEWAY_POOL_FREE_MODELS[provider];
    if (free) {
      const paid = entry.paidOnGrant && !(await credits.creditRefusal(entry))
        ? Object.keys(entry.paidOnGrant.prices).filter(model => credits.paidGrantOpen(entry, model)) : [];
      state.allowedModels = [...free, ...paid];
    } else if (entry.fixedModels) {
      state.allowedModels = [...entry.fixedModels];
    }
    const dead = checks.filter(check => check.provider === provider && check.dead).map(check => check.model);
    if (dead.length) state.unavailableModels = dead;
  }
  return result;
}
