import { isValidTimeZone, ownerWorkingTimeZone, type Appointment, type JobApplyEventInput, type NotificationListQuery, type NotificationRaiseInput, type SpaceNotification, type TaskItem } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { appointmentsFor } from "../appointments.js";
import { localParts } from "../owner-clock.js";
import { NOT_A_REQUEST } from "./mail-triage.js";

// Tests and interviews become reminder tasks (operator 2026-10-27 13:41 Jakarta): one open task per Gmail thread with the
// deadline in the operator's working time zone, and one reminder a day at 10:00 their time. The deadline is read from the
// mail itself; a mail that states none says so, and nothing is guessed.

export type InterviewTaskStore = Pick<SpaceStore, "listTaskItems" | "upsertTaskItem" | "updateTaskItem" | "getUserSettings">;
export interface InterviewNotifications {
  raise(input: NotificationRaiseInput): Promise<unknown>;
  list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DATE = /\b(?:(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{4})|([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})|(\d{4})-(\d{2})-(\d{2}))(?![\d-])/gi;
const TIME = String.raw`(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?\s?m\b\.?)?`;
const TIME_AFTER_DATE = new RegExp(String.raw`[\s,]*(?:at\s+|@\s*|T)?${TIME}`, "iy");
const TIME_ANYWHERE = new RegExp(String.raw`(?<![\d:.])${TIME}(?![\d:])`, "gi");
const RANGE_END = new RegExp(String.raw`\s*(?:[-–]|to)\s*\d{1,2}(?::\d{2})?\s*(?:[ap]\.?\s?m\b\.?)?`, "iy");
// What may stand between a time and the date after it: a range end, a zone, "on", a weekday.
const TIME_TO_DATE_GAP = /^(?:\s*(?:[-–]|to)\s*\d{1,2}(?::\d{2})?\s*(?:[ap]\.?\s?m\b\.?)?)?\s*(?:\(?[a-z][a-z +\-:\d/]{0,30}\)?)?[\s,]*(?:on\s+)?(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?[\s,]+)?$/i;

// shortcut: abbreviations map to the region's IANA zone (an "EST" written in July reads as New York time); CST is left out
// because it is also China's. Upgrade to fixed offsets per abbreviation if a mail ever proves the colloquial reading wrong.
const ZONE_ABBREVIATIONS: Record<string, string> = {
  utc: "UTC", gmt: "UTC", z: "UTC", ist: "Asia/Kolkata", ict: "Asia$1Jakarta", sgt: "Asia/Singapore", hkt: "Asia/Hong_Kong", jst: "Asia/Tokyo",
  kst: "Asia/Seoul", aest: "Australia/Sydney", aedt: "Australia/Sydney", cet: "Europe/Paris", cest: "Europe/Paris", eet: "Europe/Athens",
  eest: "Europe/Athens", bst: "Europe/London", est: "America/New_York", edt: "America/New_York", et: "America/New_York", cdt: "America/Chicago",
  ct: "America/Chicago", mst: "America/Denver", mdt: "America/Denver", mt: "America/Denver", pst: "America/Los_Angeles", pdt: "America/Los_Angeles",
  pt: "America/Los_Angeles"
};
const ZONE_NAMES: Array<[RegExp, string]> = [
  [/^indochina time/i, "Asia$1Jakarta"], [/^india(n)? standard time/i, "Asia/Kolkata"], [/^(coordinated universal|greenwich mean) time/i, "UTC"],
  [/^central european (standard |summer )?time/i, "Europe/Paris"], [/^eastern european (standard |summer )?time/i, "Europe/Athens"],
  [/^british summer time/i, "Europe/London"], [/^singapore (standard )?time/i, "Asia/Singapore"], [/^pacific (standard |daylight )?time/i, "America/Los_Angeles"],
  [/^eastern (standard |daylight )?time/i, "America/New_York"], [/^central (standard |daylight )?time/i, "America/Chicago"],
  [/^mountain (standard |daylight )?time/i, "America/Denver"]
];

/** The zone written at the start of `text`: an IANA zone or a fixed offset in minutes; null when none is written there. */
function zoneAt(text: string): { zone: string } | { offset: number } | null {
  const head = text.replace(/^[\s,(]+/, "");
  // "GMT+7", "UTC+05:30", or an ISO offset written right after the time ("+05:30").
  const offset = /^(?:(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?|([+-])(\d{2}):?(\d{2}))(?!\d)/i.exec(head);
  if (offset) {
    const [sign, hours, minutes] = offset[1] ? [offset[1], offset[2], offset[3]] : [offset[4], offset[5], offset[6]];
    return { offset: (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes ?? 0)) };
  }
  for (const [pattern, zone] of ZONE_NAMES) if (pattern.test(head)) return { zone };
  const iana = /^([a-z]+)\s*[/-]\s*([a-z]+(?:_[a-z]+)*)/i.exec(head);
  const named = iana ? `${iana[1]![0]!.toUpperCase()}${iana[1]!.slice(1).toLowerCase()}/${iana[2]!.split("_").map((part) => part[0]!.toUpperCase() + part.slice(1).toLowerCase()).join("_")}` : null;
  if (named && named.includes("/") && isValidTimeZone(named)) return { zone: named };
  const abbreviation = /^([a-z]{1,5})(?![a-z])/i.exec(head)?.[1]?.toLowerCase();
  return abbreviation && ZONE_ABBREVIATIONS[abbreviation] ? { zone: ZONE_ABBREVIATIONS[abbreviation]! } : null;
}

function offsetMinutes(timeZone: string, atMs: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
    .formatToParts(new Date(atMs)).map((part) => [part.type, part.value]));
  return (Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) - (atMs - (atMs % 60_000))) / 60_000;
}

