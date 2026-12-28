import { useCallback, useEffect, useState } from "react";
import type { NousLaneLogEvent, NousLaneView } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockChips, DockState } from "../dock-kit/DockKit.js";
import { ScrollText } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";

/** The lanes' full log (operator 19/12): every line in, wait, turn, model, call with its arguments and result, report and end, newest first, paged. */
const text = (value: unknown) => typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value, null, 2);
const list = (value: unknown): string[] => Array.isArray(value) ? value.map(text) : [];
const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : "The lane log could not be read.");

/** A step's label and one-line summary, from its typed fields. */
function describe(event: NousLaneLogEvent, t: (text: string, vars?: Record<string, string | number>) => string): { label: string; summary: string; detail: string } {
  const f = event.fields;
  switch (event.step) {
    case "lane.line": return { label: t("Line in"), summary: text(f.key), detail: [text(f.line), ...list((f.must as unknown[] | undefined)?.map((item) => (item as { line?: unknown }).line))].filter(Boolean).join("\n\n") };
    case "lane.wait": return { label: t("Waiting"), summary: text(f.why), detail: list(f.lines).join("\n") };
    case "lane.hold": return { label: t("Held until its next check"), summary: text(f.key), detail: text(f.why) };
    case "lane.off": return { label: t("Lane off: lines back to Nous"), summary: list(f.lines).join(", "), detail: "" };
    case "turn.start": return { label: t("Turn started"), summary: t("{count} lines", { count: list(f.lines).length }), detail: list(f.lines).join("\n") };
    case "turn.prompt": return { label: t("Prompt"), summary: `${text(f.chars)} / ${text(f.budget)}`, detail: list(f.parts).join("\n") };
    case "turn.route": return { label: t("Model"), summary: text(f.route), detail: "" };
    case "tool": return { label: text(f.name), summary: `${text(f.status)} · ${text(f.ms)} ms${f.display ? ` · ${text(f.display)}` : ""}`, detail: `${text(f.args)}\n\n${text(f.result)}` };
    case "lane.report": return { label: t("Report"), summary: [list(f.done).length && t("{count} done", { count: list(f.done).length }), list(f.needsNous).length && t("{count} to Nous", { count: list(f.needsNous).length }), list(f.needsOperator).length && t("{count} to the operator", { count: list(f.needsOperator).length })].filter(Boolean).join(" · "),
      detail: [["Done", f.done], ["To Nous", f.needsNous], ["To the operator", f.needsOperator]].flatMap(([title, items]) => list(items).length ? [`${t(title as string)}:\n${list(items).map((item) => `- ${item}`).join("\n")}`] : []).join("\n\n") };
    case "turn.end": return { label: t("Turn ended"), summary: `${text(f.status)} · ${Math.round(Number(f.ms) / 1000)}s${typeof f.costUsd === "number" ? ` · $${f.costUsd.toFixed(3)}` : ""}`, detail: text(f.error) };
    default: return { label: event.step, summary: "", detail: text(f) };
  }
}

export function NousLaneLog({ active, range, since, lanes }: { active: boolean; range: string; since: string; lanes: NousLaneView[] }) {
  const language = useUiLanguage();
  const t = (value: string, vars?: Record<string, string | number>) => uiText(language, value, vars);
  const [lane, setLane] = useState<string>("all");
  const [show, setShow] = useState<"all" | "problems">("all");
  const [events, setEvents] = useKeptState<NousLaneLogEvent[]>(`lanes.log.${range}.${lane}.${show}`);
  const [before, setBefore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const read = useCallback(async (older: string | null) => {
    setBusy(true);
    try {
      const page = await api.nousLaneLog({ since, ...(older ? { before: older } : {}), ...(lane !== "all" ? { lane } : {}), problems: show === "problems" });
      setEvents((current) => older && current ? [...current, ...page.events] : page.events);
      setBefore(page.before);
      setError(null);
    } catch (failure) { setError(messageOf(failure)); } finally { setBusy(false); }
  }, [since, lane, show, setEvents]);
  useEffect(() => { if (active) { setBefore(null); void read(null); } }, [active, read]);
  const title = (id: string | null) => lanes.find((row) => row.id === id)?.title ?? "";
  return (
    <section className="nous-lane-log" aria-label={t("Lane log")}>
      <header>
        <h3>{t("Lane log")}</h3>
        <DockChips label={t("Lane log lane")} value={lane} onChange={setLane} options={[{ id: "all", label: t("All lanes") }, ...lanes.map((row) => ({ id: row.id, label: row.title }))]} />
        <DockChips label={t("Lane log steps")} value={show} onChange={setShow} options={[{ id: "all", label: t("Every step") }, { id: "problems", label: t("Problems") }]} />
        <DockButton onClick={() => void read(null)} busy={busy}>{t("Refresh")}</DockButton>
      </header>
      {error ? <p role="alert">{t(error)}</p> : null}
      {!events ? <DockState kind="loading" icon={ScrollText} title={t("Reading the lane log")} />
        : !events.length ? <DockState kind="empty" icon={ScrollText} title={t(show === "problems" ? "No lane problems in this range" : "No lane steps in this range")} />
          : (
            <ol className="nous-lane-log-list">
              {events.map((event, index) => {
                const { label, summary, detail } = describe(event, t);
                return (
                  <li key={`${event.at}-${index}`} className={`nous-lane-log-row is-${event.lane ?? "none"}${event.problem ? " is-problem" : ""}`}>
                    <details>
                      <summary>
                        <time dateTime={event.at}>{formatUserTime(event.at, { withDate: true })}</time><i className="nous-lane-log-dot" aria-hidden="true" />
                        <span className="nous-lane-log-lane">{title(event.lane)}</span><b>{label}</b><span className="nous-lane-log-summary">{summary}</span>
                      </summary>
                      <pre>{detail || t("Nothing more in this step")}{event.turnId ? `\n\n${event.turnId}` : ""}</pre>
                    </details>
                  </li>
                );
              })}
            </ol>
          )}
      {before ? <DockButton onClick={() => void read(before)} busy={busy}>{t("Load older")}</DockButton> : null}
    </section>
  );
}
