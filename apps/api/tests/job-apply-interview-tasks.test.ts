import { describe, expect, it } from "vitest";
import type { Appointment, JobApplyEventInput, NotificationRaiseInput, SpaceNotification } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import {
  closeInterviewTask, completeAppointment, interviewStage, readMailRequest, recordInterviewTask, remindInterviews, renderInterviewReminder, setInterviewDeadline, siblingDeadline, taskDeadline, taskThread, threadAppointments, type InterviewRequest, type PassMail
} from "../src/job-apply/interview-tasks.js";
import { flexibleSlot } from "../src/job-apply/interview-appointment.js";
import { classifyApplicationMail } from "../src/job-apply/mail-triage.js";
import type { TextClassify, TextRead } from "../src/text-classifier.js";

// Operator 2026-10-27 13:41 Jakarta: tests and interviews become reminder tasks with their deadline, reminded every day.
const owner = "user:operator";
const jakartaStore = () => {
  const store = new InMemorySpaceStore();
  store.updateUserSettings(owner, { dateTime: { timeZone: "Asia$1Jakarta" } });
  return store;
};
const hackerRank = "Hi Alex,\nYou have been invited to attend the challenge.\nStart Login Date/Time: 27 Oct 2026 09:31 AM IST (Asia - Kolkata)\nEnd Login Date/Time: 3 Nov 2026 09:31 AM IST (Asia - Kolkata)\nGood luck!";
const request = (overrides: Partial<InterviewRequest> = {}): InterviewRequest => ({
  account: "space_mailbox_1@gmail.com", threadId: "1a17b854ae8ffb10", subject: "[Due 7 days] Your HackerRank Almoriva's Technical Assessment (Back End) - Software Engineering Invitation",
  from: "HackerRank <support@hackerrankforwork.com>", text: hackerRank, sentAt: "2026-10-27T04:01:00.000Z", application: null, ...overrides
});

// Φ3 (17), plan 3.2: the model's typed reading of a mail (kind and the time it states); the fake answers as told, through the real schema, and records what it was asked.
type Reading = { kind: "TEST" | "INTERVIEW" | "NEITHER"; dueAt: string | null; confidence?: number };
const reads = (answer: (text: string) => Reading | null, asked: string[] = []): TextRead => (async ({ text, parse }) => {
  asked.push(text);
  const said = answer(text);
  const parsed = said ? parse.safeParse({ confidence: 0.95, ...said }) : null;
  return parsed?.success ? parsed.data : null;
}) as TextRead;
// What the model says of each operator mail below (by its body); any other mail is NEITHER.
const FIXTURE_READINGS: Record<string, Reading> = {
  [hackerRank]: { kind: "TEST", dueAt: "2026-11-03T09:31:00+05:30" }, "Reminder: you have been invited to attend the challenge.": { kind: "TEST", dueAt: null },
  "Please answer the screening questions below.": { kind: "TEST", dueAt: null }, "Ida Services has invited you to take the test.": { kind: "TEST", dueAt: null },
  "You have been invited to take the test. Interview Duration: 65 minutes": { kind: "TEST", dueAt: null },
  "Look for an email from HackerRank Chakra, please complete it within: 7 days": { kind: "TEST", dueAt: "2026-11-02T07:01:00Z" },
  "I've just resent the Hireflix video interview invitation to your email.": { kind: "INTERVIEW", dueAt: null },
  "The next step is a short video interview. Please note the link is valid for 48 hours.": { kind: "INTERVIEW", dueAt: "2026-11-07T13:42:00Z" }
};
const fixtureRead = reads((text) => FIXTURE_READINGS[text.split("\n\n").slice(1).join("\n\n")] ?? { kind: "NEITHER", dueAt: null });
// The model's answer where the case's expectation is the code's check of it: a date before the mail was sent is a quoted header.
const SAID: Record<string, string> = { "a date before the mail is a quoted header": "2026-10-20T09:00:00Z" };

