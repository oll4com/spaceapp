import { useCallback, useEffect, useState } from "react";
import { nousModelLabel, type NousTurnFacts } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api, type NousTurnTrace as Trace } from "../../api.js";
import { formatAppDate, formatAppTime, formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockNotice, DockState, useDockConfirm } from "../dock-kit/DockKit.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, Send } from "../ui-theme/app-icons.js";

/**
 * Turn trace (plan clipboard:coWUp-NOwDb6 step 4, ADMIN only): one Nous turn's steps from the step log as a timeline and a list,
 * opened from a conversation row or this tab's list of a day's turns. Run again sends the turn's text anew; no tool is replayed.
 */
type Step = Trace["steps"][number];
type T = (text: string, vars?: Record<string, string | number>) => string;
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const localDay = (at: string | number) => formatAppDate(at, { format: "YYYY-MM-DD" });
const duration = (ms: number | null | undefined) => typeof ms !== "number" ? "–" : ms < 1_000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1_000).toFixed(1)} s` : `${Math.floor(ms / 60_000)}m ${Math.round(ms % 60_000 / 1_000)}s`;
const cost = (usd: number | null | undefined) => typeof usd === "number" ? `$${usd.toFixed(4)}` : "–";
const clock = (at: string | number) => formatAppTime(at, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const modelName = (model: unknown) => typeof model === "string" && model ? nousModelLabel(model) : "–";
// A tool step is written when it ends, so it began `ms` before its time.
const startOf = (step: Step) => Date.parse(step.at) - (typeof step.ms === "number" && step.step !== "turn.end" ? step.ms : 0);
const lasted = (turn: NousTurnFacts) => Date.parse(turn.endedAt) - Date.parse(turn.startedAt);
const isCall = (step: Step) => step.step === "llm.call";
const nameOf = (step: Step) => isCall(step) ? modelName(step.model) : [step.name, step.route, step.helper].filter((part) => typeof part === "string" && part).join(" · ") || step.step;
const kindOf = (step: Step) => step.step.split(".")[0]!;
const statusTone = (status: unknown) => status === "DONE" ? "is-success" : status === "FAILED" || status === "REFUSED" || status === "TIMEOUT" ? "is-danger" : status ? "is-warning" : "";
const isBad = (step: Step) => statusTone(step.status) === "is-danger";
const detailOf = ({ at: _at, step: _step, turnId: _turnId, ...rest }: Step) => JSON.stringify(rest, null, 2);

export default function NousTurnTrace({ turnId, onOpen, active }: { turnId: string | null; onOpen(turnId: string | null): void; active: boolean }) {
  const language = useUiLanguage();
  const t: T = useCallback((text, vars) => uiText(language, text, vars), [language]);
  return turnId ? <TurnTrace key={turnId} turnId={turnId} onBack={() => onOpen(null)} t={t} /> : <TurnList onOpen={onOpen} active={active} t={t} />;
}

function TurnList({ onOpen, active, t }: { onOpen(turnId: string): void; active: boolean; t: T }) {
  const today = localDay(Date.now());
  const [day, setDay] = useState(today);
  const [turns, setTurns] = useKeptState<NousTurnFacts[]>(`turns.${day}`);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    // The server lists UTC days; the user's day overlaps two of the three around it.
    Promise.all([1, 0, -1].map((by) => api.nousTurns(shiftDay(day, by)))).then((pages) => {
      if (!live) return;
      setTurns(pages.flatMap((page) => page.turns).filter((turn) => localDay(turn.startedAt) === day));
      setError(null);
    }, (failure: unknown) => { if (live) setError(messageOf(failure, t("The turns could not be loaded."))); });
    return () => { live = false; };
  }, [day, active, t, setTurns]);
  const longest = Math.max(1, ...(turns ?? []).map(lasted));
  return (
    <section className="nous-overview nous-turn-trace" aria-label="Turn trace">
      <div className="nous-turn-trace-head">
        <DockButton icon={ChevronLeft} onClick={() => setDay(shiftDay(day, -1))}>{t("Earlier day")}</DockButton>
        <input type="date" className="dock-kit-field nous-turn-trace-day" aria-label={t("Day")} value={day} max={today} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} />
        <DockButton onClick={() => setDay(shiftDay(day, 1))} disabled={day >= today}>{t("Later day")}<ChevronRight aria-hidden="true" /></DockButton>
      </div>
      {error ? <DockNotice>{error}</DockNotice> : turns === null ? <DockState kind="loading" title={t("Loading the turns…")} />
        : turns.length === 0 ? <DockState kind="empty" title={t("No turn on this day.")} detail={t("A turn still running shows from its conversation rows.")} /> : (
          <>
          <dl className="nous-turn-trace-stats">
            <div><dt>{t("Turns")}</dt><dd>{turns.length}</dd></div>
            <div><dt>{t("Cost")}</dt><dd>{`$${turns.reduce((sum, turn) => sum + (turn.costUsd ?? 0), 0).toFixed(2)}`}</dd></div>
            <div><dt>{t("Average duration")}</dt><dd>{duration(Math.round(turns.reduce((sum, turn) => sum + lasted(turn), 0) / turns.length))}</dd></div>
            <div><dt>{t("Failed")}</dt><dd>{turns.filter((turn) => statusTone(turn.status) === "is-danger").length}</dd></div>
          </dl>
          <div className="nous-turn-trace-table">
            <div className="nous-turn-trace-row is-head" aria-hidden="true">
              <span>{t("Time")}</span><span>{t("Kind")}</span><span>{t("Status")}</span><span>{t("Model")}</span><span /><span>{t("Cost")}</span><span>{t("Duration")}</span>
            </div>
            {turns.map((turn) => {
              const time = formatUserTime(turn.startedAt);
              return <button key={turn.turnId} type="button" className="nous-turn-trace-row" onClick={() => onOpen(turn.turnId)}
                aria-label={t("Open the trace of the turn at {time}", { time })}>
                <time dateTime={turn.startedAt}>{time}</time>
                <span><span className={`dock-kit-badge${turn.reason === "OPERATOR" ? " is-accent" : ""}`}>{turn.reason}</span></span>
                <span><span className={`dock-kit-badge ${statusTone(turn.status)}`}>{turn.status}</span></span>
                <span className="nous-turn-trace-model" title={modelName(turn.model)}>{modelName(turn.model)}</span>
                <span className="nous-turn-trace-track" aria-hidden="true"><span className={`nous-turn-trace-bar ${statusTone(turn.status) === "is-danger" ? "is-failed" : "is-turn"}`} style={{ width: `${lasted(turn) / longest * 100}%` }} /></span>
                <span className="nous-turn-trace-num">{cost(turn.costUsd)}</span>
                <span className="nous-turn-trace-num">{duration(lasted(turn))}</span>
              </button>;
            })}
          </div>
          </>
        )}
    </section>
  );
}

function TurnTrace({ turnId, onBack, t }: { turnId: string; onBack(): void; t: T }) {
  const [trace, setTrace] = useKeptState<Trace>(`trace.${turnId}`);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const { confirm, confirmDialog } = useDockConfirm();
  useEffect(() => {
    let live = true;
    api.nousTurnTrace(turnId).then((loaded) => { if (live) setTrace(loaded); }, (failure: unknown) => { if (live) setError(messageOf(failure, t("The trace could not be loaded."))); });
    return () => { live = false; };
  }, [turnId, t, setTrace]);

  const runAgain = async () => {
    if (!trace?.text) return;
    if (trace.external.length && !await confirm({ title: t("Run this turn again?"), tone: "primary", confirmLabel: t("Run again"),
      message: t("It acted outside Space ({tools}). Nous gets the text anew and may do that again.", { tools: trace.external.join(", ") }) })) return;
    try {
      await api.sendNousMessage(`${trace.text}\n\n(re-run of ${turnId})`);
      setSent(t("Sent to Nous as a new message."));
    } catch (failure) { setError(messageOf(failure, t("The message could not be sent."))); }
  };

  const steps = trace?.steps ?? [];
  const end = steps.find((step) => step.step === "turn.end");
  const from = steps.length ? Math.min(...steps.map(startOf)) : 0;
  const span = Math.max(1, ...steps.map((step) => Date.parse(step.at) - from));
  const left = Array.isArray(end?.left) ? end.left.length : 0;
  const outcomes = trace?.turn?.outcomes.length ?? 0;
  const rawTokens = trace?.turn?.tokens ?? (end?.tokens && typeof end.tokens === "object" ? end.tokens as Record<string, unknown> : null);
  const tokens = Object.entries(rawTokens ?? {}).filter(([, value]) => typeof value === "number").map(([key, value]) => `${key} ${(value as number).toLocaleString()}`).join(" · ");
  const kinds = [...new Set(steps.map(kindOf))];
  // LLM calls (Space Gateway rows joined by turn id) share one lane; every other step keeps its own.
  const calls = steps.filter(isCall);
  const lanes: Array<{ name: string; bars: Step[] }> = [...steps.filter((step) => !isCall(step)).map((step) => ({ name: nameOf(step), bars: [step] })),
    ...(calls.length ? [{ name: t("LLM calls"), bars: calls }] : [])];
  const stats: Array<[string, string]> = trace ? [
    [t("Model"), modelName(trace.turn?.model ?? end?.model)],
    ...(trace.turn?.effort ? [[t("Effort"), trace.turn.effort] as [string, string]] : []),
    [t("Duration"), duration(trace.totals.ms)],
    [t("Cost"), cost(trace.totals.costUsd)],
    ...(calls.length ? [[t("LLM calls"), `${calls.length} · ${cost(calls.reduce((sum, step) => sum + (typeof step.costUsd === "number" ? step.costUsd : 0), 0))}`] as [string, string]] : []),
    [t("Tools"), trace.totals.failed ? t("{count}, {failed} failed", { count: trace.totals.tools, failed: trace.totals.failed }) : String(trace.totals.tools)],
    [t("Outcomes"), String(outcomes)],
    [t("Left"), String(left)],
    ...(tokens ? [[t("Tokens"), tokens] as [string, string]] : [])
  ] : [];
  return (
    <section className="nous-overview nous-turn-trace" aria-label="Turn trace">
      <div className="nous-turn-trace-head">
        <DockButton icon={ArrowLeft} onClick={onBack}>{t("All turns")}</DockButton>
        <button type="button" className="nous-turn-trace-id" title={t("Copy {id}", { id: turnId })} aria-label={t("Copy the turn id")}
          onClick={() => void navigator.clipboard?.writeText(turnId).then(() => setSent(t("Turn id copied.")), () => undefined)}>
          <code>…{turnId.slice(-8)}</code><Copy aria-hidden="true" />
        </button>
        <DockButton icon={Send} className="nous-turn-trace-rerun" onClick={() => void runAgain()} disabled={!trace?.text}
          title={trace?.text ? t("Send the turn's text to Nous again; no tool is replayed") : t("This turn answered no message of yours")}>{t("Run again")}</DockButton>
      </div>
      {confirmDialog}
      {sent ? <DockNotice tone="success" onDismiss={() => setSent(null)}>{sent}</DockNotice> : null}
      {error ? <DockNotice>{error}</DockNotice> : !trace ? <DockState kind="loading" title={t("Loading the trace…")} /> : (
        <>
          <dl className="nous-turn-trace-stats">
            {stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          {steps.length === 0 ? <DockState kind="empty" title={t("No step of this turn is in the log.")} detail={t("The log keeps 30 days and the History period may hide older steps.")} /> : (
            <>
              <figure className="nous-turn-trace-timeline">
                <div className="nous-turn-trace-axis" aria-hidden="true">
                  {[0, 0.25, 0.5, 0.75, 1].map((at) => <span key={at} style={{ left: `${at * 100}%` }}>{clock(from + at * span)}</span>)}
                </div>
                <div className="nous-turn-trace-gantt" role="img" aria-label={t("Timeline of {count} steps over {span}", { count: steps.length, span: duration(span) })}>
                  {lanes.map((lane, index) => (
                    <div key={index} className="nous-turn-trace-lane" title={lane.bars.length === 1 ? `${lane.name} · ${duration(lane.bars[0]!.ms)}${lane.bars[0]!.status ? ` · ${String(lane.bars[0]!.status)}` : ""}` : `${lane.name} · ${lane.bars.length}`}>
                      <span className="nous-turn-trace-lane-name">{lane.name}</span>
                      <span className="nous-turn-trace-track">
                        {lane.bars.map((step, bar) => (
                          <span key={bar} className={`nous-turn-trace-bar is-${kindOf(step)}${isBad(step) ? " is-failed" : ""}`} title={`${nameOf(step)} · ${duration(step.ms)}${typeof step.costUsd === "number" ? ` · ${cost(step.costUsd)}` : ""}`}
                            style={{ left: `${(startOf(step) - from) / span * 100}%`, width: `${Math.max(0.6, (Date.parse(step.at) - startOf(step)) / span * 100)}%` }} />
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
                <figcaption className="nous-turn-trace-legend">
                  {kinds.map((kind) => <span key={kind}><i className={`nous-turn-trace-bar is-${kind}`} />{kind}</span>)}
                  {steps.some(isBad) ? <span><i className="nous-turn-trace-bar is-failed" />{t("failed or refused")}</span> : null}
                </figcaption>
              </figure>
              {calls.length ? null : <p className="nous-muted">{t("No per-call gateway rows for this turn")}</p>}
              <ol className="nous-turn-trace-steps">
                {steps.map((step, index) => (
                  <li key={index}>
                    <details>
                      <summary>
                        <ChevronRight className="nous-turn-trace-chevron" aria-hidden="true" />
                        <time dateTime={step.at}>{clock(step.at)}</time>
                        <span><span className={`dock-kit-badge nous-turn-trace-kind is-${kindOf(step)}`}>{step.step}</span></span>
                        <span className="nous-turn-trace-name">{nameOf(step)}</span>
                        <span>{step.status ? <span className={`dock-kit-badge ${statusTone(step.status)}`}>{String(step.status)}</span> : null}</span>
                        <span className="nous-turn-trace-num">{typeof step.ms === "number" ? duration(step.ms) : ""}</span>
                      </summary>
                      <pre>{detailOf(step)}</pre>
                    </details>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </section>
  );
}
