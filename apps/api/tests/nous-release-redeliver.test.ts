import type { NousDecision } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { classifyNousOutgoing } from "../src/nous/guardrails.js";
import { approvedReleaseResend } from "../src/nous/release-redeliver.js";

const now = Date.parse("2026-11-30T12:00:00Z");
const text = "Run space-queue approve q-20261130-100000-ab12 now.";
const decision = (over: Partial<NousDecision> = {}): NousDecision => ({
  id: "nous_decision:abc123", ownerUserId: "u1", category: "RELEASE", title: "Hotfix", body: "", options: ["Approve"], recommendation: null, refs: {},
  action: { type: "PANE_TEXT", mode: "PROMPT", roomId: "room:r", paneId: "pane:p", text }, status: "APPROVED", answer: "Approve", outcome: "Sent",
  createdAt: "2026-11-30T09:00:00Z", answeredAt: "2026-11-30T09:05:00Z", ...over
} as NousDecision);
const waiting = new Set(["q-20261130-100000-ab12"]);

describe("re-delivering an approved hotfix approval (operator 30/11: one yes per release)", () => {
  it("passes the approved decision's own text while its ticket waits", () => {
    expect(classifyNousOutgoing(text)?.category).toBe("RELEASE");
    expect(approvedReleaseResend(text, [decision()], waiting, now)?.id).toBe("nous_decision:abc123");
  });
  it("refuses another ticket", () => {
    const other = "Run space-queue approve q-20261130-110000-cd34 now.";
    expect(approvedReleaseResend(other, [decision()], new Set([...waiting, "q-20261130-110000-cd34"]), now)).toBeNull();
  });
  it("refuses without an approved decision, once the ticket left approval, or after 24 h", () => {
    expect(approvedReleaseResend(text, [], waiting, now)).toBeNull();
    expect(approvedReleaseResend(text, [decision({ status: "DECLINED" })], waiting, now)).toBeNull();
    expect(approvedReleaseResend(text, [decision()], new Set(), now)).toBeNull();
    expect(approvedReleaseResend(text, [decision()], waiting, now + 24 * 3_600_000)).toBeNull();
  });
});
