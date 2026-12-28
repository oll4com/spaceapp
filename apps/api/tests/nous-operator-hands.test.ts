import { describe, expect, it } from "vitest";
import { statedAsk, withStated } from "../src/notifications/needs-you-gate.js";
import { heldNeedsHands, notHandsRefusal, typedPaymentHold } from "../src/nous/hands-only.js";
import { HANDS_LABEL, SECURITY_HANDS, declaredHands, paymentAskSchema } from "../src/nous/operator-hands.js";
import { focusPaneSchema, notifyOperatorArgsSchema } from "../src/nous/pane-notices.js";
import { securityAsk } from "../src/nous/tool-guards.js";

// Φ1.6: what a Needs you item asks of the operator's hands is a typed field the policy reads, never the item's words.
const plain = "Ολοκλήρωσε το βήμα στη σελίδα"; // names no hands in any word list
const card = (items: unknown[]) => ({ kind: "NOUS_PANE", source: "NOUS" as const, title: "Βήμα", body: plain, payload: { items } });

describe("typed operator hands", () => {
  it("labels every kind and keeps the security kinds a subset", () => {
    for (const label of Object.values(HANDS_LABEL)) expect(label.length).toBeGreaterThan(3);
    for (const kind of SECURITY_HANDS) expect(HANDS_LABEL[kind]).toBeDefined();
  });

  it.each(Object.keys(HANDS_LABEL))("raises an item declaring %s whatever its words say", (hands) => {
    expect(notHandsRefusal([{ text: plain, hands: hands as keyof typeof HANDS_LABEL }])).toBeNull();
  });

  it("still refuses the same words with no hands declared", () => {
    // Φ1.6: `hands` is required, so an item without it never reaches a card, whatever its words say.
    const checked = ["Space Memory: no entry"];
    expect(notifyOperatorArgsSchema.safeParse({ pane: "Bob", title: "Βήμα", items: [{ text: "Sign in to the shop and pay the invoice" }], checked }).success).toBe(false);
    expect(focusPaneSchema.safeParse({ room: "R", pane: "Bob", reason: "Sign in to the shop", checked }).success).toBe(false);
  });

  it.each([...SECURITY_HANDS])("keeps a card declaring %s open to a reason-only close", (hands) => {
    expect(securityAsk(card([{ text: plain, hands }]))).toBe(HANDS_LABEL[hands]);
  });

  it("lets a card with a non-security or no declared kind close as before", () => {
    expect(securityAsk(card([{ text: plain, hands: "SIGNATURE" }]))).toBeNull();
    expect(securityAsk(card([{ text: plain }]))).toBeNull();
  });

  it("reads a pane card's own declared hands and then no words (Φ1.6)", () => {
    const paneCard = (hands: string, text: string) => ({ ...card([]), body: text, payload: { hands } });
    expect(securityAsk(paneCard("PAYMENT", plain))).toBe(HANDS_LABEL.PAYMENT);
    expect(securityAsk(paneCard("HARDWARE", "Restart the box that prints the invoice"))).toBeNull();
    expect(securityAsk(paneCard("OPERATOR_ORDER", "Pay the invoice as you ordered"))).toBe("a payment or KYC");
  });

  it("carries a copilot's declared hands from its ask to its card (Φ1.6)", () => {
    const about = "Acme invoice 114 for March hosting", why = "only you hold the card that pays it";
    const copilotCard = (hands: "PAYMENT" | "SIGNATURE" | "NONE" | undefined) => {
      const { stated, ...rest } = statedAsk("MAIL_COPILOT", { about, why, hands }, "Ready?", "");
      expect(rest).toEqual({});
      return withStated({ kind: "NEEDS_USER", source: "MAIL_COPILOT" as const, title: "Ready?", body: "The invoice waits", payload: { ask: { question: "Ready?" } } }, { payload: { stated } });
    };
    expect(securityAsk(copilotCard("PAYMENT"))).toBe(HANDS_LABEL.PAYMENT);
    expect(securityAsk({ ...copilotCard("SIGNATURE"), body: "Sign in and pay the invoice" })).toBeNull();
    expect(securityAsk({ ...copilotCard(undefined), body: "Sign in and pay the invoice" })).toBe("a sign-in"); // an older session declares none: words, as before
    // Φ6 (32): NONE is a declaration (a question), so no word makes it hands; declared hands need no word either.
    const question = { ...copilotCard("NONE"), body: "Sign in and pay the invoice" };
    expect(securityAsk(question)).toBeNull();
    expect(heldNeedsHands(question)).toBe(false);
    expect(heldNeedsHands({ ...copilotCard(undefined), body: "Sign in and pay the invoice" })).toBe(true);
    expect(heldNeedsHands(copilotCard("SIGNATURE"))).toBe(true);
  });

  it("reads the first declared kind of a card's items and ignores unknown values", () => {
    expect(declaredHands({ items: [{ text: "a" }, { text: "b", hands: "VAULT" }, { hands: "CODE" }] })).toEqual(["VAULT", "CODE"]);
    expect(declaredHands({ items: [{ hands: "NOPE" }, { hands: 3 }] })).toEqual([]);
    expect(declaredHands({})).toEqual([]);
  });

  it("accepts hands on space_notify_operator and space_focus_pane items, and only a known kind", () => {
    const checked = ["Space Memory: no entry"];
    expect(notifyOperatorArgsSchema.parse({ pane: "Bob", title: "Βήμα", items: [{ text: plain, hands: "PAYMENT" }], checked }).items[0]!.hands).toBe("PAYMENT");
    expect(notifyOperatorArgsSchema.safeParse({ pane: "Bob", title: "Βήμα", items: [{ text: plain, hands: "PAY" }], checked }).success).toBe(false);
    expect(focusPaneSchema.parse({ room: "R", pane: "Bob", reason: plain, hands: "PAIRING", checked }).hands).toBe("PAIRING");
  });

  it("Φ1.6: holds a PAYMENT item without its typed payment or with steps, and nothing else", () => {
    const payment = { amount: 0, currency: "EUR", payee: "shop.example", at: "CARD_FORM" as const };
    expect(typedPaymentHold([{ hands: "PAYMENT" }])).toMatch(/^Not asked: premature checkout/);
    expect(typedPaymentHold([{ hands: "PAYMENT", payment, steps: ["Press Pay"] }])).toMatch(/never a list of steps/);
    expect(typedPaymentHold([{ hands: "PAYMENT", payment }])).toBeNull();
    expect(typedPaymentHold([{ hands: "SIGN_IN", steps: ["Open the page"] }, { hands: "PAYMENT", payment }])).toBeNull();
  });

  it("Φ1.6: a payment is typed: amount, ISO currency, payee and the card form, nothing more", () => {
    const payment = { amount: 15, currency: "USD", payee: "Upwork", at: "CARD_FORM" };
    expect(paymentAskSchema.parse(payment)).toEqual(payment);
    for (const bad of [{ ...payment, amount: -1 }, { ...payment, currency: "usd" }, { ...payment, at: "CHECKOUT" }, { ...payment, card: "4242" }, { amount: 15, currency: "USD", at: "CARD_FORM" }]) {
      expect(paymentAskSchema.safeParse(bad).success).toBe(false);
    }
    expect(notifyOperatorArgsSchema.parse({ pane: "Bob", title: "Πληρωμή", items: [{ text: plain, hands: "PAYMENT", payment }], checked: ["Space Memory: no entry"] }).items[0]!.payment).toEqual(payment);
  });
});
