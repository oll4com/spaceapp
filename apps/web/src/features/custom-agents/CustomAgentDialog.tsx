import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type CustomAgentView } from "../../api.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { Bot, X } from "../ui-theme/app-icons.js";
import "../copilot-kit/copilot-pane.css";

/**
 * "New agent from a prompt" (plan clipboard:ProxdWUf5jYV step 5): prompt → the generator's questions → a spec to review → Approve → a pane
 * in this room. Saved agents reopen from the list. Its own root, so the room toolbar opens it without App.tsx (Warm code) knowing of it.
 */
export function openCustomAgentDialog(roomId: string): void {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(<CustomAgentDialog roomId={roomId} onClose={() => { root.unmount(); host.remove(); }} />);
}

export function CustomAgentDialog({ roomId, onClose }: { roomId: string; onClose(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [agents, setAgents] = useState<CustomAgentView[]>([]);
  const [current, setCurrent] = useState<CustomAgentView | null>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => api.customAgents().then((list) => setAgents(list.data)).catch(() => undefined);
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function run(step: () => Promise<CustomAgentView | null>, after?: () => void) {
    setPending(true);
    setError(null);
    try {
      const agent = await step();
      setCurrent(agent);
      setText("");
      after?.();
      void refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("The agent could not be saved."));
    } finally {
      setPending(false);
    }
  }
  const open = (agent: CustomAgentView) => run(async () => (await api.launchCustomAgent(agent.id, roomId)).agent, onClose);

  const spec = current?.status !== "QUESTIONS" ? current?.spec : null;
  return (
    <div className="attachment-modal jc-launch-modal" onClick={onClose}>
      <section className="attachment-modal-body jc-launch" role="dialog" aria-modal="true" aria-label={t("New agent from a prompt")} onClick={(event) => event.stopPropagation()}>
        <button type="button" className="terminal-upload-modal-close jc-launch-close" aria-label={t("Close")} onClick={onClose}><X aria-hidden="true" /></button>
        <header className="jc-launch-head">
          <span className="jc-launch-eyebrow"><Bot aria-hidden="true" /> {t("Custom agent")}</span>
          <strong>{t("New agent from a prompt")}</strong>
          <small>{t("Describe the agent. You review its role, skills and tools before it opens.")}</small>
        </header>
        {current?.status === "QUESTIONS" ? (
          <ul aria-label={t("Questions")}>{current.questions.map((question) => <li key={question}>{question}</li>)}</ul>
        ) : null}
        {spec ? (
          <div aria-label={t("Agent preview")}>
            <p><strong>{t("Name")}:</strong> {spec.name}</p>
            <p><strong>{t("Agent")}:</strong> {spec.runtime}{spec.model ? ` · ${spec.model}` : ""}</p>
            <p><strong>{t("Autonomy")}:</strong> {spec.autonomy === "ASSIST" ? t("Asks before acting") : t("Acts within its rules")}</p>
            <p><strong>{t("Skills")}:</strong> {spec.skills.join(", ") || t("None")}</p>
            <p><strong>{t("Tools")}:</strong> {spec.tools.join(", ") || t("None")}</p>
            <pre style={{ whiteSpace: "pre-wrap", maxHeight: "16rem", overflow: "auto" }}>{spec.persona}</pre>
          </div>
        ) : null}
        {current?.status !== "APPROVED" ? (
          <textarea aria-label={current?.status === "QUESTIONS" ? t("Your answers") : t("Describe the agent")} rows={4} value={text} disabled={pending}
            placeholder={current?.status === "QUESTIONS" ? t("Your answers") : t("Make me an agent that…")} onChange={(event) => setText(event.target.value)} />
        ) : null}
        {error ? <p className="jc-launch-state error" role="alert">{error}</p> : null}
        <footer className="jc-launch-actions">
          {current ? <button type="button" className="jc-button" disabled={pending} onClick={() => { setCurrent(null); setText(""); }}>{t("New")}</button> : null}
          {current?.status === "QUESTIONS" ? (
            <button type="button" className="jc-button primary" disabled={pending || !text.trim()} onClick={() => void run(async () => (await api.answerCustomAgent(current.id, text)).agent)}>{t("Send answers")}</button>
          ) : current?.status === "DRAFT" ? (<>
            <button type="button" className="jc-button" disabled={pending || !text.trim()} onClick={() => void run(async () => (await api.answerCustomAgent(current.id, text)).agent)}>{t("Change")}</button>
            <button type="button" className="jc-button primary" disabled={pending} onClick={() => void run(async () => (await api.approveCustomAgent(current.id)).agent)}>{t("Approve")}</button>
          </>) : current?.status === "APPROVED" ? (
            <button type="button" className="jc-button primary" disabled={pending} onClick={() => void open(current)}>{t("Open in this room")}</button>
          ) : (
            <button type="button" className="jc-button primary" disabled={pending || !text.trim()} onClick={() => void run(async () => (await api.createCustomAgent(text)).agent)}>{pending ? t("Creating…") : t("Create")}</button>
          )}
        </footer>
        {agents.length ? (
          <ul aria-label={t("Saved agents")}>
            {agents.map((agent) => (
              <li key={agent.id}>
                <button type="button" className="jc-button" disabled={pending} onClick={() => setCurrent(agent)}>{agent.spec.name || agent.prompt.slice(0, 60)}</button>
                {agent.status === "APPROVED" ? <button type="button" className="jc-button" disabled={pending} onClick={() => void open(agent)}>{t("Open")}</button> : <small> {t(agent.status === "QUESTIONS" ? "Has questions" : "Waiting for approval")}</small>}
                <button type="button" className="jc-button" disabled={pending} aria-label={t("Delete {name}", { name: agent.spec.name || agent.id })}
                  onClick={() => window.confirm(t("Delete the agent {name}?", { name: agent.spec.name || agent.id })) && void run(async () => { await api.deleteCustomAgent(agent.id); return current?.id === agent.id ? null : current; })}>{t("Delete")}</button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