describe("deadline parser", () => {
  it.each([
    ["HackerRank's End Login Date/Time in IST (Almoriva)", hackerRank, "2026-10-27T04:01:00.000Z", "2026-11-03T04:01:00.000Z"],
    ["start and end on one line", "Start Login Date/Time: 27 Oct 2026 09:31 AM IST End Login Date/Time: 3 Nov 2026 09:31 AM IST", "2026-10-27T04:01:00.000Z", "2026-11-03T04:01:00.000Z"],
    ["the recruiter's 'within: 7 days' (FELN via Ida, 2026-10-26)", "Look for an email from HackerRank Chakra, please complete it within: 7 days", "2026-10-26T07:01:00.000Z", "2026-11-02T07:01:00.000Z"],
    ["within the next 7 days", "Please take the test within the next 7 days.", "2026-10-26T07:01:00.000Z", "2026-11-02T07:01:00.000Z"],
    ["within 7 days of the mail (FELN via Ida)", "Please complete the HackerRank Chakra React test within 7 days.", "2026-10-26T07:01:00.000Z", "2026-11-02T07:01:00.000Z"],
    ["a subject's [Due 7 days]", "[Due 7 days] Your HackerRank Technical Assessment", "2026-10-26T07:01:00.000Z", "2026-11-02T07:01:00.000Z"],
    ["month name first with at and PDT (CodeSignal)", "Please complete it by October 20, 2026 at 11:59 PM PDT.", "2026-10-13T08:00:00.000Z", "2026-10-21T06:59:00.000Z"],
    ["an interview's time before its date", "Your interview is scheduled for 11:00 AM GMT+7 on Tuesday, November 3, 2026.", "2026-10-27T04:00:00.000Z", "2026-11-03T04:00:00.000Z"],
    ["a Calendly range with a long zone name", "Event: 30 Minute Interview\nDate & Time: 10:00am - 10:30am, Tuesday, November 3, 2026 (Indochina Time)", "2026-10-27T04:00:00.000Z", "2026-11-03T03:00:00.000Z"],
    ["an ISO time with its offset", "Deadline: 2026-11-03T09:31+05:30", "2026-10-27T04:00:00.000Z", "2026-11-03T04:01:00.000Z"],
    ["no deadline stated (Pivot Global)", "Please answer the written screening questions below and reply to this email.", "2026-10-20T04:00:00.000Z", null],
    ["a time without its zone is not a deadline", "Please complete it by 3 Nov 2026 09:31 AM.", "2026-10-27T04:00:00.000Z", null],
    ["the employer's promise is not a deadline", "We'll get back to you within 5 days.", "2026-10-27T04:00:00.000Z", null],
    ["a date before the mail is a quoted header", "On 20 Oct 2026 09:00 UTC, the deadline was set.", "2026-10-27T04:00:00.000Z", null],
    // 31/10 (Criteria's "complete within 48 hours" for Lendorra, mail 30/10 17:53 UTC): hours count from the mail.
    ["within 48 hours of the mail (Criteria)", "Please complete the assessment within 48 hours.", "2026-10-30T17:53:00.000Z", "2026-11-01T17:53:00.000Z"],
    ["48 hrs written short", "You have 48 hrs to complete the test.", "2026-10-30T17:53:00.000Z", "2026-11-01T17:53:00.000Z"],
    ["a 48-hour window", "You have a 48-hour window to complete it.", "2026-10-30T17:53:00.000Z", "2026-11-01T17:53:00.000Z"],
    ["business days are not counted", "Please complete the test within 5 business days.", "2026-10-27T04:00:00.000Z", null],
    // 5/11 (Flonixa's Hireflix video interview, sent 13:42 UTC): the link's validity counts from the mail.
    ["a link valid for 48 hours (Flonixa via Hireflix)", "The next step is a short video interview. Please note the link is valid for 48 hours.", "2026-11-05T13:42:00.000Z", "2026-11-07T13:42:00.000Z"],
    ["a link that expires after 2 days", "Your interview link expires after 2 days.", "2026-11-05T13:42:00.000Z", "2026-11-07T13:42:00.000Z"],
    ["48h to record", "You have 48h to record your answers.", "2026-11-05T13:42:00.000Z", "2026-11-07T13:42:00.000Z"],
    ["a recruiter's resend states no deadline (Flonixa)", "Thank you for letting me know, and no need to apologize. I've just resent the Hireflix video interview invitation to your email.", "2026-11-05T13:39:59.000Z", null]
  ] as const)("%s", async (name, text, sentAt, expected) => {
    const asked: string[] = [];
    const reading = await readMailRequest(reads(() => ({ kind: "TEST", dueAt: SAID[name] ?? expected }), asked), { subject: "Next step", text, sentAt });
    expect(reading).toEqual({ kind: "Test", dueAt: expected });
    expect(asked).toEqual([`Sent at: ${sentAt}\nSubject: Next step\n\n${text}`]);
  });

  it("does not count a relative deadline without the mail's time", async () => {
    const asked: string[] = [];
    expect(await readMailRequest(reads(() => ({ kind: "TEST", dueAt: null }), asked), { subject: "Test", text: "Please complete the test within 7 days.", sentAt: null })).toEqual({ kind: "Test", dueAt: null });
    expect(asked[0]).toMatch(/^Sent at: unknown\n/);
  });

  it("reads a test or interview mail's kind and time as the model's typed answer, never its words (Φ3 (17), plan 3.2)", async () => {
    const mail = { subject: "Your interview", text: "See you then.", sentAt: "2026-10-27T04:00:00.000Z" };
    expect(await readMailRequest(reads(() => ({ kind: "INTERVIEW", dueAt: "2026-11-03T11:00:00+07:00" })), mail)).toEqual({ kind: "Interview", dueAt: "2026-11-03T04:00:00.000Z" });
    // Unsure, neither, no answer, or a time without its zone (outside the schema): no kind and no time, nothing guessed.
    for (const reading of [{ kind: "INTERVIEW", dueAt: "2026-11-03T11:00:00+07:00", confidence: 0.6 }, { kind: "NEITHER", dueAt: null }, null, { kind: "TEST", dueAt: "2026-11-03T09:31:00" }] as const) {
      expect(await readMailRequest(reads(() => reading as Reading | null), mail)).toEqual({ kind: null, dueAt: null });
    }
    expect(await readMailRequest(undefined, mail)).toEqual({ kind: null, dueAt: null });
  });
});

