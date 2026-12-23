import { describe, expect, it } from "vitest";
import { inboxReport, summarize } from "../src/mail-copilot/service.js";
import { paneProgressSchema } from "../src/pane-reports.js";

const scan = (kept: Record<string, number> = {}) => ({ failed: [], listed: { "a@x.com": 30, "b@x.com": 30, "c@x.com": 30, "d@x.com": 30 }, kept });

describe("Mail Copilot run report accuracy (6/12 report-vs-reality audit)", () => {
  it("never claims a total 'in all' when an account gave no count", () => {
    const report = inboxReport([
      { account: "a@x.com", threads: 10, error: null }, { account: "b@x.com", threads: 10, error: null },
      { account: "c@x.com", threads: 5, error: null }, { account: "d@x.com", threads: null, error: "401" }
    ], scan());
    expect(report.text).toContain("(25+ across 3/4 counted; total unknown)");
    expect(report.text).not.toContain("in all");
    expect(report.text).not.toMatch(/\(\d+ in all/);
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
      kept: { FIXED: 1, LABELED: 1, SKIPPED: 18, waiting: 6, ARCHIVED: 1, NEEDS_USER: 26 } });
    expect(report.unchecked).toEqual([]);
    expect(report.needsAction).toEqual(["20 INBOX threads no open item, review or decision accounts for (18 skipped, 1 labeled, 1 archived)"]);
    expect(report.text).toContain("; NOT HANDLED: 20 INBOX threads");
    // 22/12 engproj:Wxgxv1ArZyZS: the server's own line refused the copilot's done as a decision left to the operator.
    expect(paneProgressSchema.safeParse({ status: "done", left: [], summary: "Run finished.", report: report.text }).success).toBe(true);
    expect(report.text).toContain("(53 in all");
    expect(inboxReport(counts, { failed: [], listed: { "info@example.invalid": 18, "space_mailbox_1@gmail.com": 5, "operator@example.invalid": 4, "space_mailbox_2@gmail.com": 26 }, kept: { NEEDS_USER: 26, waiting: 2, DRAFTED: 1, skroutzOrder: 3 } }).needsAction).toEqual([]);
  });

  it("20/12 engproj:Aers78y8m9lA: a thread the copilot FIXED on the operator's hand-off and left in the inbox is no needsAction", () => {
    const counts = [{ account: "a@x.com", threads: 46, error: null }];
    const report = inboxReport(counts, { failed: [], listed: { "a@x.com": 46 }, kept: { NEEDS_USER: 42, skroutzOrder: 3, FIXED: 1 } });
    expect(report.needsAction).toEqual([]);
    expect(report.text).toContain("1 fixed");
    expect(report.text).not.toContain("NOT HANDLED");
  });

  it("a thread kept for the operator is kept for a reason, a skipped thread is not", () => {
    const counts = [{ account: "a@x.com", threads: 3, error: null }];
    expect(inboxReport(counts, { failed: [], listed: { "a@x.com": 3 }, kept: { NEEDS_USER: 3 } }).needsAction).toEqual([]);
    expect(inboxReport(counts, { failed: [], listed: { "a@x.com": 3 }, kept: { NEEDS_USER: 1, SKIPPED: 2 } }).needsAction).toEqual(["2 INBOX threads no open item, review or decision accounts for (2 skipped)"]);
  });

  it("summarize lists labeled so the outcomes add up to taken", () => {
    expect(summarize({ taken: 5, replied: 1, drafted: 0, archived: 1, labeled: 2, skipped: 1, needsUser: 0, fixed: 0, toNous: 1 }))
      .toBe("5 taken, 1 replied, 0 drafted, 1 archived, 2 labeled, 0 fixed, 1 skipped, 1 to Nous, 0 need you");
  });
});
