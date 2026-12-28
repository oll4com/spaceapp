import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { JobApplication, JobApplyEvent, JobApplyPendingItem, JobApplyStats, JobApplyTargetMiss } from "@space/contracts";
import { api } from "../../api.js";
import { AlertTriangle, Archive, Camera, Check, CheckCircle2, CircleHelp, FileText, Flame, Pause, Play, Send, Square, Upload, UserCheck, X } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { Counted, shortDay } from "./CommandBar.js";
import { relativeTime } from "./QueueTab.js";

const EVENT_ICON: Record<JobApplyEvent["type"], typeof Check> = {
  STARTED: Play, STEP: FileText, FIELD_FILLED: FileText, UPLOAD: Upload, SUBMITTED: Send, VERIFIED: CheckCircle2, FAILED: AlertTriangle,
  HANDOFF_REQUESTED: UserCheck, HANDOFF_RESOLVED: UserCheck, QUESTION: CircleHelp, ANSWERED: Check, REVIEW_REQUESTED: CircleHelp, REVIEW_DECIDED: Check,
  NOTE: FileText, SCREENSHOT: Camera, RUN_STARTED: Play, RUN_PAUSED: Pause, RUN_RESUMED: Play, RUN_STOPPED: Square, RUN_FINISHED: Flame, MAIL: Archive
};
const EVENT_TONE: Partial<Record<JobApplyEvent["type"], string>> = {
  VERIFIED: "ok", SUBMITTED: "info", FAILED: "bad", QUESTION: "warn", REVIEW_REQUESTED: "warn", HANDOFF_REQUESTED: "warn", RUN_FINISHED: "ok"
};

/** Mail triage: an email that asks for something stands out like a question; filed mail stays quiet. */
function eventTone(event: JobApplyEvent): string {
  if (event.type === "MAIL") return event.payload.category === "ACTION_NEEDED" ? "warn" : event.payload.category === "REJECTION" ? "bad" : "muted";
  return EVENT_TONE[event.type] ?? "muted";
}

function PendingCard({ item, application, onDone, nousReviewing = false }: { item: JobApplyPendingItem; application: JobApplication | null; onDone(): void; nousReviewing?: boolean }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const options = Array.isArray(item.payload.options) ? item.payload.options.filter((option): option is string => typeof option === "string") : [];
  const fields = Array.isArray(item.payload.fields) ? item.payload.fields as Array<{ label: string; value: string | null }> : [];
  const applicationId = item.applicationId;

  async function submit(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("Request failed."));
      setBusy(false);
    }
  }

  if (!applicationId) return null;
  if (item.kind === "QUESTION") {
    const question = typeof item.payload.question === "string" ? item.payload.question : item.message;
    return (
      <section className="jc-pending" aria-label={t("The copilot asks")} data-copilot-pending-id={item.id}>
        <header><CircleHelp aria-hidden="true" /> <strong>{t("The copilot asks")}</strong>{application ? <span className="jc-muted">{application.company} · {application.role}</span> : null}</header>
        <p>{question}</p>
        {options.length > 0 ? (
          <div className="jc-pending-options">
            {options.map((option) => <button key={option} type="button" className="jc-chip" disabled={busy} onClick={() => void submit(() => api.answerJobApplyQuestion(applicationId, { questionId: item.id, answer: option }))}>{option}</button>)}
          </div>
        ) : null}
        <form className="jc-pending-answer" onSubmit={(event) => { event.preventDefault(); if (answer.trim()) void submit(() => api.answerJobApplyQuestion(applicationId, { questionId: item.id, answer: answer.trim() })); }}>
          <input value={answer} placeholder={t("Type the answer; the copilot remembers it")} aria-label={t("Answer")} onChange={(event) => setAnswer(event.target.value)} disabled={busy} />
          <button type="submit" className="jc-button primary" disabled={busy || !answer.trim()}>{t("Answer")}</button>
        </form>
        {error ? <p className="jc-message" role="alert">{error}</p> : null}
      </section>
    );
  }
  return (
    <section className="jc-pending" aria-label={t(nousReviewing ? "Nous reviewing" : "Review before submit")} data-copilot-pending-id={item.id}>
      <header><CircleHelp aria-hidden="true" /> <strong>{t(nousReviewing ? "Nous reviewing" : "Review before submit")}</strong>{application ? <span className="jc-muted">{application.company} · {application.role}</span> : null}</header>
      {typeof item.payload.note === "string" && item.payload.note ? <p className="jc-muted">{item.payload.note}</p> : null}
      <div className="jc-review-fields">
        {fields.map((field) => (
          <label key={field.label} className="jc-field">
            <span>{field.label}</span>
            <input value={edits[field.label] ?? field.value ?? ""} aria-label={field.label} disabled={busy} readOnly={nousReviewing} onChange={(event) => setEdits({ ...edits, [field.label]: event.target.value })} />
          </label>
        ))}
      </div>
      {/* A review Nous decides under "May send" is read only here (operator 2/11 15:08 BKK). */}
      {nousReviewing ? null : <div className="jc-actions">
        <button type="button" className="jc-button primary" disabled={busy} onClick={() => {
          const changed = Object.entries(edits).filter(([label, value]) => value !== (fields.find((field) => field.label === label)?.value ?? "")).map(([label, value]) => ({ label, value }));
          void submit(() => api.decideJobApplyReview(applicationId, changed.length > 0 ? { reviewId: item.id, decision: "edit", edits: changed } : { reviewId: item.id, decision: "approve" }));
        }}><Check aria-hidden="true" /> {Object.keys(edits).length > 0 ? t("Apply edits and submit") : t("Approve and submit")}</button>
        <button type="button" className="jc-button ghost danger" disabled={busy} onClick={() => void submit(() => api.decideJobApplyReview(applicationId, { reviewId: item.id, decision: "reject" }))}><X aria-hidden="true" /> {t("Reject")}</button>
      </div>}
      {error ? <p className="jc-message" role="alert">{error}</p> : null}
    </section>
  );
}