function wallClockToUtc(wall: number, where: { zone: string } | { offset: number }): number {
  if ("offset" in where) return wall - where.offset * 60_000;
  const first = wall - offsetMinutes(where.zone, wall) * 60_000;
  return wall - offsetMinutes(where.zone, first) * 60_000;
}

function dayOf(match: RegExpExecArray): { year: number; month: number; day: number } | null {
  const [day, monthName, year] = match[1] ? [match[1], match[2], match[3]] : match[4] ? [match[5], match[4], match[6]] : [match[9], null, match[7]];
  const month = monthName === null ? Number(match[8]) - 1 : MONTHS.findIndex((name) => name.startsWith(monthName!.toLowerCase()));
  const date = new Date(Date.UTC(Number(year), month, Number(day)));
  return month >= 0 && date.getUTCDate() === Number(day) ? { year: Number(year), month, day: Number(day) } : null;
}

function clockOf(hour: string, minute: string | undefined, meridiem: string | undefined): number | null {
  if (minute === undefined && meridiem === undefined) return null;
  const [h, m] = [Number(hour), Number(minute ?? 0)];
  if (m > 59 || (meridiem ? h < 1 || h > 12 : h > 23)) return null;
  return ((meridiem ? (h % 12) + (meridiem.toLowerCase() === "p" ? 12 : 0) : h) * 60 + m) * 60_000;
}

