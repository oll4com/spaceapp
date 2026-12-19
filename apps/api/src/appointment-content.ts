import { APPOINTMENT_CONTENT_RULE, APPOINTMENT_SCHEDULE_RULE, appointmentContentMissing, appointmentPrepFile, appointmentScheduleMissing, type Appointment, type AppointmentHours } from "@space/contracts";
import type { AppointmentsRepository } from "@space/db";
import { SpaceConflictError } from "@space/runtime";
import { withHoldCode } from "@space/contracts";
import { notesWithPrepFile, notesWithPrepLine, prepLineOf, type AppointmentPrep } from "./appointment-prep.js";

// Operator 4/11 14:39 BKK (nous_msg:a60162597d984866b79b9a2f): whoever writes an appointment (the pane, REST, Nous, a pane's
// space_appointment_add, the Job Copilot) writes everything the operator needs for it. Checked at the repository every writer goes through,
// on the row as it would be stored; DONE and CANCELLED ones (and rows older than the rule) are read and closed as they are.
// Operator 6/11 10:15 BKK (nous_msg:ea6f0792): also its format and timing, and a time we choose (FLEXIBLE) within the operator's hours in their zone.
// Operator 13/11 16:00 BKK: an online one's location is its join link, not text.
// Operator 17/11 09:54 BKK (nous_msg:266ee062): the hours are the owner's Appointment hours setting (11:00-20:00, ending by its end).
// Operator 10/12 (nous_msg:3388792f): and its prep file, from creation: the one its notes name (PREP FILE: artifact:x), else one Space writes now.

type Checked = Pick<Appointment, "status" | "notes" | "location" | "format" | "timing" | "deadlineAt" | "startsAt" | "endsAt" | "title" | "kind" | "timeZone" | "sourceRef">;
type Patch = Partial<{ [key in keyof Checked]: Checked[key] | undefined }>;

function check(next: Checked, hours: AppointmentHours) {
  const notes = appointmentContentMissing(next);
  const schedule = appointmentScheduleMissing(next, hours);
  if (notes.length || schedule.length) {
    const what = [notes.length ? `its notes miss: ${notes.join("; ")}` : "", schedule.length ? `it needs: ${schedule.join("; ")}` : ""].filter(Boolean).join("; and ");
    const rules = [notes.length ? APPOINTMENT_CONTENT_RULE : "", schedule.length ? APPOINTMENT_SCHEDULE_RULE : ""].filter(Boolean).join(" ");
    throw withHoldCode(new SpaceConflictError(`Appointment refused, ${what}. Add them and retry. ${rules}`), "SCHEMA");
  }
}

/** The row as the write would store it: the patch's defined fields over the current one. */
const after = (patch: Patch, current: Checked | null | undefined): Checked => {
  const value = <K extends keyof Checked>(key: K): Checked[K] => (patch[key] === undefined ? current?.[key] ?? null : patch[key]) as Checked[K];
  return { status: value("status") ?? "UPCOMING", notes: value("notes"), location: value("location"), format: value("format"), timing: value("timing"), deadlineAt: value("deadlineAt"),
    startsAt: value("startsAt"), endsAt: value("endsAt"), title: value("title"), kind: value("kind"), timeZone: value("timeZone"), sourceRef: value("sourceRef") };
};

/**
 * The notes to store so an UPCOMING row holds exactly one prep file line (undefined: they hold it already); refused when none can be stored.
 * Notes rewritten without the line keep the file `previousNotes` named (operator 18/12, nous_msg:6738e850: one prep per appointment).
 */
async function prepNotes(owner: string, next: Checked, prep: AppointmentPrep | undefined, previousNotes?: string | null): Promise<string | undefined> {
  if (next.status !== "UPCOMING") return undefined;
  const named = appointmentPrepFile(next.notes);
  const given = named ?? appointmentPrepFile(previousNotes);
  if (given && (!prep || await prep.has(given))) {
    const notes = notesWithPrepLine(next.notes, prepLineOf(named ? next.notes : previousNotes, given));
    return notes === (next.notes ?? "") ? undefined : notes;
  }
  if (!prep) throw withHoldCode(new SpaceConflictError("Appointment refused, it needs its prep file: add a `PREP FILE: <Agent File id>` line to its notes and retry."), "SCHEMA");
  const file = await prep.create(owner, next, given).catch((error: unknown) => {
    throw withHoldCode(new SpaceConflictError(`Appointment refused, its prep file could not be stored (${error instanceof Error ? error.message : String(error)}); retry, or add a \`PREP FILE: <Agent File id>\` line to its notes.`), "SCHEMA");
  });
  return notesWithPrepFile(next.notes, file);
}

/**
 * The repository, refusing a write that would leave an UPCOMING appointment without what it requires, and giving it its prep file (`prep`
 * writes one; without `prep` the notes must name one). `hoursOf`: the owner's appointment hours.
 */
export function requireAppointmentContent(repository: AppointmentsRepository, hoursOf: (owner: string) => Promise<AppointmentHours>, prep?: AppointmentPrep): AppointmentsRepository {
  return Object.assign(Object.create(repository) as AppointmentsRepository, {
    async create(owner, input, at) {
      const next = after({ ...input, status: "UPCOMING" }, null);
      check(next, await hoursOf(owner));
      const notes = await prepNotes(owner, next, prep);
      return repository.create(owner, notes === undefined ? input : { ...input, notes }, at);
    },
    async update(owner, id, patch, at) {
      const current = await repository.get(owner, id);
      const next = current ? after(patch, current) : null;
      if (next) check(next, await hoursOf(owner));
      const notes = next ? await prepNotes(owner, next, prep, current?.notes) : undefined;
      return repository.update(owner, id, notes === undefined ? patch : { ...patch, notes }, at);
    },
    async upsertBySource(owner, input, at) {
      // The source's appointment of any age keeps its status (an add names none).
      const current = (await repository.list(owner, new Date(0).toISOString())).find((item) => item.sourceRef === input.sourceRef);
      const next = after({ ...input, status: current?.status ?? "UPCOMING" }, current);
      check(next, await hoursOf(owner));
      const notes = await prepNotes(owner, next, prep, current?.notes);
      return repository.upsertBySource(owner, notes === undefined ? input : { ...input, notes }, at);
    }
  } satisfies Pick<AppointmentsRepository, "create" | "update" | "upsertBySource">);
}
