import { heldForNous, needsYou, needsYouTranslation, notificationChannelEnabled, resolveNotificationSettings, type NotificationSettings, type SpaceNotification } from "@space/contracts";
import { api } from "../../api.js";
import { playChime } from "../desktop-widgets/audio-chime.js";
import { readNousFocusEnabled, requestNousFocus } from "../nous-focus/nous-focus-events.js";
import { showDesktopNotification } from "./desktop-notifications.js";
import { agentLanguageNow, uiLanguageNow, uiSourceLabel } from "../ui-language/ui-language.js";
import { notificationToastKey, openNotification, pushNotificationToast } from "./notification-store.js";

/** The user's "Show notifications" kill switch (Settings → Notifications): no toast, chime or desktop pop-up. */
export function notificationsSuppressed(): boolean {
  return typeof document !== "undefined" && document.documentElement.getAttribute("data-suppress-notifications") === "true";
}

/**
 * A needs-you card's desktop pop-up in the agents' language (its source label in the interface's). The server translates the card a few seconds after raising it
 * (notifications/translate.ts), so a pop-up without its translation waits for it, read again up to three times 4 s apart, then goes as written.
 */
async function needsYouPopup(notification: SpaceNotification): Promise<void> {
  const language = agentLanguageNow();
  let record = notification;
  for (let tries = 0; language !== "en" && !needsYouTranslation(record, language) && tries < 3; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    record = (await api.notification(notification.id).catch(() => null))?.notification ?? record;
  }
  const translated = needsYouTranslation(record, language);
  showDesktopNotification({ title: `${uiSourceLabel(uiLanguageNow(), record.source)}: ${translated?.title ?? record.title}`, body: translated?.body ?? record.body, tag: record.id,
    onClick: () => openNotification(record) });
}

/** Delivers new notifications in this tab: toast and chime in the foreground, a desktop notification in the background. */
export function deliverNotifications(notifications: SpaceNotification[], settings: NotificationSettings | null | undefined): void {
  if (!notifications.length || notificationsSuppressed()) return;
  const channels = resolveNotificationSettings(settings);
  let chimed = false;
  const shown = new Set<string>();
  const toasts: SpaceNotification[] = [];
  // Every new record (until 31/10 the newest 5 of a refresh); one toast a pane (below) merges a burst.
  for (const notification of notifications) {
    if (!notificationChannelEnabled(channels, notification.source, "inApp")) continue;
    // Held for the operator's morning (quiet hours): listed in the Notification Center, no pop-up, chime or desktop alert.
    if (typeof notification.payload?.heldUntil === "string" && Date.parse(notification.payload.heldUntil) > Date.now()) continue;
    // A copilot's question held for Nous (Ask Last step 7): no banner, toast or pop-up until Nous lets it through (its release re-alerts it).
    if (heldForNous(notification)) continue;
    // Newest first: only the newest record of a pane in this batch is shown.
    if (shown.has(notificationToastKey(notification))) continue;
    shown.add(notificationToastKey(notification));
    const title = `${uiSourceLabel(uiLanguageNow(), notification.source)}: ${notification.title}`;
    // Needs you (operator request 2026-10-24): a request on a pane brings the operator there (the banner, Go now / Not now) instead of a toast;
    // the same record gets no second alert here. A hidden tab gets the desktop pop-up only (its click goes at once) and the banner once it is
    // visible again (NousFocus offers the newest open record); the device setting off keeps today's toast.
    if (needsYou(notification) && readNousFocusEnabled()) {
      if (document.visibilityState === "visible") requestNousFocus({ roomId: notification.roomId!, paneId: notification.paneId!, immediate: false, notification });
      else if (notificationChannelEnabled(channels, notification.source, "desktop")) void needsYouPopup(notification);
      if (channels.channels.sound && !chimed && notification.severity !== "INFO") { playChime("notification"); chimed = true; }
      continue;
    }
    const shownOnDesktop = notificationChannelEnabled(channels, notification.source, "desktop")
      && showDesktopNotification({ title, body: notification.body, tag: notification.id, onClick: () => openNotification(notification) });
    if (!shownOnDesktop && channels.channels.toast) toasts.push(notification);
    if (channels.channels.sound && !chimed && notification.severity !== "INFO") { playChime("notification"); chimed = true; }
  }
  // The batch comes newest first; pushed oldest first, the newest is the card on screen.
  for (const toast of toasts.reverse()) pushNotificationToast(toast);
}
