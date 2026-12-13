// Needs you plan stage 7 (clipboard:wPbwNNNHg2q7, operator 12/12): a card asked again carries what came before, a close says why in a sentence,
// and a refresh that changes nothing is no event.
import { describe, expect, it } from "vitest";
import { eventSchema, needsYouHistory, type NotificationRaiseInput } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus, type SpaceEvent } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";

const owner = "user:operator";
const recordRoomEvent = async (input: Record<string, unknown>) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() });
// Each key its own mail, so no two cards fold by topic here.
const card = (dedupeKey: string, question: string, payload: Record<string, unknown> = {}): NotificationRaiseInput => ({ ownerUserId: owner, roomId: "room:alpha0001", paneId: "pane:mail0001",
  source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION", title: `Mail ${dedupeKey}`, body: `Mail ${dedupeKey} waits in the inbox.`,
  link: { target: `thread:${dedupeKey}` }, dedupeKey, telegram: false,
  payload: { ask: { question, options: ["Pay it", "Ignore it"], answer: { kind: "PANE" } }, ...payload } });

function fixture() {
  const bus = new SpaceEventBus();
  const events: SpaceEvent[] = [];
  bus.subscribe((event) => { events.push(event); });
  const repository = new InMemorySpaceNotificationsRepository();
  const service = createNotificationService({ repository, eventBus: bus, userSettings: async () => ({ notifications: null }) as never, recordRoomEvent: recordRoomEvent as never });
  return { service, repository, events };
}

describe("needs-you stage 7: history, close reasons, quiet refreshes", () => {
  it("a refresh that changes nothing publishes nothing and keeps the card's translation and recall", async () => {
    const { service, events } = fixture();
    const first = await service.raise(card("mail-copilot:a1", "Should I pay invoice 4411?"));
    await service.addPayload(owner, first.id, { translated: { language: "el", from: "x" }, recall: ["paid the printer monthly"] });
    const before = events.length;
    const again = await service.raise(card("mail-copilot:a1", "Should I pay invoice 4411?"));
    expect(events.length).toBe(before);
    expect(again.payload).toMatchObject({ translated: { language: "el" }, recall: ["paid the printer monthly"] });
    // The same recall written again is no news either; a changed question is.
    await service.addPayload(owner, first.id, { recall: ["paid the printer monthly"] });
    expect(events.length).toBe(before);
    await service.raise(card("mail-copilot:a1", "Should I pay invoice 4411 today?"));
    expect(events.length).toBe(before + 1);
  });

  it("a close with no reason says who closed it in a sentence, and the card asked again carries it", async () => {
    const { service } = fixture();
    const first = await service.raise(card("mail-copilot:b1", "Should I pay invoice 4411?"));
    await service.resolve(owner, "mail-copilot:b1");
    const closed = await service.get(owner, first.id);
    expect(closed?.payload.resolvedReason).toBe("its source closed it without saying why");
    const second = await service.raise(card("mail-copilot:b1", "Should I pay invoice 4411 now?"));
    expect(second.id).not.toBe(first.id);
    expect(needsYouHistory(second)).toEqual([expect.objectContaining({ how: "EARLIER", id: first.id, question: "Should I pay invoice 4411?", by: "Mail Copilot", reason: closed?.payload.resolvedReason })]);
    // The history survives a refresh that does not bring its own.
    const refreshed = await service.raise(card("mail-copilot:b1", "Should I pay invoice 4411 this week?"));
    expect(needsYouHistory(refreshed)).toHaveLength(1);
  });

  it("a key an earlier card had folded in, and the same mail under a new key, find that card and its answer", async () => {
    const { service, repository } = fixture();
    const first = await service.raise(card("mail-copilot:c1", "Should I pay invoice 4411?", { mergedKeys: ["mail-copilot:c2"] }));
    await repository.setStatus(owner, first.id, "ACKED", { answer: { text: "Pay it", at: new Date().toISOString() } });
    const folded = await service.raise(card("mail-copilot:c2", "Pay the printer?"));
    expect(needsYouHistory(folded)).toEqual([expect.objectContaining({ how: "EARLIER", id: first.id, answer: "Pay it" })]);
    await repository.setStatus(owner, folded.id, "RESOLVED");
    const sameMail = await service.raise({ ...card("mail-copilot:c3", "Anything else on this invoice?"), link: { target: "thread:mail-copilot:c1" } });
    expect(needsYouHistory(sameMail).at(-1)).toMatchObject({ id: first.id, answer: "Pay it" });
  });

  it("a newer ask folded into an open card keeps the question it replaces", async () => {
    const { service } = fixture();
    const open = await service.raise(card("mail-copilot:d1", "Should I pay invoice 4411?"));
    const folded = await service.raise({ ...card("mail-copilot:d2", "Should I pay invoice 4411 by card?"), title: open.title, body: open.body });
    expect(folded.id).toBe(open.id);
    expect(needsYouHistory(folded)).toEqual([expect.objectContaining({ how: "FOLDED", id: open.id, question: "Should I pay invoice 4411?" })]);
  });
});