/** Every date with a time and a written zone in one sentence, as UTC milliseconds (a date or time without a zone is skipped). */
export function zonedDateTimes(sentence: string): number[] {
  const found: number[] = [];
  for (const match of sentence.matchAll(DATE)) {
    const day = dayOf(match);
    if (!day) continue;
    const start = match.index!;
    const end = start + match[0].length;
    const wallDay = Date.UTC(day.year, day.month, day.day);
    // "3 Nov 2026 09:31 AM IST", "October 20, 2026 at 11:59 PM PDT", "2026-11-03T09:31+05:30"
    TIME_AFTER_DATE.lastIndex = end;
    const after = TIME_AFTER_DATE.exec(sentence);
    const afterClock = after ? clockOf(after[1]!, after[2], after[3]) : null;
    if (after && afterClock !== null) {
      // A range ("10:00 - 10:30 ICT") keeps its start; the zone follows its end.
      RANGE_END.lastIndex = TIME_AFTER_DATE.lastIndex;
      const zone = zoneAt(sentence.slice(RANGE_END.exec(sentence) ? RANGE_END.lastIndex : TIME_AFTER_DATE.lastIndex));
      if (zone) { found.push(wallClockToUtc(wallDay + afterClock, zone)); continue; }
    }
    // "11:00 AM GMT+7 on Tuesday, November 3, 2026", "10:00am - 10:30am, Tuesday, November 3, 2026 (Indochina Time)"
    const times = [...sentence.slice(0, start).matchAll(TIME_ANYWHERE)].filter((time) => clockOf(time[1]!, time[2], time[3]) !== null);
    const last = times.at(-1);
    if (!last || !TIME_TO_DATE_GAP.test(sentence.slice(last.index! + last[0].length, start))) continue;
    const previous = times.at(-2);
    const first = previous && /^\s*(?:[-–]|to)\s*$/i.test(sentence.slice(previous.index! + previous[0].length, last.index!)) ? previous : last;
    const zone = zoneAt(sentence.slice(last.index! + last[0].length)) ?? zoneAt(sentence.slice(end));
    if (zone) found.push(wallClockToUtc(wallDay + clockOf(first[1]!, first[2], first[3])!, zone));
  }
  return found;
}

const SENTENCES = /\n+|(?<=[.!?])(?<!\b(?:[ap]\.m|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.)\s+/i;
const DEADLINE_WORDS = /\b(end|ends|due|deadline|expir\w*|by|before|until|no later than|clos\w*|submit|complete|finish)\b/i;
const SCHEDULE_WORDS = /\b(interview|scheduled|when|date|time|meeting|call|confirmed)\b/i;
// A test's start time is not its deadline; an interview's start is its time.
const START_ONLY = (sentence: string) => /\bstart/i.test(sentence) && !/\b(interview|meeting|call)\b/i.test(sentence);
const COUNT_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fourteen: 14 };
const COUNT = String.raw`(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|fourteen)`;
// "within 48 hours", "within 48 hrs", "a 48-hour window to complete" (31/10, Criteria's "complete within 48 hours");
// "valid for 48 hours", "expires after 2 days", "48h to record" (5/11, Flonixa's Hireflix video interview link).
const RELATIVE = new RegExp(String.raw`\b(?:within(?: the next)?|in the next|in|due(?: in)?|valid(?: for)?(?: the next)?|expires? after):?\s+${COUNT}\s*(?:calendar\s+)?(days?|hours?|hrs?|h)\b|\b${COUNT}(?:\s*|-)(?:calendar\s+)?(days?|hours?|hrs?|h)(?:\s+window)?\s+to\s+(?:complete|finish|submit|take|record)\b`, "i");
const RELATIVE_ASK = /\b(complete|finish|submit|take|record|due|deadline|expir\w*|valid|available|respond|reply|book|schedule|attempt)\b/i;

/**
 * The deadline (or an interview's time) a test or interview mail states, as an ISO time: an explicit date and time with
 * its zone (a "due"/"end"/"by" sentence first, then a scheduled time), else "within N days" from when the mail was sent.
 * Null when the mail states none: never a guess.
 */
export function parseDeadline(text: string, sentAt: string | null): string | null {
  const sentences = text.slice(0, 8000).split(SENTENCES);
  const sent = sentAt ? Date.parse(sentAt) : Number.NaN;
  // A time before the mail was sent is a quoted header or a past date, not this mail's deadline.
  const plausible = (at: number) => !Number.isFinite(sent) || at >= sent - 60_000;
  // From the first deadline word on: "Start Login Date/Time: 27 Oct ... End Login Date/Time: 3 Nov ..." gives 3 Nov.
  for (const sentence of sentences.filter((s) => DEADLINE_WORDS.test(s))) {
    const at = zonedDateTimes(sentence.slice(sentence.search(DEADLINE_WORDS))).find(plausible);
    if (at !== undefined) return new Date(at).toISOString();
  }
  for (const sentence of sentences.filter((s) => SCHEDULE_WORDS.test(s) && !START_ONLY(s))) {
    const at = zonedDateTimes(sentence).find(plausible);
    if (at !== undefined) return new Date(at).toISOString();
  }
  if (!Number.isFinite(sent)) return null;
  for (const sentence of sentences) {
    const match = RELATIVE.exec(sentence);
    if (!match || NOT_A_REQUEST.test(sentence) || !RELATIVE_ASK.test(sentence)) continue;
    const count = match[1] ?? match[3]!;
    const amount = COUNT_WORDS[count.toLowerCase()] ?? Number(count);
    const hours = /^h/i.test(match[2] ?? match[4]!) ? amount : amount * 24;
    if (amount > 0 && hours <= 60 * 24) return new Date(sent + hours * 3_600_000).toISOString();
  }
  return null;
}

