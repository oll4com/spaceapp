// Operator 3/12 nous_msg:ce8cce07 («πρέπει πάντα να ελέγχουμε την πληρωμή — έχουν χαθεί τα Need you που αφορούσαν το example.invalid»): Nous closed
// held example.invalid cards ("the pane takes it", 0bf9e46b after 90 s), a merged Skroutz card closed through another key (c99efdc4), and maySend sent #160003.
// Operator 5/12 nous_msg:9fcf6cc9 (three cards for Skroutz 261205-1600004): the payment check stays; shop cards are Nous's to close and one per order.
import { describe, expect, it, vi } from "vitest";
import { eventSchema, makeNeedsYouAsk, type NotificationRaiseInput, type Pane, type Room } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { courtesyReply, needsPaymentCheck, lumoraShopCard, paidClaimWithoutPayment, shopMailForOperator, shopOrderIds, skroutzOrder, stockLine } from "../src/lumora-shop.js";
import { sweepCopilotQuestions } from "../src/nous/copilot-questions.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
const room = { id: "room:main", name: "Main", kind: "WORKSPACE", ownerUserId: owner } as Room;
const pane = { id: "pane:mail0001", roomId: room.id, title: "Mail Copilot", paneName: "Mail Copilot", mode: "MAIL_COPILOT", isClosed: false } as unknown as Pane;
const ORDER = "Ο πελάτης της παραγγελίας #160003 του e-shop Lumora ζητά παράδοση ή επιστροφή χρημάτων.";

describe("example.invalid courtesy replies (operator 5/12 nous_msg:0b844c99)", () => {
  it("knows a thank-you that commits nothing from a reply about an order, money, shipping, price, offer, stock or a complaint", () => {
    const reply = (text: string, subject = "RE: Τελική παρτίδα αποθέματος αξεσουάρ και ανταλλακτικών κινητών") => ({ account: "info@example.invalid", to: ["manolis@example.gr"], subject, text });
    // mailrev:exampleRev40: the thread's subject names stock; the reply's own words are a pure thank-you.
    expect(courtesyReply(reply("Καλησπέρα,\n\nΣας ευχαριστούμε πολύ για τα καλά σας λόγια και τις ευχές. Σας ευχόμαστε κι εμείς υγεία και κάθε επιτυχία στη συνέχεια.\n\nLumora Team"))).toBe(true);
    expect(courtesyReply(reply("Thank you, all the best!\n\nOn Fri, 5 Dec 2026, Manos wrote:\n> What is your price for the lot?"))).toBe(true);
    for (const text of ["Ευχαριστούμε! Η τιμή ισχύει μέχρι την Παρασκευή.", "Ευχαριστούμε, η παραγγελία σας φεύγει αύριο.", "Thanks! We can offer 10% off.", "Ευχαριστούμε, η επιστροφή χρημάτων έγινε.",
      "Thanks, the refund is on its way.", "Ευχαριστούμε, στέλνουμε με courier.", "Λυπούμαστε για το παράπονό σας.", "Thanks, 40 € it is.", "Ευχαριστούμε, το απόθεμα τελείωσε."]) {
      expect(courtesyReply(reply(text)), text).toBe(false);
    }
    expect(courtesyReply(reply("Ευχαριστούμε πολύ!", "Re: Πληρωμή παραγγελίας #160003"))).toBe(false);
  });
});

// Operator 19/12: «ετοιμοπαράδοτο;» for SK1621101 was answered with no look at the example.invalid stock (2 in stock).
describe("example.invalid stock check", () => {
  it("shows the stock a reply carries on the card", () => {
    expect(stockLine({ products: [{ productCode: "SK1621101", amount: 2 }, { productCode: "SK1", amount: 0 }], source: "cs-stock.sh 19/12" }))
      .toBe("Stock check (example.invalid): SK1621101 2 in stock, SK1 OUT OF STOCK (source: cs-stock.sh 19/12)");
    expect(stockLine(undefined)).toBeNull();
  });
});

