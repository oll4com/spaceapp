import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appointmentOverdue, appointmentPrepFile, DEFAULT_APPOINTMENT_REMINDER_MINUTES, defaultUserSettings, type Appointment, type UserSettings } from "@space/contracts";
import { InMemoryAppointmentsRepository, type AppointmentsRepository } from "@space/db";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { appointmentPrepMarkdown, appointmentPrepRequest, notesWithoutPrepFile } from "../src/appointment-prep.js";
import { localAgentFilePath } from "../src/cli-agent-files.js";
import { appointmentReminderPlan, appointmentReminderText, appointmentsFor, createAppointmentsService, writeAppointment } from "../src/appointments.js";
import { createCsrfToken, signSession } from "../src/auth.js";
import { getApiConfig } from "../src/config.js";
import type { TextRead } from "../src/text-classifier.js";
import { bookInterview } from "../src/job-apply/interview-appointment.js";
import { closeInterviewTask, recordInterviewTask } from "../src/job-apply/interview-tasks.js";
import { NOUS_SUBAGENT_EXCLUDED } from "../src/nous/subagents.js";

// Appointments (operator 2/11 15:22 BKK): the list, its routes and the reminders 1 day, 3 h and 1 h before, shifted out of quiet hours.
const jakarta = { ...defaultUserSettings, dateTime: { ...defaultUserSettings.dateTime, timeZone: "Asia$1Jakarta" } } as UserSettings;
const bkk = (local: string) => new Date(`${local}+07:00`).getTime();
// Every section an upcoming appointment needs (operator 4/11, nous_msg:a6016259), as the operator's records write them.
const NOTES = ["ΤΙ ΕΙΝΑΙ: Turing, 3 τεστ αξιολόγησης (όχι συνέντευξη).", "ΩΡΑ: 15:05 Τζακάρτα.", "ΕΙΣΟΔΟΣ: https://work.turing.com/dashboard\nΛογαριασμός: work@example.invalid.",
  "ΓΙΑΤΙ ΑΞΙΖΕΙ: το επόμενο βήμα της αίτησης.", "ΤΙ ΧΡΕΙΑΖΕΣΑΙ: 90 λεπτά ησυχίας.", "ΠΗΓΗ: task:1roMnBz-yIz6."].join("\n\n");
// Its format and timing (operator 6/11, nous_msg:ea6f0792); a FIXED time is kept whatever the hour. An online one's location is its link (operator 13/11).
const FIXED = { format: "TEST", timing: "FIXED", location: "https://work.turing.com/dashboard" } as const;

describe("appointment reminders", () => {
  it("goes 1 day, 3 h and 1 h before, and moves a reminder in quiet hours to 22:55 before them", () => {
    // 21:30 BKK: every reminder is outside 23:00-09:00.
    expect(appointmentReminderPlan("2026-11-09T21:30:00+07:00", [1440, 180, 60], jakarta)).toEqual([
      { at: bkk("2026-11-08T21:30:00"), leads: [1440] }, { at: bkk("2026-11-09T18:30:00"), leads: [180] }, { at: bkk("2026-11-09T20:30:00"), leads: [60] }]);
    // 11:01 BKK: 3 h before is 08:01, inside quiet hours, so it goes at 22:55 the evening before.
    expect(appointmentReminderPlan("2026-11-03T11:01:00+07:00", [1440, 180, 60], jakarta)).toEqual([
      { at: bkk("2026-11-02T11:01:00"), leads: [1440] }, { at: bkk("2026-11-02T22:55:00"), leads: [180] }, { at: bkk("2026-11-03T10:01:00"), leads: [60] }]);
    // 09:15 BKK: 3 h and 1 h both fall in the night: one reminder at 22:55, never dropped.
    expect(appointmentReminderPlan("2026-11-05T09:15:00+07:00", [1440, 180, 60], jakarta)).toEqual([
      { at: bkk("2026-11-04T09:15:00"), leads: [1440] }, { at: bkk("2026-11-04T22:55:00"), leads: [180, 60] }]);
    // The default (operator 17/11) adds 30 min before, outside quiet hours too.
    expect(appointmentReminderPlan("2026-11-16T20:15:00+07:00", DEFAULT_APPOINTMENT_REMINDER_MINUTES, jakarta).at(-1)).toEqual({ at: bkk("2026-11-16T19:45:00"), leads: [30] });
  });

  it("speaks the agent language", () => {
    const item = { id: "appointment:1", ownerUserId: "u", title: "QP Weave call", startsAt: "2026-11-09T14:30:00.000Z", endsAt: null, timeZone: "Asia$1Jakarta",
      kind: "CALL" as const, location: "https://teams.microsoft.com/l/x", notes: null, sourceRef: null, status: "UPCOMING" as const, format: null, timing: null, deadlineAt: null, remindersSent: [], createdAt: "", updatedAt: "" };
    const greek = appointmentReminderText(item, { ...jakarta, agentLanguage: "el" } as UserSettings, Date.parse(item.startsAt) - 3 * 3_600_000);
    expect(greek.title).toBe("Υπενθύμιση: QP Weave call στις 21:30, σε 3 ώρες");
    expect(greek.body).toContain("Κλήση");
    expect(greek.body).toContain("https://teams.microsoft.com/l/x");
    expect(appointmentReminderText(item, jakarta, Date.parse(item.startsAt) - 3_600_000).title).toBe("Reminder: QP Weave call at 21:30, in 60 min");
  });
});

