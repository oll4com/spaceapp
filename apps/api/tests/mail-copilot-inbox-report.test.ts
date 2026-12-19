import { describe, expect, it } from "vitest";
import { inboxReport, summarize } from "../src/mail-copilot/service.js";
import { claimedLeft } from "../src/mail-copilot/inbox-census.js";

const scan = (kept: Record<string, number> = {}) => ({ failed: [], listed: { "a@x.com": 30, "b@x.com": 30, "c@x.com": 30, "d@x.com": 30 }, kept });

describe("Mail Copilot run report accuracy (6/12 report-vs-reality audit)", () => {
  it("never claims a total 'in all' when an account gave no count", () => {
    const report = inboxReport([
      { account: "a@x.com", threads: 10, error: null }, { account: "b@x.com", threads: 10, error: null },
      { account: "c@x.com", threads: 5, error: null }, { account: "d@x.com", threads: null, error: "401" }
    ], scan());
    expect(report.text).toContain("(25+ across 3/4 counted; total unknown)");
    expect(report.text).not.toContain("in all");
    expect(claimedLeft(report.text)).toBeNull();
    expect(inboxReport([{ account: "a@x.com", threads: 10, error: null }], scan()).text).toContain("(10 in all, 10 left for you)");
  });

  it("notes the snapshot delta when the kept threads outnumber Gmail's count", () => {
    const counts = [{ account: "a@x.com", threads: 41, error: null }];
    expect(inboxReport(counts, scan({ waiting: 40, NEEDS_USER: 2 })).text).toContain("the inbox changed after the scan (it kept 42, Gmail counts 41 now)");
    expect(inboxReport(counts, scan({ waiting: 41 })).text).not.toContain("changed after the scan");
  });

  it("7/12: 53 INBOX threads all listed and kept by earlier decisions, 2 open, is no clean done", () => {
    const counts = [["info@example.invalid", 18], ["space_mailbox_1@gmail.com", 5], ["operator@example.invalid", 4], ["space_mailbox_2@gmail.com", 26]].map(([account, threads]) => ({ account: account as string, threads: threads as number, error: null }));
    const report = inboxReport(counts, { failed: [], listed: { "info@example.invalid": 18, "space_mailbox_1@gmail.com": 5, "operator@example.invalid": 4, "space_mailbox_2@gmail.com": 26 },
      kept: { FIXED: 1, LABELED: 1, SKIPPED: 18, ownCopy: 4, waiting: 2, ARCHIVED: 1, NEEDS_USER: 26 } });
    expect(report.unchecked).toEqual([]);
    expect(report.needsAction).toEqual(["21 INBOX threads no open item, review or decision for you accounts for (18 skipped, 1 fixed, 1 labeled, 1 archived)"]);
    expect(report.text).toContain("; NOT HANDLED: 21 INBOX threads");
    expect(claimedLeft(report.text)).toBe(53);
    expect(inboxReport(counts, { failed: [], listed: { "info@example.invalid": 18, "space_mailbox_1@gmail.com": 5, "operator@example.invalid": 4, "space_mailbox_2@gmail.com": 26 }, kept: { NEEDS_USER: 26, waiting: 2, DRAFTED: 1, ownCopy: 4, skroutzOrder: 3 } }).needsAction).toEqual([]);
  });

  it("18/12 engproj:JOujiwQwCes1: own campaign mail kept in the inbox is kept for a reason, a skipped thread still is not", () => {
    const counts = [{ account: "a@x.com", threads: 3, error: null }];
    const report = inboxReport(counts, { failed: [], listed: { "a@x.com": 3 }, kept: { NEEDS_USER: 2, campaignMail: 1 } });
    expect(report.needsAction).toEqual([]);
    expect(report.text).toContain("1 own campaign mail");
    expect(inboxReport(counts, { failed: [], listed: { "a@x.com": 3 }, kept: { campaignMail: 1, SKIPPED: 2 } }).needsAction).toEqual(["2 INBOX threads no open item, review or decision for you accounts for (2 skipped)"]);
  });

  it("summarize lists labeled so the outcomes add up to taken", () => {
    expect(summarize({ taken: 5, replied: 1, drafted: 0, archived: 1, labeled: 2, skipped: 1, needsUser: 0, fixed: 0, toNous: 1 }))
      .toBe("5 taken, 1 replied, 0 drafted, 1 archived, 2 labeled, 0 fixed, 1 skipped, 1 to Nous, 0 need you");
  });
});
