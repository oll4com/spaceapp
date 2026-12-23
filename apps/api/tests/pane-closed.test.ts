import { describe, expect, it, vi } from "vitest";
import { eventSchema } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { InMemorySpaceStore, SpaceEventBus, makeSpaceId } from "@space/runtime";
import { startBrowserHandoffNotifications } from "../src/notifications/browser-handoff.js";
import { createNotificationService } from "../src/notifications/service.js";
import { type ClosePaneWorkRef, createOnPaneClosed, PANE_CLOSE_TRANSITIONS } from "../src/pane-closed.js";
import { deleteRoomWithTeardown } from "../src/room-routes.js";

const owner = "user:operator";

function setup() {
  const store = new InMemorySpaceStore();
  store.upsertUser({ id: owner, email: "someone@example.invalid", role: "ADMIN" });
  const repository = new InMemorySpaceNotificationsRepository();
  const notifications = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  const room = store.createRoom({ name: "Work", initialPaneCount: 0 });
  const pane = store.createPane({ roomId: room.id, title: "Builder", mode: "CLI" });
  const steps = [{ id: "one", order: 1, title: "Build", modelId: "model-a", reasoningEffort: "high", instructions: "Build it." },
    { id: "two", order: 2, title: "Ship", modelId: "model-a", reasoningEffort: "high", instructions: "Ship it." }];
  const plan = store.upsertClipboardItem({ ownerUserId: owner, source: "PLAN", minimumModel: "model-a", text: "# Plan", steps });
  store.updateClipboardItemProgress(owner, plan.id, { paneId: pane.id, roomId: room.id, executionStatus: "IN_PROGRESS", stepUpdate: { stepIdOrOrder: 1, status: "IN_PROGRESS" } });
  const notes = [{ key: "request-done:open:0123456789abcdef01234567", text: JSON.stringify({ messageId: null, summary: "Build the page", pane: pane.id, turnId: "t", openedAt: "2026-12-21T00:00:00.000Z", reportedAt: "2026-12-21T00:00:00.000Z" }) },
    { key: "request-done:open:fedcba9876543210fedcba98", text: JSON.stringify({ messageId: null, summary: "Other pane's work", pane: "pane:other", turnId: "t", openedAt: "2026-12-21T00:00:00.000Z", reportedAt: "2026-12-21T00:00:00.000Z" }) }];
  return { store, repository, notifications, room, pane, plan, notes };
}

const close = (store: InMemorySpaceStore, eventBus: SpaceEventBus, room: { id: string }, pane: { id: string }) => {
  store.updatePane(pane.id, { isClosed: true, status: "CLOSED" });
  eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: pane.id, turnId: null, workflowId: null, traceId: "pane-closed", type: "PANE_CLOSED",
    message: "closed", payload: {}, createdAt: new Date().toISOString() }));
};

