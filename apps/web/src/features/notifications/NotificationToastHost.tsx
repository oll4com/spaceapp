import { createElement, lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { ExternalLink, Pin, X } from "../ui-theme/app-icons.js";
import { closeMailView, dismissNotificationToast, notificationJoinUrl, openNotification, openToastsInCenter, useNotificationStore, type NotificationToast } from "./notification-store.js";
import { notificationSourceIcons } from "./notification-source-icons.js";
import { uiSourceLabel, uiText, useAgentLanguage, useUiLanguage } from "../ui-language/ui-language.js";
import { needsYou, needsYouTranslation } from "@space/contracts";
import { NeedsYouPeek } from "../needs-you/NeedsYouPeek.js";
import "./notifications.css";

// The Mail pane's renderer loads with the first mail opened from a notification, not with every page.
const MailThreadDialog = lazy(() => import("../mail-copilot-pane/MailThreadDialog.js").then((module) => ({ default: module.MailThreadDialog })));

/** How long a toast stays when the pin is off; the pointer or keyboard focus on it, or a hidden tab, starts the time over. */
export const TOAST_CLOSE_MS = 5_000;
/** The pin's choice on this device. */
export const TOASTS_KEEP_OPEN_KEY = "space:notifications:keep-open";
function readKeepOpen(): boolean {
  try { return window.localStorage.getItem(TOASTS_KEEP_OPEN_KEY) === "1"; } catch { return false; }
}
function writeKeepOpen(value: boolean): void {
  try { window.localStorage.setItem(TOASTS_KEEP_OPEN_KEY, value ? "1" : "0"); } catch { /* private mode: the choice lasts this toast only */ }
}
function subscribeVisibility(listener: () => void): () => void {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/** Closes by itself unless the pin is on (operator 22/12, over 19/11); a needs-you toast always waits for the operator (13/12). It stays unread in the Center. */
function ToastCard({ toast: { id, notification } }: { toast: NotificationToast }) {
  const { items } = useNotificationStore();
  const language = useUiLanguage();
  // A toast's text is the agents' language, its label and buttons the interface's (operator 2/11 09:51 BKK).
  const agents = useAgentLanguage();
  const [keepOpen, setKeepOpen] = useState(readKeepOpen);
  const [held, setHeld] = useState(false);
  const away = useSyncExternalStore(subscribeVisibility, () => document.hidden);
  const closing = !keepOpen && !held && !away && !needsYou(notification);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => dismissNotificationToast(id), TOAST_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [closing, id]);
  // A needs-you card in the operator's language once the server translated it (notifications/translate.ts; it lands a few seconds after the card).
  const translated = needsYouTranslation(items.find((item) => item.id === id) ?? notification, agents);
  const join = notificationJoinUrl(notification);
  const keepLabel = uiText(language, "Keep notifications open");
  return (
    <aside className={`notification-toast severity-${notification.severity.toLowerCase()}`} role="status" data-notification-id={id}
      onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocus={(event) => { if (event.target.matches(":focus-visible")) setHeld(true); }} onBlur={() => setHeld(false)}>
      <button type="button" className="notification-toast-main" onClick={() => openNotification(notification)}>
        <span className="notification-toast-icon">{createElement(notificationSourceIcons[notification.source], { "aria-hidden": true })}</span>
        <span className="notification-toast-copy">
          <span className="notification-toast-source" lang={language}>{uiSourceLabel(language, notification.source)}</span>
          <strong>{translated?.title ?? notification.title}</strong>
          {notification.body ? <small>{(translated?.body ?? notification.body).slice(0, 160)}</small> : null}
        </span>
      </button>
      <span className="notification-toast-actions">
        <button type="button" className="notification-toast-keep" aria-label={keepLabel} title={keepLabel} aria-pressed={keepOpen}
          onClick={() => { writeKeepOpen(!keepOpen); setKeepOpen(!keepOpen); }}><Pin aria-hidden="true" /></button>
        <button type="button" className="notification-toast-close" aria-label={uiText(language, "Dismiss notification")} onClick={() => dismissNotificationToast(id)}><X aria-hidden="true" /></button>
      </span>
      {join ? <a className="notification-join" href={join} target="_blank" rel="noreferrer noopener"><ExternalLink aria-hidden="true" />{uiText(language, "Join {host}", { host: new URL(join).hostname })}</a> : null}
      {closing ? <span className="notification-toast-time" style={{ animationDuration: `${TOAST_CLOSE_MS}ms` }} aria-hidden="true" /> : null}
    </aside>
  );
}

/** One card at a time (operator 22/12): the newest toast, or the Needs you window while it shows (plan clipboard:ytwWl09xNH0Z); "+N more" opens the
 *  Center. A click opens what it points at (a mail in place). The container is always there, so what lands in it is announced. */
export function NotificationToastHost() {
  const { toasts, mailView } = useNotificationStore();
  const language = useUiLanguage();
  const [peekShown, setPeekShown] = useState(false);
  const shown = peekShown ? [] : toasts.slice(-1);
  const more = toasts.length - shown.length;
  return (
    <>
    <div className="notification-toasts" aria-live="polite">
      {shown.map((toast) => <ToastCard key={`${toast.id}@${toast.shownAt}`} toast={toast} />)}
      {more > 0 ? <button type="button" className="notification-toasts-more" onClick={openToastsInCenter}>{uiText(language, "+{count} more", { count: more })}</button> : null}
      <NeedsYouPeek onShownChange={setPeekShown} />
    </div>
    {mailView ? <Suspense fallback={null}><MailThreadDialog key={`${mailView.account} ${mailView.threadId}`} mail={mailView} onClose={closeMailView} /></Suspense> : null}
    </>
  );
}
