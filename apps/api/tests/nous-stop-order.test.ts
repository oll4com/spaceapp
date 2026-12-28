import type { NousMessage } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { stopOrderRefusal as refusal } from "../src/nous/stop-order.js";
import { kindRead } from "./support/text-read-fake.js";

/** The readings of 23/12: whole stops in the operator's words, and the send that carries one out. */
const read = kindRead("STOP", "μην κάνεις τίποτα", "Το αφήνουμε", "do nothing", "STOP the nouscloud");
const stopOrderRefusal = (messages: readonly NousMessage[], text: string) => refusal(messages, text, read);

let seq = 0;
const msg = (kind: NousMessage["kind"], content: string, at: string, meta: Record<string, unknown> = { person: true }): NousMessage => ({
  id: `nous_msg:${(++seq).toString(16).padStart(8, "0")}aaaaaaaaaaaaaaaa`, ownerUserId: "user:1", turnId: null, kind, status: "DONE", content, meta, createdAt: at, updatedAt: at
});
// The 8/12 conversation: 60 everyday rows, the 16/11 order, Nous's report, the operator's stop.
const filler = Array.from({ length: 60 }, (_, i) => msg("INBOX", `Room Bruno pane Cody reported progress on code check ${i}: session answer ready`, `2026-12-08T01:${String(i % 60).padStart(2, "0")}:00.000Z`));
const order = msg("OPERATOR", "σε πρωτη προτεραιοτητα να φτιαξουμε το νεο claude account για το nouscloud.example", "2026-12-08T00:10:00.000Z");
const stop = msg("OPERATOR", "Finn (νέος λογαριασμός Claude για το nouscloud):\n\nτο pane αρνείται για τέταρτη φορά.   ---' μην κάνεις τίποτα!! Πες μου ακριβώς τι έχει γίνει!!", "2026-12-08T02:47:47.130Z");
const conversation = [...filler, order, stop];
const send = `Task (operator order, ${order.id.slice(0, 17)}): the operator asked for a new Claude account for nouscloud. Sign up with crew@spaceapp.dev from a browser pane of your own.`;

describe("stop order (lessons-ignored-stop-order, 8/12)", () => {
  it("refuses a send on the stopped subject and names the operator's stop", async () => {
    const held = await stopOrderRefusal(conversation, send);
    expect(held).toContain(stop.id);
    expect(held).toContain("μην κάνεις τίποτα");
    expect(held).toMatch(/shared words: .*nouscloud/);
  });

  it("lets it go once the operator's newer message on that subject lifts the stop", async () => {
    const lift = msg("OPERATOR", "Εντάξει, προχώρα με τον νέο λογαριασμό Claude για το nouscloud", "2026-12-08T03:10:00.000Z");
    expect(await stopOrderRefusal([...conversation, lift], send)).toBeNull();
    // A newer stop on the same subject holds it again.
    expect(await stopOrderRefusal([...conversation, lift, msg("OPERATOR", "Το αφήνουμε το Claude account για το nouscloud", "2026-12-08T03:20:00.000Z")], send)).toContain("Το αφήνουμε");
  });

  it("never blocks unrelated work, a send carrying the stop out, or the operator's scoped bans", async () => {
    expect(await stopOrderRefusal(conversation, "Plan clipboard:G4TViMv5ia8q step 15: report the hidden-test score of round 3 from the A100 loop.")).toBeNull();
    expect(await stopOrderRefusal(conversation, "STOP the nouscloud Claude account sign-up now: close the claude.ai tab in your pane and report.")).toBeNull();
    // Unread (no model) or not a stop holds nothing.
    expect(await refusal(conversation, send)).toBeNull();
    expect(await refusal(conversation, send, kindRead("STOP"))).toBeNull();
    // An order the send cites that is newer than the stop is the operator's own newer word.
    const newer = msg("OPERATOR", "Ξεκίνα ξανά: νέο claude account για το nouscloud.example", "2026-12-08T03:30:00.000Z");
    expect(await stopOrderRefusal([...conversation, newer], send.replace(order.id.slice(0, 17), newer.id.slice(0, 17)))).toBeNull();
    // A pane's relay is not the operator's word.
    expect(await stopOrderRefusal([...filler, order, { ...stop, meta: { person: false } }], send)).toBeNull();
  });
});

