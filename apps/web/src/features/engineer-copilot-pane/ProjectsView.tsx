import { useState } from "react";
import { ENGINEER_CLOSED_STATUSES, engineerReviewSchema, type EngineerEvent, type EngineerProject, type EngineerProjectStatus, type EngineerReview } from "@space/contracts";
import { api } from "../../api.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

// Board order: what needs the operator first, then work in flight, then the backlog, then what landed (with its panel verdict) and what did not.
const GROUPS: ReadonlyArray<{ label: string; statuses: readonly EngineerProjectStatus[] }> = [
  { label: "Needs you", statuses: ["NEEDS_DECISION", "BLOCKED"] },
  { label: "Running", statuses: ["LEASED", "RUNNING", "WAITING_QUEUE"] },
  { label: "Backlog", statuses: ["QUEUED", "READY"] },
  { label: "Landed", statuses: ["DONE"] },
  { label: "Finished", statuses: ["FAILED", "CANCELLED"] }
];
const STATUS_LABEL: Record<EngineerProjectStatus, string> = {
  QUEUED: "Waiting for triage", READY: "Ready for a worker", LEASED: "Worker opening", RUNNING: "Running", WAITING_QUEUE: "In the merge queue",
  BLOCKED: "Blocked", NEEDS_DECISION: "Needs your decision", DONE: "Done", FAILED: "Failed", CANCELLED: "Cancelled"
};
/** Each project's newest panel verdict among the loaded events (newest first). */
function newestReviews(events: readonly EngineerEvent[]): Map<string, EngineerReview> {
  const reviews = new Map<string, EngineerReview>();
  for (const event of events) {
    const parsed = event.type === "NOTE" && event.projectId && !reviews.has(event.projectId) ? engineerReviewSchema.safeParse(event.payload) : null;
    if (parsed?.success) reviews.set(event.projectId!, parsed.data);
  }
  return reviews;
}
const minutesSince = (iso: string) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));

/** The projects board: every project by status, with Release (a held or blocked project goes to a worker) and Cancel. */
export function ProjectsView({ paneId, projects, events = [], tabOf, moreFinished, onChanged, onOpenTab, onMoreFinished }: { paneId: string; projects: readonly EngineerProject[]; events?: readonly EngineerEvent[]; /** The open CLI tab of each project. */ tabOf?: ReadonlyMap<string, string>; moreFinished?: boolean; onChanged(): void; onOpenTab?(tabId: string): void; onMoreFinished(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const reviews = newestReviews(events);

  async function setStatus(project: EngineerProject, status: "READY" | "CANCELLED") {
    // Releasing a project held for User-Protected Code is the operator's approval of that exact change: name its areas first.
    if (status === "READY" && project.status === "NEEDS_DECISION" && !window.confirm(t("Release \"{title}\" to a worker? It edits: {areas}", { title: project.title, areas: project.areas.join(", ") || t("no areas named yet") }))) return;
    setBusy(project.id);
    setMessage(null);
    try {
      await api.setEngineerProjectStatus(paneId, project.id, status, status === "READY" ? "Released by the operator in the Engineer Copilot pane." : "Cancelled by the operator in the Engineer Copilot pane.");
      onChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("That did not work."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ec-board">
      {message ? <p className="jc-message" role="status">{message}</p> : null}
      {GROUPS.map((group) => {
        const items = projects.filter((project) => group.statuses.includes(project.status)).sort((a, b) => a.priority - b.priority || b.updatedAt.localeCompare(a.updatedAt));
        if (!items.length) return null;
        return (
          <section key={group.label} className="ec-group" data-group={group.label.toLowerCase().replace(" ", "-")} aria-label={t(group.label)}>
            <h3>{t(group.label)} <span className="jc-muted">{items.length}</span></h3>
            <ul className="jc-list ec-project-list">
              {items.map((project) => (
                <li key={project.id} className="ec-project" data-status={project.status.toLowerCase()} data-project-id={project.id} tabIndex={-1}>
                  <div className="jc-row">
                    <span className="jc-pill">{t(STATUS_LABEL[project.status])}</span>
                    <strong className="ec-title">{project.title}</strong>
                    <span className="jc-row-meta">{project.kind} · P{project.priority} · {project.source}{project.sourceRef ? ` ${project.sourceRef}` : ""}</span>
                  </div>
                  {project.areas.length ? <p className="ec-line"><code>{project.areas.join("  ")}</code></p> : null}
                  {project.blockedReason ? <p className="ec-line ec-reason">{project.blockedReason}</p> : null}
                  {reviews.get(project.id) ? (
                    <p className="ec-line ec-panel" data-outcome={reviews.get(project.id)!.outcome.toLowerCase()}>
                      {t("Review panel {outcome} on {commit}", { outcome: reviews.get(project.id)!.outcome, commit: reviews.get(project.id)!.commit.slice(0, 12) })}: {reviews.get(project.id)!.reviews
                        .map((item) => item.verdict ? t("{family} win {win}, risk {risk}", { family: item.model, win: item.verdict.win, risk: item.verdict.shippingRisk }) : t("{family} missing", { family: item.model })).join(" · ")}
                    </p>
                  ) : null}
                  <p className="ec-line jc-muted">
                    {[project.paneId ? t("worker {pane}", { pane: project.paneId }) : null, project.branch, project.tickets.length ? project.tickets.join(", ") : null, project.model,
                      project.leaseUntil && !ENGINEER_CLOSED_STATUSES.includes(project.status) ? t("updated {minutes} min ago", { minutes: minutesSince(project.updatedAt) }) : null].filter(Boolean).join(" · ")}
                  </p>
                  {!ENGINEER_CLOSED_STATUSES.includes(project.status) ? (
                    <div className="jc-actions">
                      {tabOf?.has(project.id) ? <button type="button" className="jc-button ghost" onClick={() => onOpenTab?.(tabOf.get(project.id)!)}>{t("Open CLI")}</button> : null}
                      {project.status === "NEEDS_DECISION" || project.status === "BLOCKED" ? (
                        <button type="button" className="jc-button primary" disabled={busy === project.id} onClick={() => void setStatus(project, "READY")}>{t("Release")}</button>
                      ) : null}
                      <button type="button" className="jc-button ghost danger" disabled={busy === project.id} onClick={() => void setStatus(project, "CANCELLED")}>{t("Cancel")}</button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {moreFinished ? <button type="button" className="jc-button ghost" onClick={onMoreFinished}>{t("Load earlier")}</button> : null}
      {!projects.length ? <p className="jc-muted jc-empty">{t("No projects yet. Nous hands SpaceApp work to this pane, and so do the queue, GitHub and the Monitoring and Security copilots.")}</p> : null}
    </div>
  );
}
