import { useEffect, useState } from "react";
import { BROWSER_IDLE_MINUTES, browserIdleMinutes, type BrowserIdleMinutes } from "@space/contracts";
import { api } from "../../api.js";
import { SettingsLabel } from "./SettingsLabel.js";
import { useUiText } from "../ui-language/ui-language.js";

/** Settings → Rooms, panes and browsers (operator 13/12): a pane browser unused this long is closed by the reaper (browser-idle.ts). */
export function BrowserIdleSettingsCard() {
  const t = useUiText();
  const [minutes, setMinutes] = useState<BrowserIdleMinutes | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.userSettings().then((saved) => { if (live) setMinutes(browserIdleMinutes(saved)); })
      .catch(() => { if (live) setError("Your settings could not load. Reopen Settings to try again."); });
    return () => { live = false; };
  }, []);

  async function choose(next: BrowserIdleMinutes) {
    const previous = minutes;
    setMinutes(next);
    setError(null);
    try {
      await api.updateUserSettings({ browserIdle: { minutes: next } });
    } catch (cause) {
      setMinutes(previous);
      setError(cause instanceof Error ? cause.message : "The browser idle time could not be saved. Try again.");
    }
  }

  return <section className="agent-settings-card settings-flat-card" aria-label="Unused browsers settings">
    <label className="settings-flat-row">
      <SettingsLabel label="Close unused browsers and CLI panes after" help="A browser no agent used and you did not take the Mouse in for this long closes; its tabs come back when it opens again. A CLI pane you typed into may be closed by Nous this long after its turn ended. Only viewing a pane is no use.">
        {error ? <span role="alert">{t(error)}</span> : null}
      </SettingsLabel>
      <select aria-label="Close unused browsers and CLI panes after" value={minutes ?? ""} disabled={minutes === null} onChange={(event) => void choose(Number(event.target.value) as BrowserIdleMinutes)}>
        {minutes === null ? <option value="">{t("Loading…")}</option> : null}
        {BROWSER_IDLE_MINUTES.map((option) => <option key={option} value={option}>{t("{count} minutes", { count: option })}</option>)}
      </select>
    </label>
  </section>;
}