describe("test and interview tasks", () => {
  it("keeps one task per Gmail thread with the deadline in the operator's zone, updated by a later mail", async () => {
    const store = jakartaStore();
    const first = await recordInterviewTask(store, owner, request(), { read: fixtureRead });
    expect(first).toMatchObject({ status: "OPEN", source: "AGENT", paneId: null });
    expect(first.title).toBe("Test: [Due 7 days] Your HackerRank Almoriva's Technical Assessment (Back End) - Software Engineering Invitation, due Tue 3 Nov 11:01 GMT+7");
    expect(taskDeadline(first)).toBe("2026-11-03T04:01:00.000Z");
    expect(taskThread(first)).toEqual({ threadId: expect.stringMatching(/^\S+$/), account: expect.stringContaining("@") });
    expect([taskThread({ objective: "Mail\nGmail thread: t1" }), taskThread({ objective: "No thread" })]).toEqual([{ threadId: "t1", account: null }, null]);
    expect(first.objective).toContain("Gmail thread: 1a17b854ae8ffb10 (space_mailbox_1@gmail.com)");
    // A second mail of the thread with no deadline keeps the one already known; another thread is another task.
    const second = await recordInterviewTask(store, owner, request({ text: "Reminder: you have been invited to attend the challenge." }), { read: fixtureRead });
    expect(second.id).toBe(first.id);
    expect(taskDeadline(second)).toBe("2026-11-03T04:01:00.000Z");
    const tracked = await recordInterviewTask(store, owner, request({ threadId: "1a15e9a301e6df08", subject: "Next step", text: "Please answer the screening questions below.",
      application: { id: "jobapp:axis", company: "Pivot Global", role: "Software Engineer" } }), { read: fixtureRead });
    expect(tracked.title).toBe("Test: Pivot Global: Next step, deadline not stated");
    expect(taskDeadline(tracked)).toBeNull();
    expect(tracked.objective).toContain("space_job_mail_deadline");
    expect((await store.listTaskItems(owner, { page: 1, pageSize: 25 })).items).toHaveLength(2);

    // The copilot records the deadline it read; a rejection or a "completed" mail closes the task, and a new ask reopens it.
    const recorded = await setInterviewDeadline(store, owner, "1a15e9a301e6df08", "2026-11-05T17:00:00+07:00");
    expect(recorded?.title).toBe("Test: Pivot Global: Next step, due Thu 5 Nov 17:00 GMT+7");
    expect(taskDeadline(recorded!)).toBe("2026-11-05T10:00:00.000Z");
    expect(await setInterviewDeadline(store, owner, "unknown-thread", "2026-11-05T17:00:00+07:00")).toBeNull();
    expect((await closeInterviewTask(store, owner, "1a17b854ae8ffb10"))?.status).toBe("DONE");
    expect((await recordInterviewTask(store, owner, request(), { read: fixtureRead }))).toMatchObject({ id: first.id, status: "OPEN" });
  });

  // Seen on stable 2026-10-27: "Test: almoriva Title not recorded" (an imported tracker row) and FELN's React test named after its DevOps application.
  it("names the task after the mail's subject, not a tracked application's role", async () => {
    const store = jakartaStore();
    const almoriva = await recordInterviewTask(store, owner, request({ application: { id: "jobapp:P3b2mYUiLAOp", company: "almoriva", role: "Title not recorded" } }), { read: fixtureRead });
    expect(almoriva.title).toBe("Test: [Due 7 days] Your HackerRank Almoriva's Technical Assessment (Back End) - Software Engineering Invitation, due Tue 3 Nov 11:01 GMT+7");
    const finn = await recordInterviewTask(store, owner, request({ threadId: "1a17703e474931dc", subject: "FELN Frontend Engineer - React Assessment - Remote at Ida Services",
      text: "Ida Services has invited you to take the test.", application: { id: "jobapp:jp1oD_ojikBF", company: "FELN", role: "Senior Platform Engineer (DevOps)" } }), { read: fixtureRead });
    expect(finn.title).toBe("Test: FELN Frontend Engineer - React Assessment - Remote at Ida Services, deadline not stated");
    expect(`${almoriva.objective}\n${finn.objective}`).not.toMatch(/Title not recorded|DevOps|Application:/);
  });

  // FELN 2026-10-26: HackerRank's invite states no deadline; the recruiter's mail of the same minute says "within: 7 days".
  it("takes the deadline from the same company's other mail of the pass when the invitation states none", async () => {
    const store = jakartaStore();
    const finn = { id: "jobapp:finn", company: "FELN", role: "Lead Frontend Engineer" };
    const invite = request({ threadId: "1a17703e474931dc", subject: "FELN Frontend Engineer - React Assessment - Remote at Ida Services", from: "Ida Services Hiring Team <support@hackerrankforwork.com>",
      text: "You have been invited to take the test. Interview Duration: 65 minutes", sentAt: "2026-10-26T07:01:10.000Z", application: finn });
    const recruiter: PassMail = { threadId: "1a177036652c1ee9", company: "FELN", sentAt: "2026-10-26T07:01:00.000Z", from: "recruiter@ida-services.example",
      subject: "Your FELN interview journey starts here, 15", text: "Look for an email from HackerRank Chakra, please complete it within: 7 days" };
    const sibling = await siblingDeadline(invite, [recruiter], fixtureRead);
    expect(sibling).toEqual({ dueAt: "2026-11-02T07:01:00.000Z", from: "recruiter@ida-services.example", threadId: "1a177036652c1ee9" });
    // Another company, another hour, or the invite's own thread do not count.
    expect(await siblingDeadline(invite, [{ ...recruiter, company: "Almoriva" }], fixtureRead)).toBeNull();
    expect(await siblingDeadline(invite, [{ ...recruiter, sentAt: "2026-10-26T09:30:00.000Z" }], fixtureRead)).toBeNull();
    expect(await siblingDeadline(invite, [{ ...recruiter, threadId: invite.threadId }], fixtureRead)).toBeNull();
    const task = await recordInterviewTask(store, owner, invite, { read: fixtureRead, passMails: [recruiter] });
    expect(task.title).toBe("Test: FELN Frontend Engineer - React Assessment - Remote at Ida Services, due Mon 2 Nov 14:01 GMT+7");
    expect(task.objective).toContain(", stated in recruiter@ida-services.example (thread 1a177036652c1ee9); this mail states none");
    // The deadline belongs to the invite's thread only: the recruiter's thread has no task of its own.
    expect((await store.listTaskItems(owner, { q: "1a177036652c1ee9 (", page: 1, pageSize: 5 })).items).toHaveLength(0);
    const corrected = await setInterviewDeadline(store, owner, invite.threadId, "2026-11-02T18:00:00+07:00");
    expect(corrected?.objective).not.toContain("stated in");
  });

  it("takes Flonixa's deadline from the Hireflix invite of the pass, in the operator's zone", async () => {
    const store = jakartaStore();
    const flonixa = { id: "jobapp:flonixa", company: "Flonixa", role: "Senior Node.js Developer" };
    const resend = request({ threadId: "1a19f9ebbd072df4", subject: "Re: Senior Node.js Developer (Romania) - Flonixa", from: "Pat Recruiter <pat@flonixa.example>",
      text: "I've just resent the Hireflix video interview invitation to your email.", sentAt: "2026-11-05T13:39:59.000Z", application: flonixa });
    const hireflix: PassMail = { threadId: "1a1abf22d07df18f", company: "Flonixa", sentAt: "2026-11-05T13:42:00.000Z", from: "Flonixa via Hireflix <users@hireflix.com>",
      subject: "Alex, great news! You're moving forward to the next step", text: "The next step is a short video interview. Please note the link is valid for 48 hours." };
    const task = await recordInterviewTask(store, owner, resend, { read: fixtureRead, passMails: [hireflix] });
    expect(taskDeadline(task)).toBe("2026-11-07T13:42:00.000Z");
    expect(task.title).toBe("Interview: Re: Senior Node.js Developer (Romania) - Flonixa, Sat 7 Nov 20:42 GMT+7");
  });

  it("files a 'completed' receipt as a confirmation, never an invitation that mentions completing", async () => {
    const now = Date.parse("2026-10-27T05:00:00.000Z");
    // Φ3 (14), plan 3.2: the classifier's typed kind decides; an assessment service's mail is a request unless it is a receipt.
    const mail = (text: string, kind: "TEST_DONE" | "ACTION_NEEDED") => classifyApplicationMail({ from: "HackerRank <support@hackerrankforwork.com>", subject: "HackerRank", text, receivedAt: "2026-10-27T04:00:00.000Z" }, now,
      (async () => ({ kind, confidence: 0.95 })) as TextClassify);
    expect(await mail("Thank you for completing the Almoriva Back End assessment. The hiring team will review it.", "TEST_DONE")).toBe("CONFIRMATION");
    expect(await mail("You have been invited to attend the challenge. Once you have completed the test, your results go to Almoriva.", "ACTION_NEEDED")).toBe("ACTION_NEEDED");
  });
});

