import { useEffect, useState } from "react";
import type { EngineerCopilotPaneMetadata } from "@space/contracts";
import { api } from "../../api.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

/** Setup: how many projects run at once (no upper cap), Paused, and whether small items skip the lead's triage. */
export function SetupTab({ paneId, metadata, onChange }: { paneId: string; metadata: EngineerCopilotPaneMetadata; onChange(metadata: EngineerCopilotPaneMetadata): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const settings = metadata.settings;
  const [limit, setLimit] = useState(String(settings.parallelLimit));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { setLimit(String(settings.parallelLimit)); }, [settings.parallelLimit]);
  const parsed = Number(limit);
  const limitOk = Number.isInteger(parsed) && parsed >= 1;

  async function save(label: string, update: Partial<EngineerCopilotPaneMetadata["settings"]>) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      onChange((await api.updateEngineerCopilotSettings(paneId, { ...settings, ...update })).metadata);
      setMessage(t("{label} saved.", { label }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("{label} could not be saved.", { label }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="jc-setup" role="tabpanel" id="jc-panel-setup" aria-labelledby="jc-tab-setup">
      <form className="jc-form" onSubmit={(event) => { event.preventDefault(); if (limitOk && parsed !== settings.parallelLimit) void save(t("Parallel projects"), { parallelLimit: parsed }); }}>
        <label className="jc-field"><span>{t("Parallel projects")}</span>
          <input type="number" min={1} step={1} inputMode="numeric" value={limit} aria-invalid={!limitOk} onChange={(event) => setLimit(event.target.value)} />
          <small className="jc-muted">{t("How many worker panes run projects at once. Each Engineer room holds 15 workers; more open in the next Engineer room.")}</small>
        </label>
        <button type="submit" className="jc-button primary" disabled={busy || !limitOk || parsed === settings.parallelLimit}>{t("Save")}</button>
        <SpaceToggle label={t("Paused")} detail={t("No new worker opens and the lead is not asked to triage while paused; running projects go on.")} checked={settings.paused} disabled={busy} onChange={(checked) => void save(t("Paused"), { paused: checked })} />
        <SpaceToggle label={t("Small items skip triage")} detail={t("A small item whose source already names its file areas goes straight to a worker.")} checked={settings.autoTriageSmall} disabled={busy}
          onChange={(checked) => void save(t("Triage"), { autoTriageSmall: checked })} />
      </form>
      {message ? <p className="jc-message" role="status">{message}</p> : null}
    </div>
  );
}
