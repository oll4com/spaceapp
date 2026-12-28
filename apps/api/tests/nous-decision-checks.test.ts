import { describe, expect, it } from "vitest";
import type { ClipboardItem } from "@space/contracts";
import { manualForAutomaticHold, releaseLeavesOutHold } from "../src/nous/decision-checks.js";
import { kindRead } from "./support/text-read-fake.js";

const plan = (over: Partial<ClipboardItem> = {}) => ({
  id: "clipboard:_7WsIxNDC_c2", title: "Nous Cloud: διορθώσεις μετά την 0.1.12 και την επαναφορά (29/11)", text: "a–h", isCompleted: false,
  steps: [{ order: 1, title: "Tabs inactive in Simple, not removed", status: "IN_PROGRESS" }, { order: 2, title: "Mode switch error", status: "COMPLETED" }],
  ...over,
}) as unknown as ClipboardItem;

describe("Daily Nous errors 29/11: decision checks", () => {
  // Decision 18b02cd5 → correction nous_msg:35d48a26 «Η έκδοση 0.1.13 δεν έχει όλες τις διορθώσεις που ζήτησα!!!».
  const card = { category: "DESTRUCTIVE" as const, title: "Δημοσίευση Nous Cloud 0.1.13 τώρα (fast, χωρίς npm)",
    text: "Το APK Nous Cloud 0.1.13 είναι έτοιμο. Διορθώνει το ξυπνητήρι. Δεν χρειάζεται npm.\nPublish 0.1.13 (vc14) now, on the same route as 0.1.12." };

  it("holds a publish while an open plan on the product has open steps, naming them", async () => {
    const held = await releaseLeavesOutHold(card, async () => [plan()]);
    expect(held?.[1]).toContain("clipboard:_7WsIxNDC_c2");
    expect(held?.[1]).toContain("Tabs inactive in Simple");
    expect(held?.[1]).not.toContain("Mode switch error");
  });

  it("holds it whatever the words, and passes when the card names the plan, is a DIRECTION, names no version or shares no open plan", async () => {
    expect(await releaseLeavesOutHold({ ...card, text: `${card.text}\nΔεν περιλαμβάνει τα a–h, έρχονται στην 0.1.14.` }, async () => [plan()])).not.toBeNull();
    expect(await releaseLeavesOutHold({ category: "RELEASE", title: "Nous Cloud 0.1.13: να βγει", text: "Έτοιμο." }, async () => [plan()])).not.toBeNull();
    expect(await releaseLeavesOutHold({ ...card, category: "DIRECTION" }, async () => [plan()])).toBeNull();
    expect(await releaseLeavesOutHold({ ...card, text: `${card.text}\nPlan clipboard:_7WsIxNDC_c2 stays open.` }, async () => [plan()])).toBeNull();
    expect(await releaseLeavesOutHold(card, async () => [plan({ title: "SpaceApp 1.2.6 box rollout" })])).toBeNull();
    expect(await releaseLeavesOutHold(card, async () => [plan({ steps: [{ order: 1, title: "x", status: "COMPLETED" }] as ClipboardItem["steps"] })])).toBeNull();
    expect(await releaseLeavesOutHold(card, async () => { throw new Error("no plans"); })).toBeNull();
    expect(await releaseLeavesOutHold({ category: "RELEASE", title: "Nous Cloud: keep the old tabs?", text: "Keep or hide." }, async () => [plan()])).toBeNull();
  });

  // Decision 6257f407 (predicted yes 85 %) → «θελω να βρεις τροπο να μεταφερεις τους λογαριασμους που κανω login στο apk», nous_msg:7b24263b.
  it("holds a pick the model reads as typed by hand for an automatic ask, and nothing unread or unsure", async () => {
    const context = "Πολλοί λογαριασμοί email στο Nous Cloud: IMAP/SMTP (επιλογή Α)\nIMAP/SMTP: διεύθυνση και κωδικός στις Ρυθμίσεις.\n• Operator message 7b24263b: wants several email accounts auto-linked to the email pane";
    const typed = "Ναι, επιλογή Α: δεν χρειάζεται έλεγχο Google.\nΠολλοί λογαριασμοί email στο Nous Cloud: IMAP/SMTP (επιλογή Α)";
    const read = kindRead("TYPED", `PICK: ${typed}\nCARD: ${context}`);
    expect((await manualForAutomaticHold({ pick: typed, context }, read))?.[0]).toContain("automatic");
    expect(await manualForAutomaticHold({ pick: "Option B: the app's Google sign-in passes its accounts to the box", context }, read)).toBeNull();
    expect(await manualForAutomaticHold({ pick: typed, context }, async ({ kinds }) => ({ kind: kinds[0]!, confidence: 0.7 }))).toBeNull();
    expect(await manualForAutomaticHold({ pick: typed, context })).toBeNull();
  });
});
