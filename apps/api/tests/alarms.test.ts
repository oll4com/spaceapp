// Alarms (plan clipboard:oqnxOPjB5ppG): the operator's zone by default, a ring raised once at its time, a one-off turned off after it, a repeating one moved on,
// owner-only changes, and Nous's answer naming only what was stored.
import { describe, expect, it, vi } from "vitest";
import { InMemoryAlarmsRepository } from "@space/db";
import { alarmSummary, createAlarmsService } from "../src/alarms.js";

const owner = "user:op";
function setup(start: string) {
  let now = Date.parse(start);
  const raise = vi.fn(async () => undefined);
  const service = createAlarmsService({
    store: { upsertUser: vi.fn() as never, getUserSettings: vi.fn(async () => ({ dateTime: { timeZone: "Asia$1Jakarta" } }) as never) },
    repository: new InMemoryAlarmsRepository(), notifications: { raise }, now: () => now
  });
  return { service, raise, at: (iso: string) => { now = Date.parse(iso); return new Date(now); } };
}

describe("alarms service", () => {
  it("sets 'alarm at 13:00 to cook' in Jakarta and rings it once, then turns it off", async () => {
    const { service, raise, at } = setup("2026-11-29T05:29:00Z");
    const cook = await service.add(owner, { time: "13:00", label: "Cook" });
    expect(cook).toMatchObject({ timeZone: "Asia$1Jakarta", date: "2026-11-29", nextAt: "2026-11-29T06:00:00.000Z", enabled: true });
    expect(alarmSummary(cook)).toContain("next ring Sun 29 Nov, 13:00");
    expect(await service.ring(at("2026-11-29T05:59:30Z"))).toBe(0);
    expect(await service.ring(at("2026-11-29T06:00:10Z"))).toBe(1);
    expect(raise).toHaveBeenCalledWith(expect.objectContaining({ kind: "ALARM", source: "NOUS", dedupeKey: `alarm:${cook.id}:2026-11-29T06:00:00.000Z`,
      payload: expect.objectContaining({ alarmId: cook.id, ringsAt: "2026-11-29T06:00:00.000Z" }) }));
    expect((await service.list(owner)).alarms[0]).toMatchObject({ enabled: false, nextAt: null });
    expect(await service.ring(at("2026-11-29T06:01:00Z"))).toBe(0);
    // Switched on again: the next 13:00.
    expect(await service.update(owner, cook.id, { enabled: true })).toMatchObject({ date: "2026-11-30", nextAt: "2026-11-30T06:00:00.000Z" });
  });

  it("moves a repeating alarm to its next day and skips a ring missed by more than ten minutes", async () => {
    const { service, raise, at } = setup("2026-11-29T05:00:00Z");
    const wake = await service.add(owner, { time: "06:30", days: [1, 3, 5], label: "Wake" });
    expect(wake.nextAt).toBe("2026-11-29T23:30:00.000Z"); // Monday 06:30 BKK
    expect(await service.ring(at("2026-11-29T23:30:05Z"))).toBe(1);
    expect((await service.list(owner)).alarms[0].nextAt).toBe("2026-12-01T23:30:00.000Z"); // Wednesday
    expect(await service.ring(at("2026-12-01T23:45:00Z"))).toBe(0);
    expect(raise).toHaveBeenCalledTimes(1);
    expect((await service.list(owner)).alarms[0].nextAt).toBe("2026-12-03T23:30:00.000Z"); // Friday
  });

  it("changes and deletes only the owner's alarms", async () => {
    const { service } = setup("2026-11-29T05:00:00Z");
    const alarm = await service.add(owner, { time: "07:00" });
    await expect(service.update("user:other", alarm.id, { time: "08:00" })).rejects.toThrow("Alarm was not found.");
    await expect(service.remove("user:other", alarm.id)).rejects.toThrow("Alarm was not found.");
    expect(await service.update(owner, alarm.id, { time: "08:00", days: [5, 1, 5] })).toMatchObject({ time: "08:00", days: [1, 5], date: null });
    await service.remove(owner, alarm.id);
    expect((await service.list(owner)).alarms).toEqual([]);
  });
});