describe("card-answer with Space trailer (nous_msg:89c7cf6b84804d199681f9a8, 8/12)", () => {
  // The operator's card answer carries Space's appended lessons that quote the old stop «μην κάνεις τίποτα!!»; the stop is Space's text, not the operator's.
  const cardAnswer = msg("OPERATOR", [
    '[Dino · Emma] My answer to "Take over the browser on dashboard.stripe.com": Done, all good',
    "(Space did not type it: Emma is the browser the operator watches live; Bob drives it, so the text went to Bob.",
    "Space's provider advice marks Claude Max \"avoid\": every account under 3% of a window left.",
    "",
    "5 lessons this turn had not seen are about it.",
    "## Your lessons about this",
    "- [lessons-ignored-stop-order] (0.60) Nous observation:",
    "8/12 02:47 UTC the operator wrote «μην κάνεις τίποτα!!» (nous_msg after Finn's 4th refusal).",
    "About 5 minutes later a background turn still sent the sign-up order to a new pane.)",
  ].join("\n"), "2026-12-08T15:33:57.000Z");

  it("does not treat Space's quoted stop in lessons as the operator's stop order", async () => {
    const asked: string[] = [];
    await refusal([...filler, { ...cardAnswer, content: `${cardAnswer.content}\nnouscloud Finn` }], "Task: take over the browser on dashboard.stripe.com for Dino and Emma, nouscloud.", async (input) => { asked.push(input.text); return null; });
    expect(asked.join()).not.toContain("μην κάνεις τίποτα");
  });

  it("stopOrderRefusal returns null even when the real stop is in the conversation", async () => {
    const send = "Task: take over the browser pane on dashboard.stripe.com and check the payments tab.";
    // The conversation includes the real stop (from the nouscloud incident) and the card answer; the card answer is NOT a stop.
    expect(await stopOrderRefusal([...filler, stop, cardAnswer], send)).toBeNull();
  });
});

describe("pasted text is not an operator stop (engproj:KQ9CLfu4c2AW, 9/12)", () => {
  const sendOn = "Task: finish the new Claude account for nouscloud; report the sign-up state from your browser pane.";
  it("ignores a stop inside a pasted lesson block, a pasted_content block or a > quote", async () => {
    const lesson = msg("OPERATOR", "Read this lesson about nouscloud:\n## Lessons\n- [lessons-ignored-stop-order] Nous observation:\nthe operator wrote μην κάνεις τίποτα!! on the nouscloud Claude sign-up\n\nwhat do you think?", "2026-12-08T04:00:00.000Z");
    const pasted = msg("OPERATOR", "see <pasted_content id=\"x\">nouscloud Claude: do nothing until told</pasted_content> fix it", "2026-12-08T04:01:00.000Z");
    const quoted = msg("OPERATOR", "> nouscloud Claude sign-up: do nothing\nwhy was this sent?", "2026-12-08T04:02:00.000Z");
    for (const message of [lesson, pasted, quoted]) expect(await stopOrderRefusal([...filler, order, message], sendOn)).toBeNull();
  });
  it("still counts the operator's own stop typed after a pasted block, and the refusal names the rule and the message", async () => {
    const own = msg("OPERATOR", "## Lessons\n- [x] old text about nouscloud\n\nnouscloud Claude account: μην κάνεις τίποτα!!", "2026-12-08T04:03:00.000Z");
    const held = await stopOrderRefusal([...filler, order, own], sendOn);
    expect(held).toMatch(new RegExp(`^Rule matched: the operator's stop order \\(stop-order.ts, ${own.id}\\)`));
    expect(held).not.toContain("old text");
  });
});
