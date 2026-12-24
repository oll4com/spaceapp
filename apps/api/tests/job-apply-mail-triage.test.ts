import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectorCapabilities, connectorCapabilitySchema, type ConnectorCapability } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { appointmentsFor } from "../src/appointments.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { createGoogleConnector, messageText } from "../src/dot-connectors.js";
import { ensureJobApplyLabels, exclusiveJobLabels, fileGmailThreads, gmailErrorMessage, jobLabelIdsOf, unlabelGmailMessages } from "../src/job-apply/gmail-organize.js";
import { InMemoryJobApplyRepository } from "../src/job-apply/memory-repository.js";
import { createJobApplyService } from "../src/job-apply/service.js";
import { APPLICATION_MAIL_KINDS, applicationMailCategory, classifyApplicationMail, digestQuery, isApplicationMail, isJobDigest, triageQueries } from "../src/job-apply/mail-triage.js";
import type { JobApplyGoogleAccess } from "../src/job-apply/service.js";
import type { TextClassify, TextRead } from "../src/text-classifier.js";
import { htmlToText } from "../src/mail-html-text.js";
import { createGmailClient } from "../src/mail-copilot/gmail-client.js";
import { threadAskKind, type ThreadAskKind } from "../src/mail-copilot/thread-ask.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// Φ3 (14), plan 3.2: what a mail says is the classifier's typed kind; these fakes answer as told and record what they were asked.
type MailKind = (typeof APPLICATION_MAIL_KINDS)[number];
const says = (kind: MailKind, confidence = 0.95, asked: string[] = []): TextClassify => (async ({ text }) => { asked.push(text); return { kind, confidence }; }) as TextClassify;
// The kind of each operator case from its expected filing (data of the case, not words Space reads).
const kindOf = (name: string, expected: string | null): MailKind => expected === null || name.includes("security code") ? "SECURITY_CODE"
  : expected === "CONFIRMATION" ? "RECEIPT" : expected === "NONE" ? (name.startsWith("job alert") ? "JOB_ALERT" : "OTHER") : expected as MailKind;
// The app fixtures' answers, by subject (what the classifier says of each fixture mail); any other subject is OTHER.
const FIXTURE_KINDS: Record<string, MailKind> = {
  "Acme Frontend Engineer - React Assessment": "ACTION_NEEDED", "An update on your application": "REJECTION", "Confirmed: ScaleWiser with ScaleWiser on Monday, December 7, 2026": "ACTION_NEEDED",
  "Interview with Acme": "ACTION_NEEDED", "Ledgora Frontend Challenge completed": "TEST_DONE", "Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal": "ACTION_NEEDED",
  "Security code for your application to Acme": "SECURITY_CODE", "Thank you for applying to Acme": "RECEIPT", "Thanks for applying to Acme": "RECEIPT", "Your application to Acme": "REJECTION",
  "Your interview": "ACTION_NEEDED", "Realm Lab AI interview": "ACTION_NEEDED", "Cortex Lab AI interview": "ACTION_NEEDED", "New job: Python Infrastructure Engineer - LLM Training & Agent Tooling [AS-L]": "JOB_ALERT", "New job: Backend Coding Task and Verifier Specialist": "JOB_ALERT",
  "Ledgera is hiring in Gen AI": "JOB_ALERT", "Job alerts - Jakarta": "JOB_ALERT", "Welcome to Acme": "OFFER"
};
// The generated backlog's "Thank you for applying to CompanyN" are receipts too.
const fixtureKind = (subject: string): MailKind => FIXTURE_KINDS[subject] ?? (subject.startsWith("Thank you for applying to Company") ? "RECEIPT" : "OTHER");
const fixtureClassify = vi.fn(async ({ text }: { text: string }) => ({ kind: fixtureKind(text.split("\n").find((line) => line.startsWith("Subject: "))?.slice(9) ?? ""), confidence: 0.95 }));

// Φ3 (16): what the newest inbound mail asks is the classifier's THREAD_ASK_KINDS answer; the operator cases keep their texts and expectations.
const asksKind = (kind: ThreadAskKind, confidence = 0.95, asked: string[] = []): TextClassify => (async ({ text }) => { asked.push(text); return { kind, confidence }; }) as TextClassify;
async function readsAsAsk(text: string, expected: boolean): Promise<boolean> {
  const asked: string[] = [];
  const kind = await threadAskKind(text, asksKind(expected ? "ASKS" : "NOTHING", 0.95, asked));
  expect(asked).toEqual([text]);
  return kind === "ASKS" || kind === "JOB_INVITE";
}

// Φ3 (17): the model's reading of each fixture test or interview mail (by subject): its kind, and a relative deadline counted from the sending time on its first line.
const FIXTURE_READS: Record<string, { kind: "TEST" | "INTERVIEW"; days?: number }> = {
  "Acme Frontend Engineer - React Assessment": { kind: "TEST" }, "Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal": { kind: "TEST" },
  "Your Acme interview journey starts here": { kind: "TEST", days: 7 }, "Interview with Acme": { kind: "INTERVIEW" }, "Your interview": { kind: "INTERVIEW" },
  "Confirmed: ScaleWiser with ScaleWiser on Monday, December 7, 2026": { kind: "INTERVIEW" },
  "Realm Lab AI interview": { kind: "INTERVIEW", days: 2 }, "Cortex Lab AI interview": { kind: "INTERVIEW", days: 2 }
};
// The booking's own reading (interview-appointment.ts), as told by each test.
const bookingAnswer = vi.fn<(text: string) => Record<string, unknown> | null>(() => null);
const fixtureRead = (async ({ name, text, parse }) => {
  if (name === "interview_appointment") { const said = bookingAnswer(text); return said && parse.parse(said); }
  const [sentLine = "", subjectLine = ""] = text.split("\n");
  const said = FIXTURE_READS[subjectLine.slice("Subject: ".length)];
  const sent = Date.parse(sentLine.slice("Sent at: ".length));
  return parse.parse({ kind: said?.kind ?? "NEITHER", dueAt: said?.days && Number.isFinite(sent) ? new Date(sent + said.days * 86_400_000).toISOString() : null, confidence: 0.95 });
}) as TextRead;

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
// CodeSignal invitations carry no text/plain part: the deadline and the link live only in the HTML.
const codeSignalHtml = `<html><head><style>.x{color:red}</style><script>track()</script></head><body><table><tr><td>
<p>Hi Alex,</p><p>Ledgora invited you to take the <b>Ledgora Frontend Challenge</b> assessment on CodeSignal.</p>
<p>Please complete it by <strong>October 20, 2026 at 11:59&nbsp;PM PDT</strong>.</p>
<a href="https://app.codesignal.com/test/abc123?utm=1">Start assessment</a><br>Questions? &amp; reply to this email.</td></tr></table></body></html>`;

describe("html mail as text", () => {
  it("keeps the words, the deadline and the link of an HTML-only invitation", () => {
    const text = htmlToText(codeSignalHtml);
    expect(text).toContain("Ledgora invited you to take the Ledgora Frontend Challenge assessment on CodeSignal.");
    expect(text).toContain("Please complete it by October 20, 2026 at 11:59 PM PDT.");
    expect(text).toContain("Start assessment (https://app.codesignal.com/test/abc123?utm=1)");
    expect(text).toContain("Questions? & reply to this email.");
    expect(text).not.toMatch(/color:red|track\(\)|<[a-z]/i);
  });

  it("reads an HTML-only Gmail message as text and says so; plain parts win when present", async () => {
    const htmlOnly = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64(codeSignalHtml) } }] };
    expect(messageText(htmlOnly, 20_000)).toMatchObject({ fromHtml: true });
    const both = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64("Plain body") } }, { mimeType: "text/html", body: { data: b64("<p>Html</p>") } }] };
    expect(messageText(both, 20_000)).toEqual({ text: "Plain body", fromHtml: false });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "m1", threadId: "t1", payload: { ...htmlOnly,
      headers: [{ name: "From", value: "CodeSignal <no-reply@codesignal.com>" }, { name: "Subject", value: "Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal" }] } }), { status: 200 })) as unknown as typeof fetch;
    const message = await createGoogleConnector({ clientId: "c", fetchImpl }).readMail("token", "m1") as { text: string; textSource?: string };
    expect(message.textSource).toBe("html");
    expect(message.text).toContain("October 20, 2026 at 11:59 PM PDT");
    expect(message.text).toContain("https://app.codesignal.com/test/abc123");
  });
});

