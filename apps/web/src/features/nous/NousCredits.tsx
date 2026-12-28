import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CREDIT_RUNWAY_GOAL_PERCENT, creditRunway, type CreditRunwayLine, type CreditRunwayVerdict, type NousProgram } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatAppDate } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockState } from "../dock-kit/DockKit.js";
import { CreditCard } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { startVisiblePoll } from "../../use-pane-polling.js";
import "./nous-lanes.css";
import "./nous-credits.css";

/**
 * Credits (operator 20/12): every approved program's credit line we use, as a lane: used, today, when it runs out at today's pace and when
 * it expires, with what to do (pause until, or spend up to a daily target). The meters write the usage daily; this reads the programs registry.
 */
const POLL_MS = 5 * 60_000;
const VERDICTS: Record<CreditRunwayVerdict, { label: string; tone: string }> = {
  RUNS_OUT_EARLY: { label: "Runs out early", tone: "danger" }, UNDERUSED: { label: "Underused", tone: "warning" },
  ON_TRACK: { label: "On track", tone: "success" }, NO_END: { label: "No end date", tone: "muted" }, NOT_MEASURED: { label: "Not measured", tone: "muted" }
};
const amount = (value: number | null, currency: string | null) => value === null ? "—" : /^[A-Z]{3}$/.test(currency ?? "")
  ? new Intl.NumberFormat("en-US", { style: "currency", currency: currency!, maximumFractionDigits: value >= 100 ? 0 : 2 }).format(value)
  : `${Math.round(value).toLocaleString("en-US")}${currency ? ` ${currency}` : ""}`;
const day = (value: string | null) => (value ? formatAppDate(value) : "—");
const share = (from: number, at: number, to: number) => `${Math.min(100, Math.max(0, ((at - from) / (to - from)) * 100))}%`;

function Lane({ line, t }: { line: CreditRunwayLine; t: (text: string, vars?: Record<string, string | number>) => string }) {
  const verdict = VERDICTS[line.verdict];
  const from = line.startAt ? Date.parse(line.startAt) : null, to = line.endAt ? Date.parse(line.endAt) : null;
  const money = (value: number | null) => amount(value, line.currency);
  const advice = line.verdict === "RUNS_OUT_EARLY" ? t("Pause until {date}, or keep under {target} a day", { date: day(line.pauseUntil), target: money(line.targetPerDay) })
    : line.verdict === "UNDERUSED" ? t("Spend up to {target} a day to use it by {date}", { target: money(line.targetPerDay), date: day(line.endAt) })
    : line.verdict === "NOT_MEASURED" ? t("No usage reading yet") : null;
  return (
    <section className={`nous-lane-card nous-credit-card is-${verdict.tone}`} aria-label={`${line.parent} ${line.program}`}>
      <header><i className="nous-lane-dot" aria-hidden="true" /><h3 title={line.what}>{line.parent}</h3>
        <span className={`nous-credit-verdict is-${verdict.tone}`}>{t(verdict.label)}</span></header>
      <p className="nous-muted nous-credit-what" title={line.what}>{line.what}{line.project ? ` · ${line.project}` : ""}</p>
      {from !== null && to !== null && to > from ? (
        <div className="nous-credit-lane" role="img" aria-label={t("{used}% used; expires {date}", { used: Math.round(line.usedPercent ?? 0), date: day(line.endAt) })}>
          <i className="nous-credit-used" style={{ width: `${line.usedPercent ?? 0}%` }} />
          <b className="nous-credit-today" style={{ left: share(from, Date.now(), to) }} title={t("Today")} />
          {line.runOutAt && Date.parse(line.runOutAt) < to ? <b className="nous-credit-runout" style={{ left: share(from, Date.parse(line.runOutAt), to) }} title={t("Runs out {date}", { date: day(line.runOutAt) })} /> : null}
        </div>
      ) : null}
      <div className="nous-lanes-axis" aria-hidden="true"><span>{day(line.startAt)}</span><span>{day(line.endAt)}</span></div>
      <dl className="nous-lane-numbers">
        <div><dt>{t("Used so far")}</dt><dd>{line.usedPercent === null ? "—" : `${line.usedPercent.toFixed(1)}%`}</dd></div>
        <div><dt>{t("Left to spend")}</dt><dd>{money(line.used === null ? null : line.total - line.used)}</dd></div>
        <div><dt>{t("Of")}</dt><dd>{money(line.total)}</dd></div>
        <div><dt>{t("Per day")}</dt><dd>{money(line.perDay)}</dd></div>
        <div><dt>{t("Target a day")}</dt><dd>{money(line.targetPerDay)}</dd></div>
        <div><dt>{t("Runs out")}</dt><dd>{line.runOutAt || line.perDay === null || !line.endAt ? day(line.runOutAt) : t("After expiry")}</dd></div>
      </dl>
      {advice ? <p className={`nous-lane-last is-${verdict.tone}`}>{advice}</p> : null}
      {line.stale ? <p className="nous-muted">{line.usageAt ? t("Reading from {date}", { date: day(line.usageAt) }) : t("Never measured")}</p> : null}
    </section>
  );
}

