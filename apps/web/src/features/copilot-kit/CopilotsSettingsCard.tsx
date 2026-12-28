import { useState } from "react";
import { JobCopilotSettingsCard } from "../job-apply-pane/JobCopilotSettingsCard.js";
import { EngineerCopilotSwitchCard } from "../engineer-copilot-pane/EngineerCopilotSwitchCard.js";
import { serverModuleOn } from "../pane-visibility/server-modules.js";
import { SettingsLabel } from "../settings/SettingsLabel.js";
import { useUiText } from "../ui-language/ui-language.js";
import { COPILOT_KINDS } from "./copilot-kind.js";
import { CopilotSettingsCard } from "./CopilotSettingsCard.js";

/** Settings → Copilots: pick a copilot, then set the agent its new panes open with. */
export function CopilotsSettingsCard() {
  const t = useUiText();
  const [kindId, setKindId] = useState<string | null>(null);
  // A kind's controlPrefix is its server module's id; without the module its routes answer Not Found (Mac rc6f).
  const kinds = COPILOT_KINDS.filter((kind) => serverModuleOn(kind.controlPrefix));
  const kind = kinds.find((entry) => entry.id === kindId) ?? kinds[0];
  if (!kind) return null;
  return (
    <>
      <section className="agent-settings-card settings-flat-card">
        <label className="settings-flat-row">
          <SettingsLabel label="Choose a copilot" help="The copilot you are setting up. The choices below are for this one only." />
          <select aria-label={t("Choose a copilot")} name="settings-copilot" value={kind.id} onChange={(event) => setKindId(event.target.value)}>
            {kinds.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </label>
      </section>
      {kind.id === "engineer" ? <EngineerCopilotSwitchCard /> : null}
      {kind.id === "job" ? <JobCopilotSettingsCard /> : <CopilotSettingsCard key={kind.id} kind={kind} />}
    </>
  );
}