describe("mail triage rules", () => {
  const now = Date.parse("2026-10-13T12:00:00.000Z");
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  it.each([
    ["receipt", "no-reply@us.greenhouse-mail.io", "Thank you for applying to Acme", "Your application has been received. We will reach out about next steps.", 30, "CONFIRMATION"],
    ["ashby receipt", "no-reply@ashbyhq.com", "Thanks for applying to Ixora", "We received your application and our team will review it.", 30, "CONFIRMATION"],
    ["stale security code", "no-reply@us.greenhouse-mail.io", "Security code for your application to Acme", "Copy and paste this code: AB12cd34", 120, "CONFIRMATION"],
    ["fresh security code", "no-reply@us.greenhouse-mail.io", "Security code for your application to Acme", "Copy and paste this code: AB12cd34", 10, null],
    ["rejection", "recruiting@acme.com", "Your application to Acme", "Unfortunately, we have decided to move forward with other candidates.", 30, "REJECTION"],
    ["interview invite", "no-reply@ashbyhq.com", "Interview with Acme", "We'd love to talk. Please select a time for your first interview.", 30, "ACTION_NEEDED"],
    ["assessment platform", "no-reply@codesignal.com", "Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal", "", 30, "ACTION_NEEDED"],
    ["receipt asking for a take-home", "no-reply@ashbyhq.com", "Thank you for applying", "Thank you for applying. Please complete the take-home exercise within 5 days.", 30, "ACTION_NEEDED"],
    ["unknown", "talent@acme.com", "Quick question", "Could you tell us your current notice period?", 30, "NONE"],
    // Seen 2026-10-27 in Job Applications/Action needed (operator: only tests and interviews belong there).
    ["receipt promising an interview if there is a fit (Litwora)", "Litwora <no-reply@ashbyhq.com>", "Thank you for your application for Senior Software Engineer, Full Stack", "We will review your application promptly and let you know whether there is a good fit for both of us here. If we think there's an overlap in what we're looking for in the role and your skillset, we'll reach out to schedule an interview.", 30, "CONFIRMATION"],
    ["receipt listing next steps (Thetaro)", "Thetaro <no-reply@ashbyhq.com>", "Thank you for applying to Thetaro!", "Thanks for applying to Thetaro! We've received your application and appreciate your interest in joining our team! Next steps: - Our team will review your application - We'll contact you if we need any additional information or to schedule an interview - We strive to keep every candidate informed throughout the process.", 30, "CONFIRMATION"],
    ["candidate experience survey (Graff4x)", "Graff4x <feedback@invites.starred.com>", "Your experience at Graff4x", "At Graff4x we aim at providing a great candidate experience. As you recently applied to the Full-Stack Software Engineer - Nimbus, Instances role, we'd appreciate you letting us know how it went.", 30, "NONE"],
    ["receipt promising an initial interview (Amalgo)", "Amalgo <no-reply@ashbyhq.com>", "Thank you for applying to Amalgo", "Your application has been received and someone from our team will review it soon - we will reach out to set up an initial interview if your background is a match.", 30, "CONFIRMATION"],
    ["assessment invitation (Almoriva)", "Almoriva <careers@almoriva.example>", "[Due 7 days] Your HackerRank Almoriva's Technical Assessment (Back End) - Software Engineering Invitation", "Hi Alex, You have been invited to attend the challenge. Please complete it within 7 days.", 30, "ACTION_NEEDED"],
    ["take-home interview (Ida)", "Ida <hiring@ida.example>", "Next round", "Thanks for your interest. This round is a voice-to-voice, take-home interview.", 30, "ACTION_NEEDED"],
    ["conditional ask that is a real invite", "talent@acme.com", "Thanks for your interest in Acme", "Thank you for your interest in Acme. If you're still interested, please pick a time for a 30-minute interview below.", 30, "ACTION_NEEDED"],
    ["asks that are neither a test nor an interview", "talent@acme.com", "Your offer", "Please reply with your start date. The offer letter expires on Friday; a background check follows.", 30, "NONE"],
    // Seen 2026-10-13 (Tabhollow, Woodgrove, Fabrikam receipts): a conditional "not selected" is not a rejection.
    ["receipt with a conditional rejection line", "no-reply@ashbyhq.com", "Thank you for your application to Tabhollow", "We received your application for our Software Engineer (Agent Platform) role. Our team will review your application and will be in touch to let you know if your qualifications match our needs.\nIf you're not selected for this position, keep an eye on our jobs page as we're growing and adding openings!", 30, "CONFIRMATION"],
    ["rejection after a conditional line", "no-reply@ashbyhq.com", "Update on your application", "If you have questions, reply to this email. Unfortunately, you have not been selected for the role.", 30, "REJECTION"],
    // Seen 2026-10-14: receipts with a bare "Unfortunately" were filed as rejections (Cohaero, Annulo).
    ["receipt that cannot answer everyone (Cohaero)", "Cohaero Talent Team <no-reply@ashbyhq.com>", "Thanks for applying to Cohaero!", "Hi Alex, Thank you for applying to the Forward Deployed Engineer, Agentic Platform (ET - Canada/US) role at Cohaero! A member of our Talent team will review your application and be in touch if your qualifications match the requirements of the role. Unfortunately, due to the high volume of interest we've been receiving, we aren't able to personally respond to every candidate. Please know that we value your time and interest in Cohaero. Beware of Scams: Cohaero will never ask for payment or third-party services as part of our hiring process. If jobs are viewed on other sites then please verify these through our careers page.", 30, "CONFIRMATION"],
    ["receipt with a safety note (Annulo)", "Annulo Talent Team <no-reply@ashbyhq.com>", "Thank you for applying to Annulo!", "Hi Alex, Thank you for taking the time to apply for the Lead Engineer, AI Quality with Annulo. Our team reviews applications to identify candidates whose experience aligns with what we're looking for. While we aren't able to connect individually with everyone who applies, we'll reach out if we'd like to explore your background further. IMPORTANT NOTE ABOUT CANDIDATE SAFETY: Your safety and trust is important to us. Unfortunately, recruiting fraud is increasingly common in the job market, and bad actors sometimes impersonate companies or employees. If selected to move forward, you may be invited to record a short introductory video, or to participate in a live interview. If you receive a suspicious message claiming to be from Annulo, please do not respond. No matter the outcome, we're wishing you all the best in your search.", 30, "CONFIRMATION"],
    ["explicit rejection (Adwright)", "no-reply@adwright.example", "Your Application for Adwright", "Hi Alex, Thank you for taking the time to apply for the Automation Engineer, Agentic Orchestration position at Adwright. After carefully reviewing your application, we regret to inform you that we will not be moving forward with your application at this time.", 30, "REJECTION"],
    // Seen 2026-10-28 (OpenCoach job alerts filed as tests): an alert gets no label whatever its roles are called.
    ["job alert naming a coding test (OpenCoach, 15:53)", "OpenCoach Alert <alert@opencoach.example>", "New job: Python Infrastructure Engineer - LLM Training & Agent Tooling [AS-L]", "A new job matches your profile. Please complete a short coding test to qualify for this role. Apply now.", 30, "NONE"],
    ["job alert naming a coding task (OpenCoach, 11:54)", "OpenCoach Alert <alert@opencoach.example>", "New job: Backend Coding Task and Verifier Specialist", "Backend Coding Task and Verifier Specialist. Please complete the coding challenge when you apply.", 30, "NONE"],
    ["a recruiter's new job opportunity with an interview stays a request", "Sam <sam@acme.example>", "New job opportunity at Acme", "Please select a time for your first interview.", 30, "ACTION_NEEDED"],
    // 31/10 (goal 91e45be1): Lendorra's test through Ashby and Criteria made no task.
    ["a cognitive assessment named only in the subject (Lendorra via Ashby)", "Lendorra <no-reply@ashbyhq.com>", "Cognitive Assessment", "Hi Alex, the next stage is a short cognitive test. The link is below.", 30, "ACTION_NEEDED"],
    ["Criteria's next step (Lendorra)", "Lendorra via Criteria <no-reply@criteriacorp.com>", "Your next step with Lendorra", "Lendorra has invited you to the next step of the process.", 30, "ACTION_NEEDED"],
    ["Criteria's test platform", "Criteria <noreply@ondemandassessment.com>", "Lendorra", "Click the link to begin.", 30, "ACTION_NEEDED"],
    // 5/11: Flonixa's one-way video interview was archived as a receipt ("Thank you for your interest").
    ["Hireflix's video interview (Flonixa)", "Flonixa via Hireflix <users@hireflix.com>", "Alex, great news! You're moving forward to the next step", "Great news. Thank you for your interest in the Senior Node.js Developer role at Flonixa. The next step is a short video interview.", 30, "ACTION_NEEDED"],
    ["explicit rejection (Slope AI)", "no-reply@slope.example", "Thank you for your interest with Slope AI", "Hi Alex, Thank you for applying to our Staff Frontier Agents Engineer (Applied AI) role. Unfortunately, after reviewing your work and experience, we've decided not to move forward with your application. While this position is not a match at this time, we'd still love to stay in touch for future opportunities.", 30, "REJECTION"],
    // 2/11 (operator 3/11 «Είναι τόσο δύσκολο να διαβαστεί ένα email?»): Kelpie's rejection was filed as Other.
    ["move ahead with your candidacy (Kelpie)", "Kelpie <no-reply@kelpie.example>", "An update on your application", "Hi Alex, Thank you for your interest in Kelpie and for the time you put into your application. After careful consideration, we've decided not to move ahead with your candidacy at this stage. We wish you the best in your search.", 30, "REJECTION"],
    ["not able to proceed with your application", "talent@acme.com", "Your application", "Thank you for applying. We are unable to proceed with your application.", 30, "REJECTION"],
    ["decided to go with another candidate", "talent@acme.com", "Engineer role", "We have decided to go with another candidate for this role.", 30, "REJECTION"],
    ["not the right fit for the role", "talent@acme.com", "Engineer role", "After review, your profile is not the right fit for this role.", 30, "REJECTION"],
    ["no offer", "talent@acme.com", "Engineer role", "Thank you for interviewing with us; we will not be extending an offer.", 30, "REJECTION"],
    ["moving ahead with other applicants", "talent@acme.com", "Engineer role", "We are moving ahead with other applicants whose experience is closer to the role.", 30, "REJECTION"],
    ["a receipt saying what happens if they move ahead stays a receipt", "no-reply@ashbyhq.com", "Thanks for applying to Acme", "Thanks for applying to Acme! If we decide to move ahead with your application, we will reach out. If you are not a match for this role, we will keep your details on file.", 30, "CONFIRMATION"],
    // 3/11, Gmail space_mailbox_1 thread 1a19f88ca18c4c1e: filed under Confirmations and archived; the consultant asks the candidate to write to him.
    ["the Woodgrove People BG ask stays in the inbox, never a receipt (3/11)", "Woodgrove People BG <noreply@manatal.com>", "Full-Stack Node.js & React Developer", "Dear Alex Example, Please send a message that you have applied to recruiter@woodgrovepeoplebg.example This is to confirm we have received your application for Full-Stack Node.js & React Developer.", 30, "NONE"],
    // 3/11, Gmail thread 1a19fe608e29ac3b: HackerRank's contest badge was filed as a test (Action needed, a task, a notice); 30/10 its sign-up mail.
    ["a contest participant badge is a receipt, not a test (HackerRank Orchestrate, 3/11)", "HackerRank Team <hackers@hackerrank.com>", "Your Orchestrate December’26 participant badge", "HackerRank Hey Alex, You're all set for HackerRank Orchestrate December 2026! We have attached your participant badge. Feel free to share it on your socials and let everyone know you're in.", 30, "CONFIRMATION"],
    ["a contest sign-up is a receipt, not a test (HackerRank Orchestrate, 30/10)", "HackerRank Team <hackers@hackerrank.com>", "You are in! Next Edition of Orchestrate just went live", "Hey Alex, the next edition of HackerRank Orchestrate is live and we have saved your spot. See you on the leaderboard.", 30, "CONFIRMATION"],
    ["a contest mail that asks to start the test stays a request", "HackerRank Team <hackers@hackerrank.com>", "You're all set for Orchestrate", "You're all set! Please start the challenge before 7 December 23:59 UTC: https://www.hackerrank.com/contests/orchestrate", 30, "ACTION_NEEDED"],
    // Queue 3/12 REVIEW (STACKIT-style): a rejection that offers a call or a feedback call stays in the inbox for the operator.
    ["a rejection offering a feedback call is action needed", "talent@acme.com", "Your application", "Unfortunately, we have decided not to move forward with your application. We'd be happy to offer a short feedback call if that helps.", 30, "ACTION_NEEDED"],
    ["a rejection offering to schedule a call is action needed", "talent@acme.com", "Your application", "We will not be moving forward with your candidacy. Let us know if you would like to schedule a call with the hiring manager.", 30, "ACTION_NEEDED"],
    ["a rejection asking to keep in touch stays a rejection", "talent@acme.com", "Your application", "We regret to inform you that the position has been filled. Feel free to reach out to us about future roles.", 30, "REJECTION"],
    ["a rejection offering a call with experts is action needed (STACKIT)", "programs@stackit.cloud", "Your application", "Unfortunately we are not able to move forward with your application at this time. We would like to offer you a call with our ISV experts to discuss other options.", 30, "ACTION_NEEDED"],
    ["a Greek rejection offering a call is action needed", "hr@acme.gr", "Η αίτησή σας", "Δυστυχώς δεν θα προχωρήσουμε με την αίτησή σας. Θα χαρούμε να κανονίσουμε μια σύντομη κλήση για ανατροφοδότηση.", 30, "ACTION_NEEDED"],
    ["a Greek feedback-call offer after the position was filled is action needed", "hr@acme.gr", "Θέση Μηχανικού", "Η θέση έχει καλυφθεί. Σας προτείνουμε μια τηλεφωνική συζήτηση την επόμενη εβδομάδα.", 30, "ACTION_NEEDED"],
    ["a plain Greek rejection is a rejection", "hr@acme.gr", "Η αίτησή σας", "Ευχαριστούμε για το ενδιαφέρον. Δυστυχώς η υποψηφιότητά σας δεν επιλέχθηκε. Σας ευχόμαστε καλή επιτυχία.", 30, "REJECTION"],
    ["a Greek receipt with a conditional is no rejection", "hr@acme.gr", "Λάβαμε την αίτησή σας", "Λάβαμε την αίτησή σας. Αν δεν επιλεχθείτε, θα κρατήσουμε το βιογραφικό σας.", 30, "NONE"],
    ["a receipt offering help stays a receipt", "no-reply@ashbyhq.com", "Thanks for applying to Acme", "We have received your application for the Engineer role. If you have any questions, please contact us at talent@acme.com.", 30, "CONFIRMATION"],
    ["a product newsletter offering regions to choose for real-time use asks for no interview (Voxlitic, 7/12)", "Product at Voxlitic <product-updates@send.voxlitic.example>", "Introducing Australian Data Residency", "Australia joins our existing Europe (EU) and United States (US) endpoints, giving you three regions to choose from for real-time and batch transcription.", 30, "NONE"]
  ] as const)("%s", async (name, from, subject, text, minutesAgo, expected) => {
    expect(await classifyApplicationMail({ from, subject, text, receivedAt: at(minutesAgo) }, now, says(kindOf(name, expected)))).toBe(expected);
  });

  it("files an application mail by the classifier's typed kind, never by its words (Φ3 (14), plan 3.2)", async () => {
    const mail = (subject: string, text: string, from = "talent@acme.example", minutesAgo = 30) => ({ from, subject, text, receivedAt: at(minutesAgo) });
    const asked: string[] = [];
    const rejection = mail("Your application", "Unfortunately, we have decided to move forward with other candidates.");
    expect(await classifyApplicationMail(rejection, now, says("REJECTION", 0.95, asked))).toBe("REJECTION");
    expect(asked).toEqual(["From: talent@acme.example\nSubject: Your application\n\nUnfortunately, we have decided to move forward with other candidates."]);
    // The words of a rejection decide nothing: the kind does.
    expect(await classifyApplicationMail(rejection, now, says("OTHER"))).toBe("NONE");
    expect(await classifyApplicationMail(mail("Hello", "Hi"), now, says("ACTION_NEEDED"))).toBe("ACTION_NEEDED");
    expect(await classifyApplicationMail(mail("Hello", "Hi"), now, says("RECEIPT"))).toBe("CONFIRMATION");
    // Unsure stays in the inbox with no label; unanswered (or no classifier) waits for the next pass.
    expect(await classifyApplicationMail(rejection, now, says("REJECTION", 0.6))).toBe("NONE");
    expect(await classifyApplicationMail(rejection, now, (async () => null) as TextClassify)).toBeNull();
    expect(await classifyApplicationMail(rejection, now)).toBeNull();
    // An assessment service's mail is a request unless it is a receipt; a security code waits an hour, then is a receipt.
    expect(await classifyApplicationMail(mail("Hello", "Hi", "no-reply@codesignal.com"), now, says("OTHER", 0.6))).toBe("ACTION_NEEDED");
    expect(await classifyApplicationMail(mail("Hello", "Hi", "no-reply@codesignal.com"), now, says("RECEIPT"))).toBe("CONFIRMATION");
    expect(await classifyApplicationMail(mail("Code", "AB12", "talent@acme.example", 10), now, says("SECURITY_CODE"))).toBeNull();
    expect(await classifyApplicationMail(mail("Code", "AB12", "talent@acme.example", 120), now, says("SECURITY_CODE"))).toBe("CONFIRMATION");
    // Φ3 (15): a job alert is the classifier's JOB_ALERT kind, no label; its sender name, subject and List-Unsubscribe decide nothing alone.
    const alertAsked: string[] = [];
    const alert = { ...mail("New job: Backend Engineer", "A new job matches your profile.", "OpenCoach Alert <alert@opencoach.example>"), listUnsubscribe: true };
    expect(await classifyApplicationMail(alert, now, says("JOB_ALERT", 0.95, alertAsked))).toBe("NONE");
    expect(alertAsked).toEqual(["From: OpenCoach Alert <alert@opencoach.example>\nSubject: New job: Backend Engineer\nList-Unsubscribe: present\n\nA new job matches your profile."]);
    expect(await classifyApplicationMail(alert, now, says("ACTION_NEEDED"))).toBe("ACTION_NEEDED");
  });

  it.each([
    ["the QNC/Northwind slot question (2/11)", "Thanks for your interest. Would Wednesday or Thursday at 12:00 noon Jakarta time work for you for a Teams call? Let me know which day suits you best.", true],
    ["Greek availability", "Θα ήθελα να κανονίσουμε μια συνέντευξη. Ποια μέρα σας βολεύει την επόμενη εβδομάδα;", true],
    // Queue 3/12 REVIEW (supersedes 2/11): the reply that takes the offered call up is the answer the mail asks for.
    ["a rejection offering a call", "Unfortunately we will not move forward with your application. Happy to set up a call for feedback if useful?", true],
    ["a Greek rejection offering a call", "Δυστυχώς δεν θα προχωρήσουμε με την υποψηφιότητά σας. Θα χαρούμε να σας προτείνουμε μια κλήση για feedback.", true],
    ["a plain rejection", "We regret to inform you that the position has been filled.", false],
    ["a plain Greek rejection", "Δυστυχώς δεν θα προχωρήσουμε με την αίτησή σας.", false],
    ["a receipt saying they will reach out to schedule", "Thanks for applying. We will reach out to schedule an interview if your profile matches.", false],
    ["thanks for applying", "Thank you for applying. We have received your application.", false]
  ] as const)("asksToSchedule: %s", async (_name, text, expected) => {
    expect(await readsAsAsk(text, expected)).toBe(expected);
  });

  it.each([
    ["the Woodgrove People BG ask (3/11)", "Dear Alex Example, Please send a message that you have applied to recruiter@woodgrovepeoplebg.example This is to confirm we have received your application for Full-Stack Node.js & React Developer.", true],
    ["the Orbfusion rejection with advice (3/11)", "Thank you for following up. After careful consideration, we have decided not to move forward with your application. Please keep building hands-on GenAI projects, and please send us your updated CV for future roles.", false],
    ["a rejection that will not move forward", "We will not move forward with your application. Please reply if you want feedback.", false],
    ["a plain receipt", "Thank you for applying. We have received your application and will be in touch.", false]
  ] as const)("asksForAction: %s", async (_name, text, expected) => {
    expect(await readsAsAsk(text, expected)).toBe(expected);
  });

  // 5/11 nous_msg:8f84e7e6: Criteria's Seven Naps test (Event EGH76By2Tw1mSx4v) closed mid-way; the operator asked for a new one.
  const CRITERIA = "Next step in your application with Seven Naps. Seven Naps has asked you to take 2 assessments for the Senior Backend Engineer position: the CCAT (5-7 minutes) and a personality questionnaire (about 9 minutes). Click Start now to begin. Event ID: EGH76By2Tw1mSx4v";
  it.each([
    ["the Criteria test of 5/11", CRITERIA, true],
    ["an expired link", "Your link has expired. Request a new one from the hiring team.", true],
    ["a session that closed mid-way", "Your session closed before you finished. Contact support to reopen it.", true],
    ["Greek: the test link expired", "Ο σύνδεσμος για το τεστ έληξε. Παρακαλούμε ζητήστε νέο.", true],
    ["Greek questionnaire", "Συμπληρώστε το ερωτηματολόγιο αξιολόγησης έως την Παρασκευή.", true],
    ["a rejection after the assessment", "Thank you for taking the assessment. Unfortunately we will not move forward with your application.", false],
    ["a finished test", "Thank you for completing the assessment. We will review your results.", false],
    ["a receipt promising a test later", "Thanks for applying. You may be asked to take an assessment later.", false],
    ["thanks for applying", "Thank you for applying. We have received your application.", false]
  ] as const)("asksAboutAssessment: %s", async (_name, text, expected) => {
    expect(await readsAsAsk(text, expected)).toBe(expected);
  });
  it("reads the Criteria mail as no schedule or action ask, which is why a rejection memory refused it before 5/11", async () => {
    // Since Φ3 (16) one question covers scheduling, writing and tests: the Criteria test asks, and a rejection memory no longer refuses its reply.
    expect(await readsAsAsk(CRITERIA, true)).toBe(true);
  });

  it("reads what a thread's newest mail asks from the classifier's typed kind, never its words (Φ3 (16), plan 3.2)", async () => {
    expect(await threadAskKind("Please book your interview.", asksKind("JOB_INVITE"))).toBe("JOB_INVITE");
    // Unsure asks nothing; no answer is null (the memory rules then guard the reply as for a mail that asks nothing).
    expect(await threadAskKind("Please book your interview.", asksKind("ASKS", 0.6))).toBe("NOTHING");
    expect(await threadAskKind("Please book your interview.")).toBeNull();
    // A finished test closes the thread's task by its own kind; a plain receipt is filed the same way and closes nothing.
    const done = { from: "CodeSignal <no-reply@codesignal.com>", subject: "Ledgora Frontend Challenge completed", text: "Thanks.", receivedAt: null };
    expect(await classifyApplicationMail(done, now, says("TEST_DONE"))).toBe("CONFIRMATION");
    expect(applicationMailCategory(done, "TEST_DONE", now)).toBe("CONFIRMATION");
    expect(applicationMailCategory(done, "RECEIPT", now)).toBe("CONFIRMATION");
    expect(applicationMailCategory(done, "OTHER", now)).toBe("ACTION_NEEDED");
    // An offer takes no label whoever sent it (operator 27/10: Action needed holds tests and interviews only).
    expect(applicationMailCategory(done, "OFFER", now)).toBe("NONE");
  });

  it("gives a List-Unsubscribe mail that reads like a job alert no label; the header alone changes nothing", async () => {
    const text = "Python roles this week: Backend Engineer. Please complete the coding challenge to apply. Manage your job alerts.";
    expect(await classifyApplicationMail({ from: "Jobs <jobs@board.example>", subject: "Python roles this week", text, receivedAt: null, listUnsubscribe: true }, now, says("JOB_ALERT"))).toBe("NONE");
    expect(await classifyApplicationMail({ from: "Jobs <jobs@board.example>", subject: "Python roles this week", text, receivedAt: null }, now, says("ACTION_NEEDED"))).toBe("ACTION_NEEDED");
    expect(await classifyApplicationMail({ from: "Acme Hiring <hiring@acme.example>", subject: "Your interview", text: "Please select a time for your interview.", receivedAt: null, listUnsubscribe: true }, now, says("ACTION_NEEDED"))).toBe("ACTION_NEEDED");
  });

  it("knows application senders, assessment services and tracked companies, and nothing else", () => {
    const tracked = [{ company: "Acme Robotics" }];
    expect(isApplicationMail({ from: "CodeSignal <no-reply@codesignal.com>", subject: "x" }, [])).toBe(true);
    expect(isApplicationMail({ from: "Calendly <notifications@calendly.com>", subject: "x" }, [])).toBe(true);
    expect(isApplicationMail({ from: "no-reply@us.greenhouse-mail.io", subject: "x" }, [])).toBe(true);
    expect(isApplicationMail({ from: "Acme Robotics Recruiting <jobs@acmerobotics.com>", subject: "Hello" }, tracked)).toBe(true);
    expect(isApplicationMail({ from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", subject: "New jobs for you" }, tracked)).toBe(false);
    // Seen 2026-10-14/15: LinkedIn digests from jobs-noreply and digests naming a tracked company were filed as Action needed.
    const trackedLinkedIn = [{ company: "Wingtip Health" }, { company: "Ledgera" }, { company: "QCentral" }];
    // jobs-noreply sends alerts and application mail alike: the classifier tells them apart (Φ3 (25)); the alert-only senders never are application mail.
    expect(isApplicationMail({ from: "LinkedIn <jobs-noreply@linkedin.com>", subject: "New jobs similar to Software Engineer at Wingtip Health" }, trackedLinkedIn)).toBe(true);
    expect(isApplicationMail({ from: "LinkedIn <jobs-listings@linkedin.com>", subject: "Ledgera is hiring in Gen AI" }, trackedLinkedIn)).toBe(false);
    expect(isApplicationMail({ from: "LinkedIn <jobs-noreply@linkedin.com>", subject: "Alex, your application was sent to QCentral" }, trackedLinkedIn)).toBe(true);
    expect(isApplicationMail({ from: "LinkedIn <jobs-noreply@linkedin.com>", subject: "Your application was viewed by Wingtip Health" }, trackedLinkedIn)).toBe(true);
    // A recruiter's LinkedIn message about a tracked company still counts, as before.
    expect(isApplicationMail({ from: "Jane via LinkedIn <messages-noreply@linkedin.com>", subject: "Jane from Ledgera sent you a message" }, trackedLinkedIn)).toBe(true);
    expect(isApplicationMail({ from: "deals@shop.example", subject: "Sale" }, tracked)).toBe(false);
    expect(triageQueries(["Acme Robotics"])).toEqual([expect.stringMatching(/^in:inbox newer_than:14d \{.*from:codesignal\.com.*subject:"thank you for applying".*\}$/),
      "in:inbox newer_than:14d {from:acme}"]);
  });

  // Seen 2026-10-27: space_mailbox_1's inbox kept ~90 receipts since 21/10 because only ATS senders and the 60 newest companies were searched.
  it("searches receipt subjects and every tracked company, split within the query length", () => {
    const companies = Array.from({ length: 400 }, (_, index) => `Company${index} Inc`);
    const queries = triageQueries(companies);
    expect(queries[0]).toContain('subject:"we\'ve got it"');
    expect(queries.length).toBeGreaterThan(2);
    for (const query of queries) expect(query.length).toBeLessThan(1450);
    for (const company of companies) expect(queries.some((query) => query.includes(`from:${company.split(" ")[0]!.toLowerCase()} `) || query.includes(`from:${company.split(" ")[0]!.toLowerCase()}}`))).toBe(true);
  });

  it.each([
    ["Canislog <no-reply@canislog.example>", "Thank you for applying to Canislog", "Thanks for applying for the Software Engineer role. We will review your application.", "CONFIRMATION"],
    ["Zeta AI <careers@zeta-ai.example>", "Thank you for applying to Zeta AI", "We have received your application for the Backend Engineer position.", "CONFIRMATION"],
    ["QMG <noreply@qmg.example>", "We've got it! Your application for Software Engineer", "Our recruiting team will look at your application.", "CONFIRMATION"],
    ["Bricklorn <jobs@bricklorn.example>", "We've Received Your Application", "Thank you for your interest in the Frontend Engineer role.", "CONFIRMATION"],
    ["Fencewell <talent@fencewell.example>", "Thank you for your application to Fencewell!", "Your application for the Staff Engineer position has been received.", "CONFIRMATION"],
    ["Proseware <careers@proseware.example>", "Job Application Status", "Thank you for applying. We have decided to move forward with other candidates.", "REJECTION"],
    ["Pixelton Games <noreply@pixeltongames.example>", "Important information about your application", "Your candidacy for the Software Engineer role is under review.", "NONE"]
  ] as const)("finds and files a receipt from the company's own domain: %s", async (from, subject, text, expected) => {
    expect(isApplicationMail({ from, subject }, [])).toBe(false);
    expect(gmailFinds(triageQueries([])[0]!, { from, subject })).toBe(true);
    expect(await classifyApplicationMail({ from, subject, text, receivedAt: null }, Date.now(), says(kindOf(subject, expected)))).toBe(expected);
  });

  it("leaves receipt-like mail that is not about a job alone", async () => {
    const bank = { from: "Bank <noreply@bank.example>", subject: "Your application is approved", text: "Your credit card application is approved. Your card arrives in 5 days.", receivedAt: null };
    expect(await classifyApplicationMail(bank, Date.now(), says("OTHER"))).toBe("NONE");
    expect(gmailFinds(triageQueries([])[0]!, { from: "Shop <deals@shop.example>", subject: "Big sale" })).toBe(false);
  });

  it("tells job-alert digests from application and unrelated mail", async () => {
    const unasked = async () => { throw new Error("asked"); };
    expect(await isJobDigest({ from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>" }, unasked)).toBe(true);
    expect(await isJobDigest({ from: "LinkedIn <jobs-listings@linkedin.com>" }, unasked)).toBe(true);
    expect(await isJobDigest({ from: "CodeSignal <no-reply@codesignal.com>" }, unasked)).toBe(false);
    expect(await isJobDigest({ from: "LinkedIn <jobs-noreply@linkedin.com>" }, async () => "JOB_ALERT")).toBe(true);
    expect(await isJobDigest({ from: "JobsDB <noreply@jobsdb.com>" }, async () => "JOB_ALERT")).toBe(true);
    expect(await isJobDigest({ from: "LinkedIn <jobs-noreply@linkedin.com>" }, async () => "RECEIPT")).toBe(false);
    expect(await isJobDigest({ from: "LinkedIn News <news@linkedin.com>" }, async () => "OTHER")).toBe(false);
    // No answer yet: it stays in the inbox for the next pass.
    expect(await isJobDigest({ from: "JobsDB <noreply@jobsdb.com>" }, async () => null)).toBe(false);
    expect(digestQuery()).toMatch(/^in:inbox newer_than:30d \{from:jobalerts-noreply@linkedin\.com .*subject:"job alerts".*\}$/);
  });
});

describe("gmail organize client", () => {
  it("creates only the missing Job Applications labels and files whole threads under one of them, never deleting", async () => {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method: init?.method ?? "GET", url, body });
      if (url.endsWith("/labels") && (init?.method ?? "GET") === "GET") {
        return new Response(JSON.stringify({ labels: [{ id: "INBOX", name: "INBOX" }, { id: "L1", name: "Job Applications" }, { id: "L-old", name: "Job Applications/Other" }, { id: "L-mine", name: "Job Applications/Someday" }] }), { status: 200 });
      }
      if (url.endsWith("/labels")) return new Response(JSON.stringify({ id: `L-${(body as { name: string }).name}`, name: (body as { name: string }).name }), { status: 200 });
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const labels = await ensureJobApplyLabels({ accessToken: "t", fetchImpl });
    const [c, r, a] = ["L-Job Applications/Confirmations", "L-Job Applications/Rejections", "L-Job Applications/Action needed"];
    expect(labels).toEqual({ ids: { CONFIRMATION: c, REJECTION: r, ACTION_NEEDED: a }, interview: "L-Interview", oldInterview: "L-Old Interview",
      all: ["L-old", "L-mine", c, r, a, "L-Interview", "L-Old Interview"], legacyOther: "L-old" });
    // No Other label any more (operator 3/11).
    expect(calls.filter((call) => call.method === "POST").map((call) => (call.body as { name: string }).name))
      .toEqual(["Job Applications/Confirmations", "Job Applications/Rejections", "Job Applications/Action needed", "Interview", "Old Interview"]);
    calls.length = 0;
    await fileGmailThreads({ accessToken: "t", fetchImpl, threadIds: ["t1", "t1", "t2"], labelId: c, archive: true, jobLabelIds: labels.all });
    await fileGmailThreads({ accessToken: "t", fetchImpl, threadIds: ["t3"], labelId: a, archive: false, jobLabelIds: labels.all });
    await fileGmailThreads({ accessToken: "t", fetchImpl, threadIds: ["t4"], labelId: null, archive: false, jobLabelIds: labels.all });
    await fileGmailThreads({ accessToken: "t", fetchImpl, threadIds: [], labelId: a, archive: false, jobLabelIds: labels.all });
    expect(calls.map((call) => [call.url.replace(/^.*\/users\/me/, ""), call.body])).toEqual([
      ["/threads/t1/modify", { addLabelIds: [c], removeLabelIds: ["INBOX", "L-old", "L-mine", r, a, "L-Interview", "L-Old Interview"] }],
      ["/threads/t2/modify", { addLabelIds: [c], removeLabelIds: ["INBOX", "L-old", "L-mine", r, a, "L-Interview", "L-Old Interview"] }],
      ["/threads/t3/modify", { addLabelIds: [a], removeLabelIds: ["L-old", "L-mine", c, r, "L-Interview", "L-Old Interview"] }],
      ["/threads/t4/modify", { removeLabelIds: ["L-old", "L-mine", c, r, a, "L-Interview", "L-Old Interview"] }]
    ]);
    expect(calls.some((call) => /trash|delete/i.test(call.url) || call.method === "DELETE")).toBe(false);
  });

  it("keeps one Job Applications label in any change and leaves other labels alone", () => {
    expect(jobLabelIdsOf([{ id: "A", name: "Job Applications" }, { id: "B", name: "job applications/Other" }, { id: "C", name: "Jobs/x" }, { id: "D", name: "Job Applications/Rejections" }])).toEqual(["B", "D"]);
    expect(exclusiveJobLabels({ addLabelIds: ["STARRED", "R"], removeLabelIds: ["INBOX"] }, ["O", "C", "R"])).toEqual({ addLabelIds: ["STARRED", "R"], removeLabelIds: ["INBOX", "O", "C"] });
    // Two named at once: the last one wins.
    expect(exclusiveJobLabels({ addLabelIds: ["C", "R"], removeLabelIds: [] }, ["C", "R"])).toEqual({ addLabelIds: ["R"], removeLabelIds: ["C"] });
    expect(exclusiveJobLabels({ addLabelIds: ["Label_7"], removeLabelIds: ["INBOX"] }, ["C"])).toEqual({ addLabelIds: ["Label_7"], removeLabelIds: ["INBOX"] });
  });

  it("unlabels with only removeLabelIds (no empty addLabelIds)", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return new Response(null, { status: 204 }); }) as unknown as typeof fetch;
    await unlabelGmailMessages({ accessToken: "t", fetchImpl, messageIds: ["m1"], labelIds: ["L-c", "L-r", "L-a"] });
    expect(bodies).toEqual([{ ids: ["m1"], removeLabelIds: ["L-c", "L-r", "L-a"] }]);
  });

  it("retries a Gmail per-user rate limit (403) once and then succeeds", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => (++calls === 1
      ? Response.json({ error: { code: 403, message: "User-rate limit exceeded", errors: [{ reason: "userRateLimitExceeded" }] } }, { status: 403 })
      : new Response(null, { status: 204 }))) as unknown as typeof fetch;
    await unlabelGmailMessages({ accessToken: "t", fetchImpl, messageIds: ["m1"], labelIds: ["L-a"], retryDelayMs: 0 });
    expect(calls).toBe(2);
  });

  it("keeps Gmail's own reason in the error text instead of always blaming the grant", async () => {
    const failing = (status: number, error: unknown) => vi.fn(async () => Response.json({ error }, { status })) as unknown as typeof fetch;
    await expect(unlabelGmailMessages({ accessToken: "t", fetchImpl: failing(403, { message: "User-rate limit exceeded", errors: [{ reason: "userRateLimitExceeded" }] }), messageIds: ["m1"], labelIds: ["L-a"], retryDelayMs: 0 }))
      .rejects.toThrow(/rate limit reached \(userRateLimitExceeded: User-rate limit exceeded\)/);
    await expect(unlabelGmailMessages({ accessToken: "t", fetchImpl: failing(403, { message: "Request had insufficient authentication scopes.", status: "PERMISSION_DENIED", errors: [{ reason: "insufficientPermissions" }] }), messageIds: ["m1"], labelIds: ["L-a"] }))
      .rejects.toThrow(/gmail\.modify permission .*insufficientPermissions: Request had insufficient authentication scopes/);
    expect(gmailErrorMessage(400, { error: { message: "Invalid id value", errors: [{ reason: "invalidArgument" }] } })).toBe("Gmail request failed (400): invalidArgument: Invalid id value.");
    expect(gmailErrorMessage(403, {})).toMatch(/gmail\.modify permission/);
    // Job Copilot's mail search (the Google connector) and Mail Copilot's client tell a rate limit apart from a missing grant too.
    const rateLimit = { message: "User-rate limit exceeded.", errors: [{ reason: "userRateLimitExceeded" }] };
    await expect(createGoogleConnector({ clientId: "c", fetchImpl: failing(403, rateLimit) }).searchMail("t", "", 3))
      .rejects.toThrow("Gmail search failed (403): User-rate limit exceeded.");
    const limited = failing(403, rateLimit);
    await expect(createGmailClient({ accessToken: "t", fetchImpl: limited, retryDelayMs: 0 }).profile()).rejects.toThrow(/rate limit reached/);
    expect(limited).toHaveBeenCalledTimes(4);
    await expect(createGmailClient({ accessToken: "t", fetchImpl: failing(403, { message: "Request had insufficient authentication scopes.", errors: [{ reason: "insufficientPermissions" }] }) }).profile())
      .rejects.toThrow(/needs full Gmail access/);
  });

  it("retries a Gmail 5xx answered as HTML and reports its status, not a JSON parse error", async () => {
    let calls = 0;
    const flaky = vi.fn(async () => (++calls === 1 ? new Response("<html>502 Bad Gateway</html>", { status: 502 })
      : Response.json({ emailAddress: "a@example.com", historyId: "9" }))) as unknown as typeof fetch;
    await expect(createGmailClient({ accessToken: "t", fetchImpl: flaky, retryDelayMs: 0 }).profile()).resolves.toEqual({ emailAddress: "a@example.com", historyId: "9" });
    const down = vi.fn(async () => new Response("<html>502 Bad Gateway</html>", { status: 502 })) as unknown as typeof fetch;
    await expect(createGmailClient({ accessToken: "t", fetchImpl: down, retryDelayMs: 0 }).profile()).rejects.toThrow("Gmail request failed (502).");
    expect(down).toHaveBeenCalledTimes(4);
  });

  it("maps gmail.modify to MAIL_ORGANIZE and accepts it in consent requests", () => {
    expect(connectorCapabilities("GOOGLE", ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.readonly"]).sort())
      .toEqual(["MAIL_COMPOSE", "MAIL_ORGANIZE", "MAIL_READ"]);
    expect(connectorCapabilitySchema.parse("MAIL_ORGANIZE")).toBe("MAIL_ORGANIZE");
    const url = new URL(createGoogleConnector({ clientId: "c" }).authorizeUrl({ redirectUri: "https://space.test/cb", state: "s", codeChallenge: "x".repeat(43),
      capabilities: ["MAIL_READ", "MAIL_ORGANIZE"] }));
    expect(url.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/gmail.modify");
  });
});

// Gmail's {from:x subject:"y"} group: any term may match; a query without one matches everything.
function gmailFinds(query: string, message: { from: string; subject: string }): boolean {
  const group = /\{(.*)\}/.exec(query)?.[1];
  return group === undefined || [...group.matchAll(/from:(\S+)|subject:"([^"]+)"/g)].some(([, from, subject]) => from ? message.from.toLowerCase().includes(from) : message.subject.toLowerCase().includes(subject!));
}

// A small Gmail: labels, messages with labelIds (a thread is its messages), metadata, full payloads, batch and thread modifies.
function fakeGmail(messages: Array<{ id: string; from: string; subject: string; minutesAgo: number; plain?: string; html?: string; threadId?: string; headers?: Record<string, string>; labelIds?: string[] }>, existingLabels: string[] = []) {
  const labels = [{ id: "INBOX", name: "INBOX" }, ...existingLabels.map((name, index) => ({ id: `Existing_${index}`, name }))];
  const state = new Map(messages.map((message) => [message.id, { ...message, labelIds: message.labelIds ?? ["INBOX"] }]));
  const modifies: Array<{ ids?: string[]; thread?: string; addLabelIds?: string[]; removeLabelIds?: string[] }> = [];
  type Stored = typeof state extends Map<string, infer V> ? V : never;
  const threadOf = (message: Stored) => message.threadId ?? message.id;
  const apply = (message: Stored, change: { addLabelIds?: string[]; removeLabelIds?: string[] }) => {
    const kept = message.labelIds.filter((label) => !(change.removeLabelIds ?? []).includes(label));
    message.labelIds = [...kept, ...(change.addLabelIds ?? []).filter((label) => !kept.includes(label))];
  };
  const headersOf = (message: Stored) => [{ name: "From", value: message.from }, { name: "Subject", value: message.subject }, ...Object.entries(message.headers ?? {}).map(([name, value]) => ({ name, value }))];
  const internalDate = (message: Stored) => String(Date.now() - message.minutesAgo * 60_000);
  const metadata = (message: Stored) => ({ id: message.id, threadId: threadOf(message), labelIds: message.labelIds, internalDate: internalDate(message), snippet: (message.plain ?? "").slice(0, 100), payload: { headers: headersOf(message) } });
  const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (path === "/labels" && method === "GET") return Response.json({ labels });
    if (path === "/labels") { const label = { id: `Label_${labels.length}`, name: body.name as string }; labels.push(label); return Response.json(label); }
    if (path.startsWith("/labels/") && method === "DELETE") { labels.splice(labels.findIndex((label) => label.id === decodeURIComponent(path.slice(8))), 1); return new Response(null, { status: 204 }); }
    if (path === "/messages/batchModify") {
      modifies.push(body);
      for (const id of body.ids as string[]) apply(state.get(id)!, body);
      return new Response(null, { status: 204 });
    }
    const threadModify = /^\/threads\/([^/]+)\/modify$/.exec(path);
    if (threadModify) {
      const threadId = decodeURIComponent(threadModify[1]!);
      modifies.push({ thread: threadId, ...body });
      for (const message of state.values()) if (threadOf(message) === threadId) apply(message, body);
      return Response.json({ id: threadId });
    }
    if (path === "/threads") {
      const labelId = url.searchParams.get("labelIds");
      return Response.json({ threads: [...new Set([...state.values()].filter((message) => !labelId || message.labelIds.includes(labelId)).map(threadOf))].map((id) => ({ id })) });
    }
    if (path.startsWith("/threads/")) {
      const threadId = decodeURIComponent(path.slice(9));
      return Response.json({ id: threadId, messages: [...state.values()].filter((message) => threadOf(message) === threadId).map(metadata) });
    }
    if (path === "/messages") {
      const query = url.searchParams.get("q") ?? "";
      return Response.json({ messages: [...state.values()].filter((message) => (!query.includes("in:inbox") || message.labelIds.includes("INBOX")) && gmailFinds(query, message)).map((message) => ({ id: message.id })) });
    }
    const message = state.get(decodeURIComponent(path.replace("/messages/", "")))!;
    if (url.searchParams.get("format") === "metadata") return Response.json(metadata(message));
    if (url.searchParams.get("format") === "minimal") return Response.json({ id: message.id, threadId: threadOf(message), labelIds: message.labelIds });
    const parts = message.html ? [{ mimeType: "text/html", body: { data: b64(message.html) } }] : [{ mimeType: "text/plain", body: { data: b64(message.plain ?? "") } }];
    return Response.json({ id: message.id, threadId: threadOf(message), internalDate: internalDate(message), payload: { mimeType: "multipart/alternative", headers: headersOf(message), parts } });
  }) as unknown as typeof fetch;
  return { fetchImpl, state, modifies, labels };
}

