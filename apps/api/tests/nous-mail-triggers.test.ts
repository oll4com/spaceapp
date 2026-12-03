import { describe, expect, it } from "vitest";
import type { MailThreadSummary, Room } from "@space/contracts";
import { createMailTriggers } from "../src/nous/mail-triggers.js";

const room = { id: "room:a", ownerUserId: "user:a", kind: "NORMAL" } as unknown as Room;
const mail = (messageId: string, receivedAt: string, extra: Partial<MailThreadSummary> = {}) => ({ account: "a@x.com", threadId: `t-${messageId}`, messageId,
  from: { name: "Bank", address: "bank@x.com" }, subject: `Subject ${messageId}`, receivedAt, ...extra }) as MailThreadSummary;

describe("Nous mail triggers (plan lIJvTm_bz0ck step Ε11)", () => {
  it("seeds on first sight, then announces only newer inbound mail, and nothing without mail rules", async () => {
    let inbox = [mail("m1", "2026-12-01T08:00:00.000Z")];
    let notes = [{ key: "mail-rules-bank", text: "tell me when the bank writes" }];
    const lines: Array<{ key: string; line: string }> = [];
    const tick = createMailTriggers({ rooms: () => [room], notes: async () => notes, threads: async () => ({ threads: inbox, nextPageToken: null, errors: [] }),
      notice: (_owner, key, line) => { lines.push({ key, line }); } });
    expect(await tick()).toBe(0);
    inbox = [mail("m3", "2026-12-01T09:00:00.000Z", { newestLabelIds: ["SENT"] }), mail("m2", "2026-12-01T08:30:00.000Z"), ...inbox];
    expect(await tick()).toBe(1);
    expect(lines[0]!.key).toBe("mail-trigger:m2");
    expect(lines[0]!.line).toContain("mail-rules-bank: tell me when the bank writes");
    expect(await tick()).toBe(0);
    notes = [{ key: "lessons", text: "x" }];
    inbox = [mail("m4", "2026-12-01T10:00:00.000Z"), ...inbox];
    expect(await tick()).toBe(0);
  });
});
