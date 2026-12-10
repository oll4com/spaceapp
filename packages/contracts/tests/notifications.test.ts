import { describe, expect, it } from "vitest";
import {
  mailFlagAsksYesNo, needsYouLinkedPane, needsYouHasPlace,
  NEEDS_YOU_KINDS, NOTIFICATION_BODY_MORE, PANE_STATE_NOTICE_KINDS, waitsOnOperator,
  defaultNotificationSettings, needsOperatorHands, needsYou, needsYouAsk, needsYouMail, needsYouAskRisk, needsYouAskSchema, needsYouFieldsAnswer, planWaitAskSchema, notificationAnswerInputSchema, notificationChannelEnabled, notificationRaiseInputSchema, notificationSettingsSchema, notificationStreamPayloadSchema,
  resolveNotificationSettings, spaceNotificationSchema, updateUserSettingsInputSchema, userSettingsSchema, type NotificationSource
} from "../src/index.js";

describe("Space notifications contracts", () => {
  it("operator 7/12 (needs-you audit): a dismissal is never recommended, and Do it yourself goes where only the operator can act", () => {
    const card = (options: string[], recommended: string, body = "") => needsYouAsk({ title: "t", body, payload: { ask: { question: "What now?", options, recommended, answer: { kind: "NOUS" } } } });
    expect(card(["I handled it", "Ignore it"], "Ignore it")).toMatchObject({ options: ["I handled it", "Ignore it"] });
    expect(card(["I handled it", "Ignore it"], "Ignore it").recommended).toBeUndefined();
    expect(card(["Approve", "Decline", "Do it yourself"], "Approve").options).toEqual(["Approve", "Decline"]);
    expect(card(["Done", "Do it yourself"], "Done", "Operator records Greek voice (30+ min)").options).toEqual(["Done"]);
    expect(card(["Done", "Do it yourself"], "Do it yourself", "Two identity checks (KYC)")).toMatchObject({ options: ["Done"] });
    expect(card(["Done", "Do it yourself"], "Do it yourself", "Rename the files")).toMatchObject({ options: ["Done", "Do it yourself"], recommended: "Do it yourself" });
  });
  it("8/12 needs-you audit: a Mail flag answers Yes / No only when it asks yes or no", () => {
    for (const yes of ["Να στείλετε την πληρωμένη παραγγελία του Γ. Πετράκη (example.invalid) τώρα που την επιβεβαίωσε;", "Να πληρωθεί ο λογαριασμός Vodafone 77,84 € έως 28/12;", "Αναγνωρίζεις τη σύνδεση στο lab@example.invalid από την IP 150.228.1.2;", "Ship it now?"]) expect(mailFlagAsksYesNo(yes)).toBe(true);
    for (const open of ["Ποια ήταν η (περίπου) ημερομηνία υποβολής της φόρμας;", "Τι απαντάμε στη Χρυσή Ευαγγέλου (παραγγελία #160341);", "Θέλετε να απορρίψω ευγενικά τη χορηγία ή να ζητήσω δωρεάν;",
      "\"Payment declined\" is a billing failure. Will you handle it, or tell the copilot what to do?", "What date was it sent?", "Ενημέρωσε την κάρτα πληρωμής."]) expect(mailFlagAsksYesNo(open)).toBe(false);
  });

  it("operator 30/11 (nous_msg:81dbd065): fields are boxes of a typed ask only, answered as {label: value}", () => {
    const fields = [{ label: "Weight", type: "number" as const }, { label: "Age", type: "number" as const }];
    expect(needsYouAskSchema.safeParse({ question: "Weight, age", answerKind: "text", fields, answer: { kind: "NOUS" } }).success).toBe(true);
    expect(needsYouAskSchema.safeParse({ question: "Weight, age", fields, answer: { kind: "NOUS" } }).success).toBe(false);
    expect(planWaitAskSchema.safeParse({ question: "Weight, age", answer: "TEXT", fields }).success).toBe(true);
    expect(planWaitAskSchema.safeParse({ question: "Weight, age", answer: "APPROVE", fields }).success).toBe(false);
    expect(needsYouFieldsAnswer(fields, [" 92 ", ""])).toBe('{"Weight":"92"}');
  });

  it("keeps a long card body's start and says the rest is in its source, instead of a silent cut (1/11, plan xCBrZwhCTzmC step 4)", () => {
    const raise = (body?: string) => notificationRaiseInputSchema.parse({ ownerUserId: "user:a", source: "MAIL_COPILOT", kind: "NEEDS_USER", title: "t", ...(body === undefined ? {} : { body }) });
    const long = raise("y".repeat(3000)).body;
    expect(long).toHaveLength(2000);
    expect(long.endsWith(NOTIFICATION_BODY_MORE)).toBe(true);
    expect(raise("short").body).toBe("short");
    expect(raise().body).toBe("");
    const title = notificationRaiseInputSchema.parse({ ownerUserId: "user:a", source: "NOUS", kind: "MORNING_BATCH", title: "x".repeat(250) }).title;
    expect(title).toHaveLength(200);
    expect(title.endsWith("…")).toBe(true);
  });
  // Needs you (operator request 2026-10-24): the one classifier of what brings the operator to a pane.
  it("names the notifications that need the operator at their pane: hands, questions, reviews and waiting CLI prompts, never INFO or without a pane", () => {
    const at = (source: NotificationSource, kind: string, severity: "INFO" | "ATTENTION" | "URGENT" = "ATTENTION", pane: string | null = "pane:1") =>
      needsYou({ source, kind, severity, paneId: pane, roomId: pane ? "room:1" : null });
    const yes: Array<[NotificationSource, string]> = [["AGENT", "NEEDS_YOU"], ["NOUS", "NEEDS_HANDS"], ["BROWSER_HANDOFF", "BROWSER_HANDOFF_REQUESTED"], ["JOB_COPILOT", "HANDOFF_REQUESTED"],
      ["JOB_COPILOT", "QUESTION"], ["JOB_COPILOT", "REVIEW_REQUESTED"], ["MAIL_COPILOT", "NEEDS_USER"], ["MARKETING_COPILOT", "RULE_PROPOSED"], ["MARKETING_COPILOT", "CAMPAIGN_PROPOSED"],
      ["FREELANCE_COPILOT", "CLIENT_READY"], ["MAIL_COPILOT", "CAMPAIGN_REVIEW"], ["ROOM_AGENT", "QUESTION"], ["ROOM_AGENT", "SIGN_IN"],
      ["DESIGN", "DESIGN_APPROVAL"], ["VIDEO", "VIDEO_QUESTION"], ["APP_STUDIO", "APP_STUDIO_QUESTION"], ["SECURITY_COPILOT", "SECURITY_REVIEW"],
      ["MONITORING_COPILOT", "MONITORING_QUESTION"], ["MONITORING_COPILOT", "MONITORING_REVIEW"]];
    for (const [source, kind] of yes) expect(at(source, kind), `${source} ${kind}`).toBe(true);
    const no: Array<[NotificationSource, string]> = [["MARKETING_COPILOT", "PUBLISH_FAILED"], ["MARKETING_COPILOT", "POSTS_DUE"], ["FREELANCE_COPILOT", "WORK_WAITING"], ["DESIGN", "DESIGN_READY"],
      ["DESIGN", "DESIGN_FAILED"], ["VIDEO", "VIDEO_DOWNLOADED"], ["MAIL_COPILOT", "MAIL_RECEIVED"], ["NOUS", "DECISION_OPEN"], ["ROOM_AGENT", "FINISHED"], ["SECURITY_COPILOT", "SECURITY_FINDING"],
      ["MONITORING_COPILOT", "MONITORING_ALERT"], ["MONITORING_COPILOT", "MONITORING_GUARDIAN"], ["MONITORING_COPILOT", "COLLECTOR_UNREACHABLE"],
      // Operator 3/12 (nous_msg:9fd4c3ed): the Room Agent's pane states (needs input, stuck, overlap) are toasts; its screen question stays a card.
      ["ROOM_AGENT", "WAITING"], ["ROOM_AGENT", "STUCK"], ["ROOM_AGENT", "OVERLAP"], ["AGENT", "REPORT"]];
    for (const [source, kind] of no) expect(at(source, kind), `${source} ${kind}`).toBe(false);
    expect(at("JOB_COPILOT", "QUESTION", "INFO")).toBe(false);
    expect(at("JOB_COPILOT", "QUESTION", "ATTENTION", null)).toBe(false);
    expect(at("SECURITY_COPILOT", "SECURITY_REVIEW", "URGENT")).toBe(true);
    // A CLI's explicit needs-you is a hand request: at once in the app, held only for the operator's night.
    expect(needsOperatorHands("AGENT", "NEEDS_YOU")).toBe(true);
  });

  it("operator 3/12 (nous_msg:9fd4c3ed): a pane's usage limit, quota or rate-limit wait is a toast, never a Needs you card; hands items stay", () => {
    const card = (source: NotificationSource, kind: string, severity: "INFO" | "ATTENTION" | "URGENT" = "ATTENTION") =>
      ({ source, kind, severity, paneId: "pane:1", roomId: "room:1", status: "OPEN" });
    for (const kind of ["USAGE_LIMIT", "QUOTA_WAIT", "WAITING_QUOTA", "RATE_LIMIT"]) {
      expect(PANE_STATE_NOTICE_KINDS.test(kind), kind).toBe(true);
      expect(NEEDS_YOU_KINDS.test(kind), kind).toBe(false);
      for (const severity of ["ATTENTION", "URGENT"] as const) expect(needsYou(card("ROOM_AGENT", kind, severity)), `${kind} ${severity}`).toBe(false);
      // Unread it still waits in the bell and Updates (the toast's record), but read it waits on no one: nothing to close one by one.
      expect(waitsOnOperator({ ...card("ROOM_AGENT", kind), status: "READ" })).toBe(false);
    }
    for (const [source, kind] of [["ROOM_AGENT", "SIGN_IN"], ["ROOM_AGENT", "QUESTION"], ["AGENT", "NEEDS_YOU"], ["NOUS", "NEEDS_HANDS"], ["BROWSER_HANDOFF", "BROWSER_HANDOFF_REQUESTED"],
      ["MAIL_COPILOT", "CAMPAIGN_REVIEW"]] as Array<[NotificationSource, string]>) {
      expect(PANE_STATE_NOTICE_KINDS.test(kind), kind).toBe(false);
      expect(needsYou(card(source, kind)), `${source} ${kind}`).toBe(true);
    }
  });

  it("parses a notification record, a raise input with defaults, and the ids-only stream payload", () => {
    const record = spaceNotificationSchema.parse({ id: "notification:abc123def456", ownerUserId: "user:1", roomId: "room:1", paneId: null, source: "MAIL_COPILOT", kind: "MAIL_RECEIVED",
      severity: "INFO", title: "Anna", body: "Invoice", link: { roomId: "room:1", target: "thread:me@gmail.com:t1" }, dedupeKey: "mail:me@gmail.com:m1", status: "OPEN", payload: {},
      createdAt: "2026-10-13T10:00:00.000Z", updatedAt: "2026-10-13T10:00:00.000Z", readAt: null, ackedAt: null, resolvedAt: null });
    expect(record.link.target).toBe("thread:me@gmail.com:t1");
    expect(notificationRaiseInputSchema.parse({ ownerUserId: "user:1", source: "SYSTEM", kind: "TEST", title: "  Hello " })).toEqual({
      ownerUserId: "user:1", roomId: null, paneId: null, source: "SYSTEM", kind: "TEST", severity: "INFO", title: "Hello", body: "", link: {}, dedupeKey: null, payload: {}, telegram: null
    });
    expect(notificationStreamPayloadSchema.safeParse({ notificationId: record.id, ownerUserId: "user:1", source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "INFO", status: "OPEN", roomId: "room:1", paneId: null, title: "leak" }).success).toBe(false);
    expect(spaceNotificationSchema.safeParse({ ...record, source: "SLACK" }).success).toBe(false);
  });

  it("defaults every channel on, lets a source turn its own down, and lives in the user settings", () => {
    expect(defaultNotificationSettings.channels).toEqual({ inApp: true, toast: true, sound: true, desktop: true, telegram: true, push: true });
    const settings = notificationSettingsSchema.parse({ channels: { desktop: false }, perSource: { MAIL_COPILOT: { telegram: false }, SYSTEM: { desktop: true } } });
    expect(notificationChannelEnabled(settings, "MAIL_COPILOT", "telegram")).toBe(false);
    expect(notificationChannelEnabled(settings, "JOB_COPILOT", "telegram")).toBe(true);
    expect(notificationChannelEnabled(settings, "JOB_COPILOT", "desktop")).toBe(false);
    expect(notificationChannelEnabled(settings, "SYSTEM", "desktop")).toBe(true);
    expect(resolveNotificationSettings(null)).toEqual(defaultNotificationSettings);
    expect(userSettingsSchema.parse({ notifications: { channels: { sound: false } } }).notifications?.channels.sound).toBe(false);
    expect(updateUserSettingsInputSchema.parse({ notifications: null }).notifications).toBeNull();
  });

  // Needs you as questions (plan clipboard:5AQvaoSR-IZa): one question, its options with the recommended one, and where the answer goes.
  it("reads a needs-you record's question, options and answer route, and falls back to the body's first line through Nous", () => {
    const ask = { question: "Which account?", options: ["Main", "Work"], recommended: "Work", answer: { kind: "PANE" as const } };
    expect(needsYouAskSchema.parse(ask)).toEqual(ask);
    expect(needsYouAskSchema.safeParse({ ...ask, recommended: "Other" }).success).toBe(false);
    expect(needsYouAskSchema.safeParse({ ...ask, options: ["1", "2", "3", "4", "5", "6", "7"] }).success).toBe(false);
    expect(needsYouAskSchema.safeParse({ question: "x".repeat(301), answer: { kind: "ACK" } }).success).toBe(false);
    expect(needsYouAsk({ title: "Andy needs you", body: "Pick one", payload: { ask } })).toEqual(ask);
    expect(needsYouAsk({ title: "Andy needs you", body: "\nSign in to GitHub\nNeeds: a code", payload: { ask: { question: "" } } }))
      .toEqual({ question: "Sign in to GitHub", answer: { kind: "NOUS" } });
    expect(needsYouAsk({ title: "Andy needs you", body: "", payload: {} }).question).toBe("Andy needs you");
    expect(notificationAnswerInputSchema.safeParse({}).success).toBe(false);
    expect(notificationAnswerInputSchema.parse({ option: "Work" })).toEqual({ option: "Work" });
  });
});