describe("onPaneClosed (Φ1.4)", () => {
  it("a pane closing with a card, a request and a plan step leaves no open orphan: the card moves to the plan's item, the step is PENDING again, the request goes to Nous, one audit row says so", async () => {
    const { store, repository, notifications, room, pane, plan, notes } = setup();
    const eventBus = new SpaceEventBus();
    const notice = vi.fn(async () => {});
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus, roomOwner: async () => owner, log: { warn: () => {} },
      onPaneClosed: createOnPaneClosed({ store, notes: async () => notes, log: { warn: () => {} }, notice,
        reviews: async (_owner, paneId) => paneId === pane.id ? ["mail_review:waiting"] : [] }) });
    const { notification: card } = await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Builder needs you", body: "Pick the colour", link: {}, dedupeKey: `agent:needs-you:${pane.id}`, payload: {}, telegram: null });
    close(store, eventBus, room, pane);
    await vi.waitFor(() => expect(store.listAuditEvents().filter((event) => event.action === "pane.work.closed")).toHaveLength(1));
    // Card: no longer open on the closed pane; its ask waits on the plan's item, which Nous answers.
    expect(await repository.get(owner, card.id)).toMatchObject({ status: "OPEN", paneId: null, dedupeKey: `nous:plan:${plan.id}` });
    const open = (await notifications.list(owner, { status: "WAITING", limit: 50 }));
    expect(open.filter((item) => item.paneId === pane.id)).toEqual([]);
    expect(open.filter((item) => item.dedupeKey === `nous:plan:${plan.id}`)).toHaveLength(1);
    // Plan step: nothing stays IN_PROGRESS on a closed pane.
    expect(store.getClipboardItem(owner, plan.id)!.steps!.map((step) => step.status)).toEqual(["PENDING", "PENDING"]);
    // One row, by code, naming each item and its transition; the other pane's request is not touched.
    const [row] = store.listAuditEvents().filter((event) => event.action === "pane.work.closed");
    expect(row).toMatchObject({ targetType: "pane", targetId: pane.id, metadata: { roomId: room.id, code: "PANE_CLOSED", moves: [
      { kind: "CARD", ref: pane.id, count: 1, ...PANE_CLOSE_TRANSITIONS.CARD },
      { kind: "PLAN_STEP", ref: `${plan.id}#1`, from: "IN_PROGRESS", to: "PENDING", end: "MOVED_TO_NOUS" },
      { kind: "REQUEST", ref: "request-done:open:0123456789abcdef01234567", end: "MOVED_TO_NOUS" },
      { kind: "REVIEW", ref: "mail_review:waiting", ...PANE_CLOSE_TRANSITIONS.REVIEW }] } });
    // The review still waits on the operator in Mail Copilot; Nous is told once that its outcome is now Nous's.
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0]).toEqual(expect.arrayContaining([owner, `pane-closed-reviews:${pane.id}`, expect.stringContaining("mail_review:waiting")]));
    stop();
  });

  it("one kind failing never stops the others, and a pane that owned nothing writes no row", async () => {
    const { store, room, pane, plan } = setup();
    const warn = vi.fn();
    const onPaneClosed = createOnPaneClosed({ store, notes: async () => { throw new Error("notes down"); }, log: { warn } });
    expect(await onPaneClosed({ owner, roomId: room.id, paneId: pane.id, cards: 0 })).toEqual([{ kind: "PLAN_STEP", ref: `${plan.id}#1`, ...PANE_CLOSE_TRANSITIONS.PLAN_STEP }]);
    expect(warn.mock.calls.map((call) => call[0].kind)).toEqual(["REQUEST"]);
    expect(await createOnPaneClosed({ store, notes: () => null, log: { warn } })({ owner, roomId: room.id, paneId: "pane:empty", cards: 0 })).toEqual([]);
    expect(store.listAuditEvents().filter((event) => event.action === "pane.work.closed")).toHaveLength(1);
  });

  it("deleting a room runs each open pane's close chain before the room goes: its card moves, its plan step is PENDING again, its request goes to Nous", async () => {
    const { store, repository, notifications, room, pane, plan, notes } = setup();
    const closePaneWork: ClosePaneWorkRef = { current: null };
    // The owner is read from the room, so the chain must run before the delete removes it.
    const roomOwner = async (roomId: string) => Promise.resolve().then(() => store.getRoom(roomId)).then(() => owner, () => null);
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus: new SpaceEventBus(), roomOwner, log: { warn: () => {} }, closePaneWork,
      onPaneClosed: createOnPaneClosed({ store, notes: async () => notes, log: { warn: () => {} } }) });
    const { notification: card } = await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Builder needs you", body: "Pick the colour", link: {}, dedupeKey: `agent:needs-you:${pane.id}`, payload: {}, telegram: null });
    const audits: string[] = [];
    await deleteRoomWithTeardown({ store, closePaneWork, cliRenderAi: { dispose: () => {} }, browserSessionManager: {} } as never, room.id, {
      traceId: "trace:room-delete", actor: { holderType: "OPERATOR", holderId: "test" }, proofStateUserId: owner, log: { warn: () => {}, info: () => {}, error: () => {} } as never,
      audit: async (input) => { audits.push(input.action); } });
    expect(audits).toEqual(["room.delete"]);
    expect(await repository.get(owner, card.id)).toMatchObject({ status: "OPEN", paneId: null, dedupeKey: `nous:plan:${plan.id}` });
    expect(store.getClipboardItem(owner, plan.id)!.steps!.map((step) => step.status)).toEqual(["PENDING", "PENDING"]);
    const [row] = store.listAuditEvents().filter((event) => event.action === "pane.work.closed");
    expect(row?.metadata.moves).toEqual([{ kind: "CARD", ref: pane.id, count: 1, ...PANE_CLOSE_TRANSITIONS.CARD },
      { kind: "PLAN_STEP", ref: `${plan.id}#1`, ...PANE_CLOSE_TRANSITIONS.PLAN_STEP }, { kind: "REQUEST", ref: "request-done:open:0123456789abcdef01234567", ...PANE_CLOSE_TRANSITIONS.REQUEST }]);
    stop();
    expect(closePaneWork.current).toBeNull();
  });
});
