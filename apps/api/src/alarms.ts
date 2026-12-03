import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import {
  agentLanguageOf, alarmInputSchema, alarmUpdateSchema, ownerWorkingTimeZone, settleAlarm, type Alarm, type AlarmInput, type AlarmList, type AlarmUpdate,
  type NotificationRaiseInput, type UserSettings
} from "@space/contracts";
import { InMemoryAlarmsRepository, PostgresAlarmsRepository, type AlarmsRepository } from "@space/db";
import { SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { parseBody, parseQuery } from "./route-parsing.js";

// Alarms that ring on the operator's phone (operator 29/11 12:29 BKK, plan clipboard:oqnxOPjB5ppG). The Nous app reads this list and schedules each
// alarm with Android's AlarmManager, so it rings with the app closed; the tick raises each ring as a notification too (Center, Telegram, push where set).

type Store = Pick<SpaceStore, "upsertUser" | "getUserSettings">;

export interface AlarmsService {
  repository: AlarmsRepository;
  list(owner: string): Promise<AlarmList>;
  add(owner: string, input: AlarmInput): Promise<Alarm>;
  update(owner: string, id: string, patch: AlarmUpdate): Promise<Alarm>;
  remove(owner: string, id: string): Promise<void>;
  /** Raises every ring that is due and moves each alarm on (a one-off turns off); answers how many rang. */
  ring(now?: Date): Promise<number>;
}

export interface AlarmsDeps {
  store: Store;
  repository?: AlarmsRepository;
  databaseUrl?: string | null;
  notifications?: { raise(input: NotificationRaiseInput): Promise<unknown> };
  log?: { warn(details: unknown, message: string): void };
  now?: () => number;
}

/** The ring's words in the operator's agent language: the label and the clock time. */
export function alarmRingText(alarm: Alarm, settings: Pick<UserSettings, "uiLanguage" | "agentLanguage"> | null | undefined) {
  const greek = agentLanguageOf(settings ?? null) === "el";
  return { title: `${greek ? "Ξυπνητήρι" : "Alarm"} ${alarm.time}${alarm.label ? `: ${alarm.label}` : ""}`, body: alarm.label || (greek ? "Ξυπνητήρι" : "Alarm") };
}

export function createAlarmsService(deps: AlarmsDeps): AlarmsService {
  const now = deps.now ?? Date.now;
  const repository = deps.repository ?? (deps.databaseUrl ? PostgresAlarmsRepository.fromConnectionString(deps.databaseUrl) : new InMemoryAlarmsRepository());
  const settingsOf = async (owner: string) => await Promise.resolve(deps.store.getUserSettings(owner)).catch(() => null);
  const find = async (owner: string, id: string) => {
    const item = await repository.get(owner, id);
    if (!item) throw new SpaceNotFoundError("Alarm was not found.");
    return item;
  };
  return {
    repository,
    async list(owner) {
      return { alarms: await repository.list(owner), timeZone: ownerWorkingTimeZone(await settingsOf(owner)) };
    },
    async add(owner, raw) {
      const input = alarmInputSchema.parse(raw);
      const at = new Date(now()).toISOString();
      const timeZone = input.timeZone ?? ownerWorkingTimeZone(await settingsOf(owner));
      return repository.save({ ...settleAlarm({ ...input, date: input.date ?? null, timeZone }, now()), ownerUserId: owner, createdAt: at, updatedAt: at });
    },
    async update(owner, id, raw) {
      const patch = alarmUpdateSchema.parse(raw);
      const current = await find(owner, id);
      const merged = { ...current, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) } as Alarm;
      return repository.save({ ...settleAlarm(merged, now()), updatedAt: new Date(now()).toISOString() });
    },
    async remove(owner, id) {
      if (!await repository.delete(owner, id)) throw new SpaceNotFoundError("Alarm was not found.");
    },
    async ring(at = new Date(now())) {
      let rang = 0;
      for (const alarm of await repository.due(at.toISOString())) {
        try {
          // A ring older than ten minutes (the instance was down) is not raised late; the phone rang it on its own schedule.
          if (deps.notifications && at.getTime() - Date.parse(alarm.nextAt!) < 10 * 60_000) {
            const { title, body } = alarmRingText(alarm, await settingsOf(alarm.ownerUserId));
            // Source NOUS: never held while Nous works. The phone drops this push when its own schedule already rang the same alarm and time.
            await deps.notifications.raise({ ownerUserId: alarm.ownerUserId, roomId: null, paneId: null, source: "NOUS", kind: "ALARM", severity: "ATTENTION", title, body,
              link: {}, dedupeKey: `alarm:${alarm.id}:${alarm.nextAt}`, payload: { alarmId: alarm.id, ringsAt: alarm.nextAt, snoozeMinutes: alarm.snoozeMinutes, sound: alarm.sound }, telegram: null });
            rang += 1;
          }
          const after = Date.parse(alarm.nextAt!);
          const moved = alarm.days.length ? settleAlarm(alarm, Math.max(after, at.getTime())) : { ...alarm, enabled: false, nextAt: null };
          await repository.save({ ...moved, updatedAt: at.toISOString() });
        } catch (error) {
          deps.log?.warn({ err: error, alarmId: alarm.id }, "Alarm ring failed.");
        }
      }
      return rang;
    }
  };
}

