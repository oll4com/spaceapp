import { describe, expect, it } from "vitest";
import { grantsPaneMail, holdsPaneMail, operatorLineOrders } from "../src/mail-copilot/operator-line-order.js";
import { noteOperatorPaneInput, OPERATOR_ORDER_MS, operatorLinesSince } from "../src/queue-operator-grants.js";
import { noteSpacePrompt } from "../src/space-prompts.js";

// Operator 1/12: «στειλε εμαιλσ την civo» in a CLI pane still waited for a second approval in the Mail pane.
describe("a mail the operator ordered in a CLI pane needs no second approval", () => {
  const t0 = Date.parse("2026-12-01T05:00:00.000Z");

  it("sends to a recipient the operator named, and only while their line is fresh and their prompt the newest", () => {
    noteOperatorPaneInput("pane:ordered", "στειλε εμαιλσ την civo να μας ναοιξει προσβαση στην port\r", t0);
    expect(operatorLineOrders(operatorLinesSince("pane:ordered", t0 + 60_000), ["support@civo.com"])).toBe(true);
    // A recipient the operator never named (an address a read mail asked for) stays a review.
    expect(operatorLineOrders(operatorLinesSince("pane:ordered", t0 + 60_000), ["support@civo.com", "billing@evil-example.com"])).toBe(false);
    expect(operatorLineOrders(operatorLinesSince("pane:ordered", t0 + 60_000), ["support@civolution.com"])).toBe(false);
    expect(operatorLineOrders(operatorLinesSince("pane:ordered", t0 + OPERATOR_ORDER_MS), ["support@civo.com"])).toBe(false);
    // Space prompted the pane after the operator: the work is no longer the operator's turn.
    noteSpacePrompt("pane:ordered", t0 + 120_000);
    expect(operatorLineOrders(operatorLinesSince("pane:ordered", t0 + 180_000), ["support@civo.com"])).toBe(false);
  });

  it("never sends from a pane the operator did not type into", () => {
    expect(operatorLineOrders(operatorLinesSince("pane:never-typed", t0), ["support@civo.com"])).toBe(false);
  });

  // Operator 2/12: approval for the mails this pane sends on its plan, without naming each recipient.
  it("a line approving the pane's mails approves any recipient, only while fresh and the operator's prompt is the newest", () => {
    noteOperatorPaneInput("pane:granted", "εγριση για τα εμαιλ αυτου του πλανου\r", t0);
    expect(operatorLineOrders(operatorLinesSince("pane:granted", t0 + 60_000), ["hello@cubegroup.example"])).toBe(true);
    expect(operatorLineOrders(operatorLinesSince("pane:granted", t0 + OPERATOR_ORDER_MS), ["hello@cubegroup.example"])).toBe(false);
    noteSpacePrompt("pane:granted", t0 + 120_000);
    expect(operatorLineOrders(operatorLinesSince("pane:granted", t0 + 180_000), ["hello@cubegroup.example"])).toBe(false);
    expect(operatorLineOrders(operatorLinesSince("pane:other", t0 + 60_000), ["hello@cubegroup.example"])).toBe(false);
  });

  it("reads the operator's own phrasings, and never a stop or a line without mail", () => {
    for (const line of ["συνεχισε τις αποστολες χωρις να μου ζητας εγγριση εχει ηδη την εγγριση μου γι ολες τις αποστολες εμαιλ",
      "οχι εγγριση για τα εμαιλ που στελνεις εσυ οχι για γενικα", "You have my approval for every email of this plan"]) expect(grantsPaneMail(line)).toBe(true);
    for (const line of ["μην στελνεις αλλα εμαιλ χωρις εγκριση", "stop sending, no approval for emails", "εγκριση για το deploy", "continue"])
      expect(grantsPaneMail(line)).toBe(false);
  });
});


// Operator 17/12: no approval by default; only a fresh line asking to see the mail first, or to stop, holds it.
describe("a pane's mail needs approval only when the operator asked for it", () => {
  it("holds on a stop or see-first line, never on a plain order or on no line", () => {
    expect(holdsPaneMail([])).toBe(false);
    for (const line of ["στειλε το εμαιλ στην google", "δεν θελω εγγρισεις στα εμαιλ!!", "δεν χρειαζεται να εγγρινω τιποτας στειλε το εμαιλ!!"]) expect(holdsPaneMail([line])).toBe(false);
    for (const line of ["δειξε μου το mail πριν το στειλεις", "θελω να το εγκρινω", "μην στελνεις τιποτα", "let me review it before you send"]) expect(holdsPaneMail([line])).toBe(true);
  });
});