const TEST_WORDS = /\b(assessments?|tests?|challenges?|exercises?|assignments?|quiz(zes)?|take[- ]home|coding|screening questions?|written questions?|hackerrank|codesignal|coderpad|testgorilla)\b/i;
export const requestKind = (text: string): "Test" | "Interview" => (TEST_WORDS.test(text) ? "Test" : "Interview");

const THREAD_LINE = "Gmail thread: ";
const DAY_MS = 86_400_000;
/** "Tue 3 Nov 11:01 GMT+7" in the owner's zone. */
const local = (iso: string, zone: string) => localParts(new Date(iso), zone).label;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The deadline a task records: an ISO time, null for "not stated", undefined when it is not a test or interview task. */
export function taskDeadline(task: Pick<TaskItem, "objective">): string | null | undefined {
  const line = /^Deadline: (\S+)/m.exec(task.objective)?.[1];
  if (line === undefined || !task.objective.includes(THREAD_LINE)) return undefined;
  return Number.isFinite(Date.parse(line)) ? new Date(line).toISOString() : null;
}

function taskText(base: string, kind: "Test" | "Interview", dueAt: string | null, zone: string, rest: string): { title: string; objective: string } {
  const when = dueAt ? local(dueAt, zone) : null;
  const title = `${base}, ${when ? (kind === "Test" ? `due ${when}` : when) : "deadline not stated"}`;
  // Operator 4/11 (nous_msg:a6016259): an appointment holds everything the operator needs, which this parser cannot write; the agent records it.
  const record = ` Record it in Appointments if it is not there: space_appointment_add, sourceRef this task's id, kind ${kind === "Test" ? "DEADLINE" : "INTERVIEW"}, its format and timing (a test: TEST, FLEXIBLE until its deadline) and every section its notes require (read in the mail).`;
  const todo = (kind === "Test" ? "Take the test before its deadline; the mail has the link." : "Go to the interview (or book its time, only within the operator's appointment hours, which space_appointments returns as hours); the mail has the details.") + record;
  const missing = "The mail states no deadline: find it and record it (space_job_mail_deadline), or ask the recruiter.";
  return { title, objective: [base, `Deadline: ${dueAt ? `${dueAt} (${when})` : "not stated"}`, dueAt ? todo : `${todo} ${missing}`, rest].join("\n") };
}

/**
 * A later mail moves the time of the thread's appointment, which an agent recorded with every section (taskText asks it to); this parser
 * never writes one (operator 4/11, nous_msg:a6016259: subject-line titles and empty notes). A failure never fails the triage.
 */
async function syncAppointment(store: InterviewTaskStore, owner: string, task: TaskItem, dueAt: string | null): Promise<void> {
  const service = appointmentsFor(store);
  if (!service || !dueAt) return;
  const own = (await service.repository.list(owner, new Date().toISOString()).catch(() => [])).find((item) => ownAppointment(item, task));
  if (own?.status === "UPCOMING" && Date.parse(own.startsAt) !== Date.parse(dueAt)) await service.update(owner, own.id, { startsAt: dueAt }).catch(() => undefined);
}

