import { useCallback, useEffect, useState } from "react";
import type { EngineerMemory } from "@space/contracts";
import { api } from "../../api.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

/** Memory: what the lead and workers saved (area owners, rules, lessons, playbooks); you can forget any of it. */
export function MemoryTab({ paneId }: { paneId: string }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [memories, setMemories] = useState<EngineerMemory[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setMemories((await api.engineerCopilotMemory(paneId)).memories); } catch (error) { setMessage(error instanceof Error ? error.message : uiText(language, "Memory could not be loaded.")); }
  }, [language, paneId]);
  useEffect(() => { void load(); }, [load]);

  async function forget(memory: EngineerMemory) {
    setBusy(true);
    setMessage(null);
    try { await api.deleteEngineerCopilotMemory(paneId, memory.id); setMessage(t("Forgotten.")); await load(); }
    catch (error) { setMessage(error instanceof Error ? error.message : t("That did not work.")); }
    finally { setBusy(false); }
  }

  return (
    <div className="ec-memory" role="tabpanel" id="jc-panel-memory" aria-labelledby="jc-tab-memory">
      {message ? <p className="jc-message" role="status">{message}</p> : null}
      <ul className="jc-list ec-feed" aria-label={t("Engineer Copilot memory")}>
        {memories.map((memory) => (
          <li key={memory.id} className="ec-feed-item">
            <div className="jc-row"><strong>{memory.kind}{memory.key ? `: ${memory.key}` : ""}</strong>{memory.area ? <code>{memory.area}</code> : null}
              <span className="jc-row-meta">{memory.source === "USER" ? t("You") : t("Copilot")}</span></div>
            <p className="ec-line">{memory.text}</p>
            <button type="button" className="jc-button" disabled={busy} onClick={() => void forget(memory)}>{t("Forget")}</button>
          </li>
        ))}
      </ul>
      {!memories.length ? <p className="jc-muted jc-empty">{t("Nothing remembered yet.")}</p> : null}
    </div>
  );
}