describe("daily test and interview reminder", () => {
  const nowMs = Date.parse("2026-10-27T03:05:00.000Z"); // 10:05 in Jakarta
  const task = (id: string, title: string, deadline: string, status: "OPEN" | "DONE" = "OPEN") => ({
    id, title, status, source: "AGENT" as const, roomId: null, paneId: null, paneTitle: null, occurrenceCount: 1, characterCount: 10, createdAt: "2026-10-26T00:00:00.000Z",
    lastUsedAt: "2026-10-26T00:00:00.000Z", schedule: null, objective: `${title}\nDeadline: ${deadline}\nTodo\nGmail thread: ${id} (me@gmail.com)`
  });

  it("puts requests with no date for 2+ days first, then open ones soonest first, keeps passed deadlines every day and leaves done tasks out", () => {
    const hours = (count: number) => new Date(nowMs + count * 3_600_000).toISOString();
    const reminder = renderInterviewReminder([
      task("a", "Test: A", hours(30)), task("b", "Interview: B", hours(5)), task("c", "Test: C", "not stated"), task("d", "Test: D", hours(2), "DONE"),
      task("e", "Test: E", hours(-2)), task("f", "Test: F", hours(-72)), { ...task("g", "Someone else's task", hours(1)), objective: "No thread here" },
      { ...task("h", "Interview: H", "not stated"), createdAt: "2026-10-16T00:00:00.000Z" }
    ], nowMs);
    expect(reminder).toEqual({ title: "Tests and interviews: 4 open, 1 with no date for 2+ days", taskIds: ["h", "b", "a", "c", "e", "f"],
      body: "- Interview: H (NO DATE FOR 11 DAYS: reply, book or record the date)\n- Interview: B (due in <24 h)\n- Test: A\n- Test: C\n"
        + "- Test: E (deadline passed: close the task or get a new date)\n- Test: F (deadline passed: close the task or get a new date)" });
    expect(renderInterviewReminder([task("d", "Test: D", hours(2), "DONE")], nowMs)).toBeNull();
  });

  it("raises one ATTENTION reminder a day at 10:00 in the operator's zone, also across a restart", async () => {
    const store = jakartaStore();
    await recordInterviewTask(store, owner, request(), { read: fixtureRead });
    const raised: NotificationRaiseInput[] = [];
    const notifications = {
      async raise(input: NotificationRaiseInput) { raised.push(input); },
      async list() { return raised.map((input) => ({ ...input, id: "n" }) as unknown as SpaceNotification); }
    };
    const at = (iso: string) => new Date(iso);
    const sent = new Set<string>();
    expect(await remindInterviews({ store, notifications, sent }, owner, at("2026-10-27T02:59:00.000Z"))).toBe(false); // 09:59 Jakarta
    expect(await remindInterviews({ store, notifications, sent }, owner, at("2026-10-27T03:05:00.000Z"))).toBe(true);
    expect(await remindInterviews({ store, notifications, sent }, owner, at("2026-10-27T03:20:00.000Z"))).toBe(false);
    expect(await remindInterviews({ store, notifications, sent: new Set() }, owner, at("2026-10-27T09:00:00.000Z"))).toBe(false);
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ source: "JOB_COPILOT", kind: "INTERVIEW_REMINDER", severity: "ATTENTION", dedupeKey: "job-apply:interviews:2026-10-27",
      title: "Tests and interviews: 1 open", roomId: null, paneId: null });
    expect(raised[0]!.body).toContain("due Tue 3 Nov 11:01 GMT+7");
    expect(await remindInterviews({ store, notifications, sent }, owner, at("2026-10-28T03:01:00.000Z"))).toBe(true);
    expect(raised.at(-1)!.dedupeKey).toBe("job-apply:interviews:2026-10-28");
  });
});

