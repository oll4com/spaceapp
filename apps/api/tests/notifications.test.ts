import { createVerify, generateKeyPairSync } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eventSchema, needsYouCardTexts, type Event, type SpaceNotification } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { InMemorySpaceStore, SpaceEventBus, makeSpaceId } from "@space/runtime";
import { createApp } from "../src/app.js";
import { getApiConfig } from "../src/config.js";
import { createFcmSender, loadFcmServiceAccount, type FcmSender } from "../src/notifications/fcm.js";
import { createNotificationService, pushDeviceId } from "../src/notifications/service.js";
import { needsYouAlert } from "../src/notifications/needs-you-alert.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// Midday in the default zone (UTC since 6561e1f015), outside the 23:00-09:00 quiet hours in both UTC and Asia$1Jakarta.
// Quiet hours hold Telegram and push. Only Date is faked, and it advances with real time.
const atMidday = () => vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true, now: new Date("2026-10-12T12:00:00.000Z") });
async function fixture(options: { telegram?: boolean; push?: FcmSender | null; seed?: (store: InMemorySpaceStore, repository: InMemorySpaceNotificationsRepository) => Promise<void> } = {}) {
  const root = await mkdtemp(join(tmpdir(), "space-notifications-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({ SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_ARTIFACT_ROOT: root });
  const store = new InMemorySpaceStore();
  const eventBus = new SpaceEventBus();
  const published: Event[] = [];
  eventBus.subscribe((event) => { if (event.type.startsWith("NOTIFICATION_")) published.push(event); });
  const notificationsRepository = new InMemorySpaceNotificationsRepository(undefined, options.telegram ?? false);
  await options.seed?.(store, notificationsRepository);
  const app = await createApp({ store, config, eventBus, notificationsRepository, notificationPush: options.push ?? null, jobApplyMailTriage: false,
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Notify", initialPaneCount: 0 } })).json() as { id: string; ownerUserId: string };
  const pane = store.createPane({ roomId: room.id, title: "Browser", mode: "BROWSER" });
  return { app, store, eventBus, published, notificationsRepository, headers, room, pane };
}

describe("Space notifications", () => {
  it("raises, dedupes, lists, counts, reads and acknowledges the owner's notifications; the stream carries ids only", async () => {
    const { app, headers, room, pane, published, eventBus, notificationsRepository } = await fixture();
    // A browser handoff in the room becomes a notification for the room's owner (bridged from the event bus).
    eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: pane.id, turnId: null, workflowId: null, traceId: "trace:handoff-1", type: "BROWSER_HANDOFF_REQUESTED",
      message: "CAPTCHA on the form", payload: {}, createdAt: new Date().toISOString() }));
    await vi.waitFor(async () => expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(1));
    const pending = (await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json();
    expect(pending.byRoom).toEqual({ [room.id]: 1 });
    expect(pending.byPane).toEqual({ [pane.id]: 1 });
    expect(pending.bySource).toEqual({ BROWSER_HANDOFF: 1 });
    const first = pending.latest[0];
    expect(first).toMatchObject({ source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", severity: "ATTENTION", title: "CAPTCHA on the form", body: "CAPTCHA on the form", payload: { raisedTitle: "The browser needs you" },
      link: { roomId: room.id, paneId: pane.id }, dedupeKey: `browser-handoff:${pane.id}`, status: "OPEN" });
    expect(published[0]).toMatchObject({ type: "NOTIFICATION_CREATED", roomId: room.id, paneId: pane.id, payload: { notificationId: first.id, ownerUserId: room.ownerUserId, source: "BROWSER_HANDOFF", status: "OPEN" } });
    expect(published[0]!.payload).not.toHaveProperty("title");
    // The same handoff again refreshes the open notification instead of adding another.
    eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: pane.id, turnId: null, workflowId: null, traceId: "trace:handoff-2", type: "BROWSER_HANDOFF_REQUESTED",
      message: "Login wall", payload: {}, createdAt: new Date().toISOString() }));
    await vi.waitFor(() => expect(published.some((event) => event.type === "NOTIFICATION_UPDATED")).toBe(true));
    const list = (await app.inject({ method: "GET", url: "/api/notifications?status=ALL&limit=10", headers })).json();
    expect(list.notifications).toHaveLength(1);
    expect(list.notifications[0]).toMatchObject({ id: first.id, body: "Login wall" });
    // Read, then acknowledge; a watchdog alert is URGENT and counts again.
    expect((await app.inject({ method: "POST", url: `/api/notifications/${first.id}/read`, headers })).json().notification.status).toBe("READ");
    // A needs-you card the operator opened stays pending until handled (operator 16/11): only the ack drops it.
    expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(1);
    // One record by id (a native notification tap): the owner's own, never another id.
    const byId = await app.inject({ method: "GET", url: `/api/notifications/${encodeURIComponent(pending.latest[0].id)}`, headers });
    expect(byId.statusCode).toBe(200);
    expect(byId.json().notification.id).toBe(pending.latest[0].id);
    expect((await app.inject({ method: "GET", url: "/api/notifications/notification%3Anope00000000", headers })).statusCode).toBe(404);
    // Show everything (plan clipboard:wPbwNNNHg2q7 stage 3): the owner's card only; another user's card is not found.
    const dossier = await app.inject({ method: "GET", url: `/api/notifications/${encodeURIComponent(pending.latest[0].id)}/dossier`, headers });
    expect(dossier.json().dossier).toMatchObject({ id: pending.latest[0].id, sections: expect.arrayContaining([expect.objectContaining({ key: "CARD" })]), cursor: null });
    const { notification: theirs } = await notificationsRepository.raise({ ownerUserId: "user:someone-else", roomId: null, paneId: null, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Theirs", body: "Not yours to read", link: {}, dedupeKey: null, payload: {}, telegram: null } as never);
    expect((await app.inject({ method: "GET", url: `/api/notifications/${encodeURIComponent(theirs.id)}/dossier`, headers })).statusCode).toBe(404);
    // The short id Nous writes (`notification:69323f1d`, 20/12) reads the owner's one card it starts; another user's card stays not found.
    const shortOf = (id: string) => id.slice(0, "notification:".length + 8);
    const byShort = await app.inject({ method: "GET", url: `/api/notifications/${encodeURIComponent(shortOf(first.id))}`, headers });
    expect([byShort.statusCode, byShort.json().notification?.id ?? byShort.body]).toEqual([200, first.id]);
    expect((await app.inject({ method: "GET", url: `/api/notifications/${encodeURIComponent(shortOf(theirs.id))}`, headers })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/notifications/${first.id}/ack`, headers })).json().notification).toMatchObject({ status: "ACKED", ackedAt: expect.any(String) });
    expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(0);
    eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: null, turnId: null, workflowId: null, traceId: "trace:watchdog-3", type: "ROOM_WATCHDOG_ALERT",
      message: "Pane host unreachable", payload: {}, createdAt: new Date().toISOString() }));
    await vi.waitFor(async () => expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().latest[0]).toMatchObject({ source: "ROOM_WATCHDOG", severity: "URGENT" }));
    expect((await app.inject({ method: "POST", url: "/api/notifications/read-all", headers })).json().read).toBe(1);
    expect((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications).toEqual([]);
    expect((await app.inject({ method: "POST", url: "/api/notifications/notification:missing00/read", headers })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/notifications/pending" })).statusCode).toBe(401);
    await app.close();
  });

  it("Mark all read empties the unread count, opened needs-you cards included, until a card is raised again (operator 17/11 14:04 BKK)", async () => {
    const { app, headers, room, notificationsRepository } = await fixture();
    const card = { ownerUserId: room.ownerUserId, roomId: room.id, paneId: null, source: "NOUS" as const, kind: "NEEDS_YOU", severity: "ATTENTION" as const, title: "This plan waits on you",
      body: "Sign the contract", link: { roomId: room.id }, dedupeKey: "nous:plan:clipboard:p1", payload: { planId: "clipboard:p1" } };
    const { notification } = await notificationsRepository.raise(card);
    await notificationsRepository.setStatus(room.ownerUserId, notification.id, "READ");
    const total = async () => (await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total;
    expect(await total()).toBe(1);
    expect((await app.inject({ method: "POST", url: "/api/notifications/read-all", headers })).json().read).toBe(1);
    expect(await total()).toBe(0);
    // Not answered: it still waits in Needs you.
    expect((await app.inject({ method: "GET", url: "/api/notifications?status=NEEDS_YOU", headers })).json().notifications).toHaveLength(1);
    // The same card refreshed unchanged stays read; a new text, or a reopen, counts again.
    await notificationsRepository.raise(card);
    expect(await total()).toBe(0);
    await notificationsRepository.raise({ ...card, body: "Sign the contract and the NDA" });
    expect(await total()).toBe(1);
    await app.inject({ method: "POST", url: "/api/notifications/read-all", headers });
    expect(await total()).toBe(0);
    await notificationsRepository.raise({ ...card, reopen: true });
    expect(await total()).toBe(1);
    await app.close();
  });

  it("a needs-you card's own Mark read takes it off the counts, never acknowledged; other cards stay unread (operator 17/11 14:04 BKK: 5 cards ACKED unanswered)", async () => {
    const { app, headers, room, notificationsRepository } = await fixture();
    const card = { ownerUserId: room.ownerUserId, roomId: room.id, paneId: null, source: "NOUS" as const, kind: "NEEDS_YOU", severity: "ATTENTION" as const, title: "This plan waits on you",
      body: "Sign the contract", link: { roomId: room.id }, dedupeKey: "nous:plan:clipboard:p1", payload: { planId: "clipboard:p1" } };
    const { notification } = await notificationsRepository.raise(card);
    await notificationsRepository.raise({ ...card, dedupeKey: "nous:plan:clipboard:p2", payload: { planId: "clipboard:p2" } });
    const total = async () => (await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total;
    expect(await total()).toBe(2);
    expect((await app.inject({ method: "POST", url: "/api/notifications/read-all", headers, payload: { id: notification.id } })).json().read).toBe(1);
    expect(await total()).toBe(1);
    expect(await notificationsRepository.get(room.ownerUserId, notification.id)).toMatchObject({ status: "READ", ackedAt: null, payload: { markedReadAt: expect.any(String) } });
    expect((await app.inject({ method: "GET", url: "/api/notifications?status=NEEDS_YOU", headers })).json().notifications).toHaveLength(2);
    expect((await app.inject({ method: "POST", url: "/api/notifications/read-all", headers, payload: { id: "not-an-id" } })).statusCode).toBe(422);
    await app.close();
  });

  it("operator 13/12: focus-preview sends the visit bar's test message as ids only, nothing stored; only the owner's card", async () => {
    const { app, headers, eventBus, notificationsRepository } = await fixture();
    const seen: Array<{ type: string; roomId: string | null; payload: unknown }> = [];
    eventBus.subscribe((event) => { if (event.type === "NOUS_FOCUS_PREVIEW") seen.push(event); });
    expect((await app.inject({ method: "POST", url: "/api/notifications/focus-preview", headers, payload: {} })).json()).toEqual({ sent: true });
    const owner = (seen[0]!.payload as { ownerUserId: string }).ownerUserId;
    expect(seen[0]).toMatchObject({ roomId: null, payload: { ownerUserId: owner, notificationId: null } });
    expect((await app.inject({ method: "GET", url: "/api/notifications?status=ALL", headers })).json().notifications).toEqual([]);
    expect((await app.inject({ method: "POST", url: "/api/notifications/focus-preview", headers, payload: { id: "notification:nobody01" } })).statusCode).toBe(404);
    const card = (await notificationsRepository.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "SYSTEM", kind: "TEST", severity: "ATTENTION", title: "Mine", body: "",
      link: {}, dedupeKey: null, payload: {}, telegram: null })).notification;
    await app.inject({ method: "POST", url: "/api/notifications/focus-preview", headers, payload: { id: card.id } });
    expect(seen.map((event) => event.payload)).toEqual([{ ownerUserId: owner, notificationId: null }, { ownerUserId: owner, notificationId: card.id }]);
    await app.close();
  });

  it("operator 13/12: focus-log writes the visit bar's line to the Needs you log under the signed-in owner; a malformed line is refused", async () => {
    const { app, headers } = await fixture();
    const dir = await mkdtemp(join(tmpdir(), "bar-log-"));
    vi.stubEnv("SPACE_NEEDS_YOU_LOG", join(dir, "audit.jsonl"));
    try {
      const post = (payload: unknown) => app.inject({ method: "POST", url: "/api/notifications/focus-log", headers, payload });
      expect((await post({ event: "CLICK", notificationId: "notification:abc123", fields: { target: "back", owner: "user:forged", answers: ["Approve"] } })).json()).toEqual({ logged: true });
      const line = (await readFile(join(dir, "audit.jsonl"), "utf8")).trim().split("\n").map((entry) => JSON.parse(entry)).find((entry) => entry.event === "BAR_CLICK");
      expect(line.record).toMatchObject({ target: "back", answers: ["Approve"], notificationId: "notification:abc123", owner: expect.stringMatching(/^user:/) });
      expect(line.record.owner).not.toBe("user:forged");
      expect((await post({ event: "WHATEVER", notificationId: null, fields: {} })).statusCode).toBe(422);
      expect((await post({ event: "SHOWN", notificationId: null, fields: Object.fromEntries(Array.from({ length: 31 }, (_, index) => [`f${"x".repeat(index + 1)}`, 1])) })).statusCode).toBe(422);
      expect((await post({ event: "SHOWN", notificationId: null, fields: { title: "x".repeat(2001) } })).statusCode).toBe(422);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
      await app.close();
    }
  });

  it("answers an unchanged poll with 304 and no body", async () => {
    const { app, headers } = await fixture();
    await app.inject({ method: "POST", url: "/api/notifications/test", headers });
    const url = "/api/notifications?status=ALL&limit=100";
    const first = await app.inject({ method: "GET", url, headers: { ...headers, "accept-encoding": "gzip" } });
    expect(first.headers).toMatchObject({ "cache-control": "private, no-cache", etag: expect.stringMatching(/^W\/"/) });
    const again = await app.inject({ method: "GET", url, headers: { ...headers, "accept-encoding": "gzip", "if-none-match": first.headers.etag as string } });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
    await app.inject({ method: "POST", url: "/api/notifications/test", headers });
    expect((await app.inject({ method: "GET", url, headers: { ...headers, "if-none-match": first.headers.etag as string } })).statusCode).toBe(200);
    // A route nobody polls keeps no tag.
    expect((await app.inject({ method: "GET", url: "/api/user-settings", headers })).headers.etag).toBeUndefined();
    await app.close();
  });

  it("sends a test notification and queues Telegram only for what needs the user, per the user's channels, never while notifications are suppressed", async () => {
    atMidday();
    const { app, headers, notificationsRepository } = await fixture({ telegram: true });
    const test = (await app.inject({ method: "POST", url: "/api/notifications/test", headers })).json().notification;
    expect(test).toMatchObject({ source: "SYSTEM", kind: "TEST", severity: "ATTENTION", title: "Test notification" });
    expect(notificationsRepository.telegram.map((entry) => entry.id)).toEqual([test.id]);
    // Telegram off for SYSTEM: the next test notification stays in-app.
    await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { notifications: { channels: {}, perSource: { SYSTEM: { telegram: false } } } } });
    const second = (await app.inject({ method: "POST", url: "/api/notifications/test", headers })).json().notification;
    expect(notificationsRepository.telegram.map((entry) => entry.id)).toEqual([test.id]);
    expect(second.id).not.toBe(test.id);
    // Suppressed: nothing leaves the Center.
    await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { notifications: null, suppressNotifications: true } });
    await app.inject({ method: "POST", url: "/api/notifications/test", headers });
    expect(notificationsRepository.telegram).toHaveLength(1);
    await app.close();
  });

  it("resolves a browser handoff notification whose handoff is over: the ones left open when the API starts, and on a closed pane's event", async () => {
    let leftover = "";
    const { app, store, notificationsRepository, eventBus, room, pane, headers } = await fixture({ seed: async (seedStore, repository) => {
      // Left open by an earlier API: its pane never had an active handoff.
      const old = seedStore.createPane({ roomId: seedStore.createRoom({ name: "Earlier", initialPaneCount: 0 }).id, title: "Browser", mode: "BROWSER" });
      leftover = (await repository.raise({ ownerUserId: "user:earlier", roomId: old.roomId, paneId: old.id, source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", severity: "ATTENTION",
        title: "The browser needs you", body: "", link: {}, dedupeKey: `browser-handoff:${old.id}`, payload: {}, telegram: null })).notification.id;
    } });
    try {
      await vi.waitFor(async () => expect((await notificationsRepository.get("user:earlier", leftover))?.status).toBe("RESOLVED"));
      eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: pane.id, turnId: null, workflowId: null, traceId: "trace:handoff-2", type: "BROWSER_HANDOFF_REQUESTED",
        message: "Sign in", payload: {}, createdAt: new Date().toISOString() }));
      await vi.waitFor(async () => expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().byRoom).toEqual({ [room.id]: 1 }));
      store.updatePane(pane.id, { isClosed: true, status: "CLOSED" });
      eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: pane.id, turnId: null, workflowId: null, traceId: "trace:close", type: "PANE_CLOSED",
        message: "Pane closed.", payload: {}, createdAt: new Date().toISOString() }));
      // 15/11 nous_msg:9f70dbbe: the handoff card resolves, its ask moves to one closed-pane card that stays in Needs you.
      await vi.waitFor(async () => expect((await app.inject({ method: "GET", url: "/api/notifications?status=ALL", headers })).json().notifications).toEqual(expect.arrayContaining([
        expect.objectContaining({ source: "BROWSER_HANDOFF", status: "RESOLVED" }),
        expect.objectContaining({ source: "NOUS", kind: "NEEDS_HANDS", status: "OPEN", dedupeKey: `nous:closed-pane:${pane.id}` })])));
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("the service keeps INFO notifications off Telegram, honours a producer override and resolves by dedupe key", async () => {
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const bus = new SpaceEventBus();
    const events: Event[] = [];
    bus.subscribe((event) => events.push(event));
    const service = createNotificationService({ repository, eventBus: bus, userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const info = await service.raise({ ownerUserId: "user:1", roomId: null, paneId: null, source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "INFO", title: "Anna", body: "", link: {}, dedupeKey: "mail:1", payload: {}, telegram: null });
    expect(repository.telegram).toEqual([]);
    expect(events[0]).toMatchObject({ type: "NOTIFICATION_CREATED", roomId: null, payload: { notificationId: info.id } });
    await service.raise({ ownerUserId: "user:1", roomId: null, paneId: null, source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "INFO", title: "Anna", body: "", link: {}, dedupeKey: "mail:2", payload: {}, telegram: true });
    expect(repository.telegram).toHaveLength(1);
    expect(await service.resolve("user:1", "mail:1")).toBe(1);
    expect((await service.pending("user:1")).total).toBe(1);
    // An INFO notification in a room is not "Needs attention" there; an ATTENTION one is.
    await service.raise({ ownerUserId: "user:1", roomId: "room:1", paneId: "pane:1", source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "INFO", title: "Anna", body: "", link: {}, dedupeKey: null, payload: {}, telegram: null });
    expect((await service.pending("user:1")).byRoom).toEqual({});
    expect((await service.pending("user:1")).byPane).toEqual({ "pane:1": 1 });
    await service.raise({ ownerUserId: "user:1", roomId: "room:1", paneId: "pane:1", source: "MAIL_COPILOT", kind: "REVIEW_REQUESTED", severity: "ATTENTION", title: "Review", body: "", link: {}, dedupeKey: null, payload: {}, telegram: null });
    expect((await service.pending("user:1")).byRoom).toEqual({ "room:1": 1 });
    expect(await service.resolve("user:1", "mail:1")).toBe(0);
  });

  it("17/11: a resolved card says what closed it, and a newer Nous card asking a closed pane's carried ask closes the carry (newest stays)", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const card = { ownerUserId: "user:1", roomId: null, paneId: null, source: "NOUS" as const, kind: "NEEDS_HANDS", severity: "ATTENTION" as const, link: {}, payload: {}, telegram: null };
    const asked = await service.raise({ ...card, title: "Ask", body: "Do the thing now", dedupeKey: "agent:needs-you:pane:j" });
    await service.resolve("user:1", "agent:needs-you:pane:j", "the pane's done report named it");
    expect((await service.get("user:1", asked.id))).toMatchObject({ status: "RESOLVED", payload: { resolvedReason: "the pane's done report named it" } });
    const carry = await service.raise({ ...card, title: "New Admin key before 17/11", body: "From a computer: make a new Admin key SpaceApp in Claude Console and put it in the Vault. The current one expires 17/11.\n\nChecked first: none",
      dedupeKey: "nous:closed-pane:pane:k" });
    const other = await service.raise({ ...card, title: "Mail reply", body: "Reply to Anna about the invoice from last week", dedupeKey: "nous:closed-pane:pane:m" });
    await new Promise((done) => setTimeout(done, 5));
    const newer = await service.raise({ ...card, title: "Admin key expires today", body: "From your computer: make a new Admin key SpaceApp in Claude Console and put it in the Vault. The current one expires today 17/11.\n\nChecked first: the Vault",
      dedupeKey: "nous:plan:clipboard:x" });
    expect(await service.get("user:1", carry.id)).toMatchObject({ status: "RESOLVED", payload: { resolvedReason: `a newer card asks the same (${newer.id})` } });
    expect(await service.get("user:1", other.id)).toMatchObject({ status: "OPEN" });
    expect(await service.get("user:1", newer.id)).toMatchObject({ status: "OPEN" });
  });

  it("request 1feac683: a carry of Room Agent cards only, raised before carry left them out, closes on the next pass; an agent's carried ask stays", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const card = { ownerUserId: "user:1", roomId: null, paneId: null, source: "NOUS" as const, kind: "NEEDS_HANDS", severity: "ATTENTION" as const, link: {}, telegram: null };
    const screen = await service.raise({ ...card, title: "Andy needs sign-in", body: "", dedupeKey: "nous:closed-pane:pane:a",
      payload: { carried: [{ id: "notification:x", paneId: "pane:a", dedupeKey: "room-agent-event:room_agent_event:e1" }] } });
    const ask = await service.raise({ ...card, title: "Kate needs you", body: "Accept the MCC invite", dedupeKey: "nous:closed-pane:pane:b",
      payload: { carried: [{ id: "notification:y", paneId: "pane:b", dedupeKey: "agent:needs-you:pane:b" }] } });
    // The pass runs on each new Nous card (and once at start), so it already closed.
    expect(await service.dropCarriedDuplicates("user:1")).toBe(0);
    expect(await service.get("user:1", screen.id)).toMatchObject({ status: "RESOLVED", payload: { resolvedReason: "its pane was closed" } });
    expect(await service.get("user:1", ask.id)).toMatchObject({ status: "OPEN" });
  });

  it("pushes an appointment reminder as a calendar alert: its own channel, the appointment as the title, the join link and «Μπες»", async () => {
    atMidday();
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const sent: Array<Record<string, string>> = [];
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      push: { send: async (_token, data) => { sent.push(data); return "SENT"; } },
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    await repository.registerPushDevice("user:1", { token: `phone:${"a".repeat(40)}`, platform: "ANDROID", appVersion: "0.6.1" });
    await service.raise({ ownerUserId: "user:1", roomId: null, paneId: null, source: "NOUS", kind: "APPOINTMENT_REMINDER", severity: "ATTENTION",
      title: "Reminder: Statuta at 20:15, in 30 min", body: "Interview", link: {}, dedupeKey: "appointment:1:30",
      payload: { appointmentId: "appointment:1", startsAt: "2026-10-12T13:15:00.000Z", joinUrl: "https://meet.example/x" }, telegram: null });
    await service.raise({ ownerUserId: "user:1", roomId: null, paneId: null, source: "NOUS", kind: "APPOINTMENT_REMINDER", severity: "ATTENTION",
      title: "Reminder: Bank at 20:15, in 30 min", body: "", link: {}, dedupeKey: "appointment:2:30", payload: { joinUrl: "javascript:alert(1)" }, telegram: null });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({ kind: "APPOINTMENT_REMINDER", channelId: "appointments", title: "Reminder: Statuta at 20:15, in 30 min", startsAt: "2026-10-12T13:15:00.000Z",
      joinUrl: "https://meet.example/x", categoryId: "appointment" });
    expect(sent[1]).toMatchObject({ channelId: "appointments", title: "Reminder: Bank at 20:15, in 30 min" });
    expect(sent[1]).not.toHaveProperty("joinUrl");
    expect(sent[1]).not.toHaveProperty("categoryId");
  });

  it("pushes what needs the user to the owner's registered devices, per the push switches, and disables a token FCM no longer knows", async () => {
    atMidday();
    const sent: Array<{ token: string; data: Record<string, string> }> = [];
    const push: FcmSender = { send: async (token, data) => { sent.push({ token, data }); return token.startsWith("gone") ? "INVALID_TOKEN" : "SENT"; } };
    const { app, headers, notificationsRepository } = await fixture({ push });
    const phone = `phone:${"a".repeat(40)}`;
    const gone = `gone:${"b".repeat(40)}`;
    // Session and CSRF like every other route; the token shape is checked.
    expect((await app.inject({ method: "POST", url: "/api/notifications/push-devices", payload: { token: phone } })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers: { cookie: headers.cookie }, payload: { token: phone } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers, payload: { token: "bad token" } })).statusCode).toBe(422);
    for (const token of [phone, gone]) {
      expect((await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers, payload: { token, platform: "ANDROID", appVersion: "0.1.24" } })).json()).toEqual({ registered: true, available: true });
    }
    const test = (await app.inject({ method: "POST", url: "/api/notifications/test", headers })).json().notification;
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.find((entry) => entry.token === phone)?.data).toEqual({ notificationId: test.id, title: "Space: Test notification", body: expect.stringContaining("This is how Space notifies you"),
      message: expect.stringContaining("This is how Space notifies you"), source: "SYSTEM", channelId: "spaceapp",
      threadId: expect.stringMatching(/^thread:/), tag: expect.stringMatching(/^thread:/) });
    await vi.waitFor(async () => expect(await notificationsRepository.pushTokens(test.ownerUserId)).toEqual([phone]));
    // Push off for SYSTEM: the next test notification is not pushed.
    await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { notifications: { channels: {}, perSource: { SYSTEM: { push: false } } } } });
    await app.inject({ method: "POST", url: "/api/notifications/test", headers });
    expect((await app.inject({ method: "DELETE", url: "/api/notifications/push-devices", headers, payload: { token: phone } })).json()).toEqual({ removed: true });
    expect(await notificationsRepository.pushTokens(test.ownerUserId)).toEqual([]);
    expect(sent).toHaveLength(2);
    await app.close();
  });

  it("stage 9 (plan clipboard:wPbwNNNHg2q7): a needs-you card's Telegram and push say its subject, where it comes from and its question", async () => {
    atMidday();
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const telegram = vi.spyOn(repository, "enqueueTelegram");
    const sent: Array<Record<string, string>> = [];
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      push: { send: async (_token, data) => { sent.push(data); return "SENT"; } } });
    await service.registerPushDevice("user:1", { token: `phone:${"d".repeat(40)}`, platform: "ANDROID", appVersion: null });
    const subject = "Renewing the test shop's domain for another year";
    const card = await service.raise({ ownerUserId: "user:1", roomId: "room:1", paneId: "pane:1", source: "MAIL_COPILOT", kind: "QUESTION", severity: "ATTENTION",
      title: "Mail Copilot needs you", body: "The registrar wrote on Monday.", link: {}, dedupeKey: "mail:renew", telegram: null,
      payload: { ask: { question: "Renew it for one year?", answer: { kind: "NOUS" } }, why: "It is paid with your card.",
        brief: { subject, origin: { source: "MAIL_COPILOT", room: "Shop", pane: "Mail 1", agent: "Mia", triggers: [] }, why: "It is paid with your card.", gaps: [] } } });
    expect(repository.telegram).toEqual([expect.objectContaining({ id: card.id, title: subject, body: "Renew it for one year?\n\nThe registrar wrote on Monday." })]);
    expect(telegram.mock.calls[0]![1]).toEqual({ source: "Mail Copilot · Shop · Mail 1 · Mia" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ notificationId: card.id, title: subject, body: "From: Mail Copilot · Shop · Mail 1 · Mia\nRenew it for one year?", message: "From: Mail Copilot · Shop · Mail 1 · Mia\nRenew it for one year?" });
    // The stored translation when the card has one; a subject that only repeats the question gives way to the title.
    const texts = needsYouCardTexts(card).texts;
    const translated = { ...card, payload: { ...card.payload, translated: { language: "el", from: JSON.stringify(texts), title: "Τίτλος", body: "Ο καταχωρητής έγραψε.", question: "Να ανανεωθεί για έναν χρόνο;",
      options: [], subject: "Ανανέωση του τομέα", why: "Πληρώνεται με την κάρτα σου.", version: 5 } } } as SpaceNotification;
    expect(needsYouAlert(translated, "el")).toMatchObject({ subject: "Ανανέωση του τομέα", question: "Να ανανεωθεί για έναν χρόνο;", body: "Ο καταχωρητής έγραψε." });
    expect(needsYouAlert(translated, "en")).toMatchObject({ subject, question: "Renew it for one year?" });
    const echo = { ...card, payload: { ...card.payload, brief: { ...(card.payload.brief as object), subject: "Renew it for one year?" } } } as SpaceNotification;
    expect(needsYouAlert(echo, "en").subject).toBe(card.title);
  });

  it("R13: lists the user's own push devices without their tokens, marks this phone, and removes one by id; another user's id is a 404", async () => {
    const { app, headers, notificationsRepository } = await fixture();
    const phone = `phone:${"e".repeat(40)}`;
    const tablet = `tablet:${"f".repeat(40)}`;
    const theirs = `theirs:${"g".repeat(40)}`;
    for (const token of [phone, tablet]) await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers, payload: { token, appVersion: "0.2.13" } });
    // N2/R6: a phone sets its level; a later registration without one (an older app, the web) keeps it.
    await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers, payload: { token: tablet, appVersion: "0.2.13", level: "HANDS" } });
    await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers, payload: { token: tablet, appVersion: "0.2.13" } });
    expect((await app.inject({ method: "POST", url: "/api/notifications/push-devices", headers, payload: { token: tablet, level: "LOUD" } })).statusCode).toBe(422);
    await notificationsRepository.registerPushDevice("user:someone-else", { token: theirs, platform: "ANDROID", appVersion: null });
    expect((await app.inject({ method: "GET", url: "/api/notifications/push-devices" })).statusCode).toBe(401);
    const listed = await app.inject({ method: "GET", url: "/api/notifications/push-devices", headers: { ...headers, "x-space-push-token": phone } });
    expect(listed.json()).toEqual([
      { id: pushDeviceId(tablet), platform: "ANDROID", appVersion: "0.2.13", level: "HANDS", lastSeenAt: expect.any(String), isCurrent: false },
      { id: pushDeviceId(phone), platform: "ANDROID", appVersion: "0.2.13", level: "NOUS", lastSeenAt: expect.any(String), isCurrent: true }]);
    expect(listed.body).not.toContain("eeee");
    // Another user's device, or an id nobody has: 404, and theirs stays.
    expect((await app.inject({ method: "DELETE", url: `/api/notifications/push-devices/${pushDeviceId(theirs)}`, headers })).statusCode).toBe(404);
    expect(await notificationsRepository.pushTokens("user:someone-else")).toEqual([theirs]);
    expect((await app.inject({ method: "DELETE", url: `/api/notifications/push-devices/push_device:${"0".repeat(24)}`, headers })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/notifications/push-devices/${pushDeviceId(phone)}`, headers: { cookie: headers.cookie } })).statusCode).toBe(403);
    expect((await app.inject({ method: "DELETE", url: `/api/notifications/push-devices/${pushDeviceId(phone)}`, headers })).json()).toEqual({ removed: true });
    expect((await app.inject({ method: "GET", url: "/api/notifications/push-devices", headers })).json()).toEqual([expect.objectContaining({ id: pushDeviceId(tablet), isCurrent: false })]);
    await app.close();
  });

  it("the service keeps INFO notifications off push and pushes nothing while notifications are suppressed", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const sent: string[] = [];
    let suppress = false;
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null, suppressNotifications: suppress }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      push: { send: async (_token, data) => { sent.push(data.notificationId!); return "SENT"; } } });
    await service.registerPushDevice("user:1", { token: `phone:${"c".repeat(40)}`, platform: "ANDROID", appVersion: null });
    const raise = (severity: "INFO" | "ATTENTION", key: string) => service.raise({ ownerUserId: "user:1", roomId: null, paneId: null, source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity,
      title: "Anna", body: "", link: {}, dedupeKey: key, payload: {}, telegram: false });
    await raise("INFO", "mail:1");
    const attention = await raise("ATTENTION", "mail:2");
    await vi.waitFor(() => expect(sent).toEqual([attention.id]));
    suppress = true;
    await raise("ATTENTION", "mail:3");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toEqual([attention.id]);
    expect(service.pushAvailable()).toBe(true);
  });

  it("N2/R6: each phone gets what its level lets through while Nous is on, and a card Nous leaves reaches the default level", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const sent: Array<[string, string]> = [];
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => true, raised: () => undefined },
      push: { send: async (token, data) => { sent.push([token.slice(0, 5), data.notificationId!]); return "SENT"; } } });
    const token = (name: string) => `${name}:${"d".repeat(40)}`;
    await service.registerPushDevice("user:1", { token: token("hands"), platform: "ANDROID", appVersion: null, level: "HANDS" });
    await service.registerPushDevice("user:1", { token: token("usual"), platform: "ANDROID", appVersion: null });
    await service.registerPushDevice("user:1", { token: token("every"), platform: "ANDROID", appVersion: null, level: "ALL" });
    const raise = (kind: string, key: string, payload: Record<string, unknown> = {}) => service.raise({ ownerUserId: "user:1", roomId: null, paneId: null,
      source: "MAIL_COPILOT", kind, severity: "ATTENTION", title: "Anna", body: "", link: {}, dedupeKey: key, payload, telegram: false });
    const to = async (id: string) => { await new Promise((resolve) => setTimeout(resolve, 20)); return sent.filter(([, sentId]) => sentId === id).map(([name]) => name).sort(); };
    // Held for Nous: only the phone on "all ATTENTION".
    expect(await to((await raise("MAIL_RECEIVED", "mail:1")).id)).toEqual(["every"]);
    // The operator's hands: every phone.
    expect(await to((await raise("NEEDS_USER", "mail:2")).id)).toEqual(["every", "hands", "usual"]);
    // A card held for Nous whose hour ended is released while Nous is still on: the default level gets it now, once.
    const card = await raise("MAIL_RECEIVED", "mail:3", { heldForNous: { until: new Date(Date.now() + 60_000).toISOString() } });
    expect(await to(card.id)).toEqual(["every"]);
    sent.length = 0;
    const released = await service.releaseHeldForNous("user:1", card.id);
    expect(released?.payload.releasedFromNous).toBeTruthy();
    expect(released?.payload).not.toHaveProperty("heldForNous");
    expect(await to(card.id)).toEqual(["every", "usual"]);
  });

  it("the FCM sender signs the token request with the service account key, keeps the access token, and tells invalid tokens apart", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const root = await mkdtemp(join(tmpdir(), "space-fcm-"));
    temporaryRoots.push(root);
    const keyFile = join(root, "sa.secret");
    await writeFile(keyFile, JSON.stringify({ type: "service_account", project_id: "spaceapp-mobile", client_email: "push-test@example.invalid",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }), { mode: 0o600 });
    const account = await loadFcmServiceAccount(keyFile);
    expect(account?.project_id).toBe("spaceapp-mobile");
    expect(await loadFcmServiceAccount(null)).toBeNull();
    expect(await loadFcmServiceAccount(join(root, "missing.secret"))).toBeNull();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const replies = [new Response(JSON.stringify({ access_token: "access-1", expires_in: 3599 })), new Response("{}"),
      new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 }),
      new Response(JSON.stringify({ error: { status: "UNAVAILABLE" } }), { status: 503 })];
    const sender = createFcmSender(account!, { fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return replies.shift()!; }) as typeof fetch, now: () => 1_800_000_000_000 });
    expect(await sender.send("token-1", { notificationId: "notification:abc123" })).toBe("SENT");
    expect(await sender.send("token-2", { notificationId: "notification:abc123" })).toBe("INVALID_TOKEN");
    expect(await sender.send("token-3", { notificationId: "notification:abc123" })).toBe("FAILED");
    // One token request for three sends.
    expect(calls.map((call) => call.url)).toEqual(["https://oauth2.googleapis.com/token", ...Array(3).fill("https://fcm.googleapis.com/v1/projects/spaceapp-mobile/messages:send")]);
    const assertion = new URLSearchParams(String(calls[0]!.init.body)).get("assertion")!;
    const [header, claims, signature] = assertion.split(".");
    expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toEqual({ iss: "push-test@example.invalid", scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token", iat: 1_800_000_000, exp: 1_800_003_600 });
    expect((calls[1]!.init.headers as Record<string, string>).authorization).toBe("Bearer access-1");
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ message: { token: "token-1", data: { notificationId: "notification:abc123" }, android: { priority: "HIGH", ttl: "86400s" } } });
  });
});
