import { describe, expect, it } from "vitest";
import { closesWaitingTrigger, unbindsWork } from "../src/nous/task-update-holds.js";

const ran = "2026-12-22T10:20:25.000Z";
const closes = (over: { task?: object; report?: { status: string; at: string; left?: string[] } | null; reason?: string; status?: string } = {}) => closesWaitingTrigger(
  { task: "task:deploy01", status: over.status ?? "DONE" }, { owner: "user:o", turn: { reason: over.reason ?? "INBOX" } } as never,
  { tasks: { list: async () => [{ id: "task:deploy01", title: "Deploy result", trigger: "WEBHOOK", source: "AGENT", paneId: "pane:a", createdAt: ran, schedule: { lastRunAt: ran }, ...over.task }] },
    paneLastWorkReport: async () => over.report ?? null } as never);

describe("operator 22/12: Nous keeps waiting work", () => {
  it("does not close an agent's triggered task because it ran once", async () => {
    expect(await closes()).toBe(true);
    expect(await closes({ status: "ARCHIVED" })).toBe(true);
    expect(await closes({ report: { status: "WAITING", at: "2026-12-22T11:00:00.000Z" } })).toBe(true);
    expect(await closes({ report: { status: "DONE", at: "2026-12-22T11:00:00.000Z", left: ["live check"] } })).toBe(true);
    expect(await closes({ report: { status: "DONE", at: "2026-12-22T09:00:00.000Z", left: [] } })).toBe(true);
    expect(await closes({ task: { paneId: null } })).toBe(true);
  });

  it("closes it after its pane's done report, on the operator's word, and any other task", async () => {
    expect(await closes({ report: { status: "DONE", at: "2026-12-22T11:00:00.000Z", left: [] } })).toBe(false);
    expect(await closes({ reason: "OPERATOR" })).toBe(false);
    expect(await closes({ status: "OPEN" })).toBe(false);
    expect(await closes({ task: { trigger: "SCHEDULE" } })).toBe(false);
    expect(await closes({ task: { source: "MANUAL" } })).toBe(false);
  });

  it("unbinds a task only when it ends or gets a plan", () => {
    expect(unbindsWork({ bind: null })).toBe(true);
    expect(unbindsWork({ bind: null, status: "DONE" })).toBe(false);
    expect(unbindsWork({ bind: null, plan: "clipboard:p" })).toBe(false);
    expect(unbindsWork({})).toBe(false);
  });
});