describe("an appointment marked completed", () => {
  // Operator 4/11 (nous_msg:dc24e81ea2c9, after the Pivot Global interview): Completed updates the systems the appointment came from.
  it("closes its interview task and the cards about it, refreshes today's list and writes the step on the thread's application", async () => {
    const store = jakartaStore();
    const axis = await recordInterviewTask(store, owner, request({ subject: "Pivot Global interview", text: "Your interview is scheduled for 3:00 PM GMT+7 on Wednesday, November 4, 2026.",
      sentAt: "2026-11-02T03:00:00.000Z" }));
    const other = await recordInterviewTask(store, owner, request({ threadId: "19other", subject: "Other assessment", text: "Please complete the assessment by 10 November 2026 11:59 PM GMT+7." }));
    const plain = await store.upsertTaskItem({ ownerUserId: owner, title: "Call the bank", objective: "Call the bank", status: "OPEN", source: "AGENT" });
    const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(() => "2026-11-04T05:00:00.000Z"), eventBus: new SpaceEventBus(),
      now: () => "2026-11-04T05:00:00.000Z", userSettings: async () => ({ dateTime: { timeZone: "UTC" }, notifications: { quietHours: { enabled: false, start: "23:00", end: "09:00" } } }) as never,
      recordRoomEvent: async () => { throw new Error("roomless"); } });
    const card = (source: SpaceNotification["source"], kind: string, dedupeKey: string, extra: Partial<NotificationRaiseInput> = {}) => notifications.raise({ ownerUserId: owner, roomId: null,
      paneId: null, source, kind, severity: "ATTENTION", title: kind, body: "", link: {}, dedupeKey, payload: {}, telegram: null, ...extra });
    await card("JOB_COPILOT", "INTERVIEW_REMINDER", "job-apply:interviews:2026-11-04", { title: "Tests and interviews: 2 open", payload: { taskIds: [axis.id, other.id] } });
    await card("NOUS", "APPOINTMENT_REMINDER", "appointment:axis:1", { payload: { appointmentId: "appointment:axis" } });
    await card("MAIL_COPILOT", "NEEDS_YOU", "mail:thread", { link: { target: `thread:space_mailbox_1@gmail.com:${request().threadId}` } });
    await card("NOUS", "APPOINTMENT_REMINDER", "appointment:other:1", { payload: { appointmentId: "appointment:other" } });
    const logged: JobApplyEventInput[] = [];
    const deps = { store, notifications, now: () => new Date("2026-11-04T05:00:00.000Z"), jobApply: {
      listEvents: async () => [{ applicationId: "jobapp:otherApp01", payload: { threadId: "19other" } }, { applicationId: "jobapp:wI9JU9mjj2V-", payload: { category: "ACTION_NEEDED", threadId: request().threadId } }],
      logEvent: async (_owner: string, input: JobApplyEventInput) => { logged.push(input); } } };
    const appointment = (id: string, sourceRef: string): Appointment => ({ id, ownerUserId: owner, title: "Interview: Pivot Global interview", startsAt: "2026-11-04T08:00:00.000Z", endsAt: null,
      timeZone: "Asia$1Jakarta", kind: "INTERVIEW", location: null, notes: null, sourceRef, status: "DONE", format: null, timing: null, deadlineAt: null, remindersSent: [1440], createdAt: "", updatedAt: "" });

    expect(await completeAppointment(deps, owner, appointment("appointment:axis", axis.id))).toEqual({ taskId: axis.id, applicationId: "jobapp:wI9JU9mjj2V-", closed: 2 });
    expect((await store.getTaskItem(owner, axis.id))!.status).toBe("DONE");
    expect((await store.getTaskItem(owner, other.id))!.status).toBe("OPEN");
    expect(logged).toEqual([expect.objectContaining({ applicationId: "jobapp:wI9JU9mjj2V-", type: "NOTE", message: "Completed: Interview: Pivot Global interview",
      payload: expect.objectContaining({ category: "APPOINTMENT_DONE", appointmentId: "appointment:axis", threadId: request().threadId, taskId: axis.id }) })]);
    const waiting = await notifications.waiting(owner);
    expect(waiting.map((item) => item.dedupeKey).sort()).toEqual(["appointment:other:1", "job-apply:interviews:2026-11-04"]);
    expect(waiting.find((item) => item.kind === "INTERVIEW_REMINDER")).toMatchObject({ title: "Tests and interviews: 1 open", payload: { taskIds: [other.id] } });

    // A plain task's appointment changes no task and names no application.
    expect(await completeAppointment(deps, owner, appointment("appointment:plain", plain.id))).toEqual({ taskId: null, applicationId: null, closed: 0 });
    expect((await store.getTaskItem(owner, plain.id))!.status).toBe("OPEN");
  });
});

