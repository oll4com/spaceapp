import { useEffect, useState } from "react";
import { gatewayModelDisabled, gatewayPaneAvailabilitySchema, type GatewayPaneAvailability, type PaneCliModelSettings } from "@space/contracts";
import { apiProviderAvailability, modelProviderAvailability } from "../cli-accounts/cli-account-availability.js";
import { fetchSharedQuotaMetrics, peekSharedQuotaMetrics, subscribeSharedQuota, type SharedQuotaCache } from "../desktop-widgets/shared-quota-cache.js";
import { startVisiblePoll } from "../../use-pane-polling.js";

export const CATALOG_REFRESH_MS = 60_000;
const GATEWAY_REFRESH_MS = 15_000;

export function usePickerAvailability(open: boolean, hasGateway: boolean) {
  const [quota, setQuota] = useState(peekSharedQuotaMetrics);
  const [gateway, setGateway] = useState<GatewayPaneAvailability | null>(null);
  useEffect(() => {
    if (!open) return;
    setQuota(peekSharedQuotaMetrics());
    const unsubscribe = subscribeSharedQuota(setQuota);
    const refresh = () => void fetchSharedQuotaMetrics().catch(() => undefined);
    refresh();
    const stopPoll = startVisiblePoll(refresh, CATALOG_REFRESH_MS);
    return () => {
      stopPoll();
      unsubscribe();
    };
  }, [open]);

  useEffect(() => {
    if (!open || !hasGateway) return;
    const abort = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(GATEWAY_REFRESH_MS)]);
        const response = await fetch("/api/admin/gateway/pane-provider-availability", { signal, cache: "no-store" });
        if (!response.ok) return;
        const snapshot = gatewayPaneAvailabilitySchema.parse(await response.json());
        if (!abort.signal.aborted) setGateway(snapshot);
      } catch {
        // A failed refresh says nothing about capacity. Keep the last confirmed state.
      } finally {
        if (!abort.signal.aborted) {
          setGateway(previous => previous ?? {});
          timer = window.setTimeout(refresh, GATEWAY_REFRESH_MS);
        }
      }
    }
    void refresh();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [open, hasGateway]);
  return { quota, gateway };
}

export function providerAvailability(id: string, models: PaneCliModelSettings["models"],
  provider: { isInactive?: boolean; statusReason: string | null }, quota: SharedQuotaCache | null, gateway: GatewayPaneAvailability | null) {
  const estimate = modelProviderAvailability(id, quota, Date.now());
  const account = quota?.api?.data.find(row => row.providerId === id);
  const room = estimate.tone === "pending" && account ? apiProviderAvailability(account) : estimate;
  const pool = gateway && Object.hasOwn(gateway, id) ? gateway[id] : undefined;
  const prepaidSpent = id === "space-gateway-claude" && quota?.api?.data.some(row =>
    row.providerId === "anthropic" && row.balance && row.status === "EXHAUSTED");
  const unavailable = new Set<string>();
  if (id.startsWith("space-gateway-")) {
    const allowed = pool?.allowedModels && new Set(pool.allowedModels);
    const dead = new Set(pool?.unavailableModels);
    for (const model of models) {
      const nativeId = model.id.startsWith(`${id}/`) ? model.id.slice(id.length + 1) : model.id;
      if (gatewayModelDisabled(nativeId, pool?.disabledModels) || dead.has(nativeId) || (allowed && !allowed.has(nativeId))) unavailable.add(model.id);
    }
  }
  // Billing setup and other subscriptions cannot tell us whether the scoped Gateway key can serve.
  let reason: string | null = null;
  if (provider.isInactive || !models.length) reason = provider.statusReason ?? "No models available";
  else if (!gateway && id.startsWith("space-gateway-")) reason = "Checking availability…";
  else if (prepaidSpent || (pool && !pool.available)) reason = "No available accounts or quota";
  else if (!pool && room.tone === "blocked") reason = room.label;
  else if (unavailable.size === models.length) reason = "No models available";
  return { reason, unavailable, room };
}
