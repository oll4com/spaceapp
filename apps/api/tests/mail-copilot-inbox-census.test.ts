import { describe, expect, it } from "vitest";
import { paneProgressSchema } from "../src/pane-reports.js";
import { inboxReport } from "../src/mail-copilot/service.js";

describe("Mail Copilot report vs the live INBOX (nous_msg:66a235d1)", () => {
  it("reads the number a done report leaves to the operator, in the agents' own words of 5/12", () => {
    // Φ3 (13), plan 3.2: the number is the report's typed inboxLeft (space-progress --inbox-left), never read from its words.
    const done = (extra: Record<string, unknown>) => paneProgressSchema.safeParse({ status: "done", left: [], summary: "Inbox: 0 archived, 2 left for you", ...extra });
    expect(done({ inboxLeft: 2 }).data?.inboxLeft).toBe(2);
    expect(done({}).data?.inboxLeft).toBeUndefined();
    expect(done({ inboxLeft: -1 }).success).toBe(false);
    expect(done({ inboxLeft: 1.5 }).success).toBe(false);
    expect(paneProgressSchema.safeParse({ status: "progress", summary: "Inbox: 2 left for you", inboxLeft: 2 }).success).toBe(false);
    const line = inboxReport([{ account: "info@example.invalid", threads: 18, error: null }], { failed: [], listed: { "info@example.invalid": 18 }, kept: {} }).text;
    expect(line).toContain("(18 in all, 18 left for you)");
  });
});