/** The task's id is already "task:<id>"; rows made before 2/11 carried it prefixed twice. */
const ownAppointment = (item: { sourceRef: string | null }, task: TaskItem) => item.sourceRef === task.id || item.sourceRef === `task:${task.id}`;

export async function findThreadTask(store: InterviewTaskStore, owner: string, threadId: string): Promise<TaskItem | null> {
  const { items } = await store.listTaskItems(owner, { q: `${THREAD_LINE}${threadId}`, page: 1, pageSize: 10 });
  return items.find((task) => task.objective.includes(`${THREAD_LINE}${threadId} (`)) ?? null;
}

export interface InterviewRequest {
  account: string;
  threadId: string;
  subject: string;
  /** "Name <address>" */
  from: string;
  text: string;
  sentAt: string | null;
  application: { id: string; company: string; role: string } | null;
}

/** Another mail of the same pass that states the deadline the invitation leaves out. */
export interface SiblingDeadline { dueAt: string; from: string; threadId: string }
/** A mail read in the same triage pass, with the tracked company it names. */
export interface PassMail { threadId: string; company: string | null; sentAt: string | null; from: string; subject: string; text: string }
const SIBLING_WINDOW_MS = 3_600_000;

/**
 * The deadline a sibling mail states: the same tracked company, another thread, sent within an hour, about a test or an
 * interview (FELN 2026-10-26: HackerRank's invite states none, the recruiter's mail that minute says "within: 7 days").
 * shortcut: only mails read in the same pass; a recruiter mail that lands a pass later leaves the task for the copilot.
 */
export function siblingDeadline(request: InterviewRequest, mails: readonly PassMail[]): SiblingDeadline | null {
  const company = request.application?.company ?? null;
  const at = request.sentAt ? Date.parse(request.sentAt) : Number.NaN;
  if (!company || !Number.isFinite(at)) return null;
  for (const mail of mails) {
    const sent = mail.sentAt ? Date.parse(mail.sentAt) : Number.NaN;
    const text = `${mail.subject}\n${mail.text}`;
    if (mail.threadId === request.threadId || mail.company !== company || !(Math.abs(sent - at) <= SIBLING_WINDOW_MS) || !(TEST_WORDS.test(text) || /\binterview/i.test(text))) continue;
    const dueAt = parseDeadline(text, mail.sentAt);
    if (dueAt) return { dueAt, from: mail.from, threadId: mail.threadId };
  }
  return null;
}

/** Creates the thread's task, or updates it (reopened) when a later mail of the thread asks again. */
export async function recordInterviewTask(store: InterviewTaskStore, owner: string, request: InterviewRequest, sibling: SiblingDeadline | null = null): Promise<TaskItem> {
  const zone = ownerWorkingTimeZone(await store.getUserSettings(owner));
  const existing = await findThreadTask(store, owner, request.threadId);
  const mail = `${request.subject}\n${request.text}`;
  const own = parseDeadline(mail, request.sentAt);
  const from = own ? null : sibling;
  const dueAt = own ?? from?.dueAt ?? (existing ? taskDeadline(existing) ?? null : null);
  const kind = requestKind(mail);
  // The mail's subject names the test or interview; a tracked company with several roles cannot (FELN's React test is not its DevOps application).
  const subject = request.subject || "(no subject)";
  const company = request.application?.company;
  const who = company && !subject.toLowerCase().includes(company.toLowerCase()) ? `${company}: ${subject}` : subject;
  const rest = [...(from ? [`Deadline stated in: ${clip(from.from, 200)} (thread ${from.threadId}); this mail states none.`] : []), `From: ${clip(request.from, 200)}`, `Mail: "${clip(request.subject, 300)}"${request.sentAt ? ` sent ${local(request.sentAt, zone)}` : ""}`,
    `${THREAD_LINE}${request.threadId} (${request.account})`].join("\n");
  const base = `${kind}: ${clip(who, 110)}`;
  const { title, objective } = taskText(base, kind, dueAt, zone, rest);
  const task = existing ? await store.updateTaskItem(owner, existing.id, { title, objective, status: "OPEN" })
    : await store.upsertTaskItem({ ownerUserId: owner, title, objective, status: "OPEN", source: "AGENT" });
  await syncAppointment(store, owner, task, dueAt);
  return task;
}

