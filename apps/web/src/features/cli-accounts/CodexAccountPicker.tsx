import { useEffect, useState } from "react";
import { peekSharedQuotaMetrics, subscribeSharedQuota } from "../desktop-widgets/shared-quota-cache.js";
import { OpenAiIcon } from "../ui-theme/OpenAiIcon.js";
import { CODEX_AZURE_PROFILE_ID, CODEX_GATEWAY_PROFILE_ID } from "./cli-account-availability.js";
import { CliAccountPicker } from "./CliAccountPicker.js";

const gatewayProfiles = [{ profileId: CODEX_GATEWAY_PROFILE_ID, displayName: "Space Gateway" }];
const providers = [...gatewayProfiles, { profileId: CODEX_AZURE_PROFILE_ID, displayName: "Azure OpenAI" }];

export function CodexAccountPicker({ paneTitle, disabled = false, azureConfigured = false, providerId, onSelect }: {
  paneTitle: string; disabled?: boolean; azureConfigured?: boolean | null; providerId?: string; onSelect?: (id: string) => void;
}) {
  const [quota, setQuota] = useState(peekSharedQuotaMetrics);
  useEffect(() => subscribeSharedQuota(setQuota), []);
  const providerMenu = azureConfigured !== false || providerId === CODEX_AZURE_PROFILE_ID;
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
        const provider = providers.find((item) => item.profileId === id);
        if (onSelect && provider && window.confirm(`Start a new Codex conversation with ${provider.displayName}? Your previous conversation stays in Task History.`)) onSelect(id);
      }}
    />
  );
}
