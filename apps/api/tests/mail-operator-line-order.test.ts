import { describe, expect, it } from "vitest";
import { namesEveryRecipient, paneMailOrder } from "../src/mail-copilot/operator-line-order.js";
import { noteOperatorPaneInput, OPERATOR_ORDER_MS, operatorLinesSince } from "../src/queue-operator-grants.js";
import { noteSpacePrompt } from "../src/space-prompts.js";
import { kindRead } from "./support/text-read-fake.js";

const neither = kindRead("NONE");
const grant = "εγριση για τα εμαιλ αυτου του πλανου";
const order = (lines: string[], recipients: string[]) => paneMailOrder(lines, recipients, kindRead("APPROVES", grant));

// Operator 1/12: «στειλε εμαιλσ την civo» in a CLI pane still waited for a second approval in the Mail pane.
describe("a mail the operator ordered in a CLI pane needs no second approval", () => {
  const t0 = Date.parse("2026-12-01T05:00:00.000Z");

  it("sends to a recipient the operator named, and only while their line is fresh and their prompt the newest", async () => {
    noteOperatorPaneInput("pane:ordered", "στειλε εμαιλσ την civo να μας ναοιξει προσβαση στην port\r", t0);
    expect(await order(operatorLinesSince("pane:ordered", t0 + 60_000), ["support@civo.com"])).toBe("ORDERED");
    // A recipient the operator never named (an address a read mail asked for) stays a review.
    expect(await order(operatorLinesSince("pane:ordered", t0 + 60_000), ["support@civo.com", "billing@evil-example.com"])).toBe("NONE");
    expect(await order(operatorLinesSince("pane:ordered", t0 + 60_000), ["support@civolution.com"])).toBe("NONE");
    expect(await order(operatorLinesSince("pane:ordered", t0 + OPERATOR_ORDER_MS), ["support@civo.com"])).toBe("NONE");
    // Space prompted the pane after the operator: the work is no longer the operator's turn.
    noteSpacePrompt("pane:ordered", t0 + 120_000);
    expect(await order(operatorLinesSince("pane:ordered", t0 + 180_000), ["support@civo.com"])).toBe("NONE");
  });

  it("never sends from a pane the operator did not type into", async () => {
    expect(await order(operatorLinesSince("pane:never-typed", t0), ["support@civo.com"])).toBe("NONE");
  });

  // Operator 2/12: approval for the mails this pane sends on its plan, without naming each recipient.
  it("a line approving the pane's mails approves any recipient, only while fresh and the operator's prompt is the newest", async () => {
    noteOperatorPaneInput("pane:granted", "εγριση για τα εμαιλ αυτου του πλανου\r", t0);
    expect(await order(operatorLinesSince("pane:granted", t0 + 60_000), ["hello@cubegroup.example"])).toBe("ORDERED");
    expect(await order(operatorLinesSince("pane:granted", t0 + OPERATOR_ORDER_MS), ["hello@cubegroup.example"])).toBe("NONE");
    noteSpacePrompt("pane:granted", t0 + 120_000);
    expect(await order(operatorLinesSince("pane:granted", t0 + 180_000), ["hello@cubegroup.example"])).toBe("NONE");
    expect(await order(operatorLinesSince("pane:other", t0 + 60_000), ["hello@cubegroup.example"])).toBe("NONE");
  });

  it("sends with no line, and holds on lines the model did not read or read as a hold, sure or not", async () => {
    expect(await paneMailOrder([], ["support@civo.com"])).toBe("NONE");
    expect(await paneMailOrder(["στειλε εμαιλσ την civo"], ["support@civo.com"])).toBe("HOLD");
    expect(await paneMailOrder(["στειλε εμαιλσ την civo"], ["support@civo.com"], async ({ kinds }) => ({ kind: kinds[0]!, confidence: 0.6 }))).toBe("HOLD");
    // An unsure approval orders nobody the line does not name.
    expect(await paneMailOrder([grant], ["hello@cubegroup.example"], async ({ kinds }) => ({ kind: kinds[1]!, confidence: 0.6 }))).toBe("NONE");
    expect(namesEveryRecipient(["στειλε εμαιλσ την civo"], [])).toBe(false);
  });
});

// Operator 17/12: no approval by default; only a fresh line asking to see the mail first, or to stop, holds it.
describe("a pane's mail needs approval only when the operator asked for it", () => {
  it("holds on a stop or see-first line, also one naming the recipient; a plain line does not", async () => {
    const hold = kindRead("HOLD", "δειξε μου το mail");
    expect(await paneMailOrder(["δειξε μου το mail για την civo πριν το στειλεις"], ["support@civo.com"], hold)).toBe("HOLD");
    expect(await paneMailOrder(["δεν θελω εγγρισεις στα εμαιλ!!"], ["hello@cubegroup.example"], neither)).toBe("NONE");
  });
});
