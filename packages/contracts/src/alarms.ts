import { z } from "zod";
import { zoneWall } from "./appointments.js";

// Alarms that ring on the operator's phone (operator 29/11 12:29 BKK, plan clipboard:oqnxOPjB5ppG): the Nous app schedules each one with
// Android's AlarmManager; the instance keeps the list (the Alarms screen and Nous's space_alarm_* tools write it) and raises each ring as a notification.

export const ALARM_SOUNDS = ["alarm", "ringtone", "notification", "vibrate"] as const;
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24 h).");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

const alarmFields = z.object({
  label: z.string().trim().max(120).default(""),
  /** Wall-clock time in `timeZone`. */
  time: clock,
  /** Weekdays it repeats on, 0 = Sunday … 6 = Saturday; empty = once, on `date`. */
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  /** A one-off alarm's day; without one it rings at the next `time`. */
  date: day.nullable().optional(),
  timeZone: z.string().trim().min(1).max(64).optional(),
  sound: z.enum(ALARM_SOUNDS).default("alarm"),
  snoozeMinutes: z.number().int().min(1).max(60).default(10),
  enabled: z.boolean().default(true)
});
export const alarmInputSchema = alarmFields.strict();
export type AlarmInput = z.input<typeof alarmInputSchema>;
export const alarmUpdateSchema = z.object({
  label: z.string().trim().max(120).optional(), time: clock.optional(), days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  date: day.nullable().optional(), timeZone: z.string().trim().min(1).max(64).optional(), sound: z.enum(ALARM_SOUNDS).optional(),
  snoozeMinutes: z.number().int().min(1).max(60).optional(), enabled: z.boolean().optional()
}).strict();
export type AlarmUpdate = z.input<typeof alarmUpdateSchema>;

export const alarmSchema = z.object({
  id: z.string().min(1), ownerUserId: z.string().min(1), label: z.string(), time: clock, days: z.array(z.number().int()), date: day.nullable(),
  timeZone: z.string(), sound: z.enum(ALARM_SOUNDS), snoozeMinutes: z.number().int(), enabled: z.boolean(),
  /** The next ring, null when it is off or a one-off whose time is over. */
  nextAt: z.string().nullable(), createdAt: z.string(), updatedAt: z.string()
});
export type Alarm = z.infer<typeof alarmSchema>;
export interface AlarmList { alarms: Alarm[]; timeZone: string }

type Timed = Pick<Alarm, "time" | "days" | "date" | "timeZone">;
const DAY_MS = 86_400_000;

/** The instant `time` reads on wall-clock day `ymd` in `zone` (two passes, so a day that changes its offset lands right). */
function wallInstant(ymd: string, time: string, zone: string): number {
  const wall = Date.parse(`${ymd}T${time}:00Z`);
  const first = wall - (zoneWall(wall, zone).utc - wall);
  return wall - (zoneWall(first, zone).utc - first);
}

/** The first ring strictly after `afterMs`, or null: a one-off on `date` once its time passed. The days are read in the alarm's zone. */
export function alarmNextRing(alarm: Timed, afterMs: number): number | null {
  if (!alarm.days.length && alarm.date) {
    const at = wallInstant(alarm.date, alarm.time, alarm.timeZone);
    return at > afterMs ? at : null;
  }
  const today = zoneWall(afterMs, alarm.timeZone).day;
  // Eight days cover a weekly repeat whose only day is today and whose time already passed.
  for (let k = 0; k <= 8; k += 1) {
    const ymd = new Date(Date.parse(`${today}T12:00:00Z`) + k * DAY_MS).toISOString().slice(0, 10);
    if (alarm.days.length && !alarm.days.includes(new Date(`${ymd}T12:00:00Z`).getUTCDay())) continue;
    const at = wallInstant(ymd, alarm.time, alarm.timeZone);
    if (at > afterMs) return at;
  }
  return null;
}

/** An alarm as it is stored: a one-off without a day (or switched on again after its day) takes the day of its next `time`; `nextAt` follows. */
export function settleAlarm<T extends Timed & Pick<Alarm, "enabled">>(alarm: T, nowMs: number): T & { nextAt: string | null } {
  // No zod transform: these schemas are also Nous's tool schemas, which JSON Schema cannot carry a transform in.
  let item: T = { ...alarm, days: [...new Set(alarm.days)].sort((a, b) => a - b) };
  if (!item.days.length && item.enabled && (!item.date || alarmNextRing(item, nowMs) === null)) {
    const at = alarmNextRing({ ...item, date: null }, nowMs)!;
    item = { ...item, date: zoneWall(at, item.timeZone).day };
  }
  if (item.days.length && item.date) item = { ...item, date: null };
  const next = item.enabled ? alarmNextRing(item, nowMs) : null;
  return { ...item, nextAt: next === null ? null : new Date(next).toISOString() };
}
