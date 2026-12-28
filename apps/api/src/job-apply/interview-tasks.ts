import { ownerWorkingTimeZone, type Appointment, type JobApplyEventInput, type NotificationListQuery, type NotificationRaiseInput, type SpaceNotification, type TaskItem } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { appointmentsFor } from "../appointments.js";
import { localParts } from "../owner-clock.js";
import { z } from "zod";
import type { TextRead } from "../text-classifier.js";

// Tests and interviews become reminder tasks (operator 2026-10-27 13:41 Jakarta): one open task per Gmail thread with the
// deadline in the operator's working time zone, and one reminder a day at 10:00 their time. The deadline is read from the
// mail itself; a mail that states none says so, and nothing is guessed.

export type InterviewTaskStore = Pick<SpaceStore, "listTaskItems" | "upsertTaskItem" | "updateTaskItem" | "getUserSettings">;
export interface InterviewNotifications {
  raise(input: NotificationRaiseInput): Promise<unknown>;
  list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
}

// Φ3 (17), plan 3.2: whether a mail asks for a test or an interview, and the deadline or time it states, is the model's typed reading of it
// (until 22/12 a parser of month, zone and "within N days" words, whose operator cases are in job-apply-interview-tasks.test.ts). Code checks the time.
export const REQUEST_KINDS = ["TEST", "INTERVIEW", "NEITHER"] as const;
const REQUEST_QUESTION = "This mail was sent to a job applicant at the time on its first line. kind: TEST when it is about a test, assessment, challenge, exercise, take-home, "
  + "coding task or screening or written questions to do; INTERVIEW when it is about an interview, call or meeting (a recorded video interview too); NEITHER otherwise. "
  + "dueAt: the deadline of a test or of an interview taken alone (an AI or recorded one; the time its link expires counts), or any other interview's start time, that this mail itself states, as an ISO 8601 time with the UTC offset of the zone the mail writes; "
  + "a relative deadline (\"within 48 hours\", \"valid for 2 days\", \"[Due 7 days]\") counts calendar days or hours from the sending time (never business days). "
  + "null when the mail states no date with both a time and a zone, only a test's start time, a date before it was sent (a quoted header), a promise to write later, "
  + "or a relative deadline while the sending time is unknown. Never guess. Confidence is from 0 to 1.";
const REQUEST_SCHEMA = { type: "object", additionalProperties: false, required: ["kind", "dueAt", "confidence"], properties: {
  kind: { type: "string", enum: [...REQUEST_KINDS] }, dueAt: { type: ["string", "null"] }, confidence: { type: "number", minimum: 0, maximum: 1 } } };
const REQUEST_PARSE = z.object({ kind: z.enum(REQUEST_KINDS), dueAt: z.string().datetime({ offset: true }).nullable(), confidence: z.number().min(0).max(1) });
/** What a test or interview mail asks: its kind (null when unsure, unread or neither) and the time it states (null: none, never a guess). */
export interface MailRequest { kind: "Test" | "Interview" | null; dueAt: string | null }

export async function readMailRequest(read: TextRead | undefined, mail: { subject: string; text: string; sentAt: string | null }): Promise<MailRequest> {
  const answer = await read?.({ question: REQUEST_QUESTION, name: "mail_request", schema: REQUEST_SCHEMA, parse: REQUEST_PARSE,
    text: `Sent at: ${mail.sentAt ?? "unknown"}\nSubject: ${mail.subject}\n\n${mail.text.slice(0, 8000)}` });
  if (!answer || answer.confidence < 0.8 || answer.kind === "NEITHER") return { kind: null, dueAt: null };
  const at = answer.dueAt ? Date.parse(answer.dueAt) : Number.NaN;
  const sent = mail.sentAt ? Date.parse(mail.sentAt) : Number.NaN;
  // A time before the mail was sent is a quoted header or a past date, not this mail's deadline.
  const plausible = Number.isFinite(at) && (!Number.isFinite(sent) || at >= sent - 60_000);
  return { kind: answer.kind === "TEST" ? "Test" : "Interview", dueAt: plausible ? new Date(at).toISOString() : null };
}

/** How the notice of a filed rejection opens, before its sender; the job report reads the sender back. */
export const JOB_REJECTION_FROM = "Rejection email from ";
const THREAD_LINE = "Gmail thread: ";
const THREAD = new RegExp(`^${THREAD_LINE}(\\S+)(?: \\((.+)\\)$)?`, "m");
/** The mail thread a test or interview task records, with its account; null for any other task. */
export function taskThread(task: Pick<TaskItem, "objective">): { threadId: string; account: string | null } | null {
  const line = THREAD.exec(task.objective);
  return line ? { threadId: line[1]!, account: line[2] ?? null } : null;
}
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

function taskText(base: string, kind: "Test" | "Interview", dueAt: string | null, zone: string, rest: string, statedIn?: string): { title: string; objective: string } {
  const when = dueAt ? local(dueAt, zone) : null;
  const title = `${base}, ${when ? (kind === "Test" ? `due ${when}` : when) : "deadline not stated"}`;
  // Space books it from the mail (interview-appointment.ts); an agent does when the mail gives no time or could not be read.
  const record = ` Record it in Appointments if it is not there: space_appointment_add, sourceRef this task's id, kind ${kind === "Test" ? "DEADLINE" : "INTERVIEW"}, its format and timing (a test: TEST, FLEXIBLE until its deadline) and every section its notes require (read in the mail).`;
  const todo = (kind === "Test" ? "Take the test before its deadline; the mail has the link." : "Go to the interview (or book its time, only within the operator's appointment hours, which space_appointments returns as hours); the mail has the details.") + record;
  const missing = "The mail states no deadline: find it and record it (space_job_mail_deadline), or ask the recruiter.";
  return { title, objective: [base, `Deadline: ${dueAt ? `${dueAt} (${when})${statedIn ? `, stated in ${statedIn}; this mail states none` : ""}` : "not stated"}`, dueAt ? todo : `${todo} ${missing}`, rest].join("\n") };
}

