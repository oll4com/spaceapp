import { useState } from "react";
import { Settings } from "../ui-theme/app-icons.js";
import { DockButton } from "../dock-kit/DockKit.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiText } from "../ui-language/ui-language.js";
import { usePromptVariables } from "./prompt-variables-store.js";
import { PromptVariablesManagerModal } from "./PromptVariablesManagerModal.js";
import "./prompt-variables.css";

export function PromptVariablesSettingsCard() {
  const { variables, settings, updateSettings } = usePromptVariables();
  const t = useUiText();
  const [managerOpen, setManagerOpen] = useState(false);

  return (
    <section
      className="agent-settings-card settings-flat-card prompt-variables-settings-card"
      aria-label="Prompt variables settings"
    >
      <SpaceToggle
        className="settings-flat-row settings-flat-toggle-row"
        name="prompt-variables-master"
        checked={settings.enabled}
        onChange={(checked) => updateSettings({ enabled: checked })}
        label="Enable # prompt variables autocomplete"
        help="Shows variable suggestions when you type # in CLI terminals and composers."
      />

      <SpaceToggle
        className="settings-flat-row settings-flat-toggle-row"
        name="prompt-variables-auto-expand"
        checked={settings.autoExpandOnSubmit}
        disabled={!settings.enabled}
        onChange={(checked) => updateSettings({ autoExpandOnSubmit: checked })}
        label="Auto-expand #variables on submission"
        help="Replaces recognized #variable names with their definition when you send the prompt."
      />

      <div className="settings-flat-row settings-flat-toggle-row">
        <SettingsLabel label="Your variables" help="Add, edit or delete the #names and the text each one stands for.">{t("{count} saved", { count: variables.length })}</SettingsLabel>
        <DockButton icon={Settings} aria-label={t("Manage prompt variables")} onClick={() => setManagerOpen(true)}>{t("Manage")}</DockButton>
      </div>

      <PromptVariablesManagerModal
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
      />
    </section>
  );
}