const services = new WeakMap<object, AlarmsService>();
/** The store's alarms (Nous's tools find them through the store they share). */
export const alarmsFor = (store: object) => services.get(store);

/** Nous's space_alarm_update: change an alarm by id, or delete it. */
export const alarmWriteSchema = alarmUpdateSchema.extend({ id: z.string().min(1).max(200), delete: z.literal(true).optional() }).strict();
/** What Nous tells the operator: only what was stored, with the next ring in the alarm's zone. */
export function alarmSummary(alarm: Alarm): string {
  const next = alarm.nextAt ? new Intl.DateTimeFormat("en-GB", { timeZone: alarm.timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(alarm.nextAt)) : null;
  const repeat = alarm.days.length ? `repeats ${alarm.days.map((day) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(" ")}` : "once";
  return `Alarm ${alarm.id} "${alarm.label}" ${alarm.time} ${alarm.timeZone}, ${repeat}, ${alarm.enabled ? "on" : "off"}${next ? `, next ring ${next}` : ", no next ring"}; `
    + `snooze ${alarm.snoozeMinutes} min, sound ${alarm.sound}. The Nous app rings it on the phone (it reads the list when it opens and in the background).`;
}

export const ALARM_TICK_MS = 30_000;
const idParams = z.object({ id: z.string().min(1).max(200) }).strict();

export function registerAlarms(app: FastifyInstance, deps: AlarmsDeps & { routeOptions: Pick<RouteShorthandOptions, "config">; ring: boolean }) {
  const service = createAlarmsService(deps);
  services.set(deps.store, service);
  const owner = async (request: FastifyRequest) => (await deps.store.upsertUser(request.user!)).id;
  app.get("/api/alarms", deps.routeOptions, async (request) => service.list(await owner(request)));
  app.post("/api/alarms", deps.routeOptions, async (request, reply) => reply.code(201).send(await service.add(await owner(request), parseBody(alarmInputSchema, request.body ?? {}))));
  app.patch("/api/alarms/:id", deps.routeOptions, async (request) =>
    service.update(await owner(request), parseQuery(idParams, request.params).id, parseBody(alarmUpdateSchema, request.body ?? {})));
  app.delete("/api/alarms/:id", deps.routeOptions, async (request, reply) => {
    await service.remove(await owner(request), parseQuery(idParams, request.params).id);
    return reply.code(204).send();
  });
  if (deps.ring) {
    const timer = setInterval(() => void service.ring().catch((error: unknown) => deps.log?.warn({ err: error }, "Alarm ring tick failed.")), ALARM_TICK_MS);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }
  app.addHook("onClose", () => service.repository.dispose());
  return service;
}
