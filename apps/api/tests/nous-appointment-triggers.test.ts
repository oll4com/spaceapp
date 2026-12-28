import { describe, expect, it } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import type { Appointment } from "@space/contracts";
import { createAppointmentsService } from "../src/appointments.js";
import { appointmentRuleLine } from "../src/nous/appointment-triggers.js";
import { OWN_REQUEST_LINE } from "../src/nous/nous-cloud-simple.js";

const now = Date.parse("2026-12-23T10:00:00.000Z");
const item = { id: "appointment:a", ownerUserId: "user:a", title: "Dentist", startsAt: "2026-12-23T11:00:00.000Z", location: "12 Main St" } as Appointment;

const NOTES = ["WHAT IT IS: Dentist, check-up.", "HOW TO JOIN: 12 Main St", "ACCOUNT: no sign-in", "WHY IT MATTERS: yearly check.", "WHAT YOU NEED: the insurance card.", "SOURCE: typed by the person.", "PREP FILE: artifact:prep"].join("\n");

describe("Nous appointment rules (plan wRch_ZXi5o9t Ε1)", () => {
  it("gives a line only with appointment rules, its key an own-request line that differs at each reminder", () => {
    expect(appointmentRuleLine(item, [], [{ key: "mail-rules-bank", text: "x" }, { key: "appointments", text: "y" }], now)).toBeNull();
    const rules = [{ key: "appointment-rules-brief", text: "a brief an hour before" }];
    const first = appointmentRuleLine(item, [now + 30 * 60_000], rules, now)!, last = appointmentRuleLine(item, [], rules, now + 30 * 60_000)!;
    expect(first.line).toContain("starts in 60 minutes");
    expect(first.line).toContain("appointment-rules-brief: a brief an hour before");
    expect(first.line).toContain("again at 2026-12-23T10:30:00.000Z");
    expect(last.line).toContain("This is the last line before it starts");
    expect(first.key).toMatch(OWN_REQUEST_LINE);
    expect(last.key).not.toBe(first.key);
  });

  it("runs once per sent reminder, and its failure neither repeats nor loses the reminder", async () => {
    const calls: number[][] = [];
    let raised = 0;
    const service = createAppointmentsService({ store: new InMemorySpaceStore(), notifications: { raise: async () => { raised += 1; }, resolve: async () => 0 },
      onReminder: async (_owner, _item, later) => { calls.push(later); throw new Error("down"); } });
    // 12:00 UTC start, reminded from 11:10: the 30 min step is still ahead, outside quiet hours.
    const start = new Date(Date.now() + 86_400_000 * 2); start.setUTCHours(12, 0, 0, 0);
    await service.repository.create("user:a", { title: "Dentist", kind: "OTHER", startsAt: start.toISOString(), timeZone: "UTC", format: "IN_PERSON", timing: "FIXED", notes: NOTES } as Parameters<typeof service.repository.create>[1], new Date().toISOString());
    const at = new Date(start.getTime() - 50 * 60_000);
    await service.remind(at);
    expect(await service.remind(at)).toBe(0);
    expect(raised).toBe(1);
    expect(calls).toEqual([[start.getTime() - 30 * 60_000]]);
  });
});