/** The deadline an agent read in the mail when the parser found none (or a wrong one); null when the thread has no task. */
export async function setInterviewDeadline(store: InterviewTaskStore, owner: string, threadId: string, dueAt: string): Promise<TaskItem | null> {
  const task = await findThreadTask(store, owner, threadId);
  if (!task) return null;
  const zone = ownerWorkingTimeZone(await store.getUserSettings(owner));
  const [base = task.title, , , ...rest] = task.objective.split("\n");
  const { title, objective } = taskText(base, base.startsWith("Interview:") ? "Interview" : "Test", new Date(dueAt).toISOString(), zone,
    rest.filter((line) => !line.startsWith("Deadline stated in: ")).join("\n"));
  const updated = await store.updateTaskItem(owner, task.id, { title, objective });
  await syncAppointment(store, owner, updated, new Date(dueAt).toISOString());
  return updated;
}

/** A later mail of the thread reports the test done, or rejects: the task is done (never deleted). */
export async function closeInterviewTask(store: InterviewTaskStore, owner: string, threadId: string): Promise<TaskItem | null> {
  const task = await findThreadTask(store, owner, threadId);
  if (!task || task.status !== "OPEN") return null;
  const service = appointmentsFor(store);
  const appointment = service && (await service.repository.list(owner, new Date().toISOString()).catch(() => [])).find((item) => ownAppointment(item, task));
  // The repository's write, not the service's: a rejection is no completed interview (completeAppointment is for the operator's, Nous's or an agent's DONE).
  if (appointment?.status === "UPCOMING") await service!.repository.update(owner, appointment.id, { status: "DONE" }).catch(() => undefined);
  return store.updateTaskItem(owner, task.id, { status: "DONE" });
}

export type InterviewStage = "ACTION_NEEDED" | "INTERVIEW" | "OLD_INTERVIEW";
/** A thread without a task or an appointment that Action needed held this long has no ask left (an old reminder, a step taken elsewhere). */
export const STALE_ASK_MS = 14 * DAY_MS;

/** The appointments of a thread: sourced from its Gmail thread or its task (rows made before 2/11 carried "task:" twice). */
export function threadAppointments(appointments: readonly Appointment[], account: string, threadId: string, task: TaskItem | null): Appointment[] {
  return appointments.filter((item) => {
    const ref = (item.sourceRef ?? "").split("#")[0]!;
    return ref === `gmail:${account}:${threadId}` || Boolean(task && (ref === task.id || ref === `task:${task.id}` || ref === `task:task:${task.id}`));
  });
}

/**
 * Where a test or interview thread belongs now (operator 27/11): Action needed only while we owe a step (reply, book, take a test);
 * "Interview" once an appointment of the thread is ahead; "Old Interview" once its task is closed or its appointments are over. An open
 * task wins over an old appointment, so a new round asked in an old thread is never filed away.
 */
export function interviewStage(input: { task: TaskItem | null; appointments: readonly Appointment[]; newestAt: number | null; nowMs: number;
  filed?: "ACTION_NEEDED" | "INTERVIEW" }): InterviewStage {
  const live = input.appointments.filter((item) => item.status !== "CANCELLED");
  const ahead = live.find((item) => item.status === "UPCOMING" && Date.parse(item.startsAt) > input.nowMs);
  if (ahead) return ahead.kind === "DEADLINE" ? "ACTION_NEEDED" : "INTERVIEW";
  const task = input.task;
  // Under Interview with its time passed it is over; a later ask in the thread comes back through the triage as Action needed.
  if (input.filed === "INTERVIEW") return live.length || (task && task.status !== "OPEN") ? "OLD_INTERVIEW" : "INTERVIEW";
  // An open task is a step we owe (a parsed date may be a "book by" or a quoted old one): only a booked appointment ahead moves it.
  if (task?.status === "OPEN") return "ACTION_NEEDED";
  if (task || live.length) return "OLD_INTERVIEW";
  return input.newestAt !== null && input.newestAt < input.nowMs - STALE_ASK_MS ? "OLD_INTERVIEW" : "ACTION_NEEDED";
}

