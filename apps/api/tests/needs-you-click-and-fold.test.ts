// Operator 7/12 («εκλεισαν 3 need you μονο επειδή τα πατησα!!»): reading a card never closes it, and a card folded as a duplicate is not lost
// when the card it was folded into closes (Mail Copilot 7621b605 into browser handoff f8519ba9).
import { describe, expect, it } from "vitest";
import { eventSchema, type NotificationRaiseInput } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";

const owner = "user:operator";
function fixture() {
  const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  const card = (over: Partial<NotificationRaiseInput>): NotificationRaiseInput => ({ ownerUserId: owner, roomId: "room:alpha0001", paneId: "pane:emma00001", source: "BROWSER_HANDOFF",
    kind: "BROWSER_HANDOFF_REQUESTED", severity: "ATTENTION", title: "Take over the browser", body: "", link: {}, dedupeKey: "browser-handoff:pane:b", telegram: null, payload: {}, ...over });
  return { notifications, card };
}

describe("Needs you: a read never closes a card; a folded card passes on (7/12)", () => {
  it("read and read-all leave a needs-you card waiting", async () => {
    const { notifications, card } = fixture();
    const handoff = await notifications.raise(card({}));
    expect((await notifications.setStatus(owner, handoff.id, "READ"))?.status).toBe("READ");
    await notifications.readAll(owner, handoff.id);
    expect((await notifications.get(owner, handoff.id))?.status).toMatch(/^(OPEN|READ)$/u);
  });

  it("a card closed as a duplicate of a waiting one is raised again when that one resolves", async () => {
    const { notifications, card } = fixture();
    const handoff = await notifications.raise(card({}));
    const mail = await notifications.raise(card({ source: "MAIL_COPILOT", kind: "NEEDS_USER", title: "ExampleAds bank details", paneId: "pane:mail0001", dedupeKey: "mail-copilot:mailevt:x" }));
    await notifications.setStatus(owner, mail.id, "RESOLVED", { resolvedReason: `Duplicate of browser handoff ${handoff.id}, which already carries the step.` });
    expect((await notifications.get(owner, handoff.id))?.payload.folded).toEqual([expect.objectContaining({ id: mail.id, title: "ExampleAds bank details" })]);

    expect(await notifications.resolve(owner, handoff.dedupeKey!)).toBe(1);
    const again = (await notifications.list(owner, { status: "WAITING", limit: 50 })).filter((item) => item.dedupeKey === mail.dedupeKey);
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ source: "MAIL_COPILOT", title: "ExampleAds bank details", payload: { unfoldedFrom: handoff.id } });
    expect(again[0]!.payload).not.toHaveProperty("resolvedReason");
  });

  it("a duplicate of a card that is no longer waiting just closes", async () => {
    const { notifications, card } = fixture();
    const handoff = await notifications.raise(card({}));
    await notifications.setStatus(owner, handoff.id, "ACKED");
    const mail = await notifications.raise(card({ source: "MAIL_COPILOT", kind: "NEEDS_USER", dedupeKey: "mail-copilot:mailevt:y" }));
    await notifications.setStatus(owner, mail.id, "RESOLVED", { resolvedReason: `duplicate of ${handoff.id}` });
    expect((await notifications.list(owner, { status: "WAITING", limit: 50 }))).toEqual([]);
  });
});
