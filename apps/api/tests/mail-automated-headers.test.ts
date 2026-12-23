// Φ3.1 (plan clipboard:eGnPLOrIPPAU): automated mail is read from its headers (RFC 3834, 2369/2919, 5321, 6522), never from words in its address.
import { describe, expect, it } from "vitest";
import { AUTOMATED_MAIL_HEADERS, automatedMail } from "../src/mail-copilot/automated-mail.js";

const mail = (headers: Record<string, string>, mimeType = "text/plain") => ({ payload: { mimeType, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) } });

describe("automatedMail", () => {
  it.each([
    ["Auto-Submitted auto-generated", mail({ "Auto-Submitted": "auto-generated" }), true],
    ["Auto-Submitted auto-replied with a parameter", mail({ "auto-submitted": "Auto-Replied; owner-email=\"x@example.invalid\"" }), true],
    ["Auto-Submitted no", mail({ "Auto-Submitted": "no" }), false],
    ["List-Id", mail({ "List-Id": "<news.shop.example>" }), true],
    ["List-Unsubscribe", mail({ "List-Unsubscribe": "<mailto:u@shop.example>" }), true],
    ["Precedence bulk", mail({ Precedence: "bulk" }), true],
    ["Precedence list", mail({ Precedence: " List " }), true],
    ["Precedence first-class", mail({ Precedence: "first-class" }), false],
    ["null Return-Path (a bounce)", mail({ "Return-Path": "<>" }), true],
    ["a delivery report", mail({}, "multipart/report"), true],
    ["a person writing from a no-reply-looking address", mail({ From: "Notifications Team <no-reply@shop.example>", "Return-Path": "<no-reply@shop.example>" }), false],
    ["no payload", {}, false]
  ])("%s", (_name, message, expected) => expect(automatedMail(message)).toBe(expected));

  it("asks Gmail for every header it reads", () => {
    expect([...AUTOMATED_MAIL_HEADERS].sort()).toEqual(["Auto-Submitted", "Content-Type", "List-Id", "List-Unsubscribe", "Precedence", "Return-Path", "X-Failed-Recipients"]);
  });
});
