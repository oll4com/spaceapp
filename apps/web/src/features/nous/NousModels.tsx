import { useCallback, useEffect, useMemo, useState } from "react";
import { NOUS_MODEL_AA_CATEGORIES, type NousModelAaCategory, type NousModelRow, type NousModelsView } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockChips, DockSearch, DockState } from "../dock-kit/DockKit.js";
import { AnimatedNumber } from "../ui-controls/AnimatedNumber.js";
import { Cpu } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { useNousUiState } from "./nous-ui-state.js";
import "./nous-lanes.css";
import "./nous-models.css";

/**
 * Nous › Models (operator 20/12): every SpaceApp model (GET /api/nous/models) with its scores by category, filtered by kind.
 * Categories are Artificial Analysis' indices from the daily ranking, plus the ranking's own check (0-4) and answer time.
 */
type Kind = "all" | "text" | "voice" | "multimodal";
type Sort = "check" | "speed" | NousModelAaCategory;
type Shown = "all" | "available";
const KINDS: Array<{ id: Kind; label: string }> = [{ id: "all", label: "All" }, { id: "text", label: "Text" }, { id: "voice", label: "Voice" }, { id: "multimodal", label: "Multimodal" }];
const CATEGORY_LABELS: Record<NousModelAaCategory, string> = { intelligence: "Intelligence", coding: "Coding", agentic: "Agentic", engineering: "Engineering",
  finance_and_accounting: "Finance", legal: "Legal", healthcare_and_medical: "Healthcare", economics: "Economics", strategy_and_ops: "Strategy" };
const SORTS: Array<{ id: Sort; label: string }> = [{ id: "check", label: "Nous check" }, { id: "speed", label: "Speed" },
  ...NOUS_MODEL_AA_CATEGORIES.map((id) => ({ id, label: CATEGORY_LABELS[id] }))];
const SHOWN: Array<{ id: Shown; label: string }> = [{ id: "all", label: "Every model" }, { id: "available", label: "Available only" }];
const isKind = (value: unknown): value is Kind => KINDS.some((option) => option.id === value);
const isSort = (value: unknown): value is Sort => SORTS.some((option) => option.id === value);
const isShown = (value: unknown): value is Shown => SHOWN.some((option) => option.id === value);

/** Voice hears audio; multimodal takes more than one kind of input (a live model that sees is both); text takes text only. */
export const kindsOf = (row: NousModelRow): Kind[] => [
  ...(row.inputs.length === 1 && row.inputs[0] === "text" ? ["text" as const] : []),
  ...(row.inputs.includes("audio") ? ["voice" as const] : []),
  ...(row.inputs.length > 1 ? ["multimodal" as const] : [])];
/** A model's value in a category, higher is better; speed is the inverse of the answer time so every bar reads the same way. */
export const valueOf = (row: NousModelRow, sort: Sort): number | null =>
  sort === "check" ? row.check : sort === "speed" ? (row.ms ? 1000 / row.ms : null) : row.aa[sort] ?? null;
const shownValue = (row: NousModelRow, sort: Sort) =>
  sort === "check" ? (row.check == null ? "–" : `${row.check}/4`) : sort === "speed" ? (row.ms ? `${(row.ms / 1000).toFixed(1)}s` : "–") : String(row.aa[sort] ?? "–");

