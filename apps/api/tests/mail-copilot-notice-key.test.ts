import { describe, expect, it } from "vitest";
import { sameMailKey } from "../src/mail-copilot/notify.js";

describe("sameMailKey", () => {
  const event = { accountEmail: "work@example.invalid", messageId: "m1", id: "mcev-1", createdAt: "2026-12-07T12:00:00.000Z" };

  it("fits the notification schema's 200 even with a long sender and subject (7/12 ZodError dropped the notice)", () => {
    const key = sameMailKey(event, "Very.Long.Sender.Address@notifications.example-marketplace.test", "Your order ".repeat(40));
    expect(key.length).toBe(200);
    expect(key.startsWith("mail:work@example.invalid:very.long.sender.address@notifications.example-marketplace.test:2026-12-07:your order your order")).toBe(true);
  });

  it("keeps a short key whole", () => {
    expect(sameMailKey(event, "A@b.test", "  Hello   World ")).toBe("mail:work@example.invalid:a@b.test:2026-12-07:hello world");
    expect(sameMailKey(event, undefined, "x")).toBe("mail:work@example.invalid:m1");
  });
});