describe("booking a test or interview (operator 23/12)", () => {
  const hours = { start: "09:00", end: "22:00", timeZone: "Asia$1Jakarta" };
  const nowMs = Date.parse("2026-12-23T14:10:00.000Z"); // 21:10 Jakarta
  it("picks the first free half hour within the hours, a taken one when all are, none past the deadline", () => {
    const pick = (deadline: string, taken: Array<{ startsAt: string; endsAt: string | null }> = []) => flexibleSlot({ deadline: Date.parse(deadline), minutes: 30, nowMs, hours, taken })?.startsAt ?? null;
    expect(pick("2026-12-25T05:00:00Z")).toBe("2026-12-24T02:00:00.000Z");
    expect(pick("2026-12-25T05:00:00Z", [{ startsAt: "2026-12-24T02:00:00.000Z", endsAt: null }, { startsAt: "2026-12-24T02:30:00.000Z", endsAt: "2026-12-24T03:15:00.000Z" }])).toBe("2026-12-24T03:30:00.000Z");
    expect(pick("2026-12-24T02:30:00Z", [{ startsAt: "2026-12-24T01:00:00.000Z", endsAt: "2026-12-24T04:00:00.000Z" }])).toBe("2026-12-24T02:00:00.000Z");
    expect(pick("2026-12-24T02:00:00Z")).toBeNull();
  });
});

