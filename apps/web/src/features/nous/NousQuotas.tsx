import { useCallback, useEffect, useState } from "react";
import { formatAppTime, useDateTimeSettings } from "../date-time-settings/date-time-settings.js";
import { ApiProviders, ProviderSummary } from "../desktop-widgets/AiQuotaWidget.js";
import { computeApiProviderMetrics } from "../desktop-widgets/quota-aggregates.js";
import { buildQuotaOverview } from "../desktop-widgets/quota-overview.js";
import { fetchSharedQuotaMetrics, peekSharedQuotaMetrics, subscribeSharedQuota } from "../desktop-widgets/shared-quota-cache.js";
import { DockIconButton, DockState } from "../dock-kit/DockKit.js";
import { ToolbarMetrics } from "../toolbar-metrics/ToolbarMetrics.js";
import { Gauge, RotateCw } from "../ui-theme/app-icons.js";
import { NousTokenUsage } from "./NousTokenUsage.js";

/** Resources → Accounts & quotas on one page (operator 2026-10-29, plan clipboard:4pyungpPsrfD). Everyone gets one card per provider with its
 * week left (operator 6/11, 15/12 nous_msg:f6b97aa9); an ADMIN also Resources' own panel, every account card and "Resets N" (14/11, nous_msg:b25f1b9e). */
export function NousQuotas({ active, isAdmin = false }: { active: boolean; isAdmin?: boolean }) {
  const [sample, setSample] = useState(() => peekSharedQuotaMetrics());
  const [clock, setClock] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);
  const { settings } = useDateTimeSettings();
  const refresh = useCallback((force: boolean) => {
    setLoading(true);
    void fetchSharedQuotaMetrics(force).then(setSample).finally(() => { setLoading(false); setClock(Date.now()); });
  }, []);
  useEffect(() => subscribeSharedQuota(setSample), []);
  useEffect(() => {
    if (!active) return;
    refresh(false);
    // The shared sample lives a minute (shared-quota-cache.ts); read it again as it expires while the dock is shown.
    const timer = setInterval(() => { if (document.visibilityState === "visible") refresh(false); }, 60_000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  if (isAdmin) return (
    <section className="nous-overview nous-quotas" aria-label="Quotas">
      {sample ? <div className="aiq">{buildQuotaOverview(sample, clock).providers.map((provider) =>
        <ProviderSummary key={provider.provider} overview={provider} clock={clock} settings={settings} perProvider />)}</div> : null}
      {active ? <ToolbarMetrics presentation="embedded" initialPanel="accounts" environment={null} /> : null}
      <NousTokenUsage active={active} />
    </section>
  );
  if (!sample) return <DockState kind="loading" icon={Gauge} title="Loading quotas" />;
  const overview = buildQuotaOverview(sample, clock);
  const api = computeApiProviderMetrics(sample.api);
  return (
    <section className="nous-overview nous-quotas" aria-label="Quotas">
      <div className="aiq">
        {overview.providers.map((provider) => <ProviderSummary key={provider.provider} overview={provider} clock={clock} settings={settings} perProvider />)}
        {!overview.providers.length && !api.totalProviders ? <p className="aiq-empty">No AI accounts or API keys are connected in this installation yet.</p> : null}
        {api.totalProviders ? <>
          <h3>API providers · {api.connectedProviders}/{api.totalProviders} connected{api.totalBalanceUsd > 0 ? ` · $${api.totalBalanceUsd.toFixed(2)}` : ""}</h3>
          <ApiProviders sample={sample} />
        </> : null}
        <footer className="aiq-footer">
          <span>Updated {formatAppTime(sample.fetchedAt)}</span>
          <DockIconButton label="Refresh quotas now" icon={RotateCw} busy={loading} disabled={loading} onClick={() => refresh(true)} />
        </footer>
      </div>
      <NousTokenUsage active={active} />
    </section>
  );
}