/** Why a day ended under the daily target (recorded by the API as it happened). */
const TARGET_MISS_LABELS: Record<JobApplyTargetMiss, string> = {
  QUEUE_EMPTY: "Nothing queued",
  QUEUE_DEFERRED: "Every posting deferred",
  CLI_BUSY: "CLI busy with other work",
  PROMPT_NOT_READY: "CLI idle, prompt not empty or unreadable",
  WAITS_ON_OPERATOR: "Waited on you",
  NO_CLI: "No CLI running",
  MODEL_UNAVAILABLE: "Model unavailable",
  NO_PANE: "No Job Copilot pane open"
};

/** The whole picture: totals since the first day (or the last reset), per day, and the earlier history apart. */
function OverviewCard({ stats }: { stats: JobApplyStats }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const activeDays = stats.days.filter((day) => day.applied > 0).length;
  const { imported, archived } = stats.earlier;
  const missedShown = stats.days.some((day) => day.missed?.length);
  return (
    <section className="jc-card jc-overview" aria-label={t("Overview")}>
      <header className="jc-overview-head">
        <strong>{t("Overview")}</strong>
        <span className="jc-muted">{stats.firstDay ? (activeDays === 1 ? t("Since {day} · 1 active day", { day: shortDay(stats.firstDay, language) }) : t("Since {day} · {count} active days", { day: shortDay(stats.firstDay, language), count: activeDays })) : t("No applications yet")}</span>
      </header>
      <div className="jc-overview-totals">
        <span className="jc-counter"><Counted t={t} text="{count} applied" count={stats.totals.applied} /></span>
        <span className="jc-counter ok"><Counted t={t} text="{count} verified" count={stats.totals.verified} /></span>
        {stats.totals.failed ? <span className="jc-counter bad"><Counted t={t} text="{count} failed" count={stats.totals.failed} /></span> : null}
        {stats.target > 0
          ? <span className={`jc-counter${stats.today.applied >= stats.target ? " ok" : ""}`}><Counted t={(text, vars) => t(text, { ...vars, target: stats.target })} text="Today {count} / {target}" count={stats.today.applied} /></span>
          : <span className="jc-counter"><Counted t={t} text="Today {count}" count={stats.today.applied} /></span>}
      </div>
      {stats.days.length > 0 ? (
        <details className="jc-overview-days" open>
          <summary>{t("Per day")}</summary>
          <table>
            <thead><tr><th scope="col">{t("Day")}</th><th scope="col">{t("Applied")}</th><th scope="col">{t("Verified")}</th><th scope="col">{t("Failed")}</th>{missedShown ? <th scope="col">{t("Short of target")}</th> : null}</tr></thead>
            <tbody>
              {stats.days.map((day) => (
                <tr key={day.day}><th scope="row">{shortDay(day.day, language)}</th><td>{day.applied}</td><td>{day.verified}</td><td>{day.failed}</td>{missedShown ? <td>{(day.missed ?? []).map((code) => t(TARGET_MISS_LABELS[code])).join(" · ")}</td> : null}</tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
      {archived.sent || archived.failed ? <p className="jc-muted">{t("Archived (before the last reset): {sent} sent · {failed} failed", { sent: archived.sent, failed: archived.failed })}</p> : null}
      {imported.sent || imported.failed ? <p className="jc-muted">{t("Earlier campaign (imported): {sent} sent · {failed} failed", { sent: imported.sent, failed: imported.failed })}</p> : null}
    </section>
  );
}

/** A screenshot at full size over the app (Esc or a click outside closes it); a link opened a bare desktop window. */
function ScreenshotViewer({ event, onClose }: { event: JobApplyEvent; onClose(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  useEffect(() => {
    const onKey = (key: KeyboardEvent) => { if (key.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="attachment-modal jc-shot-modal" onClick={onClose}>
      <section className="attachment-modal-body" role="dialog" aria-modal="true" aria-label={t("Screenshot")} onClick={(click) => click.stopPropagation()}>
        <button type="button" className="terminal-upload-modal-close" aria-label={t("Close")} onClick={onClose} autoFocus><X aria-hidden="true" /></button>
        <img src={api.artifactFileUrl(event.artifactId!)} alt={t("Screenshot: {message}", { message: event.message })} />
      </section>
    </div>,
    document.body
  );
}

export function ActivityTab({ events, pending, applications, stats = null, selectedId, onSelect, onChanged, nousReviewing = false }: {
  nousReviewing?: boolean;
  events: JobApplyEvent[];
  pending: JobApplyPendingItem[];
  applications: JobApplication[];
  stats?: JobApplyStats | null;
  selectedId: string | null;
  onSelect(id: string | null): void;
  onChanged(): void;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const byId = useMemo(() => new Map(applications.map((application) => [application.id, application])), [applications]);
  const visible = selectedId ? events.filter((event) => event.applicationId === selectedId) : events;
  const [shot, setShot] = useState<JobApplyEvent | null>(null);
  return (
    <div className="jc-activity" role="tabpanel" id="jc-panel-activity" aria-labelledby="jc-tab-activity">
      {stats && !selectedId ? <OverviewCard stats={stats} /> : null}
      {pending.map((item) => <PendingCard key={item.id} item={item} application={item.applicationId ? byId.get(item.applicationId) ?? null : null} onDone={onChanged} nousReviewing={nousReviewing && item.kind === "REVIEW"} />)}
      {selectedId ? (
        <div className="jc-activity-filter">
          <span>{byId.get(selectedId)?.company ? t("Showing {company}", { company: byId.get(selectedId)!.company }) : t("Showing one application")}</span>
          <button type="button" className="jc-chip" onClick={() => onSelect(null)}>{t("Show all")}</button>
        </div>
      ) : null}
      {visible.length === 0 ? (
        <div className="jc-empty">
          <strong>{t("No activity yet")}</strong>
          <span>{t("Queue postings and press Start. Every step, field, upload, screenshot and question lands here as the copilot works.")}</span>
        </div>
      ) : (
        <ol className="jc-timeline" aria-label={t("Activity")}>
          {visible.map((event) => {
            const Icon = EVENT_ICON[event.type];
            const application = event.applicationId ? byId.get(event.applicationId) : null;
            return (
              <li key={event.id} className={`jc-event tone-${eventTone(event)}`}>
                <span className="jc-event-icon" aria-hidden="true"><Icon /></span>
                <div className="jc-event-body">
                  <p>{event.message}</p>
                  <div className="jc-event-meta">
                    {application ? <button type="button" className="jc-event-link" onClick={() => onSelect(application.id)}>{application.company}</button> : null}
                    <span className="jc-muted" title={event.createdAt}>{relativeTime(event.createdAt, Date.now(), language)}</span>
                  </div>
                  {/* Browser screenshots are room evidence, not Agent Files: /preview and /download serve only Agent Files. */}
                  {event.artifactId ? (
                    <button type="button" className="jc-event-shot" aria-label={t("Open screenshot")} onClick={() => setShot(event)}>
                      <img src={api.artifactFileUrl(event.artifactId)} alt={t("Screenshot: {message}", { message: event.message })} loading="lazy" />
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {shot ? <ScreenshotViewer event={shot} onClose={() => setShot(null)} /> : null}
    </div>
  );
}
