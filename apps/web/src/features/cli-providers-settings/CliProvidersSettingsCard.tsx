import { useEffect, useState, useCallback } from "react";
import type { CliProviderSetting, CliProviderSettingsResponse } from "@space/contracts";
import { api } from "../../api.js";
import { SettingsDisclosure } from "../settings/SettingsDisclosure.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiText } from "../ui-language/ui-language.js";
import { Boxes, RefreshCw } from "../ui-theme/app-icons.js";
import { DockButton, DockIconButton, DockNotice } from "../dock-kit/DockKit.js";
import "./cli-providers-settings.css";

export interface CliProvidersClient {
  cliProviderSettings?: () => Promise<CliProviderSettingsResponse>;
  updateCliProviderSetting?: (providerId: string, enabled: boolean) => Promise<CliProviderSettingsResponse>;
  updateAllCliProviders?: (enabled: boolean) => Promise<CliProviderSettingsResponse>;
}

export interface CliProvidersSettingsCardProps {
  canManage: boolean;
  client?: CliProvidersClient;
  initialOpen?: boolean;
}

export function CliProvidersSettingsCard({ canManage, client, initialOpen = false }: CliProvidersSettingsCardProps) {
  const t = useUiText();
  const [providers, setProviders] = useState<CliProviderSetting[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [pendingBulk, setPendingBulk] = useState(false);

  const fetchProviders = useCallback(async () => {
    if (client?.cliProviderSettings) return client.cliProviderSettings();
    return api.cliProviderSettings();
  }, [client]);

  const updateProvider = useCallback(async (providerId: string, enabled: boolean) => {
    if (client?.updateCliProviderSetting) return client.updateCliProviderSetting(providerId, enabled);
    return api.updateCliProviderSetting(providerId, enabled);
  }, [client]);

  const updateAll = useCallback(async (enabled: boolean) => {
    if (client?.updateAllCliProviders) return client.updateAllCliProviders(enabled);
    return api.updateAllCliProviders(enabled);
  }, [client]);

  // A reload after a failed update keeps that error visible instead of clearing it at once.
  const loadProviders = useCallback(async (keepError = false) => {
    setLoading(true);
    if (!keepError) setError(null);
    try {
      const response = await fetchProviders();
      setProviders(response.providers);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load CLI providers.");
    } finally {
      setLoading(false);
    }
  }, [fetchProviders]);

  useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  const handleToggle = async (providerId: string, enabled: boolean) => {
    if (!canManage) return;
    setPendingId(providerId);
    setError(null);

    // Optimistic update
    setProviders((current) =>
      current.map((p) => (p.id === providerId ? { ...p, enabled } : p))
    );

    try {
      const response = await updateProvider(providerId, enabled);
      setProviders(response.providers);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to update provider {name}.", { name: providerId }));
      void loadProviders(true);
    } finally {
      setPendingId(null);
    }
  };

  const handleToggleAll = async (enabled: boolean) => {
    if (!canManage) return;
    setPendingBulk(true);
    setError(null);

    // Optimistic update
    setProviders((current) => current.map((p) => ({ ...p, enabled })));

    try {
      const response = await updateAll(enabled);
      setProviders(response.providers);
    } catch (err) {
      setError(err instanceof Error ? err.message : enabled ? t("Failed to enable all providers.") : t("Failed to disable all providers."));
      void loadProviders(true);
    } finally {
      setPendingBulk(false);
    }
  };

  const enabledCount = providers.filter((p) => p.enabled).length;

  return (
    <SettingsDisclosure
      title="CLI providers"
      description="Choose which model providers OpenCode and the CLI tools can use."
      scope="Installation"
      icon={Boxes}
      help="Switch a provider off to hide its models from OpenCode and the CLI tools. Changes update the OpenCode configuration and refresh the shared CLI model catalog at once."
      initialOpen={initialOpen}
    >
      <section className="agent-settings-card settings-flat-card cli-providers-settings-card" aria-label="CLI provider settings">
        <div className="agent-settings-section-title settings-flat-heading">
          <Boxes aria-hidden="true" />
          <span>
            <strong>{t("CLI providers")}</strong>
            <small>
              {loading && providers.length === 0
                ? t("Loading providers…")
                : t("{enabled} of {total} providers enabled.", { enabled: enabledCount, total: providers.length })}
            </small>
          </span>
          <div className="settings-flat-heading-actions">
            <DockIconButton
              label={t("Refresh providers")}
              icon={RefreshCw}
              busy={loading}
              disabled={loading || Boolean(pendingId) || pendingBulk}
              onClick={() => void loadProviders()}
            />
          </div>
        </div>

        <div className="cli-providers-toolbar">
          <DockButton
            disabled={!canManage || loading || Boolean(pendingId) || pendingBulk}
            onClick={() => void handleToggleAll(true)}
            title={t("Enable all providers")}
            aria-label={t("Enable all providers")}
          >
            {t("Enable all")}
          </DockButton>
          <DockButton
            disabled={!canManage || loading || Boolean(pendingId) || pendingBulk}
            onClick={() => void handleToggleAll(false)}
            title={t("Disable all providers")}
            aria-label={t("Disable all providers")}
          >
            {t("Disable all")}
          </DockButton>
        </div>

        {error ? <DockNotice onDismiss={() => setError(null)}>{t(error)}</DockNotice> : null}

        {providers.map((provider) => (
          <SpaceToggle
            key={provider.id}
            className="settings-flat-row settings-flat-toggle-row"
            name={`cli-provider-${provider.id}`}
            ariaLabel={`Enable ${provider.name}`}
            label={
              <span className="cli-provider-row-label">
                {provider.name}
                {provider.modelsCount !== undefined && provider.modelsCount > 0 ? (
                  <span className="cli-provider-badge">
                    {provider.modelsCount === 1 ? t("1 model") : t("{count} models", { count: provider.modelsCount })}
                  </span>
                ) : null}
              </span>
            }
            help={provider.description ?? "Lets OpenCode and the CLI tools use this provider's models. Switch it off to remove them from the shared model catalog."}
            checked={provider.enabled}
            disabled={!canManage || loading || pendingBulk || pendingId === provider.id}
            onChange={(checked) => void handleToggle(provider.id, checked)}
          />
        ))}

        {providers.length === 0 && !loading && !error ? (
          <p className="settings-flat-note">{t("No providers discovered.")}</p>
        ) : null}

      </section>
    </SettingsDisclosure>
  );
}
