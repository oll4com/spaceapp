import { useEffect, useState } from "react";
import { engineerCopilotOn } from "@space/contracts";
import { api } from "../../api.js";
import { DockNotice } from "../dock-kit/DockKit.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiText } from "../ui-language/ui-language.js";

/** Settings → Copilots → Engineer Copilot (operator 23/12): Off hands SpaceApp work to panes, as without a lead pane. */
export function EngineerCopilotSwitchCard() {
  const t = useUiText();
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.userSettings().then((saved) => { if (live) setOn(engineerCopilotOn(saved)); })
      .catch(() => { if (live) setError("Your settings could not load. Reopen Settings to try again."); });
    return () => { live = false; };
  }, []);

  async function toggle(next: boolean) {
    setOn(next);
    setError(null);
    try {
      await api.updateUserSettings({ engineerCopilotEnabled: next });
    } catch (cause) {
      setOn(!next);
      setError(cause instanceof Error ? cause.message : "The Engineer Copilot switch could not be saved. Try again.");
    }
  }

  return <section className="agent-settings-card settings-flat-card" aria-label={t("Use Engineer Copilot")}>
    <SpaceToggle className="settings-flat-row settings-flat-toggle-row" name="engineer-copilot-enabled" label="Use Engineer Copilot"
      help="On: Nous gives SpaceApp work to the Engineer Copilot. Off: Nous gives it to ordinary panes; running projects finish and waiting ones go back to Nous."
      checked={on ?? true} disabled={on === null} onChange={(next) => void toggle(next)} />
    {error ? <DockNotice onDismiss={() => setError(null)}>{t(error)}</DockNotice> : null}
  </section>;
}
