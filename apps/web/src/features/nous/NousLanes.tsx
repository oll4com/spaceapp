import { useCallback, useEffect, useState } from "react";
import type { NousLaneView } from "@space/contracts";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockState } from "../dock-kit/DockKit.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { keepSame } from "./keep-same.js";

/** Nous Lanes (plan clipboard:CHtRG1NBudx_ 8): each lane, on or off, why it waits, its turn now, its last report and the lines it holds. */
const POLL_MS = 15_000;
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export function NousLanes({ active }: { active: boolean }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [lanes, setLanes] = useState<NousLaneView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try { setLanes(keepSame<NousLaneView[] | null>((await api.nousLanes()).lanes)); setError(null); } catch (failure) { setError(messageOf(failure, "The lanes could not be loaded.")); }
  }, []);
  useEffect(() => {
    if (!active) return;
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);

  if (error && !lanes) return <div className="nous-decisions nous-lanes"><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></div>;
  if (!lanes) return <div className="nous-decisions nous-lanes"><DockState kind="loading" title={t("Loading the lanes")} /></div>;
  const turn = async (id: NousLaneView["id"], enabled: boolean) => {
    setSaving(true);
    try {
      await api.updateNousSettings({ lanes: { [id]: { enabled } } });
      await load();
    } catch (failure) { setError(messageOf(failure, "The lane could not be switched.")); } finally { setSaving(false); }
  };
  return (
    <div className="nous-decisions nous-lanes">
      {error ? <p role="alert">{t(error)}</p> : null}
      <p className="nous-muted">{t("Lanes are small Nous turns beside Nous, each with its own lines and tools. Each stays off until you turn it on.")}</p>
      {lanes.map((lane) => (
        <section key={lane.id} aria-label={lane.title}>
          <SpaceToggle label={<h3>{lane.title}</h3>} ariaLabel={t("Turn {lane} on", { lane: lane.title })} checked={lane.enabled} disabled={saving} onChange={(enabled) => void turn(lane.id, enabled)} />
          <p>{lane.running ? t("Running since {when}", { when: formatUserTime(lane.running.startedAt) })
            : lane.held ? t("Waiting: {why}", { why: lane.held }) : lane.enabled ? t("Idle") : t("Off")}</p>
          <p>{lane.last ? `${t("Last report {when}", { when: formatUserTime(lane.last.at) })}${lane.last.done.length ? `: ${lane.last.done.join("; ")}` : ""}` : t("No report yet")}</p>
          {lane.holding.length ? <details><summary>{t("Holding {count} lines", { count: lane.holding.length })}</summary><ul>{lane.holding.map((line, index) => <li key={index}>{line}</li>)}</ul></details>
            : <p className="nous-muted">{t("Holds no lines")}</p>}
        </section>
      ))}
    </div>
  );
}
