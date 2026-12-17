import { useCallback, useEffect, useRef, useState } from "react";
import type { MailThread, MailThreadAction } from "@space/contracts";
import { api } from "../../api.js";
import { Archive, Bot, Maximize2, Minimize2, Pencil, Star, Undo2, X } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { MessageCard, mailTime, participantLabel } from "./MailClient.js";
import "../copilot-kit/copilot-pane.css";
import "./mail-copilot-pane.css";

export interface MailThreadRef { paneId: string | undefined; account: string; threadId: string; title: string }

/** Where the dialog's maximize/restore choice is kept on this device (operator 3/12 nous_msg:edee23faf5e547cca6a78327). */
export const MAIL_VIEW_MAXIMIZED_KEY = "space:mail-view:maximized";
/** How long "Archived · Undo" stays before the dialog is gone (the Mail pane's snackbar time). */
export const MAIL_VIEW_UNDO_MS = 6_000;
const NOTICE_MS = 5_000;
/** How long a rate-limited read keeps retrying before the dialog says so (backoff 2, 4, 8, 16, 30 s). */
export const MAIL_VIEW_RETRY_BUDGET_MS = 60_000;
type ModifyKind = "star" | "inbox";

/** Gmail's per-user quota (429, rateLimitExceeded, the API's CONFLICT "rate limit"): clears within a minute. */
export function isMailRateLimit(cause: unknown): boolean {
  if ((cause as { status?: number })?.status === 429) return true;
  return /rate ?limit|quota exceeded/i.test(cause instanceof Error ? cause.message : String(cause));
}
/** The wait before retry n: the server's Retry-After when it sent one, else doubling from 2 s, at most 30 s. */
function retryWaitMs(cause: unknown, attempt: number): number {
  const seconds = Number((cause as { details?: { retryAfterSeconds?: unknown } })?.details?.retryAfterSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Math.min(2000 * 2 ** attempt, 30_000);
}
/** Never Gmail's or the API's raw text to the operator. */
function failureText(cause: unknown, fallback: string): string {
  return isMailRateLimit(cause) ? "Gmail is busy right now. Try again in a minute." : fallback;
}

function readMaximized(): boolean {
  try { return window.localStorage.getItem(MAIL_VIEW_MAXIMIZED_KEY) === "1"; } catch { return false; }
}
function writeMaximized(value: boolean): void {
  try { window.localStorage.setItem(MAIL_VIEW_MAXIMIZED_KEY, value ? "1" : "0"); } catch { /* private mode: the choice lasts this dialog only */ }
}

/**
 * A mail notification's thread, read where the operator is (operator 19/11, nous_msg:8c3a737937b14ac089e5a7e6: «απλα να μπορώ να δω το εμαιλ που
 * στειλαμε», not the Mail pane): no room or pane changes. The newest message and the newest one the account itself sent open expanded.
 * Operator 3/12 (nous_msg:edee23faf5e547cca6a78327): it maximizes, archives (with Undo), stars and goes to the Mail Copilot with or without a note;
 * each action shows at once and runs in the background.
 */
export function MailThreadDialog({ mail, onClose }: { mail: MailThreadRef; onClose(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const dialog = useRef<HTMLDialogElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const [paneId, setPaneId] = useState(mail.paneId);
  const [thread, setThread] = useState<MailThread | null>(null);
  // "busy": the retries for Gmail's rate limit ran out; "failed": any other failure.
  const [load, setLoad] = useState<"loading" | "waiting" | "busy" | "failed">("loading");
  const shown = useRef(false);
  const [reload, setReload] = useState(0);
  const [images, setImages] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [maximized, setMaximized] = useState(readMaximized);
  const [starred, setStarred] = useState<boolean | null>(null);
  const [inInbox, setInInbox] = useState(true);
  const [archived, setArchived] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  // The archive closes the dialog only once Undo's time is over AND Gmail took it.
  const [archiveLanded, setArchiveLanded] = useState(false);
  const [undoTimeOver, setUndoTimeOver] = useState(false);
  const archivedRef = useRef(false);
  archivedRef.current = archived;
  // Gmail changes of this thread run one after another, so an Undo never overtakes the archive it undoes.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  // A failure reverts only when no newer change of the same kind followed it.
  const latest = useRef<Record<ModifyKind, number>>({ star: 0, inbox: 0 });
  const labelsLoaded = useRef(false);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    // Undo takes the focus only after the modal is closed: while it is open nothing outside it can be focused.
    if (archived) { if (node.open) { if (typeof node.close === "function") node.close(); else node.removeAttribute("open"); } undoButton.current?.focus(); return; }
    try { if (!node.open) { if (typeof node.showModal === "function") node.showModal(); else node.setAttribute("open", ""); } } catch { node.setAttribute("open", ""); }
  }, [archived]);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const started = Date.now();
    setLoad("loading");
    const read = (attempt: number): void => void api.mailThread(paneId, mail.account, mail.threadId, images).then(({ thread: loaded }) => {
      if (cancelled) return;
      shown.current = true;
      setThread(loaded);
      // Labels come from the first load; a reload for images must not undo what the operator just did.
      if (!labelsLoaded.current) {
        labelsLoaded.current = true;
        setStarred(loaded.messages.some((message) => message.starred || message.labelIds.includes("STARRED")));
        setInInbox(loaded.messages.some((message) => message.labelIds.includes("INBOX")));
        // Opening a mail here reads it too (17/12); a read-only Gmail account refuses, which only goes to the console.
        if (loaded.messages.some((message) => message.unread)) void api.modifyMailThread(paneId, mail.threadId, { account: mail.account, action: "read" })
          .catch((caught: unknown) => console.warn("[mail-pane] mark read failed", { account: mail.account, threadId: mail.threadId, message: caught instanceof Error ? caught.message : String(caught) }));
      }
      const sent = loaded.messages.findLast((message) => message.from.address.toLowerCase() === mail.account.toLowerCase());
      setExpanded((current) => current.size ? current : new Set([loaded.messages.at(-1)?.messageId, sent?.messageId].filter((id): id is string => Boolean(id))));
    }, (cause: unknown) => {
      if (cancelled) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      // The Mail Copilot pane that raised the notification was removed: the mailbox is the owner's, so read it without the pane.
      if (paneId && (cause as { status?: number }).status === 404 && /\bpane\b.*\bnot found\b/i.test(message)) { setPaneId(undefined); return; }
      const left = MAIL_VIEW_RETRY_BUDGET_MS - (Date.now() - started);
      if (isMailRateLimit(cause) && left > 0) {
        setLoad("waiting");
        timer = window.setTimeout(() => read(attempt + 1), Math.min(retryWaitMs(cause, attempt), left));
        return;
      }
      // A reload for images keeps the mail on screen and says why the images did not come.
      if (shown.current) setNotice({ text: uiText(language, failureText(cause, "The images could not be loaded.")), error: true });
      setLoad(isMailRateLimit(cause) ? "busy" : "failed");
    });
    read(0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [paneId, mail.account, mail.threadId, images, reload]); // eslint-disable-line react-hooks/exhaustive-deps -- language only words a notice
  // "Conversation archived · Undo" stays its time, then the dialog is gone.
  useEffect(() => {
    if (!archived) return;
    const timer = window.setTimeout(() => setUndoTimeOver(true), MAIL_VIEW_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [archived]);
  useEffect(() => {
    if (archived && archiveLanded && undoTimeOver) onClose();
  }, [archived, archiveLanded, undoTimeOver, onClose]);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice((current) => current === notice ? null : current), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const modify = useCallback((kind: ModifyKind, action: MailThreadAction["action"], revert: () => void, landed?: () => void) => {
    const id = ++latest.current[kind];
    const run = queue.current.then(() => api.modifyMailThread(paneId, mail.threadId, { account: mail.account, action }));
    queue.current = run.catch(() => undefined);
    run.then(() => { if (latest.current[kind] === id) landed?.(); }, (cause: unknown) => {
      if (latest.current[kind] !== id) return;
      revert();
      setNotice({ text: uiText(language, failureText(cause, "The action failed.")), error: true });
    });
  }, [language, mail.account, paneId, mail.threadId]);

  const toggleMaximized = () => setMaximized((current) => { writeMaximized(!current); return !current; });
  const toggleStar = () => {
    if (starred === null) return;
    const next = !starred;
    setStarred(next);
    setNotice(null);
    modify("star", next ? "star" : "unstar", () => setStarred(!next));
  };
  const archive = () => {
    setNotice(null);
    setNoteOpen(false);
    setArchiveLanded(false);
    setUndoTimeOver(false);
    setArchived(true);
    setInInbox(false);
    modify("inbox", "archive", () => { setArchived(false); setInInbox(true); }, () => setArchiveLanded(true));
  };
  const undoArchive = () => {
    setArchived(false);
    setInInbox(true);
    modify("inbox", "unarchive", () => setInInbox(false));
  };
  const moveToInbox = () => {
    setNotice(null);
    setInInbox(true);
    modify("inbox", "unarchive", () => setInInbox(false));
  };
  const openNote = () => setNoteOpen((open) => { if (!open) setNotice(null); return !open; });
  // Send to agent: the Mail Copilot's "Send to AI" path (the thread and account go with it); the note is optional.
  const sendToAgent = (withNote: string) => {
    if (!paneId || sending) return;
    const trimmed = withNote.trim();
    setSending(true);
    setNoteOpen(false);
    setNotice({ text: uiText(language, "Sending to Mail Copilot…"), error: false });
    api.requestMailFix(paneId, { account: mail.account, threadId: mail.threadId, ...(trimmed ? { note: trimmed } : {}) }).then((result) => {
      setNote("");
      setNotice({ text: uiText(language, result.runStarted ? "Sent to Mail Copilot: it works on this mail now." : "Sent to Mail Copilot: it works on this mail when its run starts."), error: false });
    }, (cause: unknown) => {
      // The instructions stay so a retry does not mean typing them again.
      if (trimmed) setNoteOpen(true);
      setNotice({ text: uiText(language, failureText(cause, "The mail could not be sent to the copilot.")), error: true });
    }).finally(() => setSending(false));
  };

  // The notification's text: its first line (the subject) heads the dialog, the rest (summary, what to do) is a folded note.
  const [firstLine = "", ...restLines] = mail.title.trim().split(/\r?\n/);
  const subject = thread?.subject || firstLine;
  // Once the thread is read, text that does not start with its subject (a reply's "Re: …", a rule's "Sent to the copilot …") stays whole.
  const fullTitle = mail.title.trim();
  const noteText = (!thread?.subject ? restLines.join("\n") : fullTitle.startsWith(thread.subject) ? fullTitle.slice(thread.subject.length) : fullTitle)
    .replace(/^[\s—–:-]+/, "").trim();
  const newest = thread?.messages.at(-1);
  // A conversation of only the account's own sent mail never was in the inbox: no Move to Inbox for it.
  const sentOnly = Boolean(thread?.messages.length) && Boolean(thread?.messages.every((message) => message.labelIds.includes("SENT") && !message.labelIds.includes("INBOX")));
  const toggle = (id: string) => setExpanded((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  return (
    <>
      <dialog ref={dialog} className={`jc-launch mc-camp-full mc-mail-view${maximized ? " maximized" : ""}`} aria-label={subject}
        onCancel={(event) => { event.preventDefault(); if (noteOpen) setNoteOpen(false); else onClose(); }} onClose={() => { if (!archivedRef.current) onClose(); }}
        onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div className="mc-camp-full-head mc-mail-view-head">
          <div className="mc-mail-view-title">
            <h2 title={subject}>{subject}</h2>
            <div className="mc-thread-meta">
              {newest ? <>
                <span className="mc-mail-view-people">{participantLabel(newest.from)}{newest.to.length ? ` → ${newest.to.map(participantLabel).join(", ")}` : ""}</span>
                <time dateTime={newest.receivedAt ?? undefined} title={newest.receivedAt ?? undefined}>{mailTime(newest.receivedAt)}</time>
              </> : <span>{mail.account}</span>}
            </div>
            {noteText ? <details className="mc-mail-view-note"><summary>{noteText}</summary></details> : null}
          </div>
          <div className="mc-mail-view-actions" role="group" aria-label={t("Mail actions")}>
            <button type="button" className={`jc-icon-button mc-star-button${starred ? " on" : ""}`} aria-label={t(starred ? "Unstar" : "Star")} title={t(starred ? "Unstar" : "Star")}
              aria-pressed={Boolean(starred)} disabled={starred === null} onClick={toggleStar}><Star aria-hidden="true" /></button>
            {inInbox
              ? <button type="button" className="jc-icon-button" aria-label={t("Archive")} title={t("Archive")} disabled={!thread} onClick={archive}><Archive aria-hidden="true" /></button>
              : sentOnly ? null
                : <button type="button" className="jc-icon-button" aria-label={t("Move to Inbox")} title={t("Move to Inbox")} disabled={!thread} onClick={moveToInbox}><Undo2 aria-hidden="true" /></button>}
            {paneId ? <>
              <button type="button" className="jc-icon-button" aria-label={t("Send to agent")} title={t("Send to Mail Copilot as it is")} disabled={sending} onClick={() => sendToAgent("")}><Bot aria-hidden="true" /></button>
              <button type="button" className={`jc-icon-button${noteOpen ? " selected" : ""}`} aria-label={t("Send to agent with instructions")} title={t("Send to agent with instructions")}
                aria-expanded={noteOpen} disabled={sending} onClick={openNote}><Pencil aria-hidden="true" /></button>
            </> : null}
            <button type="button" className="jc-icon-button" aria-label={t(maximized ? "Restore size" : "Maximize")} title={t(maximized ? "Restore size" : "Maximize")}
              aria-pressed={maximized} onClick={toggleMaximized}>{maximized ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</button>
            <button type="button" className="jc-icon-button" aria-label={t("Close")} title={t("Close")} onClick={onClose}><X aria-hidden="true" /></button>
          </div>
        </div>
        <div className="mc-mail-view-body">
          {thread ? thread.messages.map((message) => (
            <MessageCard key={message.messageId} message={message} paneId={paneId} expanded={expanded.has(message.messageId)}
              onToggle={() => toggle(message.messageId)} onLoadImages={() => { setImages(true); setReload((count) => count + 1); }} />
          )) : load === "busy" || load === "failed" ? (
            <div className="mc-mail-view-state" role="alert">
              <p>{t(load === "busy" ? "The mail could not be loaded. Gmail may be busy; try again in a minute." : "The mail could not be loaded.")}</p>
              <div className="jc-actions">
                <button type="button" className="jc-button primary" onClick={() => setReload((count) => count + 1)}>{t("Retry")}</button>
                <a className="jc-button ghost" href={`https://mail.google.com/mail/u/${encodeURIComponent(mail.account)}/#all/${encodeURIComponent(mail.threadId)}`} target="_blank" rel="noreferrer">{t("Open in Gmail")}</a>
              </div>
            </div>
          ) : <p className="mc-mail-view-state jc-muted" role="status">{t(load === "waiting" ? "Loading… (Gmail asks for a short wait)" : "Loading…")}</p>}
        </div>
        {noteOpen ? (
          <form className="mc-fix-sheet" aria-label={t("Send to agent")} onSubmit={(event) => { event.preventDefault(); sendToAgent(note); }}>
            <strong><Bot aria-hidden="true" /> {t("Send to agent")}</strong>
            <span className="jc-muted">{t("Mail Copilot gets this conversation and your instructions.")}</span>
            {notice?.error ? <p className="mc-mail-view-sheet-error" role="alert">{notice.text}</p> : null}
            <textarea rows={3} value={note} maxLength={2000} autoFocus placeholder={t("What should the agent do with it? (optional)")} aria-label={t("Instructions for the agent")}
              onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); sendToAgent(note); } }} />
            <div className="jc-actions">
              <button type="submit" className="jc-button primary" disabled={sending}>{t("Send")}</button>
              <button type="button" className="jc-button ghost" onClick={() => setNoteOpen(false)}>{t("Cancel")}</button>
            </div>
          </form>
        ) : null}
        {/* With the instructions box open an error shows inside it; the box would cover the floating notice. */}
        {notice && !(noteOpen && notice.error) ? (
          <div className={`mc-mail-view-notice${notice.error ? " error" : ""}`} role={notice.error ? "alert" : "status"}>
            <span>{notice.text}</span>
            {notice.error ? <button type="button" className="jc-icon-button" aria-label={t("Dismiss notice")} title={t("Dismiss notice")} onClick={() => setNotice(null)}><X aria-hidden="true" /></button> : null}
          </div>
        ) : null}
      </dialog>
      {archived ? (
        <div className="mc-snackbar mc-mail-view-snackbar" role="status">
          <span>{t("Conversation archived")}</span>
          <button ref={undoButton} type="button" onClick={undoArchive}>{t("Undo")}</button>
        </div>
      ) : null}
    </>
  );
}