/** The share of each kind as one ring; a model in two kinds counts in both. */
function KindRing({ counts, label }: { counts: Array<{ id: Exclude<Kind, "all">; label: string; value: number }>; label: string }) {
  const total = counts.reduce((sum, item) => sum + item.value, 0) || 1;
  let offset = 0;
  return (
    <figure className="nous-models-ring">
      <svg viewBox="0 0 42 42" role="img" aria-label={label}>
        <circle className="nous-models-ring-track" cx="21" cy="21" r="15.9155" />
        {counts.map((item) => {
          const part = (item.value / total) * 100;
          const arc = <circle key={item.id} className={`nous-models-ring-arc is-${item.id}`} cx="21" cy="21" r="15.9155" strokeDasharray={`${part} ${100 - part}`} strokeDashoffset={25 - offset}><title>{`${item.label}: ${item.value}`}</title></circle>;
          offset += part;
          return arc;
        })}
      </svg>
      <figcaption className="nous-lanes-legend">{counts.map((item) => <span key={item.id} className={`is-${item.id}`}><i aria-hidden="true" />{item.label} <b>{item.value}</b></span>)}</figcaption>
    </figure>
  );
}

export function NousModels({ active }: { active: boolean }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [view, setView] = useKeptState<NousModelsView>("models");
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useNousUiState<Kind>("models.kind", "all", isKind);
  const [sort, setSort] = useNousUiState<Sort>("models.sort", "check", isSort);
  const [shown, setShown] = useNousUiState<Shown>("models.shown", "all", isShown);
  const [provider, setProvider] = useNousUiState<string>("models.provider", "", (value): value is string => typeof value === "string");
  const [query, setQuery] = useState("");
  const load = useCallback(async () => {
    try { setView(await api.nousModels()); setError(null); } catch (failure) { setError(failure instanceof Error && failure.message ? failure.message : "The models could not be loaded."); }
  }, [setView]);
  // The ranking changes once a day: one read each time the tab opens.
  useEffect(() => { if (active) void load(); }, [active, load]);
  // Only categories some model has a score in (the free Artificial Analysis list has no Coding or Agentic index), each with how many models it covers.
  const sorts = useMemo(() => SORTS.map((option) => ({ ...option, count: (view?.models ?? []).filter((row) => valueOf(row, option.id) != null).length }))
    .filter((option) => option.count > 0), [view]);
  const by: Sort = sorts.some((option) => option.id === sort) ? sort : sorts[0]?.id ?? "check";
  const providers = useMemo(() => [...new Set((view?.models ?? []).map((row) => row.provider))].sort(), [view]);
  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (view?.models ?? [])
      .filter((row) => (kind === "all" || kindsOf(row).includes(kind)) && (shown === "all" || row.available) && (!provider || row.provider === provider)
        && (!words || `${row.name} ${row.id} ${row.provider}`.toLowerCase().includes(words)))
      .sort((a, b) => (valueOf(b, by) ?? -1) - (valueOf(a, by) ?? -1) || Number(b.available) - Number(a.available) || a.name.localeCompare(b.name));
  }, [view, kind, by, shown, provider, query]);

  if (error && !view) return <div className="nous-decisions nous-lanes"><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></div>;
  if (!view) return <div className="nous-decisions nous-lanes"><DockState kind="loading" icon={Cpu} title={t("Loading the models")} /></div>;
  const all = view.models;
  const count = (id: Exclude<Kind, "all">) => all.filter((row) => kindsOf(row).includes(id)).length;
  const kinds = (["text", "voice", "multimodal"] as const).map((id) => ({ id, label: t(KINDS.find((option) => option.id === id)!.label), value: count(id) }));
  const most = Math.max(0, ...rows.map((row) => valueOf(row, by) ?? 0));
  const best = most ? rows.find((row) => valueOf(row, by) === most) : undefined;
  const sortLabel = t(SORTS.find((option) => option.id === by)!.label);
  return (
    <div className="nous-decisions nous-lanes nous-models">
      {error ? <p role="alert">{t(error)}</p> : null}
      <header className="nous-lanes-head">
        <p className="nous-muted">{t("Every model SpaceApp offers: the Space Gateway pools, the CLIs' models, the providers' models and the voice models. Scores by category come from Artificial Analysis; Nous check and speed from the daily ranking.")}</p>
        {view.checkedAt ? <p className="nous-lanes-now"><Cpu aria-hidden="true" />{t("Ranked {when}", { when: formatUserTime(view.checkedAt) })}</p> : null}
      </header>
      <section className="nous-lanes-kpis" aria-label={t("Model statistics")}>
        <div className="nous-lanes-kpi"><span>{t("Models")}</span><strong><AnimatedNumber value={all.length} /></strong></div>
        <div className="nous-lanes-kpi"><span>{t("Available")}</span><strong><AnimatedNumber value={all.filter((row) => row.available).length} /></strong></div>
        {kinds.map((item) => <div key={item.id} className={`nous-lanes-kpi nous-models-kpi is-${item.id}`}><span>{item.label}</span><strong><AnimatedNumber value={item.value} /></strong></div>)}
        <div className="nous-lanes-kpi nous-models-best"><span>{t("Best in {category}", { category: sortLabel })}</span><strong title={best?.name}>{best?.name ?? "–"}</strong></div>
      </section>
      <div className="nous-models-top">
        <KindRing counts={kinds} label={t("Models by kind")} />
        <div className="nous-models-filters">
          <div className="nous-models-find">
            <DockSearch value={query} onChange={setQuery} label={t("Search models")} name="nous-models-search" />
            <select className="dock-kit-select" aria-label={t("Provider")} value={provider} onChange={(event) => setProvider(event.target.value)}>
              <option value="">{t("Every provider")}</option>
              {providers.map((id) => <option key={id} value={id}>{`${id} (${all.filter((row) => row.provider === id).length})`}</option>)}
            </select>
          </div>
          <DockChips label={t("Model kind")} value={kind} onChange={setKind} options={KINDS.map((option) => ({ ...option, label: `${t(option.label)} ${option.id === "all" ? all.length : count(option.id)}` }))} />
          <DockChips label={t("Shown models")} value={shown} onChange={setShown} options={SHOWN.map((option) => ({ ...option, label: t(option.label) }))} />
          <DockChips label={t("Score category")} value={by} onChange={setSort} options={sorts.map((option) => ({ id: option.id, label: `${t(option.label)} ${option.count}` }))} />
        </div>
      </div>
      {rows.length ? (
        <ol className="nous-models-list" aria-label={t("Models by {category}", { category: sortLabel })}>
          {rows.map((row) => {
            const value = valueOf(row, by);
            return (
              <li key={row.id} className={`nous-models-row${row.available ? "" : " is-unavailable"}`}>
                <details>
                  <summary>
                    <i className="nous-models-dot" aria-label={t(row.available ? "Available" : "Not available")} />
                    <span className="nous-models-name" title={row.id}>{row.name}<small>{row.provider}</small></span>
                    <span className="nous-models-kinds">{kindsOf(row).map((id) => <em key={id} className={`is-${id}`}>{t(KINDS.find((option) => option.id === id)!.label)}</em>)}</span>
                    <b className="nous-models-bar" aria-hidden="true"><i style={{ width: `${value != null && most ? (value / most) * 100 : 0}%` }} /></b>
                    <strong className="nous-models-value">{shownValue(row, by)}</strong>
                  </summary>
                  <dl className="nous-models-scores">
                    {sorts.map((option) => {
                      const own = valueOf(row, option.id);
                      const top = Math.max(0, ...all.map((other) => valueOf(other, option.id) ?? 0));
                      return (
                        <div key={option.id} className={own == null ? "is-empty" : undefined}>
                          <dt>{t(option.label)}</dt>
                          <dd><b aria-hidden="true"><i style={{ width: `${own != null && top ? (own / top) * 100 : 0}%` }} /></b>{shownValue(row, option.id)}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </details>
              </li>
            );
          })}
        </ol>
      ) : <DockState kind="empty" icon={Cpu} title={t("No model matches these filters")} action={{ label: t("Clear filters"), onClick: () => { setKind("all"); setShown("all"); setProvider(""); setQuery(""); } }} />}
    </div>
  );
}