describe("example.invalid shop words", () => {
  it("knows a shop card, a mail that is the operator's, a reply that needs the bank check, a Skroutz order and its number", () => {
    expect(lumoraShopCard(ORDER)).toBe(true);
    expect(lumoraShopCard("Να αποδεχτείς την παραγγελία Skroutz 260000-0000005 (Air Fryer);")).toBe(true);
    // 4/12: the mailbox in "Checked first" alone is no shop card (a Streamo recruiter or Hugging Face card read in info@example.invalid).
    expect(lumoraShopCard("Checked first:\n• Thread: info@example.invalid 1a23a8")).toBe(false);
    expect(lumoraShopCard("Πώς θέλεις να απαντήσω στον recruiter της Streamo;\n\nChecked first:\n• Thread: info@example.invalid 1a23d6")).toBe(false);
    expect(lumoraShopCard("Να αποσταλούν οι 2 παραγγελίες του Temu (κατάστημα lumoragr);\n\nChecked first:\n• Thread: info@example.invalid 1a23c5")).toBe(true);
    expect(lumoraShopCard("Your example.invalid domain expires on 20/11: renew it")).toBe(false);
    expect(lumoraShopCard("Hetzner sent invoice 080000000001")).toBe(false);
    const mail = (account: string, to: string, subject: string, text: string) => ({ account, to: [to], subject, text });
    expect(shopMailForOperator(mail("info@example.invalid", "client@example.gr", "Re: Ερώτηση", "Ευχαριστούμε!"))).toContain("info@example.invalid to a customer");
    expect(shopMailForOperator(mail("info@example.invalid", "Ops <ops@example.invalid>", "Re: Ερώτηση", "Ευχαριστούμε!"))).toBeNull();
    expect(shopMailForOperator(mail("me@gmail.com", "x@acme.io", "Refund for order 4411", "Your refund is on its way."))).toContain("payment, deposit or refund");
    // 5/12: a routine order or shipping mail from another mailbox goes under the usual rules.
    expect(shopMailForOperator(mail("me@gmail.com", "x@acme.io", "Your order 4411", "Your order ships tomorrow."))).toBeNull();
    expect(shopMailForOperator(mail("me@gmail.com", "x@acme.io", "Intro", "Happy to talk in order to plan the pilot."))).toBeNull();
    expect(needsPaymentCheck(mail("info@example.invalid", "client@example.gr", "Re: #160003", "Η παράδοση γίνεται αύριο."))).toBe(true);
    expect(needsPaymentCheck(mail("me@gmail.com", "x@acme.io", "Refund", "Your refund for the Skroutz order is sent."))).toBe(true);
    expect(needsPaymentCheck(mail("me@gmail.com", "x@acme.io", "Refund", "Your SaaS refund is sent."))).toBe(false);
    // 4/12: every reply about an order is checked against the bank, not only one naming the payment.
    expect(needsPaymentCheck(mail("info@example.invalid", "client@example.gr", "Re: Ερώτηση", "Η παραγγελία σας #160003 είναι έτοιμη."))).toBe(true);
    expect(needsPaymentCheck(mail("info@example.invalid", "client@example.gr", "Re: Ερώτηση", "Ευχαριστούμε!"))).toBe(false);
    // engproj:7CWIHnBqBgN_: a stock offer to a wholesale buyer quoting shipping and payment terms is no customer reply.
    const offer = "Σας προσφέρουμε 3.709 θήκες κινητών σε τιμή χονδρικής 0,05–0,10 €/τεμ. Ελάχιστη παραγγελία 500 τεμ., πληρωμή με κατάθεση πριν την αποστολή, παράδοση σε 2 ημέρες.";
    expect(needsPaymentCheck(mail("info@example.invalid", "buyer@example.test", "Προσφορά στοκ example.invalid", offer))).toBe(false);
    expect(needsPaymentCheck(mail("info@example.invalid", "buyer@example.test", "Re: Προσφορά", "Η παραγγελία σας #160003 από την προσφορά παραδίδεται αύριο."))).toBe(true);
    expect(needsPaymentCheck(mail("info@example.invalid", "client@example.test", "Re: Προσφορά", "Λάβαμε την κατάθεσή σας για την προσφορά."))).toBe(true);
    expect(needsPaymentCheck(mail("info@example.invalid", "client@example.test", "Re: Ερώτηση", "Η πληρωμή με αντικαταβολή γίνεται στην παράδοση."))).toBe(true);
    const notFound = { status: "NOT_FOUND" as const, source: "Eurobank 4/12" };
    expect(paidClaimWithoutPayment(mail("info@example.invalid", "client@example.gr", "Re: #160003", "Λάβαμε την κατάθεσή σας."), notFound)).toBe(true);
    expect(paidClaimWithoutPayment(mail("info@example.invalid", "client@example.gr", "Re: #160003", "Your payment has been received."), notFound)).toBe(true);
    expect(paidClaimWithoutPayment(mail("info@example.invalid", "client@example.gr", "Re: #160003", "Ελέγχουμε την κατάθεσή σας και επανερχόμαστε."), notFound)).toBe(false);
    expect(paidClaimWithoutPayment(mail("info@example.invalid", "client@example.gr", "Re: #160003", "Λάβαμε την κατάθεσή σας."), { ...notFound, status: "FOUND" })).toBe(false);
    expect(skroutzOrder("noreply@skroutz.gr\nΝέα παραγγελία για το κατάστημά σας!")).toBe(true);
    expect(skroutzOrder("Να γίνει αποδοχή της παραγγελίας Skroutz 261205-1600004 έως 07/12 15:00;")).toBe(true);
    expect(skroutzOrder("Temu Seller: Έχετε μια νέα παραγγελία")).toBe(false);
    expect([...shopOrderIds("Skroutz 261205-1600004 και lumora #160003, τηλ. 2101234567")]).toEqual(["261205-1600004", "#160003"]);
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
describe("example.invalid shop cards are Nous's to close (operator 5/12 nous_msg:9fcf6cc9)", () => {
  const tools = (f: ReturnType<typeof fixture>, extra: Partial<NousToolDeps> = {}) => createNousTools({ rooms: async () => [room], listPanes: async () => [pane], notifications: { ...f.notifications,
    // As wiring.ts passes it: by id, recording the reason and resolvedBy.
    resolve: async (o: string, id: string, reason: string) => Boolean(await f.notifications.setStatus(o, id, "RESOLVED", { resolvedReason: reason, resolvedBy: "nous" })) }, ...extra } as unknown as NousToolDeps);

  it("closes a held shop card with Nous's reason and no operator citation", async () => {
    const f = fixture();
    const held = await f.notifications.raise(f.card(ORDER, "t1"), { realert: true });
    expect(held.payload.heldForNous).toBeTruthy();
    const close = (reason?: string) => tools(f).execute("space_resolve_notification", { notification: held.id, ...(reason ? { reason } : {}) }, ctx);
    expect(await close("Accepted in Skroutz Merchants at 00:38; payment check FOUND")).toMatchObject({ ok: true, display: "Closed a notification" });
    expect((await f.notifications.get(owner, held.id))).toMatchObject({ status: "RESOLVED", payload: { resolvedBy: "nous" } });
  });

  it("merges shop cards naming the same order number into one; other orders stay their own card (c99efdc4)", async () => {
    const f = fixture();
    const one = await f.notifications.raise(f.card("Να αποδεχτείς την παραγγελία Skroutz 260000-0000005 (Air Fryer) έως 15:00;", "t1"), { realert: true });
    const two = await f.notifications.raise(f.card("Να αποστείλεις την παραγγελία Skroutz 260000-0000005 (Air Fryer) έως 07/12;", "t2"), { realert: true });
    const other = await f.notifications.raise(f.card("Να αποδεχτείς την παραγγελία Skroutz 261203-2345678 (Κουβέρτα);", "t3"), { realert: true });
    expect(two.id).toBe(one.id);
    expect(other.id).not.toBe(one.id);
    expect(await f.notifications.resolve(owner, one.dedupeKey!, "accepted")).toBe(1);
    expect((await f.notifications.get(owner, other.id))!.status).toBe("OPEN");
  });

  it("never turns a shop card into another mail's card through the shared Checked first lines", async () => {
    const f = fixture();
    const SKROUTZ = "Να διεκπεραιωθεί η νέα παραγγελία Skroutz;";
    const shop = await f.notifications.raise(f.card(SKROUTZ, "1a23a824ac3f8bbb"), { realert: true });
    const streamo = await f.notifications.raise(f.card("Πώς θέλεις να απαντήσω στον recruiter της Streamo;", "1a23d60966598767"), { realert: true });
    expect(streamo.id).not.toBe(shop.id);
    expect((await f.notifications.get(owner, shop.id))!.title).toBe(SKROUTZ);
  });

  it("answers a held shop card by its notification id like any Mail Copilot card", async () => {
    const f = fixture();
    const shop = await f.notifications.raise(f.card("Να αποσταλούν οι 2 παραγγελίες του Temu (κατάστημα lumoragr) για να μην υπάρξει πρόστιμο;", "1a23c55998891b55"), { realert: true });
    expect(await tools(f, { copilots: { items: async () => [], answerQuestion: async () => "", mailFix: vi.fn() } } as never)
      .execute("space_copilot_answer", { copilot: "MAIL", question: shop.id, answer: "I handled it" }, ctx)).toMatchObject({ ok: true });
    expect((await f.notifications.get(owner, shop.id))!.status).toBe("RESOLVED");
  });

  it("lets the sweep close a shop card whose pane closed, or whose Nous card ended", async () => {
    const f = fixture();
    const shop = await f.notifications.raise(f.card(ORDER, "t1"), { realert: true });
    let at = Date.now();
    const sweep = (paneKept: boolean) => sweepCopilotQuestions({ notifications: f.notifications, sources: ["MAIL_COPILOT"], holds: async () => true, now: () => at, missingSince: new Map(),
      openItemIds: async () => new Set<string>(), paneKept: async () => paneKept });
    const missing = new Map<string, number>();
    const gone = () => sweepCopilotQuestions({ notifications: f.notifications, sources: ["MAIL_COPILOT"], holds: async () => true, now: () => at, missingSince: missing,
      openItemIds: async () => new Set<string>(), paneKept: async () => false });
    await gone();
    at += 5 * 60_000;
    await gone();
    expect((await f.notifications.get(owner, shop.id))!.status).toBe("RESOLVED");
    const nous = await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: null, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION",
      title: "example.invalid: refund #160003?", body: "Refund?", link: {}, dedupeKey: "nous:test:withdrawn", telegram: null, payload: {} });
    const onNous = await f.notifications.raise(f.card(ORDER.replace("160003", "160999"), "t2"), { realert: true });
    await f.notifications.addPayload(owner, onNous.id, { heldForNous: { ...(onNous.payload.heldForNous as object), card: nous.id } });
    await f.notifications.resolve(owner, nous.dedupeKey!, "withdrawn by Nous");
    await sweep(true);
    expect((await f.notifications.get(owner, onNous.id))!.status).toBe("RESOLVED");
  });

  it("passes Nous's answer to a Mail Copilot question about an lumora order without an operator citation", async () => {
    const answerQuestion = vi.fn(async () => "Answered.");
    const f = fixture();
    await tools(f, { copilots: { items: async () => [{ copilot: "MAIL", kind: "QUESTION", id: "mailq:shop000001", paneId: pane.id, title: "Needs you", detail: ORDER }], answerQuestion } } as never)
      .execute("space_copilot_answer", { copilot: "MAIL", question: "mailq:shop000001", answer: "Delivery tomorrow by ACS; payment check FOUND" }, ctx);
    expect(answerQuestion).toHaveBeenCalledTimes(1);
  });
});
vi.setConfig({ testTimeout: 30_000 });
