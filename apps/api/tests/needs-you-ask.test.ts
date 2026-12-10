import { describe, expect, it, vi } from "vitest";
import type { MailCopilotEvent, Pane } from "@space/contracts";
import { mailCopilotQuestionAskSchema } from "@space/contracts";
import { notifyMailCopilotEvent } from "../src/mail-copilot/notify.js";
import { jobApplyNeedsYouAsk } from "../src/job-apply/service.js";

// Needs you as questions (plan clipboard:5AQvaoSR-IZa): every Mail Copilot needs-you record asks one question and names where the answer goes.
describe("Mail Copilot's needs-you questions", () => {
  const pane = { id: "pane:mail0001", roomId: "room:main0001", title: "Mail", mode: "MAIL_COPILOT", mailCopilotMetadata: null } as unknown as Pane;
  const event = (type: string, payload: Record<string, unknown>, message = "Needs you"): MailCopilotEvent =>
    ({ id: `mailevt:${type}`, type, message, payload, accountEmail: "op@example.com", threadId: "t1", messageId: null, paneId: pane.id, runId: null, ownerUserId: "user:operator", createdAt: "2026-10-27T04:00:00.000Z" }) as unknown as MailCopilotEvent;
  const askOf = async (input: MailCopilotEvent) => {
    const raise = vi.fn(async (value: { payload: Record<string, unknown> }) => value as never);
    await notifyMailCopilotEvent(input, { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
    return raise.mock.calls.map(([value]) => value.payload.ask).find(Boolean);
  };

  it("files the same subject from the same sender on one day under one Updates key, another subject, sender or day under its own (operator 4/12: Workable x6)", async () => {
    const raise = vi.fn(async (value: { dedupeKey: string }) => value as never);
    const mail = (id: string, from: string, subject: string, createdAt = "2026-12-04T05:00:00.000Z") => notifyMailCopilotEvent({ ...event("MAIL_RECEIVED", { from: { name: "Workable", address: from }, subject }),
      id, messageId: id, createdAt } as MailCopilotEvent, { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
    await mail("m1", "noreply@candidates.workablemail.com", "Thank you for applying");
    await mail("m2", "NoReply@candidates.workablemail.com", "Thank  you for applying", "2026-12-04T19:00:00.000Z");
    await mail("m3", "noreply@candidates.workablemail.com", "Your interview");
    await mail("m4", "jobs@elastic.co", "Thank you for applying");
    await mail("m5", "noreply@candidates.workablemail.com", "Thank you for applying", "2026-12-05T05:00:00.000Z");
    const keys = raise.mock.calls.map(([value]) => value.dedupeKey);
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(4);
  });

  it("asks the copilot's question, its review and rule decisions, and what to do with a mail only the operator handles", async () => {
    expect(await askOf(event("QUESTION", { questionId: "mailq:1", options: ["Yes", "No"] }, "Reply to Anna today?")))
      .toEqual({ question: "Reply to Anna today?", options: ["Yes", "No"], answer: { kind: "COPILOT_QUESTION", copilot: "MAIL", questionId: "mailq:1" } });
    expect(await askOf(event("QUESTION", { questionId: "mailq:2", options: ["Yes", "No"], recommended: "No" }, "Reply to Bob today?")))
      .toMatchObject({ options: ["Yes", "No"], recommended: "No" });
    expect(mailCopilotQuestionAskSchema.safeParse({ question: "Reply?", options: ["Yes", "No"], recommended: "Maybe" }).success).toBe(false);
    expect(await askOf(event("REVIEW_REQUESTED", { reviewId: "mailr:1" }, "Review the reply to Anna")))
      .toEqual({ question: "Review the reply to Anna", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailr:1" } });
    expect(await askOf(event("RULE_PROPOSED", { ruleId: "mailrule:1" }, "Archive GitHub digests")))
      .toMatchObject({ answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:1" } });
    expect(await askOf(event("NEEDS_USER", { ask: "Sign the bank's form?" }, "The bank asks for a signed form")))
      .toEqual({ question: "Sign the bank's form?", options: ["Yes", "No", "I handled it", "Ignore it"], answer: { kind: "MAIL_FIX", account: "op@example.com", threadId: "t1" } });
  });

  it("a NEEDS_USER asks its ask alone; its details are an INFO report, and with no ask the report is all (operator 30/11 nous_msg:0e4208da)", async () => {
    const raise = vi.fn(async (value: { kind: string; severity: string; title: string; body: string; payload: Record<string, unknown> }) => value as never);
    const notifications = { raise, resolve: vi.fn(async () => 0) };
    await notifyMailCopilotEvent(event("NEEDS_USER", { ask: "Sign the bank's form?" }, "The bank asks for a signed form by Friday."), { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    const [report, question] = raise.mock.calls.map(([value]) => value);
    expect(report).toMatchObject({ kind: "REPORT", severity: "INFO", title: "Mail: The bank asks for a signed form by Friday.",
      body: "The bank asks for a signed form by Friday.\n\nWhat you need to do: Sign the bank's form? (asked in its own card)" });
    expect(report!.payload.ask).toBeUndefined();
    expect(question).toMatchObject({ kind: "NEEDS_USER", severity: "ATTENTION", title: "Sign the bank's form?" });
    expect(question!.body).not.toContain("by Friday");
    raise.mockClear();
    await notifyMailCopilotEvent(event("NEEDS_USER", {}, "Left a newsletter question in the inbox."), { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    expect(raise).toHaveBeenCalledOnce();
    expect(raise.mock.calls[0]![0]).toMatchObject({ kind: "REPORT", severity: "INFO", body: "Left a newsletter question in the inbox.\n\nWhat you need to do: nothing" });
  });

  it("reports on one mail thread share one card, refreshed by the newest; another thread gets its own (audit 8/12: 151 of 328 reports repeated a thread)", async () => {
    const raise = vi.fn(async (value: { dedupeKey: string }) => value as never);
    const notifications = { raise, resolve: vi.fn(async () => 0) };
    await notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, "Temu order waits."), id: "mailevt:a" }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    await notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, "Temu order still waits."), id: "mailevt:b" }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    await notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, "Other mail."), id: "mailevt:c", threadId: "t2" }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    expect(raise.mock.calls.map(([value]) => value.dedupeKey)).toEqual(["mail-copilot:report:op@example.com:t1", "mail-copilot:report:op@example.com:t1", "mail-copilot:report:op@example.com:t2"]);
  });

  it("a no-ask report of a security alert or a failed payment gets its question card, one per thread; a copy and other reports stay reports (Nous 8/12, audit C21)", async () => {
    const raise = vi.fn(async (value: { kind: string; title: string; dedupeKey: string }) => value as never);
    const notifications = { raise, resolve: vi.fn(async () => 0) };
    const send = (message: string, threadId = "t1") => notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, message), id: `mailevt:${raise.mock.calls.length}`, threadId }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    await send("Google Workspace Alerts: ύποπτη σύνδεση για lab@example.invalid από IP 150.228.63.115. Δεν μπορώ να την επιβεβαιώσω.");
    await send("Google Workspace Alerts: ύποπτη σύνδεση για lab@example.invalid, ίδιο alert.");
    await send("LinkedIn Premium Career: αποτυχία πληρωμής· χρειάζεται ενημέρωση κάρτας.", "t2");
    await send("Hetzner: payment failed for invoice 0870.", "t3");
    const asks = raise.mock.calls.map(([value]) => value).filter((value) => value.kind === "NEEDS_USER");
    expect(asks.map((value) => [value.title.slice(0, 16), value.dedupeKey])).toEqual([["Security alert o", "mail-copilot:must-ask:op@example.com:t1"],
      ["Security alert o", "mail-copilot:must-ask:op@example.com:t1"], ["A payment failed", "mail-copilot:must-ask:op@example.com:t2"], ["A payment failed", "mail-copilot:must-ask:op@example.com:t3"]]);
    raise.mockClear();
    await send("Google Workspace example.invalid: αντίγραφο της ίδιας αποτυχίας πληρωμής (ήδη ανοιχτό στο info@example.invalid).", "t4");
    await send("Vodafone eBill: λογαριασμός 77,84 €, πληρωμή έως 28/12.", "t5");
    await send("Proxmox vzdump: το backup απέτυχε στις 2/12.", "t6");
    expect(raise.mock.calls.map(([value]) => value.kind)).toEqual(["REPORT", "REPORT", "REPORT"]);
  });

  it("a decided review closes the agent card that asks only for it (27/11 card 9f8d98b7), not one that also asks for another review", async () => {
    const card = (pane: string, question: string) => ({ source: "AGENT", dedupeKey: `agent:needs-you:${pane}`, title: "Andy needs you", body: "", payload: { ask: { question } } });
    const list = vi.fn(async () => [card("pane:a", "Approve the Civo reply in Mail Copilot (review mailrev:Eds-1)"),
      card("pane:b", "Approve mailrev:Eds-1 and mailrev:Other2"), card("pane:c", "Approve mailrev:Other2")] as never);
    const resolve = vi.fn(async () => 1);
    await notifyMailCopilotEvent(event("REVIEW_DECIDED", { reviewId: "mailrev:Eds-1" }), { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise: vi.fn(), resolve, list } });
    expect(resolve.mock.calls.map((call) => (call as unknown[])[1])).toEqual(["mail-copilot:mailrev:Eds-1", "agent:needs-you:pane:a"]);
  });

  it("asks Job Copilot's question with its options and its review as Approve or Decline; other events ask nothing", () => {
    expect(jobApplyNeedsYouAsk({ type: "QUESTION", message: "Needs you: Notice period?", payload: { questionId: "jobq:1", question: "Notice period?", options: ["1 month", "3 months"] } }))
      .toEqual({ ask: { question: "Notice period?", options: ["1 month", "3 months"], answer: { kind: "COPILOT_QUESTION", copilot: "JOB", questionId: "jobq:1" } } });
    expect(jobApplyNeedsYouAsk({ type: "REVIEW_REQUESTED", message: "Review the Acme application", payload: { reviewId: "jobr:1" } }).ask)
      .toMatchObject({ options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "JOB", item: "REVIEW", itemId: "jobr:1" } });
    expect(jobApplyNeedsYouAsk({ type: "HANDOFF_REQUESTED", message: "x", payload: {} })).toEqual({});
  });
});
