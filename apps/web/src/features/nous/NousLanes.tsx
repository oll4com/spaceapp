import { useCallback, useEffect, useState } from "react";
import type { NousLaneView } from "@space/contracts";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockState } from "../dock-kit/DockKit.js";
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
  return (
    <div className="nous-decisions nous-lanes">
      {error ? <p role="alert">{t(error)}</p> : null}
      <p className="nous-muted">{t("Lanes are small Nous turns beside Nous, each with its own lines and tools. Turn them on or off in Settings › Nous › Lanes.")}</p>
      {lanes.map((lane) => (
        <section key={lane.id} aria-label={lane.title}>
          <h3>{lane.title}</h3>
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