describe("appointments routes", () => {
  const sessionSecret = "appointments-route-secret";
  const session = signSession({ id: "user:appts", email: "appts@space.local", role: "ADMIN" }, sessionSecret);
  const headers = { cookie: `space_session=${session}`, "x-space-csrf-token": createCsrfToken(session, sessionSecret)! };
  // The owner's workspace room keeps each prep file (operator 10/12, nous_msg:3388792f), in a scratch artifact root.
  const artifactRoot = mkdtempSync(join(tmpdir(), "appointments-prep-"));
  const appFor = (store: InMemorySpaceStore, room = true) => {
    if (room) store.createRoom({ name: "Work", initialPaneCount: 0 }, undefined, "user:appts");
    return createApp({ store, config: getApiConfig({ SPACE_ARTIFACT_ROOT: artifactRoot }), auth: { sessionSecret, devLogin: false, secureCookies: false } });
  };

  it("finds the prep file line by its label, in either language, and no line that only mentions it", () => {
    expect(notesWithoutPrepFile("WHAT: call\n  Αρχείο  προετοιμασίας : x\nprep file: y\nSend the PREP FILE: today")).toBe("WHAT: call\nSend the PREP FILE: today");
  });

  // Operator 10/12 (nous_msg:3388792f0a4844e5a096f381): every appointment holds its prep file from the moment it is created, whoever creates it.
  it("gives a new appointment its prep file as an Agent File at creation, keeps it on later writes, and refuses one when the file cannot be kept", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      expect((await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { dateTime: { timeZone: "Asia$1Jakarta" } } })).statusCode).toBe(200);
      const created = await app.inject({ method: "POST", url: "/api/appointments", headers,
        payload: { title: "Turing tests", startsAt: "2099-11-04T05:00:00.000Z", kind: "DEADLINE", timeZone: "Europe/Paris", notes: NOTES, ...FIXED } });
      expect(created.statusCode).toBe(201);
      const prep = appointmentPrepFile(created.json().notes)!;
      expect(created.json().notes).toBe(`${NOTES}\nPREP FILE: 20991104-turing-tests-prep.md (${prep})`);
      const artifact = await store.getArtifact(prep);
      expect(artifact).toMatchObject({ deletedAt: null, metadata: expect.objectContaining({ folder: "Documents/Reports" }) });
      // A later write keeps it, notes that drop the line too (operator 18/12, nous_msg:6738e850: one prep file per appointment).
      const renamed = await app.inject({ method: "PATCH", url: `/api/appointments/${created.json().id}`, headers, payload: { title: "Turing tests (3)" } });
      expect(renamed.json().notes).toBe(created.json().notes);
      const rewritten = await app.inject({ method: "PATCH", url: `/api/appointments/${created.json().id}`, headers, payload: { notes: NOTES } });
      expect(rewritten.json().notes).toBe(created.json().notes);
      // Notes naming it twice keep one line.
      const doubled = await app.inject({ method: "PATCH", url: `/api/appointments/${created.json().id}`, headers, payload: { notes: `${created.json().notes}\nPREP FILE: artifact:other01\nPREP FILE: x (${prep})` } });
      expect(doubled.json().notes).toBe(`${NOTES}\nPREP FILE: x (${prep})`);
      // A file left with no room by its room's deletion is gone for the owner: its text is filed again in a room and replaces the line.
      const text = await readFile(localAgentFilePath(artifactRoot, (await store.getArtifact(prep))!));
      Object.assign(await store.getArtifact(prep), { roomId: null });
      const moved = await app.inject({ method: "PATCH", url: `/api/appointments/${created.json().id}`, headers, payload: { title: "Turing tests (4)" } });
      const refiled = appointmentPrepFile(moved.json().notes)!;
      expect(refiled).not.toBe(prep);
      expect(moved.json().notes).toBe(`${NOTES}\nPREP FILE: 20991104-turing-tests-prep.md (${refiled})`);
      expect(await readFile(localAgentFilePath(artifactRoot, (await store.getArtifact(refiled))!))).toEqual(text);
      // The same source again (upsert) keeps the one line.
      const upserted = await app.inject({ method: "POST", url: "/api/appointments", headers,
        payload: { title: "Sourced", startsAt: "2099-11-04T05:00:00.000Z", kind: "DEADLINE", sourceRef: "task:one-prep", notes: NOTES, ...FIXED } });
      const upsertedAgain = await app.inject({ method: "POST", url: "/api/appointments", headers,
        payload: { title: "Sourced (2)", startsAt: "2099-11-04T05:00:00.000Z", kind: "DEADLINE", sourceRef: "task:one-prep", notes: NOTES, ...FIXED } });
      expect(upsertedAgain.json().notes).toBe(upserted.json().notes);
      expect(upsertedAgain.json().notes.match(/PREP FILE/g)).toHaveLength(1);
    } finally {
      await app.close();
    }
    // No workspace room to keep the file in: refused, nothing stored.
    const bare = new InMemorySpaceStore();
    const roomless = await appFor(bare, false);
    try {
      const refused = await roomless.inject({ method: "POST", url: "/api/appointments", headers,
        payload: { title: "Turing tests", startsAt: "2099-11-04T05:00:00.000Z", kind: "DEADLINE", notes: NOTES, ...FIXED } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain("its prep file could not be stored");
      expect((await roomless.inject({ method: "GET", url: "/api/appointments?when=all", headers })).json().appointments).toEqual([]);
    } finally {
      await roomless.close();
    }
  });

  it("writes the prep file from the appointment: what it is, how to join, its time in both zones, why, what to prepare, the source and its briefs", () => {
    const md = appointmentPrepMarkdown({ title: "OUTSCALE 1st Touch", kind: "CALL", format: "LIVE_HUMAN_VIDEO", timing: "FIXED", startsAt: "2026-12-10T08:30:00.000Z",
      endsAt: "2026-12-10T09:30:00.000Z", deadlineAt: null, timeZone: "Europe/Paris", location: "https://zoom.test/j/1", sourceRef: "gmail:me@x.test:1a23",
      notes: "WHAT IT IS: Intro call\nHOW TO JOIN: Zoom\nACCOUNT: no sign-in\nWHY IT MATTERS: EUR 50,000 in credits\nWHAT YOU NEED: the deck, nous/briefs/b.md (artifact:brief01) and artifact:qanda01\nSOURCE: Gmail thread 1a23\nPREP FILE: old-prep.md (artifact:oldprep1)" },
      "Asia$1Jakarta", "en");
    expect(md).toContain("# Prep: OUTSCALE 1st Touch\n");
    expect(md).toContain("09:30–10:30 (Europe/Paris) · ");
    expect(md).toContain("15:30–16:30 (Asia$1Jakarta)");
    expect(md).toContain("**Kind:** CALL · LIVE_HUMAN_VIDEO · FIXED");
    expect(md).toContain("## What it is\n\nIntro call");
    expect(md).toContain("## How to join\n\nhttps://zoom.test/j/1\n\nZoom\n\nno sign-in");
    expect(md).toContain("## Why it matters\n\nEUR 50,000 in credits");
    expect(md).toContain("## What to prepare\n\nthe deck");
    expect(md).toContain("## Source\n\nGmail thread 1a23\n\nRecord: `gmail:me@x.test:1a23`");
    expect(md).toContain("## Briefs and files\n\n- nous/briefs/b.md (artifact:brief01)\n- artifact:qanda01");
    expect(md).not.toContain("## Topic");
    expect(md).not.toContain("oldprep1");
    expect(appointmentPrepMarkdown({ title: "X", kind: "CALL", format: null, timing: null, startsAt: "2026-12-10T08:30:00.000Z", endsAt: null, deadlineAt: null,
      timeZone: "Asia$1Jakarta", location: null, notes: null, sourceRef: null }, "Asia$1Jakarta", "el")).toContain("## Γιατί αξίζει\n\nΔεν έχει γραφτεί ακόμα στο ραντεβού.");
  });

  it("backfills a prep file for every upcoming appointment without one, older rows too; closed ones and ones holding theirs stay", async () => {
    const repository = new InMemoryAppointmentsRepository();
    const made: string[] = [];
    const prep = { has: async (id: string) => id === "artifact:kept01" || id.startsWith("artifact:made"),
      create: async (_owner: string, item: { title: string }) => { made.push(item.title); return { id: `artifact:made0${made.length}`, name: "x-prep.md" }; } };
    const service = createAppointmentsService({ store: { getUserSettings: async () => null } as never, repository, prep });
    const base = { startsAt: "2099-01-01T05:00:00.000Z", kind: "CALL", timeZone: "UTC" } as const;
    const older = await repository.create("user:a", { ...base, title: "Older row", notes: null });
    const kept = await repository.create("user:a", { ...base, title: "Kept", notes: "PREP FILE: artifact:kept01" });
    const gone = await repository.create("user:a", { ...base, title: "File deleted", notes: "WHAT: y\nPREP FILE: artifact:gone01\nPREP FILE: artifact:gone02" });
    // Each restart used to add a line (selectry had 5, 18/12): the last live one stays alone.
    const piled = await repository.create("user:a", { ...base, title: "Piled", notes: "WHAT: z\nPREP FILE: a (artifact:gone03)\nPREP FILE: a (artifact:kept01)\nPREP FILE: a (artifact:gone04)" });
    const done = await repository.create("user:a", { ...base, title: "Done", notes: null });
    await repository.update("user:a", done.id, { status: "DONE" });
    expect(await service.backfillPrep()).toBe(3);
    expect(made.sort()).toEqual(["File deleted", "Older row"]);
    expect((await repository.get("user:a", older.id))!.notes).toMatch(/^PREP FILE: x-prep\.md \(artifact:made0\d\)$/);
    expect((await repository.get("user:a", kept.id))!.notes).toBe("PREP FILE: artifact:kept01");
    expect((await repository.get("user:a", gone.id))!.notes).toMatch(/^WHAT: y\nPREP FILE: x-prep\.md \(artifact:made0\d\)$/);
    expect((await repository.get("user:a", piled.id))!.notes).toBe("WHAT: z\nPREP FILE: a (artifact:kept01)");
    expect((await repository.get("user:a", done.id))!.notes).toBeNull();
    expect(await service.backfillPrep()).toBe(0);
  });

  // Operator 18/12 (nous_msg:6738e850): an agent rewrites the placeholder, again when the time or notes change, never for its own update.
  it("asks for the full prep on a new appointment and when its time or notes change, not for a hand-written prep or a title", async () => {
    const asked: string[] = [];
    let made = 0;
    const prep = { has: async () => true, create: async () => ({ id: `artifact:tmpl0${++made}`, name: "x-prep.md" }) };
    const service = createAppointmentsService({ store: { getUserSettings: async () => null } as never, repository: new InMemoryAppointmentsRepository(), prep,
      writePrep: async (_owner, item) => { asked.push(item.title); } });
    const base = { startsAt: "2099-01-01T05:00:00.000Z", kind: "CALL", timeZone: "UTC", notes: NOTES, ...FIXED } as const;
    const item = await service.add("user:a", { ...base, title: "New" });
    await service.add("user:a", { ...base, title: "Hand-written", notes: `${NOTES}\nPREP FILE: mine.md (artifact:hand01)` });
    expect(asked).toEqual(["New"]);
    await service.update("user:a", item.id, { title: "Renamed" });
    await service.update("user:a", item.id, { notes: `${NOTES}\nPREP FILE: full.md (artifact:full01)` });
    expect(asked).toEqual(["New"]);
    await service.update("user:a", item.id, { startsAt: "2099-01-02T05:00:00.000Z" });
    await service.update("user:a", item.id, { notes: `${NOTES}\nTOPIC: pricing\nPREP FILE: full.md (artifact:full01)` });
    expect(asked).toEqual(["New", "Renamed", "Renamed"]);
    expect(appointmentPrepRequest({ ...item, sourceRef: "gmail:a:1" })).toContain(`${item.id}`);
  });

  it("adds, lists upcoming and past, updates, cancels, upserts by source and reminds once per step", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      expect((await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { dateTime: { timeZone: "Asia$1Jakarta" }, agentLanguage: "el" } })).statusCode).toBe(200);
      const soon = new Date(Date.now() + 50 * 60_000).toISOString();
      const created = await app.inject({ method: "POST", url: "/api/appointments", headers,
        payload: { title: "Turing tests", startsAt: soon, kind: "DEADLINE", sourceRef: "task:1roMnBz-yIz6", notes: NOTES, ...FIXED } });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ title: "Turing tests", kind: "DEADLINE", status: "UPCOMING", timeZone: "Asia$1Jakarta", remindersSent: [] });
      // The same source again updates the one appointment.
      const again = await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Turing tests (2)", startsAt: soon, kind: "DEADLINE", sourceRef: "task:1roMnBz-yIz6" } });
      expect(again.json().id).toBe(created.json().id);
      const past = await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Old call", startsAt: new Date(Date.now() - 86_400_000).toISOString(), notes: NOTES, ...FIXED } });
      expect(past.json().kind).toBe("OTHER");
      expect((await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "No time" } })).statusCode).toBe(422);

      const upcoming = (await app.inject({ method: "GET", url: "/api/appointments", headers })).json();
      // A passed one nobody completed stays upcoming (overdue) until done or cancelled (operator 7/11, nous_msg:cc777543e99e44e8bcba66db).
      expect(upcoming).toMatchObject({ timeZone: "Asia$1Jakarta", pane: null, appointments: [{ title: "Old call" }, { title: "Turing tests (2)" }] });
      expect(upcoming.appointments).toHaveLength(2);
      expect((await app.inject({ method: "GET", url: "/api/appointments?when=past", headers })).json().appointments).toEqual([]);
      await app.inject({ method: "PATCH", url: `/api/appointments/${encodeURIComponent(past.json().id)}`, headers, payload: { status: "DONE" } });
      expect((await app.inject({ method: "GET", url: "/api/appointments?when=past", headers })).json().appointments.map((a: { title: string }) => a.title)).toEqual(["Old call"]);

      // 50 minutes ahead: the 1 day and 3 h steps are due too; one reminder (the latest due), all three marked sent.
      const service = appointmentsFor(store)!;
      expect(await service.remind()).toBe(1);
      expect(await service.remind()).toBe(0);
      const notes = (await app.inject({ method: "GET", url: "/api/notifications", headers })).json();
      const reminder = (notes.notifications ?? notes.items ?? notes).find((note: { kind: string }) => note.kind === "APPOINTMENT_REMINDER");
      expect(reminder).toMatchObject({ source: "NOUS", severity: "ATTENTION", payload: { appointmentId: created.json().id, joinUrl: "https://work.turing.com/dashboard" } });
      expect(reminder.title).toMatch(/^Υπενθύμιση: Turing tests \(2\) στις \d\d:\d\d, σε \d+ λεπτά$/);
      // The 30 min step is due too only when quiet hours moved it earlier (a run between about 22:40 and 08:40 Jakarta).
      const quietThirty = appointmentReminderPlan(soon, DEFAULT_APPOINTMENT_REMINDER_MINUTES, jakarta).some((step) => step.leads.includes(30) && step.at <= Date.now());
      expect((await service.repository.get(created.json().ownerUserId, created.json().id))!.remindersSent.sort((a, b) => a - b)).toEqual(quietThirty ? [30, 60, 180, 1440] : [60, 180, 1440]);

      // A new time is reminded again; cancelling ends it.
      const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const moved = await app.inject({ method: "PATCH", url: `/api/appointments/${encodeURIComponent(created.json().id)}`, headers, payload: { startsAt: later } });
      expect(moved.json()).toMatchObject({ kind: "DEADLINE", remindersSent: [] });
      const cancelled = await app.inject({ method: "PATCH", url: `/api/appointments/${encodeURIComponent(created.json().id)}`, headers, payload: { status: "CANCELLED" } });
      expect(cancelled.json().status).toBe("CANCELLED");
      expect((await app.inject({ method: "GET", url: "/api/appointments", headers })).json().appointments).toEqual([]);
      expect((await app.inject({ method: "PATCH", url: "/api/appointments/appointment:none", headers, payload: { title: "x" } })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it("never writes an empty appointment from interview mail: the task asks an agent, later mail moves its time, done when the thread closes", async () => {
    expect(NOUS_SUBAGENT_EXCLUDED.has("space_appointment_add")).toBe(true);
    expect(NOUS_SUBAGENT_EXCLUDED.has("space_appointments")).toBe(false);
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      const owner = (await store.upsertUser({ id: "user:appts", email: "appts@space.local", role: "ADMIN" })).id;
      await store.updateUserSettings(owner, { dateTime: { timeZone: "Asia$1Jakarta" } });
      const service = appointmentsFor(store)!;
      const mail = { account: "me@gmail.com", threadId: "19a0qnc", subject: "Quick chat with QNC Engineering", from: "Northwind <hr@qnc.test>",
        text: "Your interview is scheduled for 12:00 PM GMT+7 on Wednesday, November 4, 2099.", sentAt: "2026-11-02T03:00:00.000Z", application: null };
      // Φ3 (17): the model's typed reading of each QNC mail (an interview at the time it states).
      const read = (async ({ text, parse }) => parse.parse({ kind: "INTERVIEW", dueAt: text.includes("Rescheduled") ? "2099-11-04T13:00:00+07:00" : "2099-11-04T12:00:00+07:00", confidence: 0.95 })) as TextRead;
      const task = await recordInterviewTask(store, owner, mail, { read });
      // Operator 4/11 (nous_msg:a6016259): before, this wrote "Interview: Quick chat with QNC Engineering" with no notes.
      expect((await service.list(owner, "all")).appointments).toEqual([]);
      expect(task.objective).toContain("space_appointment_add, sourceRef this task's id, kind INTERVIEW, its format and timing");
      // The agent records it with every section; the subject-line title never replaces its own.
      await service.add(owner, { title: "QNC Engineering quick chat (Northwind)", startsAt: "2099-11-04T05:00:00.000Z", kind: "INTERVIEW", sourceRef: task.id, notes: NOTES, ...FIXED });
      await recordInterviewTask(store, owner, { ...mail, text: "Rescheduled: your interview is now at 1:00 PM GMT+7 on Wednesday, November 4, 2099." }, { read });
      expect((await service.list(owner, "all")).appointments).toEqual([expect.objectContaining({ title: "QNC Engineering quick chat (Northwind)",
        startsAt: "2099-11-04T06:00:00.000Z", notes: expect.stringContaining(`${NOTES}\nPREP FILE: 20991104-qnc-engineering-quick-chat-northwind-prep.md (artifact:`), sourceRef: task.id, status: "UPCOMING" })]);
      await closeInterviewTask(store, owner, mail.threadId);
      expect((await service.list(owner, "all")).appointments[0]!.status).toBe("DONE");
    } finally {
      await app.close();
    }
  });

  it("books an interview mail by itself (operator 23/12): an agreed time as FIXED in the operator's language, once; a later mail moves a FLEXIBLE one's deadline", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      const owner = (await store.upsertUser({ id: "user:appts", email: "appts@space.local", role: "ADMIN" })).id;
      await store.updateUserSettings(owner, { dateTime: { timeZone: "Asia$1Jakarta" }, agentLanguage: "el" });
      const service = appointmentsFor(store)!;
      const nowMs = Date.parse("2099-11-01T03:00:00.000Z");
      let dueAt = "2099-11-04T12:00:00+07:00";
      let time = "NEITHER";
      const read = (async ({ name, parse }) => parse.parse(name === "interview_appointment"
        ? { time, format: time === "STARTS_AT" ? "LIVE_HUMAN_VIDEO" : "AI_INTERVIEW", minutes: null, title: "QNC Engineering", what: "Κλήση.", why: "Το επόμενο βήμα.", prepare: "Κάμερα.", confidence: 0.95 }
        : { kind: "INTERVIEW", dueAt, confidence: 0.95 })) as TextRead;
      const book = async (threadId: string) => {
        const mail = { account: "me@gmail.com", threadId, subject: "Quick chat", from: "Northwind <hr@qnc.test>", text: "See you then.", sentAt: "2099-11-01T03:00:00.000Z", application: null };
        return bookInterview(store, owner, await recordInterviewTask(store, owner, mail, { read }), mail, read, nowMs);
      };
      expect(await book("t1")).toBeNull(); // a time still to be booked stays with the agent
      time = "STARTS_AT";
      expect(await book("t1")).toMatchObject({ timing: "FIXED", startsAt: "2099-11-04T05:00:00.000Z", deadlineAt: null, notes: expect.stringContaining("ΠΗΓΗ: gmail:me@gmail.com:t1") });
      expect(await book("t1")).toBeNull();
      time = "ALONE_UNTIL";
      const alone = await book("t2");
      expect(alone).toMatchObject({ timing: "FLEXIBLE", deadlineAt: "2099-11-04T05:00:00.000Z", startsAt: "2099-11-01T04:00:00.000Z" });
      dueAt = "2099-11-05T12:00:00+07:00";
      await book("t2");
      expect(await service.repository.get(owner, alone!.id)).toMatchObject({ deadlineAt: "2099-11-05T05:00:00.000Z", startsAt: alone!.startsAt });
    } finally {
      await app.close();
    }
  });

  it("keeps a FLEXIBLE appointment past its slot and a FIXED one past its start listed until done or cancelled (operator 7/11, nous_msg:cc777543e99e44e8bcba66db)", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      const service = appointmentsFor(store)!;
      const owner = "user:appts";
      await store.updateUserSettings(owner, { dateTime: { timeZone: "Asia$1Jakarta" } }); // its slots are Jakarta times; the default is UTC
      const hour = 3_600_000;
      const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
      // Its chosen slot, 12:00-13:00 Jakarta yesterday (within the 11:00-20:00 hours), is over; its deadline is in 6 days.
      const yesterday = new Date(Date.now() + 7 * hour - 24 * hour).toISOString().slice(0, 10);
      await service.repository.create(owner, { title: "Gridora", startsAt: new Date(bkk(`${yesterday}T12:00:00`)).toISOString(), endsAt: new Date(bkk(`${yesterday}T13:00:00`)).toISOString(),
        notes: NOTES, format: "RECORDED_VIDEO", timing: "FLEXIBLE", deadlineAt: iso(6 * 24 * hour), timeZone: "Asia$1Jakarta", location: "https://gridora.test/r" });
      await service.repository.create(owner, { title: "Missed call", startsAt: iso(-2 * hour), notes: NOTES, ...FIXED, timeZone: "Asia$1Jakarta" });
      const listed = (await app.inject({ method: "GET", url: "/api/appointments", headers })).json().appointments as Appointment[];
      expect(listed.map((a) => a.title)).toEqual(["Gridora", "Missed call"]);
      expect(listed.map((a) => appointmentOverdue(a))).toEqual([false, true]);
      expect((await app.inject({ method: "GET", url: "/api/appointments?when=past", headers })).json().appointments).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("lists a recurring appointment at its next occurrence, rolls the stored row on the reminder tick and is Expired only after its period (operator 26/11, nous_msg:cfce1783)", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      const service = appointmentsFor(store)!;
      const owner = "user:appts";
      const hour = 3_600_000;
      const start = Date.now() - 26 * hour;
      const jakartaDay = (ms: number) => new Date(ms).toLocaleDateString("sv", { timeZone: "Asia$1Jakarta" });
      const daily = (title: string, until: string) => service.repository.create(owner, { title, startsAt: new Date(start).toISOString(), endsAt: new Date(start + hour / 2).toISOString(),
        notes: NOTES, ...FIXED, timeZone: "Asia$1Jakarta", recurrence: { every: "DAY", until } });
      // Yesterday's and today's calls are over: the next is tomorrow's, same time, not Expired.
      const running = await daily("Daily stand-up", jakartaDay(start + 5 * 24 * hour));
      const ended = await daily("Last week's stand-up", jakartaDay(start));
      const listed = (await app.inject({ method: "GET", url: "/api/appointments", headers })).json().appointments as Appointment[];
      expect(listed.map((a) => [a.title, a.startsAt, appointmentOverdue(a)])).toEqual([
        ["Last week's stand-up", new Date(start).toISOString(), true], ["Daily stand-up", new Date(start + 48 * hour).toISOString(), false]]);
      await service.remind();
      expect((await service.repository.get(owner, running.id))!.startsAt).toBe(new Date(start + 48 * hour).toISOString());
      expect((await service.repository.get(owner, ended.id))!.startsAt).toBe(ended.startsAt);
    } finally {
      await app.close();
    }
  });

  it("adds a past appointment already DONE (5/11: a timeline from mail was refused 3 times)", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      const owner = (await store.upsertUser({ id: "user:appts", email: "appts@space.local", role: "ADMIN" })).id;
      const done = await writeAppointment(appointmentsFor(store)!, owner, { title: "Almoriva recruiter screening", startsAt: "2026-08-20T10:00:00.000Z", kind: "INTERVIEW", notes: NOTES, ...FIXED, status: "DONE" });
      expect(done).toMatchObject({ title: "Almoriva recruiter screening", status: "DONE" });
    } finally {
      await app.close();
    }
  });

  it("refuses an upcoming appointment without every section, naming each missing one; done, cancelled and older rows stay readable", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      const at = new Date(Date.now() + 86_400_000).toISOString();
      const bare = await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Webinar", startsAt: at, kind: "WEBINAR", notes: "Optional webinar.", ...FIXED } });
      expect(bare.statusCode).toBe(409);
      expect(bare.json().error.message).toContain("its notes miss: WHAT IT IS (company and role, or the event, and its type); HOW TO JOIN (the link or exact place); "
        + "WHY IT MATTERS; WHAT YOU NEED (what to prepare or bring); SOURCE (the mail thread or task).");
      const noAccount = NOTES.replace("\nΛογαριασμός: work@example.invalid.", "");
      expect((await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Webinar", startsAt: at, notes: noAccount, ...FIXED } })).json().error.message)
        .toContain("its notes miss: ACCOUNT (the account to sign in with, or \"no sign-in\").");
      // English headings and "no sign-in" are as good.
      const english = "What it is: Future Health webinar, not a test.\nHow to join: https://hack2skill.com\nAccount: no sign-in.\nWhy it matters: a clinician contact.\nWhat you need: audio.\nSource: gmail thread 1a1a19a38e59d852.";
      const created = await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Webinar", startsAt: at, notes: english, sourceRef: "gmail:me:1a1a", ...FIXED } });
      expect(created.statusCode).toBe(201);
      const id = encodeURIComponent(created.json().id);
      // An update is checked as it would be stored: dropping the notes, or a re-add by source without them for a new source, is refused.
      expect((await app.inject({ method: "PATCH", url: `/api/appointments/${id}`, headers, payload: { notes: null } })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Again", startsAt: at, sourceRef: "gmail:me:1a1a" } })).statusCode).toBe(201);
      expect((await app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "New", startsAt: at, sourceRef: "gmail:me:other", ...FIXED } })).statusCode).toBe(409);
      // A row written before the rule: closing it needs nothing, editing or restoring it needs its sections.
      const owner = created.json().ownerUserId as string;
      const raw = Object.getPrototypeOf(appointmentsFor(store)!.repository) as AppointmentsRepository;
      const legacy = await raw.create(owner, { title: "Interview: Old subject line", startsAt: at, kind: "INTERVIEW", timeZone: "Asia$1Jakarta" });
      const path = `/api/appointments/${encodeURIComponent(legacy.id)}`;
      expect((await app.inject({ method: "PATCH", url: path, headers, payload: { title: "Renamed" } })).statusCode).toBe(409);
      expect((await app.inject({ method: "PATCH", url: path, headers, payload: { status: "CANCELLED" } })).json().status).toBe("CANCELLED");
      expect((await app.inject({ method: "PATCH", url: path, headers, payload: { status: "UPCOMING" } })).statusCode).toBe(409);
      expect((await app.inject({ method: "PATCH", url: path, headers, payload: { status: "DONE" } })).json().status).toBe("DONE");
      expect((await app.inject({ method: "GET", url: "/api/appointments?when=all", headers })).json().appointments.map((item: { title: string }) => item.title)).toContain("Interview: Old subject line");
    } finally {
      await app.close();
    }
  });

  it("needs format and timing, a FLEXIBLE one's deadline, and a time we choose within the appointment hours, 11:00-20:00 Jakarta (operator 6/11, nous_msg:ea6f0792; 17/11, nous_msg:266ee062)", async () => {
    const store = new InMemorySpaceStore();
    const app = await appFor(store);
    try {
      expect((await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { dateTime: { timeZone: "Asia$1Jakarta" } } })).statusCode).toBe(200);
      const add = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/appointments", headers, payload: { title: "Recorded interview", notes: NOTES, ...payload } });
      const refusal = async (payload: Record<string, unknown>) => { const answer = await add(payload); expect(answer.statusCode).toBe(409); return answer.json().error.message as string; };
      const ten = "2099-11-07T10:00:00+07:00";
      expect(await refusal({ startsAt: ten })).toContain("it needs: format (AI_INTERVIEW | RECORDED_VIDEO | LIVE_HUMAN_VIDEO | PHONE | IN_PERSON | WEBINAR | TEST | OTHER); timing (FIXED or FLEXIBLE).");
      const flexible = { format: "RECORDED_VIDEO", timing: "FLEXIBLE", location: "https://app.hireflix.com/x" };
      expect(await refusal({ startsAt: "2099-11-07T11:00:00+07:00", ...flexible })).toContain("it needs: deadlineAt");
      // We choose a FLEXIBLE one's time: 10:00 Jakarta is refused with the rule, and 19:45-20:15 too (it must END by 20:00).
      const early = await refusal({ startsAt: ten, ...flexible, deadlineAt: "2099-11-07T13:42:00Z" });
      expect(early).toContain("it needs: a time within the appointment hours 11:00-20:00 Asia$1Jakarta: start at or after 11:00, end by 20:00");
      expect(early).toContain("starts and ends within the operator's appointment hours");
      const evening = { startsAt: "2099-11-07T19:45:00+07:00", endsAt: "2099-11-07T20:15:00+07:00", ...flexible, deadlineAt: "2099-11-07T23:00:00+07:00" };
      expect(await refusal(evening)).toContain("a time within the appointment hours 11:00-20:00 Asia$1Jakarta");
      expect((await add({ ...evening, startsAt: "2099-11-07T19:30:00+07:00", endsAt: "2099-11-07T20:00:00+07:00" })).json().outOfHours).toBeUndefined();
      // 09:00 CET is 15:00 Jakarta (in); 14:00 CET is 20:00 Jakarta (out).
      expect((await add({ ...flexible, startsAt: "2099-11-07T09:00:00+01:00", endsAt: "2099-11-07T09:30:00+01:00", deadlineAt: "2099-11-08T00:00:00Z" })).statusCode).toBe(201);
      expect(await refusal({ ...flexible, startsAt: "2099-11-07T14:00:00+01:00", endsAt: "2099-11-07T14:30:00+01:00", deadlineAt: "2099-11-08T00:00:00Z" })).toContain("appointment hours");
      // A FIXED one the other side set outside the hours is saved and flagged, so Nous asks to move it; the list carries the hours.
      const late = (await add({ startsAt: "2099-11-07T19:45:00+07:00", endsAt: "2099-11-07T20:15:00+07:00", ...FIXED, format: "PHONE", location: "+30 210" })).json();
      expect(late.outOfHours).toContain("OUT_OF_HOURS: outside the appointment hours 11:00-20:00 Asia$1Jakarta");
      const listed = (await app.inject({ method: "GET", url: "/api/appointments", headers })).json();
      expect(listed.hours).toEqual({ start: "11:00", end: "20:00", timeZone: "Asia$1Jakarta" });
      expect(listed.appointments.find((item: Appointment) => item.id === late.id).outOfHours).toContain("OUT_OF_HOURS");
      // The setting moves them: 09:00-21:00 takes the 19:45-20:15 one in.
      expect((await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { appointmentHours: { start: "09:00", end: "21:00", timeZone: null } } })).statusCode).toBe(200);
      expect((await add(evening)).statusCode).toBe(201);
      expect((await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { appointmentHours: { start: "20:00", end: "11:00" } } })).statusCode).toBe(422);
      expect((await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { appointmentHours: { start: "11:00", end: "20:00", timeZone: "Asia$1Jakarta" } } })).statusCode).toBe(200);
      // A FIXED time the other side set is kept, outside the hours too; the Flonixa-like one is FLEXIBLE until its deadline.
      expect((await add({ startsAt: ten, ...FIXED })).json()).toMatchObject({ format: "TEST", timing: "FIXED", deadlineAt: null });
      expect((await add({ startsAt: "2099-11-07T11:00:00+07:00", ...flexible, deadlineAt: "2099-11-07T13:42:00Z" })).json())
        .toMatchObject({ format: "RECORDED_VIDEO", timing: "FLEXIBLE", deadlineAt: "2099-11-07T13:42:00.000Z" });

      // Operator 13/11 16:00 BKK: an online one's location is its real join link, never "link in the mail"; a phone number or a place stays text.
      const text = await refusal({ startsAt: ten, ...FIXED, format: "WEBINAR", location: "Link «Join My Webinar» στο mail" });
      expect(text).toContain("it needs: location that starts with the real join link as an http(s) URL (WEBINAR is joined online");
      expect(text).toContain("for a button that exists only in the mail, the Gmail thread URL");
      expect(await refusal({ startsAt: ten, ...FIXED, format: "AI_INTERVIEW", location: null })).toContain("location that starts with the real join link");
      expect((await add({ startsAt: ten, ...FIXED, format: "PHONE", location: "+30 210 000 0000" })).statusCode).toBe(201);
      const meet = await add({ startsAt: ten, ...FIXED, format: "LIVE_HUMAN_VIDEO", location: "https://meet.google.com/abc-defg-hij" });
      expect(meet.statusCode).toBe(201);
      const patch = (payload: Record<string, unknown>) => app.inject({ method: "PATCH", url: `/api/appointments/${encodeURIComponent(meet.json().id)}`, headers, payload });
      expect((await patch({ location: "Google Meet (link in the calendar invite)" })).statusCode).toBe(409);
      expect((await patch({ status: "DONE", location: "Google Meet" })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
