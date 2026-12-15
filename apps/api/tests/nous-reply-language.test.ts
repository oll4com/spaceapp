import { describe, expect, it } from "vitest";
import { expectedReplyLanguage, replyLanguageRefusal, scriptOf } from "../src/nous/reply-language.js";

// Public lab 14/12 (opencode): an English question got a Greek space_reply_now; the interim follows the operator's language.
describe("reply language", () => {
  const greek = "Ένα δωμάτιο: Getting Started — μέσα έχει μόνο το Andy (CLI, idle). Το επιβεβαιώνω και σου λέω αμέσως.";
  const english = "Which rooms do I have, and which panes are in each? Please look it up with your tools";
  it("refuses a Greek interim to an English message with no language chosen", () => {
    expect(replyLanguageRefusal(greek, expectedReplyLanguage(null, english))).toMatch(/Write it in English, the operator's language/);
  });
  it("lets the chosen Settings language win over the message's", () => {
    expect(expectedReplyLanguage("el", english)).toBe("el");
    expect(replyLanguageRefusal(greek, expectedReplyLanguage("el", english))).toBeNull();
  });
  it("allows a matching interim and anything when the language is unknown", () => {
    expect(replyLanguageRefusal("One room: Getting Started, with Andy.", expectedReplyLanguage(null, english))).toBeNull();
    expect(replyLanguageRefusal(greek, expectedReplyLanguage(null, "👍 ?"))).toBeNull();
    expect(scriptOf("สวัสดีครับ room")).toBe("th");
  });
});
