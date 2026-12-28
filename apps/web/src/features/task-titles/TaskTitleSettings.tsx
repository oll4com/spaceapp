import { useEffect, useState } from "react";
import {
  taskTitleSettingsSchema,
  type TaskTitleSettings as Settings,
  type TaskTitleCandidateStatus,
} from "@space/contracts";
import { api } from "../../api.js";
import { SettingsFold, SettingsLabel } from "../settings/SettingsLabel.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiText } from "../ui-language/ui-language.js";

const TOGGLE_ROW = "settings-flat-row settings-flat-toggle-row";
const NUMBERS = [
  { key: "perTaskHourAttempts", min: 1, max: 5000, label: "Attempts per task per hour", help: "How many times Space may ask a model for one task's title within an hour." },
  { key: "perTaskDayAttempts", min: 1, max: 5000, label: "Attempts per task per day", help: "How many times Space may ask a model for one task's title within a day." },
  { key: "subscriptionReservePercent", min: 0, max: 95, label: "Subscription quota reserve (%)", help: "Titles leave at least this much of each subscription's quota for your own work." }
] as const;

const BILLING_LABELS: Record<TaskTitleCandidateStatus["billing"], string> = { free: "Free of charge", subscription: "Subscription", unknown: "Unknown billing" };
const AVAILABILITY_LABELS: Record<TaskTitleCandidateStatus["availability"], string> = { available: "Available", unknown: "Not checked yet", cooldown: "Paused for a while", unavailable: "Unavailable" };

export function TaskTitleSettings() {
  const t = useUiText();
  const [settings, setSettings] = useState<Settings | null>(null),
    [candidates, setCandidates] = useState<TaskTitleCandidateStatus[]>([]),
    [localModelAvailable, setLocalModelAvailable] = useState(false),
    [error, setError] = useState<string | null>(null),
    [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([api.taskTitleSettings(), api.taskTitleAvailability()])
      .then(([s, status]) => {
        if (active) {
          setSettings(s);
          setCandidates(status.candidates);
          setLocalModelAvailable(status.localModelAvailable === true);
        }
      })
      .catch(() => {
        if (active) setError("Task title settings are unavailable.");
      });
    return () => {
      active = false;
    };
  }, []);
  async function save(patch: Partial<Settings>) {
    if (!settings) return;
    setPending(true);
    setError(null);
    try {
      setSettings(
        await api.updateTaskTitleSettings(
          taskTitleSettingsSchema.parse({ ...settings, ...patch }),
        ),
      );
    } catch {
      setError("Could not save task title settings.");
    } finally {
      setPending(false);
    }
  }
  const saveIds = (key: "allowedProviderIds" | "subscriptionProviderIds", text: string) =>
    void save({ [key]: text.split(",").map((id) => id.trim()).filter(Boolean) });
  return (
    <section className="agent-settings-card settings-flat-card task-title-settings" aria-label="Task titles">
      {error ? <p role="alert">{t(error)}</p> : null}
      {settings ? (
        <>
          <SpaceToggle className={TOGGLE_ROW} label="Automatic summaries" ariaLabel="Automatic summaries"
            help="Space names each task and writes a short summary of it. Free models go first; the subscription quota you already have is the fallback, never a new charge."
            checked={settings.enabled} disabled={pending} onChange={(enabled) => void save({ enabled })} />
          {/* Without a model here the toggle would do nothing; one already on stays visible so it can be turned off. */}
          {localModelAvailable || settings.localModel ? (
            <SpaceToggle className={TOGGLE_ROW} label="SpaceApp Model (local CPU)" ariaLabel="SpaceApp Model (local CPU)" help="Names tasks first with the model that runs on this machine's CPU."
              checked={settings.localModel} disabled={pending} onChange={(localModel) => void save({ localModel })} />
          ) : (
            <div className={TOGGLE_ROW}>
              <SettingsLabel label="SpaceApp Model (local CPU)" help="Names tasks first with the model that runs on this machine's CPU.">
                {t("Not installed. Add it with:")} <code>run-spaceapp install --with-local-model</code>
              </SettingsLabel>
            </div>
          )}
          <label className="settings-flat-row">
            <SettingsLabel label="Preferred model" help="The model tried first for titles and summaries. Automatic picks a free one and falls back by itself." />
            <select aria-label="Task title preferred model" disabled={pending} value={settings.preferredCandidateIds[0] ?? ""}
              onChange={(event) => void save({ preferredCandidateIds: event.target.value ? [event.target.value] : [] })}>
              <option value="">{t("Automatic with fallback")}</option>
              {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.displayName} · {candidate.providerId}</option>)}
            </select>
          </label>
          <SettingsFold label="Limits and providers" help="How often Space tries again for one task, and which providers it may use.">
            {NUMBERS.map(({ key, label, help, min, max }) => (
              <label key={key} className="settings-flat-row">
                <SettingsLabel label={label} help={help} />
                <input type="number" aria-label={label} min={min} max={max} defaultValue={settings[key]} disabled={pending}
                  onBlur={(event) => {
                    const value = Number(event.target.value);
                    if (value === settings[key]) return;
                    if (taskTitleSettingsSchema.safeParse({ ...settings, [key]: value }).success) void save({ [key]: value });
                    else event.target.value = String(settings[key]);
                  }} />
              </label>
            ))}
            <label className="settings-flat-row">
              <SettingsLabel label="Allowed providers" help="Provider names separated by commas. Leave it empty to use every connected provider." />
              <input aria-label="Allowed title providers" placeholder={t("All connected providers")} defaultValue={settings.allowedProviderIds.join(", ")} disabled={pending}
                onBlur={(event) => saveIds("allowedProviderIds", event.target.value)} />
            </label>
            <label className="settings-flat-row">
              <SettingsLabel label="Allowed subscription providers" help="Subscriptions whose spare quota may be used, separated by commas. Leave it empty to use every connected one." />
              <input aria-label="Subscription title providers" placeholder={t("All connected providers")} defaultValue={settings.subscriptionProviderIds.join(", ")} disabled={pending}
                onBlur={(event) => saveIds("subscriptionProviderIds", event.target.value)} />
            </label>
          </SettingsFold>
          <SettingsFold label="Model availability" help="The models Space can use for titles now. A provider that reports no quota stays Unknown until a request succeeds.">
            {candidates.length ? <ul className="task-title-models">
              {candidates.map((candidate) => <li key={candidate.id}><strong>{candidate.displayName}</strong><small>{candidate.providerId} · {t(BILLING_LABELS[candidate.billing])} · {t(AVAILABILITY_LABELS[candidate.availability])}</small></li>)}
            </ul> : <p className="settings-flat-note">{t("No models are available.")}</p>}
          </SettingsFold>
        </>
      ) : null}
    </section>
  );
}
