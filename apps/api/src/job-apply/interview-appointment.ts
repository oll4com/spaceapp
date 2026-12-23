import { agentLanguageOf, APPOINTMENT_FORMATS, APPOINTMENT_SECTIONS, appointmentWithinHours, ownerAppointmentHours, type Appointment, type AppointmentHours, type TaskItem } from "@space/contracts";
import { z } from "zod";
import { appointmentsFor } from "../appointments.js";
import type { TextRead } from "../text-classifier.js";
import { taskDeadline, threadAppointments, type InterviewRequest, type InterviewTaskStore } from "./interview-tasks.js";

// Operator 23/12 (10 hirelo1 invites, 2 in Appointments, a card for each of the rest): a test or interview mail with a known time or deadline
// becomes an appointment at once, with no question. Replaces 4/11's "an agent records it"; its sections stay required.
const TIMES = ["STARTS_AT", "ALONE_UNTIL", "NEITHER"] as const;
const DETAILS_QUESTION = "This mail asks a job applicant to take a test or an interview; the first line is a time taken from it. "
  + "time: STARTS_AT when a meeting is agreed to start at that time; ALONE_UNTIL when the applicant does it alone (a test, an AI interview or a recorded one) whenever they like "
  + "until that time; NEITHER when a time must still be booked or chosen, or it is unclear. format: who or what is on the other side. "
  + "minutes: how long it takes, null when not stated. title: company, role and what it is, under 100 characters. what: company, role and what kind of test or interview it is. "
  + "why: which step of which application it is. prepare: what to have ready (device, camera, coding, documents). One or two sentences each, only what the mail says. Confidence is from 0 to 1. ";
const text = { type: "string" };
const DETAILS_SCHEMA = { type: "object", additionalProperties: false, required: ["time", "format", "minutes", "title", "what", "why", "prepare", "confidence"], properties: {
  time: { type: "string", enum: [...TIMES] }, format: { type: "string", enum: [...APPOINTMENT_FORMATS] }, minutes: { type: ["integer", "null"], minimum: 1, maximum: 480 },
  title: text, what: text, why: text, prepare: text, confidence: { type: "number", minimum: 0, maximum: 1 } } };
// One line each, so a mail's words can never open a section of their own.
const line = z.string().transform((value) => value.replace(/\s+/g, " ").trim()).pipe(z.string().min(1).max(1500));
const DETAILS_PARSE = z.object({ time: z.enum(TIMES), format: z.enum(APPOINTMENT_FORMATS), minutes: z.number().int().min(1).max(480).nullable(),
  title: line, what: line, why: line, prepare: line, confidence: z.number().min(0).max(1) });

const STEP_MS = 30 * 60_000;
/** The first half hour from an hour on, within the hours and ending by the deadline, that no appointment takes; else the first taken one; null when none fits. */
export function flexibleSlot(input: { deadline: number; minutes: number; nowMs: number; hours: AppointmentHours; taken: readonly Pick<Appointment, "startsAt" | "endsAt">[] }): { startsAt: string; endsAt: string } | null {
  let shared: { startsAt: string; endsAt: string } | null = null;
  const length = input.minutes * 60_000;
  for (let at = Math.ceil((input.nowMs + 2 * STEP_MS) / STEP_MS) * STEP_MS; at + length <= input.deadline; at += STEP_MS) {
    const slot = { startsAt: new Date(at).toISOString(), endsAt: new Date(at + length).toISOString() };
    if (!appointmentWithinHours(slot, input.hours)) continue;
    shared ??= slot;
    if (!input.taken.some((item) => Date.parse(item.startsAt) < at + length && Math.max(Date.parse(item.endsAt ?? item.startsAt), Date.parse(item.startsAt) + STEP_MS) > at)) return slot;
  }
  return shared;
}

/** Whether an open test or interview task has a time ahead and its thread no appointment; a cancelled or done one counts, so it never comes back. */
export async function lacksAppointment(store: InterviewTaskStore, owner: string, task: TaskItem, account: string, threadId: string, nowMs: number): Promise<boolean> {
  const service = appointmentsFor(store);
  if (!service || task.status !== "OPEN" || !(Date.parse(taskDeadline(task) ?? "") > nowMs)) return false;
  return !threadAppointments(await service.repository.list(owner, new Date(0).toISOString()), account, threadId, task).length;
}

/** Books the task's test or interview; null when it is booked already, has no time ahead, still needs a time chosen, or could not be read (the next triage pass tries again). */
export async function bookInterview(store: InterviewTaskStore, owner: string, task: TaskItem, mail: InterviewRequest, read: TextRead | undefined, nowMs: number): Promise<Appointment | null> {
  if (!read || !await lacksAppointment(store, owner, task, mail.account, mail.threadId, nowMs)) return null;
  const service = appointmentsFor(store)!;
  const dueAt = taskDeadline(task)!;
  const settings = await store.getUserSettings(owner);
  const greek = agentLanguageOf(settings) === "el";
  const details = await read({ question: `${DETAILS_QUESTION}Write title, what, why and prepare in ${greek ? "Greek" : "English"}.`, name: "interview_appointment", schema: DETAILS_SCHEMA, parse: DETAILS_PARSE,
    text: `Time: ${dueAt}\nFrom: ${mail.from}\nSubject: ${mail.subject}\n\n${mail.text.slice(0, 8000)}` });
  if (!details || details.confidence < 0.8 || details.time === "NEITHER") return null;
  const flexible = details.time === "ALONE_UNTIL";
  const slot = flexible ? flexibleSlot({ deadline: Date.parse(dueAt), minutes: details.minutes ?? 30, nowMs, hours: ownerAppointmentHours(settings),
    taken: (await service.list(owner, "upcoming")).appointments }) : { startsAt: dueAt };
  if (!slot) return null;
  const heading = (key: "what" | "join" | "why" | "prepare" | "source") => greek ? APPOINTMENT_SECTIONS[key].at(-1)! : APPOINTMENT_SECTIONS[key][0];
  const link = `https://mail.google.com/mail/?authuser=${encodeURIComponent(mail.account)}#all/${encodeURIComponent(mail.threadId)}`;
  return service.add(owner, { ...slot, title: details.title.slice(0, 300), kind: details.format === "TEST" ? "DEADLINE" : "INTERVIEW", format: details.format,
    timing: flexible ? "FLEXIBLE" : "FIXED", deadlineAt: flexible ? dueAt : null, location: link, sourceRef: task.id,
    notes: [`${heading("what")}: ${details.what}`, `${heading("join")}: ${greek ? "από το mail" : "from the mail"} ${link} (Gmail ${mail.account})`, `${heading("why")}: ${details.why}`,
      `${heading("prepare")}: ${details.prepare}`, `${heading("source")}: gmail:${mail.account}:${mail.threadId}, "${mail.subject.replace(/\s+/g, " ")}", ${mail.from}`].join("\n") });
}