describe("interview stage of an Action-needed thread (operator 27/11)", () => {
  const nowMs = Date.parse("2026-11-27T05:00:00.000Z");
  const day = 86_400_000;
  const task = (status: "OPEN" | "DONE" | "ARCHIVED") => ({ id: "task:t1", title: "Interview: X", status, source: "AGENT" as const, roomId: null, paneId: null, paneTitle: null,
    occurrenceCount: 1, characterCount: 10, createdAt: "2026-11-20T00:00:00.000Z", lastUsedAt: "2026-11-20T00:00:00.000Z", schedule: null,
    objective: "Interview: X\nDeadline: not stated\nGmail thread: th1 (me@gmail.com)" });
  const appt = (sourceRef: string, startsAt: number, status: Appointment["status"] = "UPCOMING", kind: Appointment["kind"] = "INTERVIEW"): Appointment => ({
    id: `appointment:${sourceRef}:${startsAt}`, ownerUserId: owner, title: "Interview", startsAt: new Date(startsAt).toISOString(), endsAt: null, timeZone: "Asia$1Jakarta", kind,
    location: null, notes: null, sourceRef, status, format: null, timing: null, deadlineAt: null, remindersSent: [], createdAt: "", updatedAt: "" });

  it("finds a thread's appointments by its Gmail ref or its task, also the old doubled task ref", () => {
    const list = [appt("gmail:me@gmail.com:th1", nowMs), appt("task:t1", nowMs), appt("task:task:t1", nowMs), appt("gmail:me@gmail.com:th2", nowMs), appt("gmail:other@gmail.com:th1", nowMs)];
    expect(threadAppointments(list, "me@gmail.com", "th1", task("OPEN")).map((item) => item.sourceRef)).toEqual(["gmail:me@gmail.com:th1", "task:t1", "task:task:t1"]);
    expect(threadAppointments(list, "me@gmail.com", "th1", null)).toHaveLength(1);
  });

  it("keeps a step we owe in Action needed, files a booked one under Interview and a finished one under Old Interview", () => {
    const stage = (input: Partial<Parameters<typeof interviewStage>[0]>) => interviewStage({ task: null, appointments: [], newestAt: nowMs, nowMs, ...input });
    expect(stage({ task: task("OPEN") })).toBe("ACTION_NEEDED");
    expect(stage({ task: task("OPEN"), appointments: [appt("task:t1", nowMs + day)] })).toBe("INTERVIEW");
    expect(stage({ task: task("DONE"), appointments: [appt("task:t1", nowMs + day)] })).toBe("INTERVIEW");
    expect(stage({ task: task("OPEN"), appointments: [appt("task:t1", nowMs + day, "UPCOMING", "DEADLINE")] })).toBe("ACTION_NEEDED");
    // A new round asked after an old interview stays ours to answer.
    expect(stage({ task: task("OPEN"), appointments: [appt("task:t1", nowMs - day, "DONE")] })).toBe("ACTION_NEEDED");
    expect(stage({ task: task("DONE") })).toBe("OLD_INTERVIEW");
    expect(stage({ task: task("ARCHIVED") })).toBe("OLD_INTERVIEW");
    expect(stage({ appointments: [appt("gmail:me@gmail.com:th1", nowMs - day, "DONE")] })).toBe("OLD_INTERVIEW");
    expect(stage({ appointments: [appt("gmail:me@gmail.com:th1", nowMs + day, "CANCELLED")] })).toBe("ACTION_NEEDED");
    expect(stage({ newestAt: nowMs - 15 * day })).toBe("OLD_INTERVIEW");
    expect(stage({ newestAt: nowMs - 3 * day })).toBe("ACTION_NEEDED");
    expect(stage({ newestAt: null })).toBe("ACTION_NEEDED");
    // Under Interview: over once its time passed (also with the task left open), kept while nothing says so.
    expect(stage({ filed: "INTERVIEW", task: task("OPEN"), appointments: [appt("task:t1", nowMs - day)] })).toBe("OLD_INTERVIEW");
    expect(stage({ filed: "INTERVIEW", task: task("OPEN"), appointments: [appt("task:t1", nowMs + day)] })).toBe("INTERVIEW");
    // An AI interview whose chosen slot passed can still be taken until its deadline (23/12).
    expect(stage({ filed: "INTERVIEW", task: task("OPEN"), appointments: [{ ...appt("task:t1", nowMs - day), timing: "FLEXIBLE", deadlineAt: new Date(nowMs + day).toISOString() }] })).toBe("INTERVIEW");
    expect(stage({ filed: "INTERVIEW", task: task("OPEN") })).toBe("INTERVIEW");
    expect(stage({ filed: "INTERVIEW", task: task("DONE") })).toBe("OLD_INTERVIEW");
  });
});
