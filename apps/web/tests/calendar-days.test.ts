/* @vitest-environment node */
import { describe, expect, it } from "vitest";
import { dayLabel, monthDays, shiftDay, shiftMonth, weekDays } from "../src/features/task-dock/calendar-days.js";

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

describe("calendar day helpers", () => {
  it("shifts days across leap days, months and years", () => {
    expect(shiftDay("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDay("2027-02-28", 1)).toBe("2027-03-01");
    expect(shiftDay("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftDay("2026-03-15", 0)).toBe("2026-03-15");
    expect(shiftDay("2026-01-31", 30)).toBe("2026-03-02");
  });

  it("shifts months across years in both directions", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-05", 12)).toBe("2027-05");
  });

  it.each(["2026-02", "2026-06", "2027-02", "2028-02", "2026-12"])("shows six Monday-first weeks for %s", (month) => {
    const days = monthDays(month);
    expect(days).toHaveLength(42);
    expect(weekday(days[0]!)).toBe(1);
    expect(days).toContain(`${month}-01`);
    expect(days.indexOf(`${month}-01`)).toBeLessThan(7);
    days.slice(1).forEach((day, index) => expect(day).toBe(shiftDay(days[index]!, 1)));
  });

  it("starts the grid on the 1st when the month begins on a Monday", () => {
    // 1 June 2026 is a Monday.
    expect(monthDays("2026-06")[0]).toBe("2026-06-01");
    // 1 March 2026 is a Sunday, so six days of February come first.
    expect(monthDays("2026-03").slice(0, 7)).toEqual([
      "2026-02-23", "2026-02-24", "2026-02-25", "2026-02-26", "2026-02-27", "2026-02-28", "2026-03-01"
    ]);
  });

  it("returns the Monday-first week holding a day", () => {
    // 6 December 2026 is a Sunday: its week starts on the Monday six days earlier.
    expect(weekDays("2026-12-06")).toEqual([
      "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"
    ]);
    expect(weekDays("2026-11-30")[0]).toBe("2026-11-30");
    expect(weekDays("2026-12-31")).toEqual([
      "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"
    ]);
  });

  it("labels the calendar day itself, whatever the host time zone", () => {
    const previous = process.env.TZ;
    try {
      for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati", "UTC"]) {
        process.env.TZ = zone;
        expect(dayLabel("2026-01-01", { year: "numeric", month: "long", day: "numeric" })).toBe("January 1, 2026");
        expect(dayLabel("2026-12-06", { weekday: "long" })).toBe("Sunday");
      }
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
    expect(dayLabel("2026-01-01", { month: "long" }, "el-GR")).toBe("Ιανουαρίου");
  });
});
