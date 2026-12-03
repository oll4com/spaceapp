// Alarm rings (plan clipboard:oqnxOPjB5ppG): once, on repeat days, in the alarm's zone, across a DST change.
import { describe, expect, it } from "vitest";
import { alarmInputSchema, alarmNextRing, settleAlarm } from "../src/alarms.js";

const bkk = { timeZone: "Asia$1Jakarta", date: null };
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

describe("alarmNextRing", () => {
  it("rings a one-off at the next 13:00 in Jakarta, today or tomorrow", () => {
    // 12:29 BKK = 05:29Z
    expect(iso(alarmNextRing({ ...bkk, time: "13:00", days: [] }, Date.parse("2026-11-29T05:29:00Z")))).toBe("2026-11-29T06:00:00.000Z");
    expect(iso(alarmNextRing({ ...bkk, time: "13:00", days: [] }, Date.parse("2026-11-29T06:00:00Z")))).toBe("2026-11-30T06:00:00.000Z");
  });
  it("rings a one-off on its date only, then never", () => {
    const alarm = { ...bkk, time: "07:30", days: [], date: "2026-12-01" };
    expect(iso(alarmNextRing(alarm, Date.parse("2026-11-29T00:00:00Z")))).toBe("2026-12-01T00:30:00.000Z");
    expect(alarmNextRing(alarm, Date.parse("2026-12-01T00:30:00Z"))).toBeNull();
  });
  it("repeats on its weekdays only, read in its zone", () => {
    // Sunday 29/11; Mon-Fri at 06:00 BKK: next is Monday 30/11 06:00 BKK = 29/11 23:00Z (a Sunday in UTC).
    const weekdays = { ...bkk, time: "06:00", days: [1, 2, 3, 4, 5] };
    expect(iso(alarmNextRing(weekdays, Date.parse("2026-11-29T05:00:00Z")))).toBe("2026-11-29T23:00:00.000Z");
    // Friday 4/12 after it rang: the next is Monday 7/12.
    expect(iso(alarmNextRing(weekdays, Date.parse("2026-12-03T23:00:00Z")))).toBe("2026-12-06T23:00:00.000Z");
    // Weekly on Sunday, today's time passed: a week later.
    expect(iso(alarmNextRing({ ...bkk, time: "09:00", days: [0] }, Date.parse("2026-11-29T03:00:00Z")))).toBe("2026-12-06T02:00:00.000Z");
  });
  it("keeps the wall time across a daylight-saving change", () => {
    const athens = { timeZone: "Europe/Athens", date: null, time: "08:00", days: [] as number[] };
    // Athens leaves summer time on 25/10/2026: 08:00 is 05:00Z before and 06:00Z after.
    expect(iso(alarmNextRing(athens, Date.parse("2026-10-24T06:00:00Z")))).toBe("2026-10-25T06:00:00.000Z");
    expect(iso(alarmNextRing(athens, Date.parse("2026-10-23T04:00:00Z")))).toBe("2026-10-23T05:00:00.000Z");
  });
});

describe("settleAlarm", () => {
  const now = Date.parse("2026-11-29T05:29:00Z");
  it("gives a one-off its day and next ring; an off one has none", () => {
    const input = alarmInputSchema.parse({ time: "13:00", label: "Cook" });
    expect(input).toMatchObject({ days: [], sound: "alarm", snoozeMinutes: 10, enabled: true });
    expect(settleAlarm({ ...input, ...bkk }, now)).toMatchObject({ date: "2026-11-29", nextAt: "2026-11-29T06:00:00.000Z" });
    expect(settleAlarm({ ...input, ...bkk, enabled: false }, now).nextAt).toBeNull();
  });
  it("moves a one-off switched on again after its day to the next time; a repeating one drops its date", () => {
    expect(settleAlarm({ ...bkk, time: "13:00", days: [], date: "2026-11-20", enabled: true }, now)).toMatchObject({ date: "2026-11-29" });
    expect(settleAlarm({ ...bkk, time: "13:00", days: [3, 1, 1], date: "2026-11-20", enabled: true }, now).date).toBeNull();
    expect(settleAlarm({ ...bkk, time: "13:00", days: [3, 1, 1], enabled: true }, now).days).toEqual([1, 3]);
    expect(() => alarmInputSchema.parse({ time: "25:00" })).toThrow();
  });
});
