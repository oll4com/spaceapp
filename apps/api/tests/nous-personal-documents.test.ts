import { describe, expect, it, vi } from "vitest";
import { eventSchema, type Pane, type Room } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { notHandsRefusal } from "../src/nous/hands-only.js";
import { createNousPaneNotices, notifyOperatorArgsSchema } from "../src/nous/pane-notices.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:document", callId: "toolu_document", traceId: "trace:document" };
const room = { id: "room:docs0001", name: "Documents", kind: "WORKSPACE", ownerUserId: owner } as Room;
const pane = { id: "pane:docs0001", roomId: room.id, title: "Mail", paneName: "Mail", mode: "MAIL_COPILOT", isClosed: false } as unknown as Pane;
const documentRequest = { availability: "OPERATOR_ONLY" as const };
const checked = ["Mail: no document found", "Vault: no document found", "Workspace and Space Memory: no document found"];
const item = { text: "Φωτογραφία άδειας κυκλοφορίας VW Golf Plus για αποστολή στον Auto Skondras", dataOwner: "PERSONAL" as const, documentRequest,
  about: "Your vehicle registration requested by the repair shop", why: "Only you hold the original document; Space has no copy" };
const card = { room: room.name, pane: pane.title, title: "Personal document", items: [{ hands: "PERSONAL_DATA" as const, ...item }], checked };
// Φ1.6: an item with no typed hands is no card; the schema refuses it, its words decide nothing.
const raisable = (items: readonly object[]) => notifyOperatorArgsSchema.safeParse({ ...card, items }).success;

describe("Personal document requests on space_notify_operator", () => {
  it("accepts operator-only documents in Greek and English from typed metadata", () => {
    for (const text of [item.text, "Photo of your vehicle registration", "Φωτογραφία της άδειας οδήγησης", "A copy of your licence", "Το προσωπικό σου έγγραφο", "A copy of your ID document"]) {
      expect(notHandsRefusal([{ ...item, text }]), text).toBeNull();
    }
  });

  it("does not infer an operator-only document from ownership or document words", () => {
    const ownershipOnly = { text: item.text, dataOwner: item.dataOwner };
    expect(raisable([ownershipOnly])).toBe(false);
    expect(raisable([{ text: item.text }])).toBe(false);
    expect(raisable([{ ...item, text: "What price should we offer?", documentRequest: undefined }])).toBe(false);
  });

  it("keeps documents available to Space and unknown availability with Nous, including identity documents", () => {
    for (const availability of ["AVAILABLE_TO_SPACE", "UNKNOWN"] as const) {
      expect(raisable([{ ...item, text: "A copy of your passport", documentRequest: { availability } }])).toBe(false);
    }
  });

  it("requires PERSONAL ownership for the document exception", () => {
    for (const dataOwner of ["COMPANY", "BOTH", "NONE", undefined] as const) {
      expect(raisable([{ ...item, dataOwner }])).toBe(false);
    }
  });

  it("does not let a personal document carry stock, price or reply questions to the operator", () => {
    const question = { text: "Is SK885776 in stock, at what price and what should we reply?", dataOwner: "PERSONAL" as const };
    expect(raisable([{ hands: "PERSONAL_DATA", ...item }, question])).toBe(false);
  });

  it("keeps SpaceApp tests with the agents even when a document request is declared", () => {
    expect(notHandsRefusal([{ ...item, hands: "PERSONAL_DATA", text: "Test SpaceApp on your phone" }])).not.toBeNull();
  });

  it("preserves document metadata in the tool schema and rejects invalid classification fields", () => {
    expect(notifyOperatorArgsSchema.parse(card).items[0]).toMatchObject(item);
    for (const request of [{ availability: "operator only" }, { availability: "OPERATOR_ONLY", bypass: true }]) {
      expect(notifyOperatorArgsSchema.safeParse({ ...card, items: [{ ...item, documentRequest: request }] }).success).toBe(false);
    }
  });

  it("passes the actual notification tool guard and forwards metadata to the card service", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], paneNotices: { notify } } as unknown as NousToolDeps);
    expect((await tools.execute("space_notify_operator", card, ctx)).ok).toBe(true);
    expect(notify).toHaveBeenCalledWith(owner, room, pane, expect.objectContaining({ items: [expect.objectContaining(item)] }));
    expect(await tools.execute("space_notify_operator", { ...card, items: [{ ...item, documentRequest: { availability: "AVAILABLE_TO_SPACE" } }] }, ctx))
      .toMatchObject({ ok: false, result: expect.stringContaining("hands") });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("creates the Needs you card through the notification service with the document classification intact", async () => {
    const repository = new InMemorySpaceNotificationsRepository(undefined, true);
    const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
    const notices = createNousPaneNotices({ notifications: service });
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], paneNotices: notices } as unknown as NousToolDeps);
    expect((await tools.execute("space_notify_operator", card, ctx)).ok).toBe(true);
    const cards = await service.list(owner, { status: "OPEN", source: "NOUS" });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: "NEEDS_HANDS", payload: { items: [item], checked } });
  });
});
