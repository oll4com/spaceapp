// Φ3 (plan clipboard:eGnPLOrIPPAU): a bounce is read from the report's structure (RFC 6522/3464, RFC 5321 null sender, X-Failed-Recipients), never from the sender's address.
import { describe, expect, it } from "vitest";
import { AUTOMATED_MAIL_HEADERS, deliveryReport } from "../src/mail-copilot/automated-mail.js";

const mail = (headers: Record<string, string>, mimeType = "text/plain") => ({ payload: { mimeType, headers: Object.entries(headers).map(([name, value]) => ({ name, value })) } });

describe("deliveryReport", () => {
  it.each([
    ["an RFC 3464 delivery report", mail({ "Content-Type": "multipart/report; report-type=delivery-status; boundary=\"b1\"" }, "multipart/report"), { failed: [] }],
    ["a quoted, upper-case report-type with failed recipients", mail({ "content-type": "multipart/report; Report-Type=\"Delivery-Status\"", "X-Failed-Recipients": "Gone@Shop.example, other@shop.example" }, "multipart/report"), { failed: ["gone@shop.example", "other@shop.example"] }],
    ["a null sender naming failed recipients", mail({ "Return-Path": "<>", "X-Failed-Recipients": "gone@shop.example" }), { failed: ["gone@shop.example"] }],
    ["a read receipt (a report, not a delivery status)", mail({ "Content-Type": "multipart/report; report-type=disposition-notification" }, "multipart/report"), null],
    ["a null-sender auto-reply with no failed recipients", mail({ "Return-Path": "<>", "Auto-Submitted": "auto-replied" }), null],
    ["a mailer-daemon address with no report structure", mail({ From: "Mail Delivery Subsystem <mailer-daemon@mx.example>" }), null],
    ["a person's mail", mail({ From: "Someone <someone@example.invalid>", "Return-Path": "<someone@example.invalid>" }), null],
    ["no payload", {}, null]
  ])("%s", (_name, message, expected) => expect(deliveryReport(message)).toEqual(expected));

  it("asks Gmail for the headers it reads", () => {
    expect(AUTOMATED_MAIL_HEADERS).toEqual(expect.arrayContaining(["Content-Type", "Return-Path", "X-Failed-Recipients"]));
  });
});
