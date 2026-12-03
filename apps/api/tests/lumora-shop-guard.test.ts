// Operator 3/12 nous_msg:ce8cce07 («πρέπει πάντα να ελέγχουμε την πληρωμή — έχουν χαθεί τα Need you που αφορούσαν το example.invalid»): Nous closed
// held example.invalid cards ("the pane takes it", 0bf9e46b after 90 s), a merged Skroutz card closed through another key (c99efdc4), and maySend sent #160372.
import { describe, expect, it, vi } from "vitest";
import { eventSchema, makeNeedsYouAsk, type NotificationRaiseInput, type Pane, type Room } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { needsPaymentCheck, lumoraShopCard, shopMailForOperator } from "../src/lumora-shop.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
const room = { id: "room:main", name: "Main", kind: "WORKSPACE", ownerUserId: owner } as Room;
const pane = { id: "pane:mail0001", roomId: room.id, title: "Mail Copilot", paneName: "Mail Copilot", mode: "MAIL_COPILOT", isClosed: false } as unknown as Pane;
const ORDER = "Ο πελάτης της παραγγελίας #160372 του e-shop Lumora ζητά παράδοση ή επιστροφή χρημάτων.";

describe("example.invalid shop words", () => {
  it("knows a shop card, a mail that is the operator's, and a reply that needs the bank check", () => {
    expect(lumoraShopCard(ORDER)).toBe(true);
    expect(lumoraShopCard("Να αποδεχτείς την παραγγελία Skroutz 261203-0650246 (Air Fryer);")).toBe(true);
    expect(lumoraShopCard("Checked first:\n• Thread: info@example.invalid 1a23a8")).toBe(true);
    expect(lumoraShopCard("Your example.invalid domain expires on 20/11: renew it")).toBe(false);
    expect(lumoraShopCard("Hetzner sent invoice 085001365346")).toBe(false);
    const mail = (account: string, to: string, subject: string, text: string) => ({ account, to: [to], subject, text });
    expect(shopMailForOperator(mail("info@example.invalid", "client@example.gr", "Re: Ερώτηση", "Ευχαριστούμε!"))).toContain("info@example.invalid to a customer");
    expect(shopMailForOperator(mail("info@example.invalid", "Ops <ops@example.invalid>", "Re: Ερώτηση", "Ευχαριστούμε!"))).toBeNull();
    expect(shopMailForOperator(mail("me@gmail.com", "x@acme.io", "Refund for order 4411", "Your refund is on its way."))).toContain("order, payment, deposit or refund");
    expect(shopMailForOperator(mail("me@gmail.com", "x@acme.io", "Intro", "Happy to talk in order to plan the pilot."))).toBeNull();
    expect(needsPaymentCheck(mail("info@example.invalid", "client@example.gr", "Re: #160372", "Η παράδοση γίνεται αύριο."))).toBe(true);
    expect(needsPaymentCheck(mail("me@gmail.com", "x@acme.io", "Refund", "Your refund for the Skroutz order is sent."))).toBe(true);
    expect(needsPaymentCheck(mail("me@gmail.com", "x@acme.io", "Refund", "Your SaaS refund is sent."))).toBe(false);
  });
});

function fixture() {
  const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
    nous: { held: async () => true, raised: () => undefined, holdsCopilotQuestions: async () => true } });
  const card = (title: string, target: string): NotificationRaiseInput => ({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION",
    title, body: `${title}\n\nChecked first:\n• Thread: info@example.invalid ${target}`, link: { target: `thread:info@example.invalid:${target}` }, dedupeKey: `mail-copilot:${makeSpaceId("mailevt")}`, telegram: null,
    payload: { ask: makeNeedsYouAsk(title, { kind: "MAIL_FIX", account: "info@example.invalid", threadId: target }, ["Prepare a reply", "I handled it"]) } });
  return { notifications, card };
}