export interface AppointmentDoneDeps {
  store: InterviewTaskStore & Pick<SpaceStore, "getTaskItem">;
  /** The triage's MAIL events name a thread's application; the event log records the step. */
  jobApply: { listEvents(owner: string, filter: { types?: string[] }): Promise<Array<{ applicationId: string | null; payload: Record<string, unknown> }>>;
    logEvent(owner: string, input: JobApplyEventInput): Promise<unknown> };
  notifications: Pick<InterviewNotifications, "raise"> & { waiting(owner: string): Promise<SpaceNotification[]>;
    setStatus(owner: string, id: string, status: "RESOLVED", payload?: Record<string, unknown>, reason?: string): Promise<SpaceNotification | null> };
  now?: () => Date;
}

/**
 * An appointment marked DONE by the operator, Nous or an agent (operator 4/11, nous_msg:dc24e81ea2c9): the test or interview task of its mail
 * thread closes, so the daily "Tests and interviews" list drops it (today's card is refreshed) and the job report reads that stage as passed (stages
 * are these tasks, report.ts); the thread's application gets a NOTE; every waiting card about the appointment or its thread is resolved.
 * Its reminders stop by themselves (only UPCOMING ones are reminded). A plain task's or a series' appointment changes no task.
 */
export async function completeAppointment(deps: AppointmentDoneDeps, owner: string, item: Appointment): Promise<{ taskId: string | null; applicationId: string | null; closed: number }> {
  const ref = (item.sourceRef ?? "").split("#")[0]!;
  const gmail = /^gmail:([^:\s]+):(\S+)$/.exec(ref);
  const byRef = ref.startsWith("task:") ? await deps.store.getTaskItem(owner, ref.replace(/^task:(?=task:)/, "")) : null;
  const line = byRef ? /^Gmail thread: (\S+) \((.+)\)$/m.exec(byRef.objective) : null;
  const [account, threadId] = gmail ? [gmail[1]!, gmail[2]!] : line ? [line[2]!, line[1]!] : [null, null];
  const task = line ? byRef : threadId ? await findThreadTask(deps.store, owner, threadId) : null;
  if (task?.status === "OPEN") await deps.store.updateTaskItem(owner, task.id, { status: "DONE" });
  const applicationId = threadId ? (await deps.jobApply.listEvents(owner, { types: ["MAIL"] })).find((event) => event.applicationId && event.payload.threadId === threadId)?.applicationId ?? null : null;
  if (applicationId) await deps.jobApply.logEvent(owner, { applicationId, type: "NOTE", message: `Completed: ${item.title}`,
    payload: { category: "APPOINTMENT_DONE", appointmentId: item.id, threadId, taskId: task?.id ?? null } });
  let closed = 0;
  for (const card of await deps.notifications.waiting(owner)) {
    if (task && card.kind === "INTERVIEW_REMINDER" && Array.isArray(card.payload.taskIds) && card.payload.taskIds.includes(task.id)) {
      const open = await deps.store.listTaskItems(owner, { q: THREAD_LINE, status: "OPEN", page: 1, pageSize: 100 });
      const reminder = renderInterviewReminder(open.items, (deps.now?.() ?? new Date()).getTime());
      if (reminder) {
        await deps.notifications.raise({ ownerUserId: owner, roomId: card.roomId, paneId: card.paneId, source: card.source, kind: card.kind, severity: card.severity,
          title: reminder.title, body: reminder.body, link: card.link, dedupeKey: card.dedupeKey, payload: { ...card.payload, taskIds: reminder.taskIds }, telegram: null });
        continue;
      }
    } else if (card.payload.appointmentId !== item.id && !(threadId && (card.payload.threadId === threadId || card.link.target === `thread:${account}:${threadId}`))) continue;
    if (await deps.notifications.setStatus(owner, card.id, "RESOLVED", { resolvedReason: "its appointment was completed" }, "appointment completed")) closed += 1;
  }
  return { taskId: task?.id ?? null, applicationId, closed };
}

