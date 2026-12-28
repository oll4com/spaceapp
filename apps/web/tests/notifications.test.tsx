import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTIFICATION_SOURCES, needsYouCardTexts, type Pane, type SpaceNotification } from "@space/contracts";
import { notificationRow } from "../src/features/notifications/NotificationRow.js";
import { NotificationCenterDock } from "../src/features/notifications/NotificationCenterDock.js";
import { NotificationSettingsCard } from "../src/features/notifications/NotificationSettingsCard.js";
import { NotificationToastHost, TOAST_CLOSE_MS, TOASTS_KEEP_OPEN_KEY } from "../src/features/notifications/NotificationToastHost.js";
import { deliverNotifications } from "../src/features/notifications/notification-delivery.js";
import { desktopNotificationPermission, setDesktopNotifications, showDesktopNotification, subscribeNativeNotificationOpen, subscribePushTokenRegistration } from "../src/features/notifications/desktop-notifications.js";
import {
  ingestNotificationStreamPayload, notificationsBadge, openNotification, peekNotificationStore, pushNotificationToast, refreshNotifications, resetNotificationStore, setNotificationDeliveryHandler, setNotificationNavigator, subscribeNotificationStore
} from "../src/features/notifications/notification-store.js";
import { consumeDoneView, consumeUpdatesView } from "../src/features/nous/nous-done-events.js";
import { consumeNeedsYouView } from "../src/features/needs-you/needs-you-view.js";
import { writeHiddenDockIds } from "../src/features/docks/use-docks-visibility.js";
import { workspaceRoomActivity } from "../src/features/ui-theme/workspace-room-filter.js";
import { NOUS_FOCUS_EVENT, writeNousFocusEnabled, type NousFocusDetail } from "../src/features/nous-focus/nous-focus-events.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { announceAgentLanguage, announceUiLanguage } from "../src/features/ui-language/ui-language.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const apiMock = vi.hoisted(() => ({
  notificationsPending: vi.fn(), notifications: vi.fn(), notification: vi.fn(), markNotificationRead: vi.fn(), ackNotification: vi.fn(), answerNotification: vi.fn(async () => ({ display: "Done, all good" })), readAllNotifications: vi.fn(), testNotification: vi.fn(),
  registerPushDevice: vi.fn(), removePushDevice: vi.fn(), userSettings: vi.fn(), updateUserSettings: vi.fn(), mailThread: vi.fn(), mailAttachmentUrl: vi.fn(() => "#"),
  inbox: vi.fn(async () => { throw new Error("No inbox route in these tests") }),
  artifacts: vi.fn(async () => ({ data: [], pagination: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 } }))
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));
const chimeMock = vi.hoisted(() => ({ playChime: vi.fn() }));
vi.mock("../src/features/desktop-widgets/audio-chime.js", () => chimeMock);

const now = new Date().toISOString();
function notification(id: string, overrides: Partial<SpaceNotification> = {}): SpaceNotification {
  return { id: `notification:${id}`, ownerUserId: "user:me", roomId: "room:1", paneId: "pane:mail", source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "ATTENTION", title: "Anna Papadopoulou",
    body: "Invoice #4521 — please find attached", link: { roomId: "room:1", paneId: "pane:mail", target: "thread:me@gmail.com:t1" }, dedupeKey: null, status: "OPEN", payload: {},
    createdAt: now, updatedAt: now, readAt: null, ackedAt: null, resolvedAt: null, ...overrides };
}
function pending(items: SpaceNotification[]) {
  const open = items.filter((item) => item.status === "OPEN");
  const count = (key: (item: SpaceNotification) => string | null, from = open) => from.reduce<Record<string, number>>((out, item) => { const value = key(item); if (value) out[value] = (out[value] ?? 0) + 1; return out; }, {});
  return { total: open.length, bySource: count((item) => item.source), byRoom: count((item) => item.roomId, open.filter((item) => item.severity !== "INFO")), byPane: count((item) => item.paneId), latest: open };
}