describe("needsYouAskRisk (Nous Pro security review P1-2)", () => {
  const record = (source: string, ask: Record<string, unknown> | undefined) => ({ source, title: "T", body: "B", payload: ask ? { ask } : {} }) as Parameters<typeof needsYouAskRisk>[0];
  const ask = (kind: string, extra: Record<string, unknown> = {}) => ({ question: "Q?", answer: { kind }, ...extra });
  it("takes the producer's risk, else NONE for acknowledgements, Nous, panes and copilot questions, and a decision's by its copilot", () => {
    expect(needsYouAskRisk(record("MAIL_COPILOT", ask("COPILOT_DECISION", { risk: "NONE" })))).toBe("NONE");
    for (const kind of ["ACK", "NOUS", "PANE", "COPILOT_QUESTION"]) expect(needsYouAskRisk(record("AGENT", ask(kind)))).toBe("NONE");
    expect(needsYouAskRisk(record("AGENT", undefined))).toBe("NONE");
    expect(needsYouAskRisk(record("MAIL_COPILOT", ask("COPILOT_DECISION")))).toBe("EXTERNAL");
    expect(needsYouAskRisk(record("MAIL_COPILOT", ask("MAIL_FIX")))).toBe("EXTERNAL");
    expect(needsYouAskRisk(record("SECURITY_COPILOT", ask("COPILOT_DECISION")))).toBe("DESTRUCTIVE");
    expect(needsYouAskRisk(record("MONITORING_COPILOT", ask("COPILOT_DECISION")))).toBe("DESTRUCTIVE");
  });

  it("needsYouMail names the mail a card is about: its target, its Mail review decision, or a review its items or words name (operator 12/11 23:19 BKK)", () => {
    const at = (target: string | null, payload: Record<string, unknown> = {}, body = "") => needsYouMail({ body, payload, link: target ? { target } : null });
    expect(at("thread:me@x.com:1a1d07d30f3b989e")).toEqual({ reviewId: null, account: "me@x.com", threadId: "1a1d07d30f3b989e", target: "thread:me@x.com:1a1d07d30f3b989e" });
    // A review card targets its thread; its review id comes from its decision, and Go opens the review.
    expect(at("thread:me@x.com:abc", { ask: { answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:5vC-c2wzYPUf" } } }))
      .toEqual({ reviewId: "mailrev:5vC-c2wzYPUf", account: "me@x.com", threadId: "abc", target: "review:mailrev:5vC-c2wzYPUf" });
    expect(at(null, { items: [{ ref: "mailrev:5vC-c2wzYPUf", text: "Send it?" }] })?.target).toBe("review:mailrev:5vC-c2wzYPUf");
    expect(at(null, {}, "• Send the reply? (review mailrev:5vC-c2wzYPUf)")?.target).toBe("review:mailrev:5vC-c2wzYPUf");
    expect(at("review:mailrev:5vC-c2wzYPUf")?.reviewId).toBe("mailrev:5vC-c2wzYPUf");
    expect(at("tab:page-google", {}, "No mail here")).toBeNull();
    expect(at(null, { ask: { answer: { kind: "COPILOT_DECISION", copilot: "SECURITY", item: "REVIEW", itemId: "x" } } })).toBeNull();
  });
});

describe("needsYouLinkedPane (operator 8/12: a closed pane's carried card keeps its pane)", () => {
  it("names the link's pane, else the one its carried asks came from, so Go can reopen it", () => {
    const carried = { source: "NOUS" as const, paneId: null, link: { roomId: "room:r1" }, payload: { carried: [{ paneId: "pane:gone", dedupeKey: "k", id: "n1" }] } };
    expect(needsYouLinkedPane(carried)).toBe("pane:gone");
    expect(needsYouLinkedPane({ link: { paneId: "pane:own" }, payload: carried.payload })).toBe("pane:own");
    expect(needsYouLinkedPane({ link: {}, payload: {} })).toBeNull();
    expect(needsYouHasPlace(carried)).toBe(true);
    expect(needsYouHasPlace({ ...carried, payload: {} })).toBe(false);
  });
});
