import { useState } from "react";
import type { EngineerEvent, EngineerProject } from "@space/contracts";
import { api } from "../../api.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { openQuestions } from "./types.js";

/** Activity: workers' open questions to answer, then the project events a page at a time, newest first (the server sends them sorted). */
export function ActivityTab({ paneId, events, projects, more, onChanged, onMore }: { paneId: string; events: readonly EngineerEvent[]; projects: readonly EngineerProject[]; more?: boolean; onChanged(): void; onMore(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const questions = openQuestions(events, projects);

  async function answer(question: EngineerEvent) {
    const text = answers[question.id]?.trim();
    if (!text) return;
    setBusy(question.id);
    setMessage(null);
    try {
      await api.answerEngineerQuestion(paneId, question.id, text);
      setAnswers((current) => ({ ...current, [question.id]: "" }));
      onChanged();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("That did not work."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ec-activity" role="tabpanel" id="jc-panel-activity" aria-labelledby="jc-tab-activity">
      {questions.map((question) => (
        <form key={question.id} className="jc-card ec-question" data-question-id={question.id} onSubmit={(event) => { event.preventDefault(); void answer(question); }}>
          <p className="jc-muted">{t("A worker asks, for {project}", { project: projects.find((project) => project.id === question.projectId)?.title ?? question.projectId ?? "" })}</p>
          <p>{question.message}</p>
          <label className="jc-field"><span>{t("Your answer")}</span>
            <textarea rows={2} maxLength={2000} value={answers[question.id] ?? ""} onChange={(event) => setAnswers((current) => ({ ...current, [question.id]: event.target.value }))} /></label>
          <button type="submit" className="jc-button" disabled={busy === question.id || !answers[question.id]?.trim()}>{t("Answer")}</button>
        </form>
      ))}
      {message ? <p className="jc-message" role="status">{message}</p> : null}
      <ul className="jc-list ec-feed" aria-label={t("Engineer Copilot activity")}>
        {events.map((event) => (
          <li key={event.id} className="ec-feed-item" data-type={event.type.toLowerCase()}>
            <div className="jc-row"><strong>{event.type}</strong><span className="jc-row-meta">{new Date(event.createdAt).toLocaleString()}</span></div>
            <p className="ec-line">{event.message}</p>
          </li>
        ))}
      </ul>
      {more ? <button type="button" className="jc-button ghost" onClick={onMore}>{t("Load earlier")}</button> : null}
      {!events.length ? <p className="jc-muted jc-empty">{t("No activity yet.")}</p> : null}
    </div>
  );
}
