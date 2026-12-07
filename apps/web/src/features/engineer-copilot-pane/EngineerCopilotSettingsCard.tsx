import { ENGINEER_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import { CopilotSettingsCard } from "../copilot-kit/CopilotSettingsCard.js";

/** Settings → Engineer Copilot: the copilot kit's settings card bound to the Engineer Copilot lead pane (settings.engineerCopilot). */
export function EngineerCopilotSettingsCard() {
  return <CopilotSettingsCard kind={ENGINEER_COPILOT_KIND} />;
}