export function NousCredits({ active }: { active: boolean }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [programs, setPrograms] = useKeptState<NousProgram[]>("programs.startup");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setPrograms((await api.nousPrograms("startup")).programs); setError(null); } catch (failure) { setError(failure instanceof Error && failure.message ? failure.message : "The programs could not be loaded."); }
  }, [setPrograms]);
  useEffect(() => {
    if (!active) return;
    void load();
    return startVisiblePoll(() => void load(), POLL_MS);
  }, [active, load]);

  if (error && !programs) return <div className="nous-decisions nous-lanes"><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></div>;
  if (!programs) return <div className="nous-decisions nous-lanes"><DockState kind="loading" icon={CreditCard} title={t("Loading the credits")} /></div>;
  const lines = creditRunway(programs);
  const count = (verdict: CreditRunwayVerdict) => lines.filter((line) => line.verdict === verdict).length;
  const usd = (pick: (line: CreditRunwayLine) => number | null) => lines.reduce((sum, line) => sum + (line.currency === "USD" ? pick(line) ?? 0 : 0), 0);
  const kpi = (label: string, value: ReactNode, tone?: string) => <div className={`nous-lanes-kpi${tone ? ` is-${tone}` : ""}`}><span>{t(label)}</span><strong>{value}</strong></div>;
  return (
    <div className="nous-decisions nous-lanes">
      {error ? <p role="alert">{t(error)}</p> : null}
      <header className="nous-lanes-head">
        <p className="nous-muted">{t("Each approved credit we use: its pace so far against its expiry. The goal is to use at least {goal}% of each before it expires, without running out early.", { goal: CREDIT_RUNWAY_GOAL_PERCENT })}</p>
      </header>
      <section className="nous-lanes-kpis" aria-label={t("Credits summary")}>
        {kpi("Credits", lines.length)}
        {kpi("Runs out early", count("RUNS_OUT_EARLY"), count("RUNS_OUT_EARLY") ? "danger" : undefined)}
        {kpi("Underused", count("UNDERUSED"))}
        {kpi("On track", count("ON_TRACK"))}
        {kpi("Not measured", count("NOT_MEASURED"))}
        {kpi("USD left", amount(usd((line) => line.used === null ? null : line.total - line.used), "USD"))}
        {kpi("USD per day", amount(usd((line) => line.perDay), "USD"))}
      </section>
      {lines.length ? <div className="nous-lanes-cards">{lines.map((line) => <Lane key={`${line.programId}:${line.what}`} line={line} t={t} />)}</div>
        : <DockState kind="empty" icon={CreditCard} title={t("No approved credits in use")} />}
    </div>
  );
}
