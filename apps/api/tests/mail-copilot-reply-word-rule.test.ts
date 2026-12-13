import { forbiddingMemory } from "@space/db";
import { mailQuoteSplit } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { replyRuleUnmet, replyWordsOf } from "../src/mail-copilot/reply-word-rule.js";

// 11/12 thread 1a2642526f0e462d: mailmem:F_mSXhL2eNa5 refused a reply to a question; the only «Όχι» was our footer in the quoted mail.
const memory = { id: "mailmem:F_mSXhL2eNa5", kind: "PREFERENCE", key: "e-shop sale outreach: «όχι» replies", updatedAt: "2026-11-13T00:00:00.000Z",
  text: "Replies of «όχι/ΟΧΙ/Oxi» to the outreach «Πώληση ελληνικού e-shop 17 ετών» (sent from outreach@shop.example): no reply, no review, no question. Archive the thread." };
const inbound = "καλημερα σας ντορα τι ειναι αυτο\n\nΣτις Πέμ 11 Δεκ 2026 στις 9:02 π.μ., Shop <outreach@shop.example> έγραψε:\n"
  + "> Καλημέρα σας,\n> Αν δεν σας ενδιαφέρει, απαντήστε «Όχι» και δεν θα σας ξαναστείλουμε.";
const item = "Re: Τεχνική παρατήρηση για το kosmima-vaptisi.gr Απάντηση από outreach@shop.example: ο παραλήπτης ρώτησε τι είναι το μήνυμα";
const about = ["someone@example.invalid", "account@example.invalid", "1a2642526f0e462d"];
const forbidding = (newText: string) => forbiddingMemory(async () => [memory].filter((found) => !replyRuleUnmet(found.text, newText)), item, () => false, about, true);

describe("reply-word rules read only the sender's new text", () => {
  it("names the rule's reply words, folded", () => {
    expect(replyWordsOf(memory.text)).toEqual(["οχι", "oxi"]);
    expect(replyWordsOf("Never reply to cold outreach.")).toEqual([]);
  });

  it("a question whose quoted history holds our «Όχι» footer is not refused", async () => {
    expect((await forbidding(inbound))?.id).toBe(memory.id); // the whole mail, quotes included: the false refusal
    expect(await forbidding(mailQuoteSplit(inbound).text)).toBeNull();
  });

  it("an actual «Όχι» reply still is, and an unread thread keeps the rule", async () => {
    expect((await forbidding("ΟΧΙ ευχαριστώ"))?.id).toBe(memory.id);
    expect(replyRuleUnmet(memory.text, undefined)).toBe(false);
  });
});
