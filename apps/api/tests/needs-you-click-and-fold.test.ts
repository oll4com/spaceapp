// Operator 7/12 («εκλεισαν 3 need you μονο επειδή τα πατησα!!»): reading a card never closes it, and a card folded as a duplicate is not lost
// when the card it was folded into closes (Mail Copilot 7621b605 into browser handoff f8519ba9).
import { describe, expect, it } from "vitest";
import { eventSchema, type NotificationRaiseInput } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";

const owner = "user:operator";
function fixture(now?: () => string) {
  const events: string[] = [];
  const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(now), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => { events.push(input.type); return eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }); } });
  const card = (over: Partial<NotificationRaiseInput>): NotificationRaiseInput => ({ ownerUserId: owner, roomId: "room:alpha0001", paneId: "pane:emma00001", source: "BROWSER_HANDOFF",
    kind: "BROWSER_HANDOFF_REQUESTED", severity: "ATTENTION", title: "Take over the browser", body: "", link: {}, dedupeKey: "browser-handoff:pane:b", telegram: null, payload: {}, ...over });
  return { notifications, card, events };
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

  it("18/12 lab VM: a folded card that the answered Nous card asks as its item is not raised again; an unanswered close still raises it", async () => {
    const { notifications, card } = fixture();
    const review = await notifications.raise(card({ source: "MONITORING_COPILOT", kind: "MONITORING_REVIEW", title: "Approve other on civo-host2?", dedupeKey: "monitoring:review:monevt:a" }));
    const nous = await notifications.raise(card({ source: "NOUS", kind: "NEEDS_HANDS", title: "Lab VM disk", dedupeKey: "nous:pane:pane:emma00001", payload: { items: [{ ref: review.id }] } }));
    await notifications.setStatus(owner, review.id, "RESOLVED", { resolvedReason: `Duplicate: asked again on ${nous.id}` });
    await notifications.setStatus(owner, nous.id, "ACKED", { answer: { text: "why not resize the disk?", routed: "NOUS" } });
    expect((await notifications.list(owner, { status: "WAITING", limit: 50 }))).toEqual([]);

    const review2 = await notifications.raise(card({ source: "MONITORING_COPILOT", kind: "MONITORING_REVIEW", dedupeKey: "monitoring:review:monevt:b" }));
    const nous2 = await notifications.raise(card({ source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: "nous:pane:pane:other0001", payload: { items: [{ ref: review2.id }] } }));
    await notifications.setStatus(owner, review2.id, "RESOLVED", { resolvedReason: `Duplicate: asked again on ${nous2.id}` });
    await notifications.setStatus(owner, nous2.id, "RESOLVED");
    expect((await notifications.list(owner, { status: "WAITING", limit: 50 })).map((item) => item.dedupeKey)).toEqual(["monitoring:review:monevt:b"]);
  });

  it("21/12 («τώρα απάντησα και ήρθε ξανά»): the operator's answer on a card answers its folded duplicates of the same kind; another kind still comes back", async () => {
    const { notifications, card } = fixture();
    const ask = (key: string, over: Partial<NotificationRaiseInput> = {}) => notifications.raise(card({ source: "MAIL_COPILOT", kind: "NEEDS_USER", paneId: "pane:mail0001", dedupeKey: key, ...over }));
    const first = await ask("mail-copilot:mailevt:a", { title: "googlebot-noindex on fr/de/es?" });
    const twin = await ask("mail-copilot:mailevt:b", { title: "noindex on the other languages: Google only?" });
    const other = await notifications.raise(card({ dedupeKey: "browser-handoff:pane:c", title: "Take over the browser" }));
    await notifications.setStatus(owner, twin.id, "RESOLVED", { resolvedReason: `Duplicate of ${first.id}` });
    await notifications.setStatus(owner, other.id, "RESOLVED", { resolvedReason: `Duplicate of ${first.id}` });
    await notifications.setStatus(owner, first.id, "ACKED", { answer: { text: "Google only", at: new Date().toISOString(), routed: "PANE" } });
    expect((await notifications.list(owner, { status: "WAITING", limit: 50 })).map((item) => item.dedupeKey)).toEqual(["browser-handoff:pane:c"]);
  });

  // Stage 7 (plan clipboard:wPbwNNNHg2q7, 12/12): a topic asked again says how it ended before; a refresh that changes nothing is no event.
  it("stage 7: a card raised again on a closed topic carries who closed the earlier one and why, and keeps it on refresh", async () => {
    // The newest closed card is the earlier one: each write a second later, so two closes never share a millisecond.
    let second0 = 0;
    const { notifications, card } = fixture(() => new Date(Date.UTC(2026, 11, 12, 10, 0, second0++)).toISOString());
    const first = await notifications.raise(card({}));
    expect(await notifications.resolve(owner, first.dedupeKey!)).toBe(1);
    expect((await notifications.get(owner, first.id))?.payload).toMatchObject({ resolvedReason: "its source closed it without saying why" });
    const second = await notifications.raise(card({ title: "Take over the browser again" }));
    expect(await notifications.resolve(owner, second.dedupeKey!, "the agent finished the step itself", "Space")).toBe(1);
    const third = await notifications.raise(card({}));
    expect(third.id).not.toBe(second.id);
    expect(third.payload.history).toEqual([
      expect.objectContaining({ how: "EARLIER", id: first.id, by: "Browser", reason: "its source closed it without saying why" }),
      expect.objectContaining({ how: "EARLIER", id: second.id, by: "Space", reason: "the agent finished the step itself" })]);
    expect((await notifications.raise(card({ body: "Step 4" }))).payload.history).toEqual(third.payload.history);
    // Review 12/12: the pane's key holds its other questions too; a different question was not asked before.
    await notifications.resolve(owner, third.dedupeKey!);
    const other = await notifications.raise(card({ title: "Which invoice address goes on the order form?", link: { target: "tab:page-1" } }));
    expect(other.payload.history).toBeUndefined();
    await notifications.resolve(owner, other.dedupeKey!);
    expect((await notifications.raise(card({ title: "Which delivery day suits you for the parcel?", link: { target: "tab:page-1" } }))).payload.history).toBeUndefined();
  });

  it("stage 7: a refresh with the same words, link and payload writes and publishes nothing; a change or a re-alert does", async () => {
    const { notifications, card, events } = fixture();
    const raised = await notifications.raise(card({ payload: { ask: { question: "Take it?", options: ["Go now"] } } }));
    await notifications.addPayload(owner, raised.id, { translated: { el: { title: "x" } } });
    const before = events.length;
    const same = await notifications.raise(card({ payload: { ask: { options: ["Go now"], question: "Take it?" } } }));
    expect(events.length).toBe(before);
    expect(same.updatedAt).toBe((await notifications.get(owner, raised.id))!.updatedAt);
    expect((await notifications.get(owner, raised.id))?.payload.translated).toBeTruthy();
    await notifications.raise(card({ body: "Changed", payload: { ask: { question: "Take it?", options: ["Go now"] } } }));
    expect(events.length).toBe(before + 1);
    await notifications.raise(card({ body: "Changed", payload: { ask: { question: "Take it?", options: ["Go now"] } } }), { realert: true });
    expect(events.length).toBe(before + 2);
  });

  it("23/12: a close reason that names another waiting card folds into it whatever its words", async () => {
    const { notifications, card } = fixture();
    const nous = await notifications.raise(card({ source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: "nous:pane:pane:dana00001" }));
    const mail = await notifications.raise(card({ source: "MAIL_COPILOT", kind: "NEEDS_USER", dedupeKey: "mail-copilot:mailevt:z" }));
    await notifications.setStatus(owner, mail.id, "RESOLVED", { resolvedReason: `Moved to my card ${nous.id} on the same pane` });
    expect((await notifications.get(owner, nous.id))?.payload.folded).toEqual([expect.objectContaining({ id: mail.id })]);
  });

  it("23/12: a folded card the operator visited (Go now) comes back unanswered; the original keeps its answer", async () => {
    const { notifications, card } = fixture();
    const agent = await notifications.raise(card({ source: "AGENT", kind: "NEEDS_YOU", dedupeKey: "agent:needs-you:pane:emma00001" }));
    const nous = await notifications.raise(card({ source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: "nous:pane:pane:emma00001" }));
    const answer = { text: "Go now", at: "2026-12-23T10:43:00.000Z", routed: "PANE" };
    await notifications.setStatus(owner, agent.id, "READ", { answer });
    await notifications.setStatus(owner, agent.id, "RESOLVED", { resolvedReason: `Duplicate of ${nous.id}` });
    await notifications.setStatus(owner, nous.id, "RESOLVED");

    const again = (await notifications.list(owner, { status: "WAITING", limit: 50 })).filter((item) => item.dedupeKey === agent.dedupeKey);
    expect(again).toHaveLength(1);
    expect(again[0]!.payload).toMatchObject({ unfoldedFrom: nous.id });
    expect(again[0]!.payload).not.toHaveProperty("answer");
    expect((await notifications.get(owner, agent.id))?.payload.answer).toEqual(answer);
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