describe("Space notifications (web)", () => {
  it("opens a completion in Done without requesting a pane focus visit", async () => {
    const navigate = vi.fn();
    const focused = vi.fn();
    setNotificationNavigator(navigate);
    window.addEventListener(NOUS_FOCUS_EVENT, focused);
    try {
      openNotification(notification("done", { source: "NOUS", kind: "REQUEST_DONE", roomId: null, paneId: null, link: { surface: "nous", target: "done" } }));
      expect(consumeDoneView()).toBe(true);
      expect(navigate).toHaveBeenCalledWith({ surface: "nous", target: "done" }, expect.anything());
      expect(focused).not.toHaveBeenCalled();
      await waitFor(() => expect(apiMock.markNotificationRead).toHaveBeenCalled());
    } finally { window.removeEventListener(NOUS_FOCUS_EVENT, focused); }
  });
  beforeEach(() => {
    vi.clearAllMocks();
    document.documentElement.removeAttribute("data-suppress-notifications");
    resetNotificationStore("user:me");
    apiMock.markNotificationRead.mockResolvedValue({});
    apiMock.ackNotification.mockResolvedValue({});
    apiMock.readAllNotifications.mockResolvedValue({ read: 1 });
    apiMock.updateUserSettings.mockResolvedValue({});
    apiMock.userSettings.mockResolvedValue({ notifications: null });
  });
  afterEach(() => { cleanup(); setNotificationNavigator(null); setNotificationDeliveryHandler(null); });

  it("offers a retry when the first read fails instead of loading forever", async () => {
    apiMock.notificationsPending.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(pending([]));
    apiMock.notifications.mockResolvedValue({ notifications: [] });
    render(<NotificationCenterDock />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("All caught up")).toBeTruthy();
    expect(screen.queryByText("Notifications could not be loaded")).toBeNull();
  });

  it("loads what waits, delivers only records that are new after the first load, and ignores other users' stream events", async () => {
    const first = [notification("a")];
    apiMock.notificationsPending.mockResolvedValue(pending(first));
    apiMock.notifications.mockResolvedValue({ notifications: first });
    const delivered = vi.fn();
    setNotificationDeliveryHandler(delivered);
    await refreshNotifications();
    expect(peekNotificationStore().pending.total).toBe(1);
    expect(delivered).not.toHaveBeenCalled();
    const second = [notification("b"), ...first];
    apiMock.notificationsPending.mockResolvedValue(pending(second));
    apiMock.notifications.mockResolvedValue({ notifications: second });
    vi.useFakeTimers();
    ingestNotificationStreamPayload({ notificationId: "notification:x", ownerUserId: "user:other", source: "SYSTEM", kind: "TEST", severity: "INFO", status: "OPEN", roomId: null, paneId: null });
    await vi.advanceTimersByTimeAsync(400);
    expect(apiMock.notificationsPending).toHaveBeenCalledTimes(1);
    ingestNotificationStreamPayload({ notificationId: "notification:b", ownerUserId: "user:me", source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "ATTENTION", status: "OPEN", roomId: "room:1", paneId: "pane:mail" });
    await vi.advanceTimersByTimeAsync(400);
    vi.useRealTimers();
    await waitFor(() => expect(delivered).toHaveBeenCalledWith([expect.objectContaining({ id: "notification:b" })]));
    expect(peekNotificationStore().pending.byRoom).toEqual({ "room:1": 2 });
    // Rooms with open notifications count as needing attention.
    expect(workspaceRoomActivity([], {}, 0, 2).attention).toBe(true);
    expect(workspaceRoomActivity([], {}, 0, 0).attention).toBe(false);
    expect(workspaceRoomActivity([], {}, 0, 2)).toMatchObject({ reasons: ["2 waiting for you"], urgent: false, paneId: null });
    const failed = { id: "pane:f", title: "Felix", status: "ERROR", isClosed: false } as Pane;
    expect(workspaceRoomActivity([failed], {}, 0, 1, [{ title: "Reply to Bruno", priority: "ATTENTION", refs: { paneId: "pane:t" } }]))
      .toMatchObject({ reasons: ["Felix: failed", "Reply to Bruno"], urgent: true, paneId: "pane:f" });
  });

  it("a timed refresh with the same answer notifies no one (the Nous tabs page again on every store change); a change or an action's refresh does", async () => {
    let items = [notification("same")];
    apiMock.notificationsPending.mockImplementation(async () => structuredClone(pending(items)));
    apiMock.notifications.mockImplementation(async () => ({ notifications: structuredClone(items) }));
    await refreshNotifications();
    const before = peekNotificationStore();
    const listener = vi.fn();
    const stop = subscribeNotificationStore(listener);
    await refreshNotifications({ ifChanged: true });
    expect(peekNotificationStore()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    await refreshNotifications();
    expect(listener).toHaveBeenCalledTimes(1);
    items = [notification("same", { status: "READ" })];
    await refreshNotifications({ ifChanged: true });
    expect(peekNotificationStore().items[0]?.status).toBe("READ");
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("between full reads asks only for what changed since the newest change it holds and merges it in order", async () => {
    resetNotificationStore("user:me");
    const old = notification("old", { createdAt: "2026-12-18T07:00:00.000Z", updatedAt: "2026-12-18T07:00:00.000Z" });
    const read = notification("read", { createdAt: "2026-12-18T07:05:00.000Z", updatedAt: "2026-12-18T07:06:00.000Z" });
    apiMock.notificationsPending.mockResolvedValue(pending([]));
    apiMock.notifications.mockResolvedValueOnce({ notifications: [read, old] });
    await refreshNotifications();
    expect(apiMock.notifications).toHaveBeenLastCalledWith({ status: "ALL", limit: 100 });
    const fresh = notification("fresh", { createdAt: "2026-12-18T07:10:00.000Z", updatedAt: "2026-12-18T07:10:00.000Z" });
    apiMock.notifications.mockResolvedValueOnce({ notifications: [fresh, { ...old, status: "ACKED", updatedAt: "2026-12-18T07:10:00.000Z" }] });
    await refreshNotifications();
    expect(apiMock.notifications).toHaveBeenLastCalledWith({ status: "ALL", limit: 100, updatedSince: "2026-12-18T07:06:00.000Z" });
    expect(peekNotificationStore().items.map((item) => [item.id, item.status])).toEqual([["notification:fresh", "OPEN"], ["notification:read", "OPEN"], ["notification:old", "ACKED"]]);
  });

  it("an answered card that comes back ACKED from a changes-only read leaves the unread dock (CHECK3 18/12)", async () => {
    const card = notification("card", { source: "NOUS", kind: "NEEDS_HANDS", status: "READ", title: "Upwork needs you", dedupeKey: "nous:pane:pane:mail" });
    apiMock.notificationsPending.mockResolvedValue({ ...pending([card]), total: 1, latest: [card] });
    apiMock.notifications.mockResolvedValue({ notifications: [card] });
    render(<NotificationCenterDock />);
    expect(await screen.findByText("Upwork needs you")).toBeTruthy();
    apiMock.notificationsPending.mockResolvedValue({ ...pending([]), total: 0, latest: [] });
    apiMock.notifications.mockResolvedValue({ notifications: [{ ...card, status: "ACKED", updatedAt: new Date(Date.parse(card.updatedAt) + 1000).toISOString() }] });
    await act(async () => { await refreshNotifications(); });
    expect(apiMock.notifications).toHaveBeenLastCalledWith(expect.objectContaining({ updatedSince: card.updatedAt }));
    await waitFor(() => expect(screen.queryByText("Upwork needs you")).toBeNull());
  });

  it("a card answered on another client leaves its toast at the next refresh (spec v2 §7, plan clipboard:aE7U1J_gU9OV step 4)", async () => {
    let items = [notification("elsewhere"), notification("kept", { paneId: "pane:other" })];
    apiMock.notificationsPending.mockImplementation(async () => structuredClone(pending(items)));
    apiMock.notifications.mockImplementation(async () => ({ notifications: structuredClone(items) }));
    await refreshNotifications();
    for (const item of items) pushNotificationToast(item);
    items = [notification("elsewhere", { status: "ACKED" }), notification("kept", { paneId: "pane:other", status: "READ" })];
    await refreshNotifications({ ifChanged: true });
    expect(peekNotificationStore().toasts.map((toast) => toast.id)).toEqual(["notification:kept"]);
  });

  it("delivers a needs-you request on a pane as the focus banner instead of a toast, with one chime; the device setting off keeps the toast (operator request 2026-10-24)", async () => {
    installSpaceRuntime(liveRuntime);
    writeNousFocusEnabled(true);
    apiMock.notificationsPending.mockResolvedValue(pending([]));
    apiMock.notifications.mockResolvedValue({ notifications: [] });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    render(<NotificationToastHost />);
    const focused: NousFocusDetail[] = [];
    const onFocus = (event: Event) => focused.push((event as CustomEvent<NousFocusDetail>).detail);
    window.addEventListener(NOUS_FOCUS_EVENT, onFocus);
    const question = notification("q", { source: "JOB_COPILOT", kind: "QUESTION", title: "Which CV?", paneId: "pane:job", dedupeKey: "job-apply:question:1" });
    act(() => { deliverNotifications([question, notification("mail", { severity: "INFO", title: "Newsletter", paneId: "pane:news" })], null); });
    expect(focused).toEqual([{ roomId: "room:1", paneId: "pane:job", immediate: false, notification: question }]);
    expect(screen.queryByText("Which CV?")).toBeNull();
    expect(await screen.findByText("Newsletter")).toBeTruthy();
    expect(chimeMock.playChime).toHaveBeenCalledTimes(1);
    writeNousFocusEnabled(false);
    act(() => { deliverNotifications([notification("q2", { source: "JOB_COPILOT", kind: "QUESTION", title: "Which cover letter?", paneId: "pane:job2", dedupeKey: "job-apply:question:2" })], null); });
    window.removeEventListener(NOUS_FOCUS_EVENT, onFocus);
    expect(focused).toHaveLength(1);
    expect(await screen.findByText("Which cover letter?")).toBeTruthy();
    writeNousFocusEnabled(true);
  });

  it("delivers a toast and one chime in the foreground, nothing while suppressed, and a click opens the target", async () => {
    const navigate = vi.fn();
    setNotificationNavigator(navigate);
    apiMock.notificationsPending.mockResolvedValue(pending([]));
    apiMock.notifications.mockResolvedValue({ notifications: [] });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    render(<NotificationToastHost />);
    act(() => { deliverNotifications([notification("a"), notification("b", { severity: "INFO", title: "Newsletter", paneId: "pane:news" })], null); });
    expect(await screen.findByText("Anna Papadopoulou")).toBeTruthy();
    expect(screen.queryByText("Newsletter")).toBeNull();
    expect(screen.getByRole("button", { name: "+1 more" })).toBeTruthy();
    expect(chimeMock.playChime).toHaveBeenCalledTimes(1);
    expect(chimeMock.playChime).toHaveBeenCalledWith("notification");
    // A mail's toast shows that mail where the operator is, not the Mail pane (operator 19/11 nous_msg:8c3a737937b14ac089e5a7e6).
    const message = { messageId: "m2", threadId: "t1", account: "me@gmail.com", from: { name: "Me", address: "me@gmail.com" }, to: [{ name: "", address: "anna@example.com" }], cc: [],
      subject: "Re: Invoice #4521", receivedAt: now, text: "Thanks Anna, paid today.", html: null, unread: false, starred: false, labelIds: ["INBOX"], blockedImages: false, attachments: [] };
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Re: Invoice #4521", messages: [message] } });
    fireEvent.click(screen.getByText("Anna Papadopoulou"));
    expect(navigate).not.toHaveBeenCalled();
    const viewer = await screen.findByRole("dialog", { name: "Re: Invoice #4521" });
    expect(apiMock.mailThread).toHaveBeenCalledWith("pane:mail", "me@gmail.com", "t1", false);
    expect(within(viewer).getByText("Thanks Anna, paid today.")).toBeTruthy();
    await waitFor(() => expect(apiMock.markNotificationRead).toHaveBeenCalledWith("notification:a"));
    await waitFor(() => expect(screen.queryByText("Anna Papadopoulou")).toBeNull());
    fireEvent.click(within(viewer).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    document.documentElement.setAttribute("data-suppress-notifications", "true");
    act(() => { deliverNotifications([notification("c")], null); });
    expect(screen.queryByText(/Anna/)).toBeNull();
    expect(chimeMock.playChime).toHaveBeenCalledTimes(1);
    // A source turned down in the settings delivers nothing either.
    document.documentElement.removeAttribute("data-suppress-notifications");
    act(() => { deliverNotifications([notification("d")], { channels: { inApp: true, toast: true, sound: true, desktop: true, telegram: true, push: true }, perSource: { MAIL_COPILOT: { inApp: false } }, quietHours: { enabled: true, start: "23:00", end: "09:00" }, appointmentReminders: { enabled: true, leadMinutes: [60] } }); });
    expect(screen.queryByText(/Anna/)).toBeNull();
    // Held for the operator's morning (quiet hours, plan clipboard:9XSwTPyxXP1W): no toast or chime until then.
    act(() => { deliverNotifications([notification("e", { payload: { heldUntil: new Date(Date.now() + 3_600_000).toISOString() } })], null); });
    expect(screen.queryByText(/Anna/)).toBeNull();
    // A copilot question held for Nous (Ask Last step 7): nothing until its release re-alerts it.
    act(() => { deliverNotifications([notification("f", { payload: { heldForNous: { until: new Date(Date.now() + 3_600_000).toISOString() } } })], null); });
    expect(screen.queryByText(/Anna/)).toBeNull();
    expect(chimeMock.playChime).toHaveBeenCalledTimes(1);
  });

  it("shows one toast per pane (the newest replaces the rest) and with the pin on keeps it until its X (operator 22/12)", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.useFakeTimers();
    window.localStorage.setItem(TOASTS_KEEP_OPEN_KEY, "1");
    try {
      render(<NotificationToastHost />);
      // One Job Copilot moment: its question and the browser handoff arrive together with an older question, newest first.
      const pane = { roomId: "room:1", paneId: "pane:job" };
      act(() => { deliverNotifications([
        notification("q2", { ...pane, source: "JOB_COPILOT", title: "Job Copilot 16 needs you", body: "Needs you: captcha" }),
        notification("handoff", { ...pane, source: "BROWSER_HANDOFF", title: "The browser needs you" }),
        notification("q1", { ...pane, source: "JOB_COPILOT", title: "Older question" }),
        notification("mail")
      ], null); });
      expect(peekNotificationStore().toasts.map((toast) => toast.id)).toEqual(["notification:mail", "notification:q2"]);
      expect(screen.getByText("Job Copilot 16 needs you")).toBeTruthy();
      expect(screen.queryByText("The browser needs you")).toBeNull();
      // A later notification of the same pane replaces its toast instead of stacking.
      act(() => { deliverNotifications([notification("q3", { ...pane, source: "JOB_COPILOT", title: "Next question" })], null); });
      expect(peekNotificationStore().toasts.map((toast) => toast.id)).toEqual(["notification:mail", "notification:q3"]);
      act(() => { vi.advanceTimersByTime(3_600_000); });
      expect(peekNotificationStore().toasts.map((toast) => toast.id)).toEqual(["notification:mail", "notification:q3"]);
      fireEvent.click(within(screen.getByText("Next question").closest("aside")!).getByRole("button", { name: "Dismiss notification" }));
      expect(screen.queryByText("Next question")).toBeNull();
      expect(screen.getByText("Anna Papadopoulou")).toBeTruthy();
    } finally {
      window.localStorage.removeItem(TOASTS_KEEP_OPEN_KEY);
      vi.useRealTimers();
    }
  });

  it("a toast closes by itself, waits under the pointer and in a hidden tab, and the pin keeps this and later ones open (operator 22/12)", () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    const push = (id: string) => act(() => { pushNotificationToast(notification(id, { title: id })); });
    const card = (id: string) => screen.getByText(id).closest("aside")!;
    try {
      render(<NotificationToastHost />);
      push("plain");
      pass(TOAST_CLOSE_MS - 1);
      expect(screen.getByText("plain")).toBeTruthy();
      pass(1);
      expect(screen.queryByText("plain")).toBeNull();
      push("hovered");
      fireEvent.pointerEnter(card("hovered"));
      pass(60_000);
      fireEvent.pointerLeave(card("hovered"));
      pass(TOAST_CLOSE_MS - 1);
      expect(screen.getByText("hovered")).toBeTruthy();
      pass(1);
      expect(screen.queryByText("hovered")).toBeNull();
      hidden.mockReturnValue(true);
      push("away");
      pass(60_000);
      expect(screen.getByText("away")).toBeTruthy();
      hidden.mockReturnValue(false);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      const pin = screen.getByRole("button", { name: "Keep notifications open" });
      expect(pin.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(pin);
      pass(60_000);
      expect(screen.getByText("away")).toBeTruthy();
      push("later");
      pass(60_000);
      fireEvent.click(within(card("later")).getByRole("button", { name: "Keep notifications open", pressed: true }));
      pass(TOAST_CLOSE_MS);
      expect(screen.queryByText("later")).toBeNull();
    } finally {
      window.localStorage.removeItem(TOASTS_KEEP_OPEN_KEY);
      hidden.mockRestore();
      vi.useRealTimers();
    }
  });

  it("shows one toast at a time, the newest, and +N more opens the Center and clears them (operator 22/12)", () => {
    const navigate = vi.fn();
    setNotificationNavigator(navigate);
    render(<NotificationToastHost />);
    act(() => {
      pushNotificationToast(notification("oldest", { paneId: "pane:1", title: "Oldest one" }));
      pushNotificationToast(notification("old", { paneId: "pane:2", title: "Old one" }));
      pushNotificationToast(notification("new", { paneId: "pane:3", title: "New one" }));
    });
    expect(screen.getByText("New one")).toBeTruthy();
    expect(screen.queryByText("Old one")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.getByText("Old one")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "+1 more" }));
    expect(navigate).toHaveBeenCalledWith({ surface: "notifications" }, expect.anything());
    expect(peekNotificationStore().toasts).toEqual([]);
  });

  it("a needs-you pop-up of a hidden tab waits for the card's translation into the operator's language (operator 1/11 23:08 BKK)", async () => {
    vi.useFakeTimers();
    const native = { notify: vi.fn(() => true), notificationsAllowed: vi.fn(() => true), requestNotificationPermission: vi.fn(() => true), takePendingNotification: vi.fn<() => string | null>(() => null) };
    (window as unknown as { SpaceNative?: unknown }).SpaceNative = native;
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    announceUiLanguage("el"); announceAgentLanguage("el");
    try {
      writeNousFocusEnabled(true);
      await setDesktopNotifications(true);
      const question = notification("qel", { source: "JOB_COPILOT", kind: "QUESTION", title: "Job Copilot needs you", body: "Which CV?", paneId: "pane:job", dedupeKey: "job-apply:question:9" });
      const translated = { ...question, payload: { translated: { language: "el", from: needsYouCardTexts(question).from, title: "Ο Job Copilot σε χρειάζεται", body: "Ποιο βιογραφικό;", question: "Ποιο βιογραφικό;", options: [] } } };
      apiMock.notification.mockResolvedValueOnce({ notification: question }).mockResolvedValueOnce({ notification: translated });
      act(() => { deliverNotifications([question], null); });
      expect(native.notify).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(8_100); });
      expect(native.notify).toHaveBeenCalledTimes(1);
      expect(native.notify).toHaveBeenCalledWith("notification:qel", "Βοηθός αναζήτησης εργασίας: Ο Job Copilot σε χρειάζεται", "Ποιο βιογραφικό;");
    } finally {
      announceUiLanguage("en"); announceAgentLanguage("en");
      delete (window as unknown as { SpaceNative?: unknown }).SpaceNative;
      hidden.mockRestore();
      visibility.mockRestore();
      window.localStorage.removeItem("space.notifications.desktop");
      vi.useRealTimers();
    }
  });


  it("a needs-you toast shows its translation when it lands and stays until its X", async () => {
    vi.useFakeTimers();
    announceUiLanguage("el"); announceAgentLanguage("el");
    try {
      render(<NotificationToastHost />);
      const question = notification("tq", { source: "JOB_COPILOT", kind: "QUESTION", title: "Job Copilot needs you", body: "Which CV?", paneId: "pane:job" });
      const translated = { ...question, payload: { translated: { language: "el", from: needsYouCardTexts(question).from, title: "Ο Job Copilot σε χρειάζεται",
        body: "Ποιο βιογραφικό;", question: "Ποιο βιογραφικό;", options: [] } } };
      act(() => { pushNotificationToast(question); });
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(screen.getByText("Job Copilot needs you")).toBeTruthy();
      apiMock.notificationsPending.mockResolvedValue(pending([translated]));
      apiMock.notifications.mockResolvedValue({ notifications: [translated] });
      await act(async () => { await refreshNotifications(); });
      act(() => { vi.advanceTimersByTime(3_600_000); });
      expect(screen.getByText("Ο Job Copilot σε χρειάζεται")).toBeTruthy();
    } finally {
      announceUiLanguage("en"); announceAgentLanguage("en");
      vi.useRealTimers();
    }
  });
  it("inside the Android app the shell shows the notification while Space is in the background and a tap comes back as the record's id", async () => {
    const native = { notify: vi.fn(() => true), notificationsAllowed: vi.fn(() => true), requestNotificationPermission: vi.fn(() => true), takePendingNotification: vi.fn<() => string | null>(() => null) };
    (window as unknown as { SpaceNative?: unknown }).SpaceNative = native;
    const hidden = vi.spyOn(document, "hidden", "get");
    try {
      expect(desktopNotificationPermission()).toBe("granted");
      await expect(setDesktopNotifications(true)).resolves.toBe(true);
      // Foreground: the toast covers it, the system stays quiet.
      hidden.mockReturnValue(false);
      act(() => { deliverNotifications([notification("fg")], null); });
      expect(native.notify).not.toHaveBeenCalled();
      // Background: the shell shows it (no toast), with the source in the title.
      hidden.mockReturnValue(true);
      act(() => { deliverNotifications([notification("bg")], null); });
      expect(native.notify).toHaveBeenCalledWith("notification:bg", "Mail Copilot: Anna Papadopoulou", "Invoice #4521 — please find attached");
      expect(peekNotificationStore().toasts.map((toast) => toast.id)).toEqual(["notification:fg"]);
      // The system permission is the gate: off means the browser toast path is used instead.
      native.notificationsAllowed.mockReturnValue(false);
      expect(desktopNotificationPermission()).toBe("default");
      native.notify.mockReturnValue(false);
      act(() => { deliverNotifications([notification("quiet")], null); });
      expect(peekNotificationStore().toasts.map((toast) => toast.id)).toContain("notification:quiet");
      // A tap: the shell keeps the id (cold start included) and the page takes it through the bootstrap hook.
      const opened: string[] = [];
      native.takePendingNotification.mockReturnValueOnce("notification:tapped");
      const unsubscribe = subscribeNativeNotificationOpen((id) => opened.push(id));
      expect(opened).toEqual(["notification:tapped"]);
      native.takePendingNotification.mockReturnValueOnce("notification:later");
      (window as unknown as { __spaceOpenNotification?: () => void }).__spaceOpenNotification?.();
      expect(opened).toEqual(["notification:tapped", "notification:later"]);
      unsubscribe();
      expect((window as unknown as { __spaceOpenNotification?: () => void }).__spaceOpenNotification).toBeUndefined();
      // Outside a shell, a direct call is a browser Notification only when granted and in the background.
      delete (window as unknown as { SpaceNative?: unknown }).SpaceNative;
      expect(showDesktopNotification({ title: "t", body: "b", tag: "x", onClick: () => undefined })).toBe(false);
    } finally {
      delete (window as unknown as { SpaceNative?: unknown }).SpaceNative;
      hidden.mockRestore();
      window.localStorage.removeItem("space.notifications.desktop");
    }
  });

  it("lists notifications in the Center with unread first, acknowledges one and marks all read (operator 17/11: the bell's dock is back)", async () => {
    const items = [notification("a"), notification("b", { status: "READ", source: "ROOM_AGENT", title: "Bob is waiting" })];
    apiMock.notificationsPending.mockResolvedValue(pending(items));
    apiMock.notifications.mockResolvedValue({ notifications: items });
    render(<NotificationCenterDock />);
    expect(await screen.findByText("1 unread")).toBeTruthy();
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "All" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByRole("button", { name: "Unread: Mail Copilot: Anna Papadopoulou" })).toBeTruthy();
    fireEvent.click(within(within(list).getAllByRole("listitem")[0]!).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(apiMock.ackNotification).toHaveBeenCalledWith("notification:a"));
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    await waitFor(() => expect(apiMock.readAllNotifications).toHaveBeenCalled());
  });

  it("keeps a needs-you card the operator opened (READ) under Unread, and the bell's badge equals the dock's count (efe70d0bf7, nous_msg:e1bcd1d9)", async () => {
    const card = notification("card", { source: "NOUS", kind: "NEEDS_HANDS", status: "READ", title: "Upwork needs you", dedupeKey: "nous:pane:pane:mail" });
    const mail = notification("mail", { paneId: "pane:other", link: { roomId: "room:1", paneId: "pane:other" } });
    const read = notification("old", { status: "READ", paneId: "pane:third", title: "An old invoice", link: { roomId: "room:1", paneId: "pane:third" } });
    const waiting = [card, mail];
    apiMock.notificationsPending.mockResolvedValue({ ...pending(waiting), total: 2, latest: waiting });
    apiMock.notifications.mockResolvedValue({ notifications: [card, mail, read] });
    (apiMock.inbox as unknown as { mockResolvedValueOnce(value: unknown): void }).mockResolvedValueOnce({ badge: 7, attention: true, threads: [] });
    render(<NotificationCenterDock />);
    expect(await screen.findByText("2 unread")).toBeTruthy();
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByRole("button", { name: "Nous: Upwork needs you" })).toBeTruthy();
    expect(within(list).queryByText("An old invoice")).toBeNull();
    expect(notificationsBadge(peekNotificationStore())).toBe(2);
    expect(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: /Unread/ }).textContent).toContain("2");
  });

  it("a needs-you card's row check marks it read and never acknowledges it; an ordinary alert's still acknowledges (operator 17/11 14:04 BKK)", async () => {
    const card = notification("card", { source: "NOUS", kind: "NEEDS_HANDS", status: "READ", title: "Upwork needs you", dedupeKey: "nous:pane:pane:mail" });
    const plain = notification("mail", { paneId: "pane:other", link: { roomId: "room:1", paneId: "pane:other" } });
    render(<ul>{[card, plain].map((item) => <li key={item.id}>{notificationRow(item)}</li>)}</ul>);
    const [cardRow, plainRow] = screen.getAllByRole("listitem");
    expect(within(cardRow!).queryByRole("button", { name: "Acknowledge" })).toBeNull();
    fireEvent.click(within(cardRow!).getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(apiMock.readAllNotifications).toHaveBeenCalledWith("notification:card"));
    expect(apiMock.ackNotification).not.toHaveBeenCalled();
    fireEvent.click(within(plainRow!).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(apiMock.ackNotification).toHaveBeenCalledWith("notification:mail"));
    cleanup();
    // Once marked it has nothing left to do in the row; it still waits in Needs you.
    render(<ul><li>{notificationRow({ ...card, payload: { ...card.payload, markedReadAt: now } })}</li></ul>);
    expect(screen.queryByRole("button", { name: /Mark read|Acknowledge/ })).toBeNull();
  });

  it("a waiting needs-you card closes from its Notifications dock row with one tap, Completed, as «Done, all good»; never on a review (plan clipboard:aE7U1J_gU9OV step 5)", async () => {
    const card = notification("card", { source: "NOUS", kind: "NEEDS_HANDS", status: "READ", title: "Upwork needs you", dedupeKey: "nous:pane:pane:mail",
      payload: { ask: { question: "Sign in?", options: ["Go now", "Failed", "Done, all good"], answer: { kind: "PANE" } } } });
    const review = notification("review", { source: "NOUS", kind: "NEEDS_HANDS", title: "Send it?", dedupeKey: "nous:pane:pane:review", paneId: "pane:review",
      payload: { ask: { question: "Send it?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION" } } } });
    const plain = notification("mail", { paneId: "pane:other" });
    render(<ul>{[card, review, plain].map((item) => <li key={item.id}>{notificationRow(item)}</li>)}</ul>);
    const [cardRow, reviewRow, plainRow] = screen.getAllByRole("listitem");
    fireEvent.click(within(cardRow!).getByRole("button", { name: "Completed" }));
    // Φ1.3 (5): Completed goes as the option's id, never its words.
    await waitFor(() => expect(apiMock.answerNotification).toHaveBeenCalledWith("notification:card", { optionId: "o2" }));
    expect(within(reviewRow!).queryByRole("button", { name: "Completed" })).toBeNull();
    expect(within(plainRow!).queryByRole("button", { name: "Completed" })).toBeNull();
    cleanup();
    // An answered card has nothing left to close.
    render(<ul><li>{notificationRow({ ...card, status: "ACKED" })}</li></ul>);
    expect(screen.queryByRole("button", { name: "Completed" })).toBeNull();
  });

  it("Mark all read takes an opened needs-you card off Unread without answering it (operator 17/11 14:04 BKK)", async () => {
    const card = notification("card", { source: "NOUS", kind: "NEEDS_HANDS", status: "READ", title: "Upwork needs you", dedupeKey: "nous:pane:pane:mail" });
    apiMock.notificationsPending.mockResolvedValue({ ...pending([card]), total: 1, latest: [card] });
    apiMock.notifications.mockResolvedValue({ notifications: [card] });
    render(<NotificationCenterDock />);
    expect(await screen.findByText("1 unread")).toBeTruthy();
    const marked = { ...card, payload: { ...card.payload, markedReadAt: new Date().toISOString() } };
    apiMock.notificationsPending.mockResolvedValue({ ...pending([]), total: 0, latest: [] });
    apiMock.notifications.mockResolvedValue({ notifications: [marked] });
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(await screen.findByText("Nothing waiting")).toBeTruthy();
    expect(screen.getByText("All caught up")).toBeTruthy();
    expect(notificationsBadge(peekNotificationStore())).toBe(0);
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "All" }));
    expect(within(screen.getByRole("list")).getByRole("button", { name: "Nous: Upwork needs you" })).toBeTruthy();
  });

  it("loads earlier notifications on demand past the newest 100 (31/10: the Center held only the newest 100)", async () => {
    const newest = Array.from({ length: 100 }, (_, index) => notification(`n${index}`, { status: "READ", createdAt: new Date(Date.parse(now) - index * 1_000).toISOString() }));
    const older = notification("old", { status: "READ", title: "An old invoice", createdAt: new Date(Date.parse(now) - 500_000).toISOString() });
    apiMock.notificationsPending.mockResolvedValue(pending([]));
    apiMock.notifications.mockImplementation(async (query: { before?: string }) => ({ notifications: query.before ? [older] : newest }));
    render(<NotificationCenterDock />);
    fireEvent.click(within(await screen.findByRole("group", { name: "Show" })).getByRole("button", { name: "All" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load earlier notifications" }));
    expect(await screen.findByText("An old invoice", { exact: false })).toBeTruthy();
    expect(apiMock.notifications).toHaveBeenLastCalledWith({ status: "ALL", limit: 100, before: newest.at(-1)!.createdAt });
    expect(screen.queryByRole("button", { name: "Load earlier notifications" })).toBeNull();
  });

  it("gives an appointment reminder a Join button with its link in the Center and its toast (operator 13/11 16:00 BKK)", async () => {
    const reminder = notification("r", { source: "NOUS", kind: "APPOINTMENT_REMINDER", title: "Reminder: Lexroom in 60 min", body: "Interview · Fri 14 Nov",
      payload: { appointmentId: "appointment:lexroom", joinUrl: "https://meet.google.com/abc-defg-hij" } });
    const plain = notification("p", { source: "NOUS", kind: "APPOINTMENT_REMINDER", title: "Reminder: Bank in 60 min", payload: { joinUrl: "javascript:alert(1)" } });
    apiMock.notificationsPending.mockResolvedValue(pending([reminder, plain]));
    apiMock.notifications.mockResolvedValue({ notifications: [reminder, plain] });
    render(<NotificationCenterDock />);
    const join = await screen.findByRole("link", { name: "Join meet.google.com" });
    expect(join.getAttribute("href")).toBe("https://meet.google.com/abc-defg-hij");
    expect(join.getAttribute("target")).toBe("_blank");
    expect(screen.getAllByRole("link", { name: /^Join / })).toHaveLength(1);
    cleanup();
    render(<NotificationToastHost />);
    act(() => { deliverNotifications([reminder], null); });
    expect((await screen.findByRole("link", { name: "Join meet.google.com" })).getAttribute("href")).toBe("https://meet.google.com/abc-defg-hij");
  });

  it("offers under Unread only the sources with something unread, and keeps the chosen one", async () => {
    const items = [notification("a"), notification("b", { source: "DESIGN", title: "Logo" }), notification("c", { status: "READ", source: "ROOM_AGENT", title: "Bob is waiting" })];
    apiMock.notificationsPending.mockResolvedValue(pending(items));
    apiMock.notifications.mockResolvedValue({ notifications: items });
    render(<NotificationCenterDock />);
    const sourceChips = async () => within(await screen.findByRole("group", { name: "Source" })).getAllByRole("button").map((chip) => chip.textContent);
    expect(await sourceChips()).toEqual(["All sources", "Mail Copilot1", "Design1"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "All" }));
    expect(await sourceChips()).toEqual(["All sources", "Mail Copilot1", "Design1", "Room Agent0"]);
    fireEvent.click(within(screen.getByRole("group", { name: "Source" })).getByRole("button", { name: "Room Agent0" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: /Unread/ }));
    expect(await sourceChips()).toEqual(["All sources", "Mail Copilot1", "Design1", "Room Agent0"]);
  });

  it("groups a pane's notifications under Nous's card, opens its card in Needs you (or the pane when Nous is hidden) and delivers a new list once more (plan clipboard:8FfXWclYUfOH)", async () => {
    const card = (alertAt: string) => notification("nous", { source: "NOUS", kind: "NEEDS_HANDS", title: "Upwork needs you", body: "• Pass the Cloudflare check",
      dedupeKey: "nous:pane:pane:mail", link: { roomId: "room:1", paneId: "pane:mail" }, payload: { alertAt } });
    const items = [card("2026-10-17T14:00:00.000Z"), notification("a"), notification("c", { paneId: "pane:other", title: "Other pane" })];
    apiMock.notificationsPending.mockResolvedValue(pending(items));
    apiMock.notifications.mockResolvedValue({ notifications: items });
    const navigate = vi.fn();
    setNotificationNavigator(navigate);
    render(<NotificationCenterDock />);
    const list = (await screen.findAllByRole("list"))[0]!;
    await waitFor(() => expect(list.querySelectorAll(":scope > li")).toHaveLength(2));
    fireEvent.click(within(list).getByRole("button", { name: "Show 1 more from this pane" }));
    expect(within(screen.getByRole("list", { name: "More from this pane" })).getByRole("button", { name: "Unread: Mail Copilot: Anna Papadopoulou" })).toBeTruthy();

    const focused: NousFocusDetail[] = [];
    const onFocus = (event: Event) => focused.push((event as CustomEvent<NousFocusDetail>).detail);
    window.addEventListener(NOUS_FOCUS_EVENT, onFocus);
    fireEvent.click(within(list).getByRole("button", { name: "Unread: Nous: Upwork needs you" }));
    window.removeEventListener(NOUS_FOCUS_EVENT, onFocus);
    // Plan clipboard:ytwWl09xNH0Z (operator 3/11 19:25 BKK): a click on a needs-you opens its card in Nous's Needs you, never the pane.
    expect(focused).toEqual([]);
    expect(navigate).toHaveBeenCalledWith({ surface: "nous" }, expect.objectContaining({ id: "notification:nous" }));
    expect(consumeNeedsYouView()).toEqual({ id: "notification:nous" });
    expect(apiMock.markNotificationRead).toHaveBeenCalledWith("notification:nous");

    // With Nous hidden (operator 17/11, nous_msg:e1bcd1d9), clicking a row navigates to the notification's room/pane without opening Nous.
    navigate.mockClear();
    writeHiddenDockIds(["nous"]);
    try {
      fireEvent.click(within(list).getByRole("button", { name: "Unread: Nous: Upwork needs you" }));
      expect(navigate).toHaveBeenCalledWith({ roomId: "room:1", paneId: "pane:mail" }, expect.objectContaining({ id: "notification:nous" }));
    } finally {
      writeHiddenDockIds([]);
    }

    const delivered = vi.fn();
    setNotificationDeliveryHandler(delivered);
    await refreshNotifications();
    expect(delivered).not.toHaveBeenCalled();
    const relisted = [card("2026-10-17T14:05:00.000Z"), ...items.slice(1)];
    apiMock.notificationsPending.mockResolvedValue(pending(relisted));
    apiMock.notifications.mockResolvedValue({ notifications: relisted });
    await refreshNotifications();
    expect(delivered).toHaveBeenCalledWith([expect.objectContaining({ id: "notification:nous" })]);
  });

  it("with Nous hidden a Done and an Update open under their row with the full report, and Seen it acknowledges (plan clipboard:JD8EbQgQdRls step 4)", async () => {
    const done = notification("done", { source: "NOUS", kind: "REQUEST_DONE", roomId: null, paneId: null, title: "Done: four tabs", body: "The Inbox has four tabs", link: { surface: "nous", target: "done" },
      payload: { request: "Bring the tabs back", summary: "The Inbox has four tabs", where: "dev", verified: "each tab opens on dev", planId: "clipboard:plan" } });
    const update = notification("update", { source: "NOUS", kind: "OPERATOR_UPDATE", roomId: null, paneId: null, title: "Approved: Algolia", body: "$10,000 credits", link: { surface: "nous", target: "updates" },
      payload: { report: "Algolia approved the startup program.\nThe credits are on the account.", links: [{ label: "Program page", url: "https://algolia.example/startups" }] } });
    apiMock.notificationsPending.mockResolvedValue(pending([done, update]));
    apiMock.notifications.mockResolvedValue({ notifications: [done, update] });
    const navigate = vi.fn();
    setNotificationNavigator(navigate);
    writeHiddenDockIds(["nous"]);
    try {
      render(<NotificationCenterDock />);
      fireEvent.click(await screen.findByRole("button", { name: "Unread: Nous: Approved: Algolia" }));
      // The link to Nous becomes the Notifications dock itself, so a toast's click lands on the open row too.
      expect(navigate).toHaveBeenCalledWith({ surface: "notifications", target: "updates" }, expect.objectContaining({ id: "notification:update" }));
      expect(consumeUpdatesView()).toBe(false);
      expect(screen.getByText(/The credits are on the account\./)).toBeTruthy();
      expect(screen.getByRole("link", { name: "Program page" }).getAttribute("href")).toBe("https://algolia.example/startups");

      fireEvent.click(screen.getByRole("button", { name: "Unread: Nous: Done: four tabs" }));
      expect(screen.queryByRole("link", { name: "Program page" })).toBeNull();
      const card = screen.getByRole("article", { name: "Bring the tabs back" });
      expect(card.textContent).toContain("Checked: each tab opens on dev");
      // No plan view exists without Nous, so the card offers no dead Open plan.
      expect(within(card).queryByRole("button", { name: "Open plan" })).toBeNull();
      // The server keeps the acked record in the list: the open row still closes (PROVE_NOTIFICATIONS_COMPLETED 18/12).
      const acked = { ...done, status: "ACKED" as const };
      apiMock.ackNotification.mockResolvedValue({ notification: acked });
      apiMock.notifications.mockResolvedValue({ notifications: [acked, update] });
      apiMock.notificationsPending.mockResolvedValue(pending([update]));
      fireEvent.click(within(card).getByRole("button", { name: "Seen it" }));
      await waitFor(() => expect(apiMock.ackNotification).toHaveBeenCalledWith("notification:done"));
      await waitFor(() => expect(screen.queryByRole("article", { name: "Bring the tabs back" })).toBeNull());
      expect(screen.queryByRole("button", { name: /Done: four tabs/ })).toBeNull();
    } finally { writeHiddenDockIds([]); }
  });

  it("saves the channel settings and raises a test notification from the settings card", async () => {
    apiMock.testNotification.mockResolvedValue({ notification: notification("t") });
    const onSuppress = vi.fn();
    render(<NotificationSettingsCard suppressNotifications={false} onSuppressNotificationsChange={onSuppress} />);
    await waitFor(() => expect(apiMock.userSettings).toHaveBeenCalled());
    const sound = await screen.findByRole("switch", { name: "Sound" });
    await waitFor(() => expect((sound as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(sound);
    await waitFor(() => expect(apiMock.updateUserSettings).toHaveBeenCalledWith({ notifications: expect.objectContaining({ channels: expect.objectContaining({ sound: false }) }) }));
    fireEvent.click(screen.getByRole("switch", { name: "Show notifications" }));
    expect(onSuppress).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Send a test notification" }));
    await waitFor(() => expect(apiMock.testNotification).toHaveBeenCalled());
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("inside an Android app with Firebase the device switch registers its push token, keeps it registered and removes it; elsewhere there is no push switch", async () => {
    apiMock.userSettings.mockResolvedValue({ notifications: null });
    apiMock.registerPushDevice.mockResolvedValue({ registered: true, available: false });
    apiMock.removePushDevice.mockResolvedValue({ removed: true });
    const { unmount } = render(<NotificationSettingsCard suppressNotifications={false} onSuppressNotificationsChange={vi.fn()} />);
    await waitFor(() => expect(apiMock.userSettings).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: "Push notifications on this device" })).toBeNull();
    unmount();
    const token = `fcm:${"t".repeat(40)}`;
    const native = { notify: vi.fn(() => true), notificationsAllowed: vi.fn(() => false), requestNotificationPermission: vi.fn(() => false), takePendingNotification: vi.fn(() => null),
      pushToken: vi.fn(() => token), appVersion: vi.fn(() => "0.1.24") };
    (window as unknown as { SpaceNative?: unknown }).SpaceNative = native;
    try {
      render(<NotificationSettingsCard suppressNotifications={false} onSuppressNotificationsChange={vi.fn()} />);
      const push = await screen.findByRole("switch", { name: "Push notifications on this device" });
      await waitFor(() => expect((push as HTMLInputElement).disabled).toBe(false));
      fireEvent.click(push);
      await waitFor(() => expect(apiMock.registerPushDevice).toHaveBeenCalledWith({ token, platform: "ANDROID", appVersion: "0.1.24" }));
      expect(native.requestNotificationPermission).toHaveBeenCalled();
      expect(await screen.findByText(/no push key yet/)).toBeTruthy();
      expect(screen.getAllByRole("switch", { name: "Push" })).toHaveLength(NOTIFICATION_SOURCES.length); // one per notification source
      // A new token from Firebase (or the next start) registers again while the switch is on.
      apiMock.registerPushDevice.mockClear();
      const unsubscribe = subscribePushTokenRegistration(apiMock);
      expect(apiMock.registerPushDevice).toHaveBeenCalledTimes(1);
      (window as unknown as { __spacePushToken?: () => void }).__spacePushToken?.();
      expect(apiMock.registerPushDevice).toHaveBeenCalledTimes(2);
      unsubscribe();
      fireEvent.click(screen.getByRole("switch", { name: "Push notifications on this device" }));
      await waitFor(() => expect(apiMock.removePushDevice).toHaveBeenCalledWith(token));
      expect(window.localStorage.getItem("space.notifications.push")).toBe("off");
    } finally {
      delete (window as unknown as { SpaceNative?: unknown }).SpaceNative;
      window.localStorage.removeItem("space.notifications.push");
    }
  });
});
