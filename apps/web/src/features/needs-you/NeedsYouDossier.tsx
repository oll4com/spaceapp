import { useEffect, useRef, useState } from "react";
import type { NeedsYouDossier as Dossier, NeedsYouDossierKey, SpaceNotification } from "@space/contracts";
import { pressedBackdrop } from "../ui-controls/backdrop.js";
import { api } from "../../api.js";
import { ChatMarkdown } from "../agent-pane/ChatMarkdown.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockIconButton, DockState } from "../dock-kit/DockKit.js";
import { AgentFileMentions } from "../terminal-pane/AgentFileLinks.js";
import { X } from "../ui-theme/app-icons.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
// The nous-everything dialog's look (Nous's Show everything): this file loads lazily, so the dock's styles come with it wherever the card is.
import "../nous/nous.css";

const LABEL: Record<NeedsYouDossierKey, string> = {
  CARD: "The card", REPORT: "The pane's report", CHECKED: "Checked first", RECALL: "Recalled from memory", WHAT_WHY: "What and why", PLAN: "Plan", MAIL: "Mail",
  THREAD: "Inbox Thread", EARLIER: "Earlier cards about this", REPORTS_SINCE: "Reports since the question", LINKS: "Links"
};

/**
 * Show everything on a needs-you card (plan clipboard:wPbwNNNHg2q7 stage 3): the server's dossier read when opened, in Nous's Show everything
 * dialog. Each section says why it is empty; Show more reads the history's next page.
 */
export default function NeedsYouDossier({ item, onClose }: { item: SpaceNotification; onClose(): void }) {
  const language = useUiLanguage();
  const t = (text: string) => uiText(language, text);
  const ref = useRef<HTMLDialogElement>(null);
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [original, setOriginal] = useState(false);
  // A modal like Nous's Show everything: above every dock and pane, Escape closes only this.
  useEffect(() => {
    const dialog = ref.current;
    try { if (dialog && !dialog.open) { if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", ""); } } catch { dialog?.setAttribute("open", ""); }
    dialog?.querySelector<HTMLElement>("button")?.focus();
  }, []);
  useEffect(() => {
    let cancelled = false;
    api.needsYouDossier(item.id).then((result) => { if (!cancelled) setDossier(result.dossier); })
      .catch((error: unknown) => { if (!cancelled) setFailed(error instanceof Error ? error.message : ""); });
    return () => { cancelled = true; };
  }, [item.id]);
  const showMore = async () => {
    if (!dossier?.cursor) return;
    setBusy(true);
    try {
      const next = (await api.needsYouDossier(item.id, dossier.cursor)).dossier;
      setDossier({ ...dossier, cursor: next.cursor, sections: dossier.sections.map((section) => {
        const page = next.sections.find((entry) => entry.key === section.key);
        return page?.entries.length ? { ...section, entries: [...section.entries, ...page.entries] } : section;
      }) });
    } catch (error) {
      setFailed(error instanceof Error ? error.message : "");
    } finally { setBusy(false); }
  };
  const translated = dossier?.sections.some((section) => section.entries.some((entry) => entry.translated)) ?? false;
  return (
    <dialog ref={ref} className="nous-everything" aria-modal="true" aria-label={t("Everything about this card")}
      onCancel={(event) => { event.preventDefault(); onClose(); }} onMouseDown={event => { if (pressedBackdrop(event)) onClose(); }}
      onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); event.stopPropagation(); onClose(); }}>
      <AgentFileMentions>
      <header className="nous-everything-head">
        <h3>{t("Everything about this card")}</h3>
        <DockIconButton label={t("Close")} icon={X} onClick={onClose} />
      </header>
      <div className="nous-everything-body">
        {translated ? <p className="ny-translated">{t(original ? "Original" : "Translated")} · <button type="button" className="ny-link" onClick={() => setOriginal(!original)}>{t(original ? "Show translation" : "Show original")}</button></p> : null}
        {failed !== null ? <p className="nous-muted" role="alert">{failed || t("Everything about this card could not be read.")}</p> : null}
        {!dossier && failed === null ? <DockState kind="loading" title={t("Loading")} /> : null}
        {dossier?.sections.map((section) => (
          <section key={section.key} data-dossier-section={section.key} aria-label={t(LABEL[section.key])}>
            <h4>{t(LABEL[section.key])}</h4>
            {section.empty ? <p className="nous-muted">{t(section.empty)}</p> : section.entries.map((entry, index) => (
              <div key={index} className="nous-everything-file">
                {entry.label || entry.at ? <h5>{[entry.label ? t(entry.label) : "", entry.at ? formatUserTime(entry.at, { withDate: true }) : ""].filter(Boolean).join(" · ")}</h5> : null}
                <ChatMarkdown content={entry.translated && !original ? entry.translated : entry.text} />
              </div>
            ))}
          </section>
        ))}
        {dossier?.cursor ? <DockButton disabled={busy} onClick={() => void showMore()}>{t("Show more")}</DockButton> : null}
      </div>
      </AgentFileMentions>
    </dialog>
  );
}
