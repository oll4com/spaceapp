import { useEffect, useMemo, useState } from "react";
import { peekSharedQuotaMetrics, subscribeSharedQuota } from "../desktop-widgets/shared-quota-cache.js";
import { OpenAiIcon } from "../ui-theme/OpenAiIcon.js";
import { CODEX_AZURE_PROFILE_ID, CODEX_GATEWAY_PROFILE_ID, codexModelProvider, codexPinnedMembers } from "./cli-account-availability.js";
import { CliAccountPicker } from "./CliAccountPicker.js";

const gatewayProfiles = [{ profileId: CODEX_GATEWAY_PROFILE_ID, displayName: "Space Gateway" }];
const azurePool = { profileId: CODEX_AZURE_PROFILE_ID, displayName: "Azure OpenAI" };

export function CodexAccountPicker({ paneTitle, disabled = false, azureConfigured = false, providerId, onSelect }: {
  paneTitle: string; disabled?: boolean; azureConfigured?: boolean | null; providerId?: string; onSelect?: (id: string) => void;
}) {
  const [quota, setQuota] = useState(peekSharedQuotaMetrics);
  useEffect(() => subscribeSharedQuota(setQuota), []);
  const providerMenu = azureConfigured !== false || (providerId !== undefined && providerId !== CODEX_GATEWAY_PROFILE_ID);
  // Operator 17/12: the Claude menu's layout, one row per ChatGPT account and Azure resource; the whole Azure pool only while a pane runs on it.
  const providers = useMemo(() => {
    const pinned = codexPinnedMembers(quota, 0).map((member) => ({ profileId: member.profileId, displayName: member.name }));
    const chatgpt = pinned.filter((row) => codexModelProvider(row.profileId) === CODEX_GATEWAY_PROFILE_ID);
    const azure = pinned.filter((row) => codexModelProvider(row.profileId) === CODEX_AZURE_PROFILE_ID);
    return [...chatgpt, ...gatewayProfiles, ...azure, ...(azure.length && providerId !== CODEX_AZURE_PROFILE_ID ? [] : [azurePool])];
  }, [providerId, quota]);
  if (!providerMenu && quota?.codex && !quota.codex.isStale && quota.codex.data.length === 0) return null;
  return (
    <CliAccountPicker
      runtimeId="cli:codex"
      providerLabel={providerMenu ? "Codex" : "ChatGPT"}
      pickerKind={providerMenu ? "provider" : "account"}
      icon={<OpenAiIcon size={16} />}
      paneTitle={paneTitle}
      profiles={providerMenu ? providers : gatewayProfiles}
      selectedProfileId={providerId ?? (providerMenu ? "" : CODEX_GATEWAY_PROFILE_ID)}
      disabled={disabled || (providerMenu && !providerId)}
      onSelect={(id) => {
        if (id !== providerId && providers.some((item) => item.profileId === id)) onSelect?.(id);
      }}
    />
  );
}