/**
 * A later mail moves the time of the thread's appointment, which bookInterview or an agent recorded with every section; this never writes
 * one (operator 4/11, nous_msg:a6016259: subject-line titles and empty notes). A failure never fails the triage.
 */
async function syncAppointment(store: InterviewTaskStore, owner: string, task: TaskItem, dueAt: string | null): Promise<void> {
  const service = appointmentsFor(store);
  if (!service || !dueAt) return;
  const own = (await service.repository.list(owner, new Date().toISOString()).catch(() => [])).find((item) => ownAppointment(item, task));
  if (own?.status !== "UPCOMING") return;
  // shortcut: a deadline moved before the chosen slot is refused and stays as it was; choose a new slot (flexibleSlot) if mails ever shorten one.
  if (own.timing === "FLEXIBLE") await service.update(owner, own.id, { deadlineAt: dueAt }).catch(() => undefined);
  else if (Date.parse(own.startsAt) !== Date.parse(dueAt)) await service.update(owner, own.id, { startsAt: dueAt }).catch(() => undefined);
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
export async function siblingDeadline(request: InterviewRequest, mails: readonly PassMail[], read?: TextRead): Promise<SiblingDeadline | null> {
  const company = request.application?.company ?? null;
  const at = request.sentAt ? Date.parse(request.sentAt) : Number.NaN;
  if (!company || !Number.isFinite(at)) return null;
  for (const mail of mails) {
    const sent = mail.sentAt ? Date.parse(mail.sentAt) : Number.NaN;
    if (mail.threadId === request.threadId || mail.company !== company || !(Math.abs(sent - at) <= SIBLING_WINDOW_MS)) continue;
    const { kind, dueAt } = await readMailRequest(read, mail);
    if (kind && dueAt) return { dueAt, from: mail.from, threadId: mail.threadId };
  }
  return null;
}

/**
 * Creates the thread's task, or updates it (reopened) when a later mail of the thread asks again. `read` reads the mail (Φ3 (17)); with no
 * deadline of its own, the pass's other mails of the same company are read for one (`siblingDeadline`).
 */
export async function recordInterviewTask(store: InterviewTaskStore, owner: string, request: InterviewRequest, input: { read?: TextRead; passMails?: readonly PassMail[] } = {}): Promise<TaskItem> {
  const zone = ownerWorkingTimeZone(await store.getUserSettings(owner));
  const existing = await findThreadTask(store, owner, request.threadId);
  const own = await readMailRequest(input.read, request);
  const from = own.dueAt ? null : await siblingDeadline(request, input.passMails ?? [], input.read);
  const dueAt = own.dueAt ?? from?.dueAt ?? (existing ? taskDeadline(existing) ?? null : null);
  // Unsure or unread keeps the kind the thread's task already has; a new one is an interview, as before 22/12.
  const kind = own.kind ?? (existing?.title.startsWith("Test:") ? "Test" : "Interview");
  // The mail's subject names the test or interview; a tracked company with several roles cannot (FELN's React test is not its DevOps application).
  const subject = request.subject || "(no subject)";
  const company = request.application?.company;
  const who = company && !subject.toLowerCase().includes(company.toLowerCase()) ? `${company}: ${subject}` : subject;
  const rest = [`From: ${clip(request.from, 200)}`, `Mail: "${clip(request.subject, 300)}"${request.sentAt ? ` sent ${local(request.sentAt, zone)}` : ""}`,
    `${THREAD_LINE}${request.threadId} (${request.account})`].join("\n");
  const base = `${kind}: ${clip(who, 110)}`;
  const { title, objective } = taskText(base, kind, dueAt, zone, rest, from ? `${clip(from.from, 200)} (thread ${from.threadId})` : undefined);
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
  const { title, objective } = taskText(base, base.startsWith("Interview:") ? "Interview" : "Test", new Date(dueAt).toISOString(), zone, rest.join("\n"));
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

/** Whether it can still be done: a FLEXIBLE one until its deadline, whatever slot was chosen for it. */
export const appointmentEndsAhead = (item: Pick<Appointment, "startsAt" | "deadlineAt">, nowMs: number) => Date.parse(item.deadlineAt ?? item.startsAt) > nowMs;

/**
 * Where a test or interview thread belongs now (operator 27/11): Action needed only while we owe a step (reply, book, take a test);
 * "Interview" once an appointment of the thread is ahead; "Old Interview" once its task is closed or its appointments are over. An open
 * task wins over an old appointment, so a new round asked in an old thread is never filed away.
 */
export function interviewStage(input: { task: TaskItem | null; appointments: readonly Appointment[]; newestAt: number | null; nowMs: number;
  filed?: "ACTION_NEEDED" | "INTERVIEW" }): InterviewStage {
  const live = input.appointments.filter((item) => item.status !== "CANCELLED");
  const ahead = live.find((item) => item.status === "UPCOMING" && appointmentEndsAhead(item, input.nowMs));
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
  const line = byRef ? taskThread(byRef) : null;
  const [account, threadId] = gmail ? [gmail[1]!, gmail[2]!] : line?.account ? [line.account, line.threadId] : [null, null];
  const task = line?.account ? byRef : threadId ? await findThreadTask(deps.store, owner, threadId) : null;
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
 * ONE reminder a day from 10:00 in the owner's zone (after quiet hours), with the first new mail (mail-triage-trigger.ts): an ATTENTION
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
