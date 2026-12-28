import { describe, expect, it } from "vitest";
import { phoneAskRepeat } from "../src/phone-ask-guard.js";

const NOW = Date.parse("2026-12-06T11:00:00.000Z");
const handoff = (reason: string, minutesAgo: number, paneId = "pane:eva") => ({ handoffRequestId: "browser_handoff:a", paneId, reason, status: "COMPLETED",
  requestedAt: new Date(NOW - minutesAgo * 60_000).toISOString() }) as never;

describe("one phone/2FA card per site sign-in in 30 minutes (engproj:SiTKcbN6fj7O)", () => {
  const ask = { paneId: "pane:eva", kind: "MFA", reason: "Tap 42 on your phone to verify it's you", site: "youtube.com", now: NOW };
  it("refuses a second phone card for the same pane and site within 30 minutes", () => {
    expect(phoneAskRepeat([handoff("MFA: [site:youtube.com] Approve the Google prompt", 10)], ask)).toMatch(/the route must change/);
    expect(phoneAskRepeat([handoff("MFA: Google phone prompt", 29)], ask)).toMatch(/the route must change/);
  });
  it("refuses another pane's phone card for the same site and account in the room (6/12: 8 YouTube asks from 4 browser panes)", () => {
    const other = handoff("MFA: [site:youtube.com] Tap 50 · Stored method GOOGLE, account a@gmail.com.", 20, "pane:other");
    expect(phoneAskRepeat([other], { ...ask, account: "a@gmail.com" })).toMatch(/^Nothing raised: pane pane:other already asked/);
    expect(phoneAskRepeat([other], ask)).toMatch(/pane pane:other/);
  });
  it("lets the first one, an older one, another pane's, another site's and a non-phone ask through", () => {
    expect(phoneAskRepeat([], ask)).toBeNull();
    expect(phoneAskRepeat([handoff("MFA: [site:youtube.com] phone", 31)], ask)).toBeNull();
    expect(phoneAskRepeat([handoff("MFA: [site:youtube.com] phone", 5, "pane:other")], { ...ask, account: "b@gmail.com" })).toBeNull();
    expect(phoneAskRepeat([handoff("MFA: phone", 5, "pane:other")], ask)).toBeNull();
    expect(phoneAskRepeat([handoff("MFA: [site:github.com] phone", 5)], ask)).toBeNull();
    expect(phoneAskRepeat([handoff("CAPTCHA: solve the puzzle", 5)], ask)).toBeNull();
    expect(phoneAskRepeat([handoff("MFA: phone", 5)], { ...ask, kind: "CAPTCHA", reason: "solve the puzzle" })).toBeNull();
  });
  it("goes by the kind the agent declared, not by words about a phone", () => {
    expect(phoneAskRepeat([handoff("OTHER: check the phone number field", 5)], ask)).toBeNull();
    expect(phoneAskRepeat([handoff("MFA: phone", 5)], { ...ask, kind: "OTHER" })).toBeNull();
  });
});