/** An open request with no date this long is flagged first in the daily list (Coffer Wallet waited 11 days unanswered, 16-27/11). */
const UNDATED_ESCALATION_MS = 2 * DAY_MS;

/**
 * The daily list of open tests and interviews: requests with no date for 2+ days first (oldest first: someone must reply, book or record
 * the date), then the dated ones soonest first ("due in <24 h" marked), then passed deadlines, listed every day until the task is closed
 * (its thread stays in Action needed until then).
 */
export function renderInterviewReminder(tasks: readonly TaskItem[], nowMs: number): { title: string; body: string; taskIds: string[] } | null {
  const rows = tasks.filter((task) => task.status === "OPEN").map((task) => ({ task, due: taskDeadline(task) }))
    .filter((row): row is { task: TaskItem; due: string | null } => row.due !== undefined).map((row) => ({ ...row, at: row.due === null ? null : Date.parse(row.due) }));
  const age = (task: TaskItem) => nowMs - Date.parse(task.createdAt);
  const waiting = rows.filter((row) => row.at === null && age(row.task) >= UNDATED_ESCALATION_MS).sort((left, right) => age(right.task) - age(left.task));
  const open = rows.filter((row) => (row.at === null || row.at > nowMs) && !waiting.includes(row)).sort((left, right) => (left.at ?? Infinity) - (right.at ?? Infinity));
  const passed = rows.filter((row) => row.at !== null && row.at <= nowMs);
  if (!rows.length) return null;
  const lines = [...waiting.map((row) => `- ${row.task.title} (NO DATE FOR ${Math.floor(age(row.task) / DAY_MS)} DAYS: reply, book or record the date)`),
    ...open.map((row) => `- ${row.task.title}${row.at !== null && row.at - nowMs < DAY_MS ? " (due in <24 h)" : ""}`),
    ...passed.map((row) => `- ${row.task.title} (deadline passed: close the task or get a new date)`)];
  return { title: `Tests and interviews: ${waiting.length + open.length} open${waiting.length ? `, ${waiting.length} with no date for 2+ days` : ""}`,
    body: clip(lines.join("\n"), 2000), taskIds: [...waiting, ...open, ...passed].map((row) => row.task.id) };
}

/**
 * ONE reminder a day at 10:00 in the owner's zone (after quiet hours), from the 15-minute triage timer: an ATTENTION
 * notification Nous takes into its inbox. Once per local day, also across restarts (the day's dedupe key is looked up).
 */
export async function remindInterviews(deps: { store: InterviewTaskStore; notifications: InterviewNotifications; sent: Set<string> }, owner: string, now: Date): Promise<boolean> {
  const zone = ownerWorkingTimeZone(await deps.store.getUserSettings(owner));
  if (localParts(now, zone).minutes < 600) return false;
  const dedupeKey = `job-apply:interviews:${new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now)}`;
  if (deps.sent.has(`${owner}|${dedupeKey}`)) return false;
  // Looked up by its key (until 31/10 among the newest 200 Job Copilot records, so an older one was missed and sent again).
  if ((await deps.notifications.list(owner, { status: "ALL", source: "JOB_COPILOT", dedupeKey, limit: 1 })).some((item) => item.dedupeKey === dedupeKey)) {
    deps.sent.add(`${owner}|${dedupeKey}`);
    return false;
  }
  const reminder = renderInterviewReminder((await deps.store.listTaskItems(owner, { q: THREAD_LINE, status: "OPEN", page: 1, pageSize: 100 })).items, now.getTime());
  if (!reminder) return false;
  await deps.notifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "JOB_COPILOT", kind: "INTERVIEW_REMINDER", severity: "ATTENTION",
    title: reminder.title, body: reminder.body, link: {}, dedupeKey, payload: { taskIds: reminder.taskIds }, telegram: null });
  deps.sent.add(`${owner}|${dedupeKey}`);
  return true;
}
