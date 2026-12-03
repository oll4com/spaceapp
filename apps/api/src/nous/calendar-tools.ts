import type { z } from "zod";
import { alarmSummary, alarmsFor } from "../alarms.js";
import { appointmentsFor, writeAppointment } from "../appointments.js";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolOutcome } from "./tool-deps.js";

type Args<K extends keyof typeof schemas> = z.infer<(typeof schemas)[K]>;
const fail = (display: string): NousToolOutcome => ({ ok: false, display, result: display });
const unavailable = fail("Alarms are unavailable");

/** Nous's appointment and alarm tools (alarms: plan clipboard:oqnxOPjB5ppG; each alarm answer names what was stored, so Nous confirms only that). */
export function calendarToolHandlers(store: object | undefined) {
  return {
    async space_appointments(args: Args<"space_appointments">, ctx: NousToolContext): Promise<NousToolOutcome> {
      const service = store && appointmentsFor(store);
      if (!service) return fail("Appointments are unavailable");
      const list = await service.list(ctx.owner, args.when ?? "upcoming");
      return { ok: true, display: `${list.appointments.length} ${args.when ?? "upcoming"} appointments`, result: JSON.stringify(list) };
    },
    async space_appointment_add(args: Args<"space_appointment_add">, ctx: NousToolContext): Promise<NousToolOutcome> {
      const service = store && appointmentsFor(store);
      if (!service) return fail("Appointments are unavailable");
      const item = await writeAppointment(service, ctx.owner, args);
      return { ok: true, display: `Appointment "${item.title.slice(0, 60)}" ${item.status} ${item.startsAt}`, result: JSON.stringify(item) };
    },
    async space_alarms(_args: Args<"space_alarms">, ctx: NousToolContext): Promise<NousToolOutcome> {
      const service = store && alarmsFor(store);
      if (!service) return unavailable;
      const list = await service.list(ctx.owner);
      return { ok: true, display: `${list.alarms.length} alarms`, result: list.alarms.length ? list.alarms.map(alarmSummary).join("\n") : `No alarms (time zone ${list.timeZone}).` };
    },
    async space_alarm_add(args: Args<"space_alarm_add">, ctx: NousToolContext): Promise<NousToolOutcome> {
      const service = store && alarmsFor(store);
      if (!service) return unavailable;
      const alarm = await service.add(ctx.owner, args);
      return { ok: true, display: `Alarm ${alarm.time} "${alarm.label.slice(0, 60)}"`, result: alarmSummary(alarm) };
    },
    async space_alarm_update(args: Args<"space_alarm_update">, ctx: NousToolContext): Promise<NousToolOutcome> {
      const service = store && alarmsFor(store);
      if (!service) return unavailable;
      const { id, delete: remove, ...patch } = args;
      if (remove) { await service.remove(ctx.owner, id); return { ok: true, display: "Alarm deleted", result: `Alarm ${id} deleted.` }; }
      const alarm = await service.update(ctx.owner, id, patch);
      return { ok: true, display: `Alarm ${alarm.time} ${alarm.enabled ? "on" : "off"}`, result: alarmSummary(alarm) };
    }
  };
}