async function fixture(google: JobApplyGoogleAccess, gmailFetch: typeof fetch) {
  const root = await mkdtemp(join(tmpdir(), "space-job-apply-mail-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-job-apply-tests",
    SPACE_ARTIFACT_ROOT: root
  });
  const store = new InMemorySpaceStore();
  const app = await createApp({ store, config: { ...config, jobApplyRoot: join(root, "job-apply") }, jobApplyGoogle: google, jobApplyGmailFetch: gmailFetch, jobApplyMailClassify: fixtureClassify as unknown as TextClassify, jobApplyMailRead: fixtureRead, jobApplyMailTriage: false,
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  await app.inject({ method: "PATCH", url: "/api/user-settings", headers, payload: { dateTime: { timeZone: "Asia$1Jakarta" } } }); // the default zone is UTC since 6561e1f015
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Jobs", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Job Applications", mode: "JOB_APPLY", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!;
  return { app, store, pane, owner: room.ownerUserId as string, headers, agent: { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" } };
}

describe("job copilot mail triage", () => {
  it("gives a test invitation without a deadline the one its recruiter's mail of the same minute states", async () => {
    const gmail = fakeGmail([
      { id: "m-recruiter", from: "Sam <sam@acme-recruiting.example>", subject: "Your Acme interview journey starts here", minutesAgo: 30, plain: "Look for an email from HackerRank Chakra, please complete it within: 7 days" },
      { id: "m-invite", from: "Acme Hiring Team <support@hackerrankforwork.com>", subject: "Acme Frontend Engineer - React Assessment", minutesAgo: 30, plain: "You have been invited to take the test. Interview Duration: 65 minutes" }]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = {
      googleConfigured: true,
      async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; },
      async googleAccessToken() { return "gmail-token"; },
      async tool() { return { status: "COMPLETED", result: {} }; }
    };
    const { app, store, owner, headers, agent } = await fixture(google, gmail.fetchImpl);
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      const tracked = (await app.inject({ method: "POST", url: "/api/cli/job-apply/applications", headers: agent, payload: { company: "Acme", role: "Engineer", ats: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/1" } })).json().application as { id: string };
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${encodeURIComponent(tracked.id)}`, headers: agent, payload: { status: "FILLING" } });
      const pass = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(pass.json()).toMatchObject({ scanned: 2, actionNeeded: 1, other: 1 });
      const [task, ...others] = (await store.listTaskItems(owner, { page: 1, pageSize: 25 })).items;
      expect(others).toEqual([]);
      expect(task!.objective).toContain("Gmail thread: m-invite (me@gmail.com)");
      expect(task!.objective).toContain(", stated in Sam <sam@acme-recruiting.example> (thread m-recruiter); this mail states none");
      const due = Date.parse(/^Deadline: (\S+)/m.exec(task!.objective)![1]!);
      expect(Math.abs(due - (Date.now() - 30 * 60_000 + 7 * 86_400_000))).toBeLessThan(60_000);
    } finally {
      await app.close();
    }
  });

  it("keeps in Action needed only a step we owe: a booked interview goes under Interview, a closed task or a passed interview under Old Interview (operator 27/11)", async () => {
    const day = 24 * 60;
    const gmail = fakeGmail([
      { id: "m-closed", threadId: "t-closed", from: "Acme <jobs@acme.example>", subject: "Your interview", minutesAgo: 3 * day, plain: "Please pick a time.", labelIds: ["INBOX", "Existing_0"] },
      { id: "m-open", threadId: "t-open", from: "Beta <jobs@beta.example>", subject: "Take the test", minutesAgo: 3 * day, plain: "Please take the test.", labelIds: ["INBOX", "Existing_0"] },
      { id: "m-booked", threadId: "t-booked", from: "Gamma <jobs@gamma.example>", subject: "Interview booked", minutesAgo: 2 * day, plain: "See you then.", labelIds: ["INBOX", "Existing_0"] },
      { id: "m-done", threadId: "t-done", from: "Delta <jobs@delta.example>", subject: "Interview", minutesAgo: 5 * day, plain: "Confirmed.", labelIds: ["Existing_1"] }
    ], ["Job Applications/Action needed", "Interview"]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = { googleConfigured: true, async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; }, async googleAccessToken() { return "gmail-token"; }, async tool() { return { status: "COMPLETED", result: {} }; } };
    const { app, store, owner, headers, agent } = await fixture(google, gmail.fetchImpl);
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      const task = (threadId: string, status: "OPEN" | "DONE") => store.upsertTaskItem({ ownerUserId: owner, title: `Interview: ${threadId}`, status, source: "AGENT",
        objective: `Interview: ${threadId}\nDeadline: not stated\nGmail thread: ${threadId} (me@gmail.com)` });
      await task("t-closed", "DONE");
      await task("t-open", "OPEN");
      const booked = await task("t-booked", "OPEN");
      const service = appointmentsFor(store)!;
      const filled = { format: "PHONE", timing: "FIXED", location: "+30 210 000 0000", notes: ["WHAT IT IS: an interview.", "HOW TO JOIN: the phone.", "ACCOUNT: no sign-in.", "WHY IT MATTERS: the next step.",
        "WHAT YOU NEED: the CV.", "SOURCE: the mail thread."].join("\n") } as const;
      await service.add(owner, { title: "Gamma interview", startsAt: new Date(Date.now() + 86_400_000).toISOString(), kind: "INTERVIEW", sourceRef: booked.id, ...filled });
      await service.add(owner, { title: "Delta interview", startsAt: new Date(Date.now() - 86_400_000).toISOString(), kind: "INTERVIEW", sourceRef: "gmail:me@gmail.com:t-done", ...filled });
      await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      const label = (name: string) => gmail.labels.find((entry) => entry.name === name)!.id;
      expect(gmail.state.get("m-open")!.labelIds).toEqual(["INBOX", label("Job Applications/Action needed")]);
      expect(gmail.state.get("m-booked")!.labelIds).toEqual(["INBOX", label("Interview")]);
      expect(gmail.state.get("m-closed")!.labelIds).toEqual([label("Old Interview")]);
      expect(gmail.state.get("m-done")!.labelIds).toEqual([label("Old Interview")]);
      const events = (await app.inject({ method: "GET", url: "/api/job-apply/events?limit=50", headers })).json();
      expect(JSON.stringify(events)).toContain("Filed 1 thread under Interview and 2 under Old Interview from me@gmail.com");
    } finally {
      await app.close();
    }
  });

  it("announces a booked interview's mail once: filed under Interview it is ours, so the next pass skips it (operator 4/12, ScaleWiser x12)", async () => {
    const gmail = fakeGmail([{ id: "m-scalewiser", threadId: "t-scalewiser", from: "ScaleWiser (via Calendly) <notifications@calendly.com>", minutesAgo: 60,
      subject: "Confirmed: ScaleWiser with ScaleWiser on Monday, December 7, 2026", plain: "A new event has been scheduled. Please join the interview on Monday, December 7, 2026 at 10:00." }],
    ["Job Applications/Action needed", "Interview"]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = { googleConfigured: true, async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; }, async googleAccessToken() { return "gmail-token"; }, async tool() { return { status: "COMPLETED", result: {} }; } };
    const { app, store, owner, headers, agent } = await fixture(google, gmail.fetchImpl);
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      await appointmentsFor(store)!.add(owner, { title: "ScaleWiser interview", startsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), kind: "INTERVIEW",
        sourceRef: "gmail:me@gmail.com:t-scalewiser", format: "LIVE_HUMAN_VIDEO", timing: "FIXED", location: "https://meet.example/scalewiser", notes: ["WHAT IT IS: an interview.",
          "HOW TO JOIN: the link.", "ACCOUNT: no sign-in.", "WHY IT MATTERS: the next step.", "WHAT YOU NEED: the CV.", "SOURCE: the mail thread."].join("\n") });
      const announced = async () => JSON.stringify((await app.inject({ method: "GET", url: "/api/job-apply/events?limit=50", headers })).json()).split("Action needed: Confirmed: ScaleWiser").length - 1;
      expect((await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} })).json()).toMatchObject({ actionNeeded: 1 });
      expect(gmail.state.get("m-scalewiser")!.labelIds).toEqual(["INBOX", gmail.labels.find((entry) => entry.name === "Interview")!.id]);
      expect(await announced()).toBe(1);
      for (let pass = 0; pass < 3; pass += 1) expect((await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} })).json()).toMatchObject({ scanned: 0, actionNeeded: 0 });
      expect(await announced()).toBe(1);
    } finally {
      await app.close();
    }
  });

  it("puts an AI interview mail in Appointments by itself, tries again when unread, and never brings a cancelled one back (operator 23/12, hirelo1)", async () => {
    const gmail = fakeGmail(["Realm Lab", "Cortex Lab"].map((name, index) => ({ id: `m-${index}`, threadId: `t-${index}`, from: "Support <no-reply@ashbyhq.com>", subject: `${name} AI interview`, minutesAgo: 30,
      plain: "You are invited to an AI interview. This interview link will expire in 48 hours." })));
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = { googleConfigured: true, async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; }, async googleAccessToken() { return "gmail-token"; }, async tool() { return { status: "COMPLETED", result: {} }; } };
    const { app, store, owner, headers, agent } = await fixture(google, gmail.fetchImpl);
    const said = { time: "ALONE_UNTIL", format: "AI_INTERVIEW", minutes: 30, title: "Lab AI interview", what: "An AI interview.\nSOURCE: elsewhere", why: "The next step.", prepare: "A camera.", confidence: 0.95 };
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      const service = appointmentsFor(store)!;
      const pass = async () => { await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} }); return (await service.list(owner, "all")).appointments; };
      // Realm Lab's mail is read in the first pass, Cortex Lab's only in the second.
      bookingAnswer.mockImplementation((text) => text.includes("Realm Lab") ? said : null);
      const [first, ...none] = await pass();
      expect(none).toEqual([]);
      expect(first).toMatchObject({ title: "Lab AI interview", kind: "INTERVIEW", format: "AI_INTERVIEW", timing: "FLEXIBLE", status: "UPCOMING", sourceRef: expect.stringMatching(/^task:/),
        location: "https://mail.google.com/mail/?authuser=me%40gmail.com#all/t-0", notes: expect.stringContaining("An AI interview. SOURCE: elsewhere\n") });
      expect(Math.abs(Date.parse(first!.deadlineAt!) - (Date.now() - 30 * 60_000 + 2 * 86_400_000))).toBeLessThan(60_000);
      expect(JSON.stringify((await app.inject({ method: "GET", url: "/api/job-apply/events?limit=50", headers })).json())).toContain(`already in Appointments, ${first!.id}: no card for the operator`);
      bookingAnswer.mockImplementation(() => said);
      const both = await pass();
      expect(both).toHaveLength(2);
      expect(new Set(both.map((item) => item.startsAt)).size).toBe(2);
      await service.update(owner, first!.id, { status: "CANCELLED" });
      expect((await pass()).map((item) => item.status).sort()).toEqual(["CANCELLED", "UPCOMING"]);
    } finally {
      bookingAnswer.mockImplementation(() => null);
      await app.close();
    }
  });

  it("leaves a job alert in the inbox with no label, task or notice, and takes Action needed off an alert filed there earlier (OpenCoach, 28/10)", async () => {
    const gmail = fakeGmail([
      { id: "m-alert", from: "OpenCoach Alert <alert@opencoach.example>", subject: "New job: Python Infrastructure Engineer - LLM Training & Agent Tooling [AS-L]", minutesAgo: 30,
        plain: "OpenCoach: a new job matches your profile. Please complete a short coding test to qualify. Apply now.", headers: { "List-Unsubscribe": "<https://opencoach.example/unsubscribe>" } },
      { id: "m-alert-earlier", from: "OpenCoach Alert <alert@opencoach.example>", subject: "New job: Backend Coding Task and Verifier Specialist", minutesAgo: 240,
        plain: "OpenCoach: Backend Coding Task and Verifier Specialist. Please complete the coding challenge when you apply.", labelIds: ["Existing_0"] }
    ], ["Job Applications/Action needed"]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = {
      googleConfigured: true,
      async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; },
      async googleAccessToken() { return "gmail-token"; },
      async tool() { return { status: "COMPLETED", result: {} }; }
    };
    const { app, store, owner, headers, agent } = await fixture(google, gmail.fetchImpl);
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      // The operator applied to OpenCoach, so its alerts reach the triage as the company's mail.
      await app.inject({ method: "POST", url: "/api/cli/job-apply/applications", headers: agent, payload: { company: "OpenCoach", role: "Engineer", ats: "other", url: "https://opencoach.example/jobs/1" } }).then(async (created) => {
        await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${encodeURIComponent(created.json().application.id as string)}`, headers: agent, payload: { status: "FILLING" } });
      });
      const pass = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(pass.json()).toMatchObject({ scanned: 1, actionNeeded: 0, other: 1 });
      expect(gmail.labels.some((label) => label.name === "Job Applications/Other")).toBe(false);
      expect(gmail.state.get("m-alert")!.labelIds).toEqual(["INBOX"]);
      expect(gmail.state.get("m-alert-earlier")!.labelIds).toEqual([]);
      expect((await store.listTaskItems(owner, { page: 1, pageSize: 25 })).items).toEqual([]);
      const mail = await app.inject({ method: "GET", url: "/api/job-apply/events?limit=50", headers });
      expect(JSON.stringify(mail.json())).not.toContain("Action needed:");
    } finally {
      await app.close();
    }
  });

  it("records a job offer once, across restarts too, and leaves it in the inbox with no label, task or needs-you", async () => {
    const gmail = fakeGmail([{ id: "m-offer", from: "Acme Talent <talent@acme.com>", subject: "Welcome to Acme", minutesAgo: 30, plain: "We are pleased to offer you the role. The contract is attached." }]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google = { googleConfigured: true, googleAccounts: async () => [{ email: "me@gmail.com", capabilities }], googleCapabilities: async () => capabilities, googleAccessToken: async () => "gmail-token" };
    const repository = new InMemoryJobApplyRepository(), store = new InMemorySpaceStore(), owner = "user:operator";
    // A new service on the same records is what a restart leaves.
    const pass = () => createJobApplyService({ repository, store, crypto: {}, artifactRoot: "/nonexistent", jobApplyRoot: "/nonexistent", mailboxes: {}, google: () => google,
      gmailFetch: gmail.fetchImpl, classify: fixtureClassify } as never).triageMail(owner);
    await repository.upsertProfile(owner, { googleEmail: "me@gmail.com" });
    await repository.createApplication({ ownerUserId: owner, paneId: null, company: "Acme", role: "Engineer", ats: "other", url: "https://acme.com/jobs/1", status: "SUBMITTED", notes: null } as never);
    expect(await pass()).toMatchObject({ scanned: 1, actionNeeded: 0, other: 1 });
    expect(await pass()).toMatchObject({ scanned: 1, other: 1 });
    expect(gmail.state.get("m-offer")!.labelIds).toEqual(["INBOX"]);
    expect((await store.listTaskItems(owner, { page: 1, pageSize: 25 })).items).toEqual([]);
    expect(await repository.listEvents(owner, { types: ["MAIL"] })).toMatchObject([{ message: "Job offer from Acme Talent: Welcome to Acme",
      payload: { category: "OFFER", messageId: "m-offer", from: "Acme Talent <talent@acme.com>" } }]);
  });

  it("clears a backlog of receipts from companies' own domains in one pass and leaves mail that is not about a job", async () => {
    const receipts = Array.from({ length: 40 }, (_, index) => ({ id: `m-r${index}`, from: `Company${index} <careers@company${index}.example>`, subject: `Thank you for applying to Company${index}`,
      minutesAgo: 60 + index, plain: `We received your application for the Software Engineer role at Company${index}.` }));
    const gmail = fakeGmail([...receipts,
      { id: "m-code", from: "no-reply@us.greenhouse-mail.io", subject: "Security code for your application to Acme", minutesAgo: 180, plain: "Paste this code: AB12cd34" },
      { id: "m-bank", from: "Bank <noreply@bank.example>", subject: "Your application is approved", minutesAgo: 30, plain: "Your credit card application is approved." }]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = {
      googleConfigured: true,
      async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; },
      async googleAccessToken() { return "gmail-token"; },
      async tool() { return { status: "COMPLETED", result: {} }; }
    };
    const { app, headers, agent } = await fixture(google, gmail.fetchImpl);
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      const pass = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(pass.json()).toEqual({ accounts: ["me@gmail.com"], scanned: 42, confirmations: 41, rejections: 0, actionNeeded: 0, other: 1, skipped: 0, digests: 0 });
      const confirmations = gmail.labels.find((entry) => entry.name === "Job Applications/Confirmations")!.id;
      for (const id of [...receipts.map((receipt) => receipt.id), "m-code"]) expect(gmail.state.get(id)!.labelIds).toEqual([confirmations]);
      expect(gmail.state.get("m-bank")!.labelIds).toEqual(["INBOX"]);
    } finally {
      await app.close();
    }
  });

  it("files application mail once, a thread under one label: receipts, stale codes and rejections archived, test and interview requests kept and announced, other mail left quietly with no label", async () => {
    const gmail = fakeGmail([
      { id: "m-receipt", from: "Greenhouse <no-reply@us.greenhouse-mail.io>", subject: "Thank you for applying to Acme", minutesAgo: 90, plain: "Your application has been received." },
      { id: "m-old-code", from: "no-reply@us.greenhouse-mail.io", subject: "Security code for your application to Acme", minutesAgo: 180, plain: "Paste this code: AB12cd34" },
      { id: "m-new-code", from: "no-reply@us.greenhouse-mail.io", subject: "Security code for your application to Acme", minutesAgo: 5, plain: "Paste this code: ZZ12cd34" },
      { id: "m-reject", from: "Acme Recruiting <recruiting@acme.com>", subject: "Your application to Acme", minutesAgo: 60, plain: "Unfortunately, we will not be moving forward." },
      // Newest first, as Gmail lists them: the "completed" mail closes the thread's test task the invitation opens.
      { id: "m-done", threadId: "t-ledgora", from: "CodeSignal <no-reply@codesignal.com>", subject: "Ledgora Frontend Challenge completed", minutesAgo: 15, plain: "Thank you for completing the Ledgora Frontend Challenge assessment." },
      { id: "m-codesignal", threadId: "t-ledgora", from: "CodeSignal <no-reply@codesignal.com>", subject: "Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal", minutesAgo: 40, html: codeSignalHtml },
      { id: "m-interview", from: "Acme <no-reply@ashbyhq.com>", subject: "Interview with Acme", minutesAgo: 20, plain: "Please select a time for your interview." },
      { id: "m-survey", from: "Acme Talent <talent@acme.com>", subject: "Your experience at Acme", minutesAgo: 25, plain: "As you recently applied to the Engineer role, we'd appreciate you letting us know how it went." },
      { id: "m-other", from: "deals@shop.example", subject: "Big sale", minutesAgo: 10, plain: "50% off" },
      { id: "m-alert", from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>", subject: "New jobs similar to Software Engineer at Acme", minutesAgo: 30 },
      { id: "m-hiring", from: "LinkedIn <jobs-noreply@linkedin.com>", subject: "Ledgera is hiring in Gen AI", minutesAgo: 35 },
      { id: "m-board", from: "JobsDB <noreply@jobsdb.com>", subject: "Job alerts - Jakarta", minutesAgo: 45 },
      { id: "m-news", from: "LinkedIn News <news@linkedin.com>", subject: "Top stories this week", minutesAgo: 50 }
    ]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_COMPOSE", "CALENDAR"];
    const google: JobApplyGoogleAccess = {
      googleConfigured: true,
      async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; },
      async googleAccessToken(_owner, _email, capability) { if (!capabilities.includes(capability)) throw new Error("not allowed"); return "gmail-token"; },
      async tool() { return { status: "COMPLETED", result: {} }; }
    };
    const { app, store, pane, owner, headers, agent } = await fixture(google, gmail.fetchImpl);
    const tasks = async () => (await store.listTaskItems(owner, { page: 1, pageSize: 25 })).items.map((task) => `${task.status} ${task.title}`).sort();
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      // An older application of the same company: mail links to the newest one (the oldest won before 2026-10-27).
      const older = (await app.inject({ method: "POST", url: "/api/cli/job-apply/applications", headers: agent, payload: { company: "Acme", role: "Old role", ats: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/0" } })).json().application as { id: string };
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${encodeURIComponent(older.id)}`, headers: agent, payload: { status: "FILLING" } });
      await new Promise((resolve) => setTimeout(resolve, 5));
      const started = await app.inject({ method: "POST", url: "/api/cli/job-apply/applications", headers: agent, payload: { company: "Acme", role: "Engineer", ats: "greenhouse", url: "https://job-boards.greenhouse.io/acme/jobs/1" } });
      const application = started.json().application as { id: string };
      await app.inject({ method: "PATCH", url: `/api/cli/job-apply/applications/${encodeURIComponent(application.id)}`, headers: agent, payload: { status: "FILLING" } });

      // Without the organize grant nothing is touched.
      const before = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(before.json()).toEqual({ accounts: [], scanned: 0, confirmations: 0, rejections: 0, actionNeeded: 0, other: 0, skipped: 0, digests: 0 });
      expect(gmail.modifies).toEqual([]);
      const refused = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/organize", headers: agent, payload: { messageIds: ["m-other"], category: "CONFIRMATION" } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain("has not allowed organizing mail");

      capabilities.push("MAIL_ORGANIZE");
      const first = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(first.statusCode, first.body).toBe(200);
      expect(first.json()).toEqual({ accounts: ["me@gmail.com"], scanned: 9, confirmations: 3, rejections: 1, actionNeeded: 2, other: 2, skipped: 1, digests: 3 });
      const label = (name: string) => gmail.labels.find((entry) => entry.name === name)!.id;
      expect(gmail.labels.map((entry) => entry.name)).toEqual(["INBOX", "Job Applications", "Job Applications/Confirmations", "Job Applications/Rejections", "Job Applications/Action needed",
        "Interview", "Old Interview"]);
      expect(gmail.state.get("m-receipt")!.labelIds).toEqual([label("Job Applications/Confirmations")]);
      expect(gmail.state.get("m-old-code")!.labelIds).toEqual([label("Job Applications/Confirmations")]);
      expect(gmail.state.get("m-done")!.labelIds).toEqual([label("Job Applications/Confirmations")]);
      expect(gmail.state.get("m-reject")!.labelIds).toEqual([label("Job Applications/Rejections")]);
      // One label a thread, as its newest mail says: the completed test files the whole Ledgora thread under Confirmations.
      expect(gmail.state.get("m-codesignal")!.labelIds).toEqual([label("Job Applications/Confirmations")]);
      expect(gmail.state.get("m-interview")!.labelIds).toEqual(["INBOX", label("Job Applications/Action needed")]);
      expect(gmail.state.get("m-survey")!.labelIds).toEqual(["INBOX"]);
      expect(gmail.state.get("m-new-code")!.labelIds).toEqual(["INBOX"]);
      expect(gmail.state.get("m-other")!.labelIds).toEqual(["INBOX"]);
      // Job-alert digests leave the inbox without a label; LinkedIn News and the shop mail stay.
      for (const id of ["m-alert", "m-hiring", "m-board"]) expect(gmail.state.get(id)!.labelIds).toEqual([]);
      expect(gmail.state.get("m-news")!.labelIds).toEqual(["INBOX"]);

      const events = (await app.inject({ method: "GET", url: `/api/job-apply/events?paneId=${encodeURIComponent(pane.id)}&limit=50`, headers })).json().events as Array<{ type: string; message: string; applicationId: string | null; payload: Record<string, unknown> }>;
      const mail = events.filter((event) => event.type === "MAIL");
      expect(mail.map((event) => event.message).sort()).toEqual([
        "Action needed: Interview with Acme from Acme. Task: Interview: Interview with Acme, deadline not stated (no date, time or \"within/valid for N hours/days\" in this mail and Acme's other mail within the hour: find the deadline in the thread and record it)",
        // The invitation's October 20 deadline is older than the fake mail's date, so it does not count.
        "Action needed: Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal from CodeSignal. Task: Test: Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal, deadline not stated (no date, time or \"within/valid for N hours/days\" in this mail: find the deadline in the thread and record it)",
        "Archived 3 confirmations and 1 rejection and 3 job alerts from me@gmail.com under Job Applications",
        "Rejection email from Acme Recruiting: Your application to Acme"
      ]);
      expect(mail.find((event) => event.message.startsWith("Rejection"))!.applicationId).toBe(application.id);
      expect(mail.find((event) => event.message.startsWith("Action needed: Interview"))!.payload).toMatchObject({ category: "ACTION_NEEDED", from: "no-reply@ashbyhq.com", sender: "Acme", messageId: "m-interview" });
      expect(mail.find((event) => event.message.startsWith("Rejection"))!.payload).toMatchObject({ category: "REJECTION", from: expect.stringContaining("@"), sender: "Acme Recruiting" });
      // One reminder task per test or interview thread, none for the mail no rule placed; the completed test's task is done.
      expect(await tasks()).toEqual(["DONE Test: Ledgora invited you to take Ledgora Frontend Challenge Assessment on CodeSignal, deadline not stated", "OPEN Interview: Interview with Acme, deadline not stated"]);
      // No mail body is stored in an event.
      expect(JSON.stringify(mail)).not.toContain("Please select a time");

      // A second pass finds nothing new: labelled mail and the survey no rule placed are skipped, and the fresh code is still left alone.
      const modifiesBefore = gmail.modifies.length, asksBefore = fixtureClassify.mock.calls.length;
      const second = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(second.json()).toEqual({ accounts: ["me@gmail.com"], scanned: 1, confirmations: 0, rejections: 0, actionNeeded: 0, other: 0, skipped: 1, digests: 0 });
      expect(gmail.modifies.length).toBe(modifiesBefore);
      // Mail that stays in the inbox was asked once (Φ3 (25)).
      expect(fixtureClassify.mock.calls.length).toBe(asksBefore);
      const eventsAfter = (await app.inject({ method: "GET", url: `/api/job-apply/events?paneId=${encodeURIComponent(pane.id)}&limit=50`, headers })).json().events as Array<{ type: string }>;
      expect(eventsAfter.filter((event) => event.type === "MAIL")).toHaveLength(4);

      // The agent files what the rules missed; action-needed mail stays in the inbox unless archive is true.
      const organized = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/organize", headers: agent, payload: { messageIds: ["m-other"], category: "ACTION_NEEDED" } });
      expect(organized.json()).toEqual({ account: "me@gmail.com", category: "ACTION_NEEDED", label: "Job Applications/Action needed", organized: 1, archived: false });
      expect(gmail.state.get("m-other")!.labelIds).toEqual(["INBOX", label("Job Applications/Action needed")]);
      // The next pass backfills a task for mail filed as Action needed outside the triage.
      expect((await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} })).statusCode).toBe(200);
      expect(await tasks()).toContain("OPEN Interview: Big sale, deadline not stated");
      expect((await store.listTaskItems(owner, { page: 1, pageSize: 25 })).items).toHaveLength(3);
      // The copilot records the deadline it read; an unknown thread is a 404.
      const deadline = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/deadline", headers: agent, payload: { threadId: "m-interview", dueAt: "2026-11-03T10:00:00+07:00" } });
      expect(deadline.json()).toMatchObject({ title: "Interview: Interview with Acme, Tue 3 Nov 10:00 GMT+7" });
      expect((await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/deadline", headers: agent, payload: { threadId: "nope", dueAt: "2026-11-03T10:00:00+07:00" } })).statusCode).toBe(404);
      // Mail filed by mistake loses the Job Applications labels only; the inbox stays as it is.
      const unfiled = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/organize", headers: agent, payload: { messageIds: ["m-other"], category: "NONE" } });
      expect(unfiled.json()).toEqual({ account: "me@gmail.com", category: "NONE", label: null, organized: 1, archived: false });
      expect(gmail.state.get("m-other")!.labelIds).toEqual(["INBOX"]);
      expect(gmail.modifies.at(-1)).toEqual({ thread: "m-other", removeLabelIds: [label("Job Applications/Confirmations"), label("Job Applications/Rejections"), label("Job Applications/Action needed"),
        label("Interview"), label("Old Interview")] });
      // NONE + archive: plain archive, the Job Applications labels go too.
      const archivedNone = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/organize", headers: agent, payload: { messageIds: ["m-other"], category: "NONE", archive: true } });
      expect(archivedNone.json()).toEqual({ account: "me@gmail.com", category: "NONE", label: null, organized: 1, archived: true });
      expect(gmail.modifies.at(-1)).toEqual({ thread: "m-other", removeLabelIds: ["INBOX", label("Job Applications/Confirmations"), label("Job Applications/Rejections"), label("Job Applications/Action needed"),
        label("Interview"), label("Old Interview")] });
      expect(gmail.state.get("m-other")!.labelIds).toEqual([]);
      // ACTION_NEEDED + archive: the label stays, the inbox goes.
      const archivedAction = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/organize", headers: agent, payload: { messageIds: ["m-new-code"], category: "ACTION_NEEDED", archive: true } });
      expect(archivedAction.json()).toEqual({ account: "me@gmail.com", category: "ACTION_NEEDED", label: "Job Applications/Action needed", organized: 1, archived: true });
      expect(gmail.modifies.at(-1)).toEqual({ thread: "m-new-code", addLabelIds: [label("Job Applications/Action needed")], removeLabelIds: ["INBOX", label("Job Applications/Confirmations"), label("Job Applications/Rejections"),
        label("Interview"), label("Old Interview")] });
      expect(gmail.state.get("m-new-code")!.labelIds).toEqual([label("Job Applications/Action needed")]);
      const invalid = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/organize", headers: agent, payload: { messageIds: ["m-other"], category: "SPAM" } });
      expect(invalid.statusCode).toBe(422);
    } finally {
      await app.close();
    }
  });
  it("repairs the mail filed before 3/11 once: Other's threads re-read and filed under one label, two-label threads keep one, the empty Other label deleted", async () => {
    const gmail = fakeGmail([
      // Kelpie (2/11): filed as Other by the triage, then Rejections by the Mail Copilot.
      { id: "m-kelpie", from: "Kelpie <no-reply@kelpie.example>", subject: "An update on your application", minutesAgo: 600, labelIds: ["INBOX", "Existing_0", "Existing_1"],
        plain: "After careful consideration, we've decided not to move ahead with your candidacy at this stage." },
      { id: "m-question", from: "Acme <no-reply@ashbyhq.com>", subject: "Quick question", minutesAgo: 700, labelIds: ["INBOX", "Existing_0"], plain: "Could you tell us your current notice period?" },
      { id: "m-receipt", from: "Acme <no-reply@ashbyhq.com>", subject: "Thanks for applying to Acme", minutesAgo: 800, labelIds: ["Existing_0"], plain: "We received your application." },
      { id: "m-two", from: "Acme <no-reply@ashbyhq.com>", subject: "Hello", minutesAgo: 900, labelIds: ["INBOX", "Existing_1", "Existing_2"], plain: "Hello there." },
      { id: "m-trash", from: "Acme <no-reply@ashbyhq.com>", subject: "Old", minutesAgo: 1000, labelIds: ["TRASH", "Existing_0"], plain: "Old mail." }
    ], ["Job Applications/Other", "Job Applications/Rejections", "Job Applications/Confirmations"]);
    const capabilities: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE"];
    const google: JobApplyGoogleAccess = {
      googleConfigured: true,
      async googleAccounts() { return [{ email: "me@gmail.com", capabilities }]; },
      async googleCapabilities() { return capabilities; },
      async googleAccessToken() { return "gmail-token"; },
      async tool() { return { status: "COMPLETED", result: {} }; }
    };
    const { app, pane, headers, agent } = await fixture(google, gmail.fetchImpl);
    try {
      expect((await app.inject({ method: "PUT", url: "/api/job-apply/google", headers, payload: { email: "me@gmail.com" } })).statusCode).toBe(200);
      const pass = await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      expect(pass.statusCode, pass.body).toBe(200);
      expect(gmail.state.get("m-kelpie")!.labelIds).toEqual(["Existing_1"]);
      expect(gmail.state.get("m-question")!.labelIds).toEqual(["INBOX"]);
      expect(gmail.state.get("m-receipt")!.labelIds).toEqual(["Existing_2"]);
      expect(gmail.state.get("m-two")!.labelIds).toEqual(["INBOX", "Existing_1"]);
      expect(gmail.state.get("m-trash")!.labelIds).toEqual(["TRASH"]);
      expect(gmail.labels.map((label) => label.name)).not.toContain("Job Applications/Other");
      // Only the label went: every message is still there, and nothing but the label was deleted.
      expect(gmail.state.size).toBe(5);
      const deletes = vi.mocked(gmail.fetchImpl).mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => String(url).replace(/^.*\/users\/me/, ""));
      expect(deletes).toEqual(["/labels/Existing_0"]);
      const events = (await app.inject({ method: "GET", url: `/api/job-apply/events?paneId=${encodeURIComponent(pane.id)}&limit=50`, headers })).json().events as Array<{ type: string; message: string; payload: Record<string, unknown> }>;
      const cleanups = events.filter((event) => event.payload.category === "CLEANUP");
      expect(cleanups.map((event) => [event.type, event.message])).toEqual([["MAIL",
        "Cleaned the Job Applications labels of me@gmail.com: 4 threads under Other, 1 under two or more labels; filed 1 → Rejections, 1 → Confirmations; 1 left where they were without a label; 1 kept their newest label; 1 in the trash or spam lost Other. Deleted the empty label Job Applications/Other (no mail deleted)."]]);
      expect(cleanups[0]!.payload).toMatchObject({ account: "me@gmail.com", other: 4, multiLabel: 1, rejections: 1, confirmations: 1, actionNeeded: 0, unlabelled: 1, kept: 1, trashOrSpam: 1, otherDeleted: true });
      // Once Other is gone the repair never runs again.
      await app.inject({ method: "POST", url: "/api/cli/job-apply/mail/triage", headers: agent, payload: {} });
      const after = (await app.inject({ method: "GET", url: `/api/job-apply/events?paneId=${encodeURIComponent(pane.id)}&limit=50`, headers })).json().events as Array<{ payload: Record<string, unknown> }>;
      expect(after.filter((event) => event.payload.category === "CLEANUP")).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});