describe("example.invalid Needs you cards stay the operator's", () => {
  it("refuses Nous's close of a held or shown shop card without the operator's answer; an operator message or an operator-answered decision closes it", async () => {
    const f = fixture();
    const held = await f.notifications.raise(f.card(ORDER, "t1"), { realert: true });
    expect(held.payload.heldForNous).toBeTruthy();
    const at = new Date().toISOString();
    const messages = [{ id: "nous_msg:operator01", ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Στείλε επιστροφή", meta: { person: true }, createdAt: at, updatedAt: at },
      { id: "nous_msg:nousreply1", ownerUserId: owner, turnId: null, kind: "NOUS", status: "DONE", content: "OK", meta: {}, createdAt: at, updatedAt: at }];
    const decisions: Record<string, unknown> = { "nous_decision:allowance1": { status: "APPROVED", answer: "Approved by allowance maySend (send kind mail-review)" },
      "nous_decision:operator01": { status: "APPROVED", answer: "Approve" } };
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], notifications: { ...f.notifications,
        // As wiring.ts passes it: by id, recording the reason and resolvedBy.
        resolve: async (o: string, id: string, reason: string) => Boolean(await f.notifications.setStatus(o, id, "RESOLVED", { resolvedReason: reason, resolvedBy: "nous" })) }, listConversation: async () => messages,
      decision: async (_owner: string, id: string) => decisions[id] ?? null } as unknown as NousToolDeps);
    const close = (reason?: string) => tools.execute("space_resolve_notification", { notification: held.id, ...(reason ? { reason } : {}) }, ctx);
    for (const reason of [undefined, "Answered by Nous to Bob: the pane takes it", "see nous_msg:nousreply1", "approved in nous_decision:allowance1"]) {
      const outcome = await close(reason);
      expect(outcome, reason).toMatchObject({ ok: false, refused: true });
      expect(outcome.result).toContain("example.invalid shop card");
    }
    expect((await f.notifications.get(owner, held.id))!.status).toBe("OPEN");
    expect(await close("The operator answered in nous_msg:operator01: refund")).toMatchObject({ ok: true, display: "Closed a notification" });
    expect((await f.notifications.get(owner, held.id))).toMatchObject({ status: "RESOLVED", payload: { resolvedBy: "nous" } });
    const second = await f.notifications.raise(f.card("Να επιστραφούν τα χρήματα της παραγγελίας #160400 του example.invalid;", "t9"), { realert: true });
    expect(await tools.execute("space_resolve_notification", { notification: second.id, reason: "Done: the operator approved nous_decision:operator01" }, ctx)).toMatchObject({ ok: true });
  });

  it("never merges two shop cards by topic, so closing the older card's thread leaves the newest open (c99efdc4)", async () => {
    const f = fixture();
    const one = await f.notifications.raise(f.card("Να αποδεχτείς την παραγγελία Skroutz 261203-0650246 (Air Fryer) έως 15:00;", "t1"), { realert: true });
    const two = await f.notifications.raise(f.card("Να αποστείλεις την παραγγελία Skroutz 261203-0650246 (Air Fryer) έως 07/12;", "t2"), { realert: true });
    expect(two.id).not.toBe(one.id);
    expect(two.payload.mergedKeys).toBeUndefined();
    expect(await f.notifications.resolve(owner, one.dedupeKey!, "thread handled")).toBe(1);
    expect((await f.notifications.get(owner, two.id))!.status).toBe("OPEN");
  });
});

describe("a merged card closed through one of its keys records why", () => {
  it("writes resolvedReason on the merged path too", async () => {
    const f = fixture();
    const card = (body: string, target: string): NotificationRaiseInput => ({ ...f.card("Billing", target), title: "Mail Copilot needs you", body, link: { target: `thread:a@b.gr:${target}` } });
    const one = await f.notifications.raise(card("Google Cloud billing account 01A2B3-C4D5E6-F7G8H9: update the card", "t1"));
    const two = await f.notifications.raise(card("Billing account 01A2B3-C4D5E6-F7G8H9 will be suspended in 3 days", "t2"));
    expect(two.id).toBe(one.id);
    expect(await f.notifications.resolve(owner, (two.payload.mergedKeys as string[])[0]!, "its thread was answered")).toBe(1);
    expect((await f.notifications.get(owner, one.id))!.payload.resolvedReason).toBe("its thread was answered");
  });
});
vi.setConfig({ testTimeout: 30_000 });
