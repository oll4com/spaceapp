// Operator 2/12 (nous_msg:48a2da9a, nous_msg:4d3d0284): Mail Copilot's SK885776 stock and price question reached Needs you through Nous's card.
import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { handsKind, heldNeedsHands, notHandsRefusal } from "../src/nous/hands-only.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:hands", callId: "toolu_hands", traceId: "trace:hands" };
const room = { id: "room:lumora0001", name: "Lumora", kind: "WORKSPACE", ownerUserId: owner } as Room;
const pane = { id: "pane:mail0001", roomId: room.id, title: "Mail", paneName: "Mail", mode: "MAIL_COPILOT", isClosed: false } as unknown as Pane;
const SK885776 = { text: "Η Argyro Nathena ζητά ακόμη έναν θερμοστάτη Fan Coil SK885776 (είχε πάρει 4 το 2023): υπάρχει απόθεμα, σε ποια τιμή και με ποιον χρόνο παράδοσης να της απαντήσουμε;",
  question: "Τι απαντάμε στην πελάτισσα για τον SK885776;", ref: "notification:2e8ffac7e7f646e4a09938b7" };

describe("Nous's cards carry only what needs the operator's hands (2/12)", () => {
  it("refuses a stock, price or reply question and names what to do instead", () => {
    expect(handsKind(`${SK885776.text}\n${SK885776.question}`)).toBeNull();
    const refusal = notHandsRefusal([SK885776], ["Mail: Argyro's order"], "Mail Copilot question");
    expect(refusal).toContain("notification:2e8ffac7e7f646e4a09938b7");
    expect(refusal).toContain("space_copilot_answer");
    expect(refusal).toContain("space_resolve_notification");
    for (const text of ["Which payment terms should we offer the customer?", "Ποια τιμή δίνουμε στον πελάτη για το SK885776;", "Approve the Upwork proposal", "Choose the plan for the shop"]) {
      expect(handsKind(text), text).toBeNull();
    }
  });

  it("lets sign-in, code, CAPTCHA, pairing, Vault, payment, KYC, interview and test items through", () => {
    for (const text of ["Sign in to NBG Business", "Type the 6-digit code from your authenticator", "Solve the CAPTCHA on claude.ai", "Scan the QR on the pairing page",
      "Save the new login in the Vault", "Pay the Hetzner invoice with the saved card", "Complete your KYC with a passport photo and a selfie",
      "Your Crosschq interview is on Friday", "Take the online coding test by Monday", "Σύνδεση στο Gmail με τον κωδικό πρόσβασης", "Turn on both spaceapp-hz switches"]) {
      expect(handsKind(text), text).not.toBeNull();
    }
    expect(notHandsRefusal([{ text: "Type it in", code: true }])).toBeNull();
  });

  it("raises a card as written on the operator's own order", () => {
    expect(notHandsRefusal([SK885776], ["operator order nous_msg:4d3d0284"])).toBeNull();
  });

  it("frees a held question to Needs you only when it needs the operator's hands", () => {
    expect(heldNeedsHands({ title: "Υπάρχει σε απόθεμα ο SK885776, σε ποια τιμή και με ποιον χρόνο παράδοσης να απαντήσω στην πελάτισσα;", body: null, payload: {} })).toBe(false);
    expect(heldNeedsHands({ title: "Mail Copilot needs you", body: "NBG Business: sign in to confirm the transfer.", payload: {} })).toBe(true);
    expect(heldNeedsHands({ title: "Bob needs you", body: "Type it", payload: { ask: { question: "Type it", code: true } } })).toBe(true);
  });

  it("refuses the SK885776 card on space_notify_operator and space_focus_pane; a sign-in card goes", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], paneNotices: { notify } } as unknown as NousToolDeps);
    expect(await tools.execute("space_notify_operator", { room: "Lumora", pane: "Mail", title: "Mail Copilot question", items: [SK885776], checked: ["Mail: Argyro's order"] }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Nous answers this itself" });
    expect(await tools.execute("space_focus_pane", { room: "Lumora", pane: "Mail", reason: SK885776.text, question: SK885776.question, checked: ["Mail: Argyro's order"] }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Nous answers this itself" });
    expect(notify).not.toHaveBeenCalled();
    expect((await tools.execute("space_focus_pane", { room: "Lumora", pane: "Mail", reason: "Solve the CAPTCHA on the shop's supplier page", checked: ["Mail: the supplier page asks"] }, ctx)).ok)
      .toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
