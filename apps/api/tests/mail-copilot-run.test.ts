import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { noteOperatorPaneInput } from "../src/queue-operator-grants.js";
import { InMemorySpaceStore, makeSpaceId, SpaceEventBus } from "@space/runtime";
import { InMemoryMailCopilotRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { defaultMailCopilotPaneMetadata, eventSchema, mailCopilotReportRequestSchema, mailSubjectKey, type ConnectorCapability, type Event, type MailCopilotEvent, type MailCopilotRun, type NousProgram, type Pane } from "@space/contracts";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { reviewDraftFile } from "../src/nous/files.js";
import { createMailCopilotService, type MailCopilotGoogleAccess } from "../src/mail-copilot/service.js";
import { createMailCopilotKickoff } from "../src/mail-copilot/kickoff.js";
import { notifyMailCopilotEvent } from "../src/mail-copilot/notify.js";
import { createNotificationService } from "../src/notifications/service.js";
import { buildCliAgentBootstrapMarkdown, SINGLE_MAIL_HINT } from "../src/agent-bootstrap.js";
import { gmailWebNote } from "../src/cli-browser-bridge-routes.js";

import type { RoomPaneObservation } from "../src/room-pane-control.js";
import type { TextClassify } from "../src/text-classifier.js";
import { NO_REPLY, ruleRead } from "./support/text-read-fake.js";
import { statedByDefault } from "./support/stated-asks.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.restoreAllMocks();
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
interface FakeMessage { /** Gmail's INBOX list names it although no message carries INBOX. */ ghost?: boolean; id: string; threadId: string; from: string; to?: string; subject: string; minutesAgo: number; labelIds: string[]; plain: string; headers?: Array<{ name: string; value: string }>; files?: Array<{ id: string; filename: string; mimeType: string; data: string }> }

/** The smallest Gmail an agent run needs: inbox threads, one thread, modify, send, drafts; records every write. */
function fakeGmail(token: string, inbox: FakeMessage[], aliases: string[] = []) {
  const writes: Array<{ path: string; body: Record<string, unknown> | null }> = [];
  // Each draft's current message: Gmail gives an edited draft a new one.
  const draftMessages = new Map([["draft-1", "draft-msg-1"]]);
  const deletedDrafts: string[] = [];
  const full = (message: FakeMessage) => ({ id: message.id, threadId: message.threadId, labelIds: message.labelIds, internalDate: String(Date.now() - message.minutesAgo * 60_000), snippet: message.plain.slice(0, 80),
    payload: { mimeType: "multipart/alternative", headers: [{ name: "From", value: message.from }, { name: "To", value: message.to ?? "Me <me@gmail.com>" }, { name: "Subject", value: message.subject }, { name: "Message-ID", value: `<${message.id}@mail.example>` },
      { name: "Date", value: new Date(Date.now() - message.minutesAgo * 60_000).toUTCString() }, ...(message.headers ?? [])], parts: [{ mimeType: "text/plain", body: { data: b64(message.plain) } }, { mimeType: "text/html", body: { data: b64(`<p>${message.plain}</p>`) } },
      ...(message.files ?? []).map((file) => ({ mimeType: file.mimeType, filename: file.filename, body: { attachmentId: file.id, size: Buffer.byteLength(file.data) } }))] } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if ((init?.headers as Record<string, string>)?.authorization !== `Bearer ${token}`) return Response.json({ error: { message: "bad token" } }, { status: 401 });
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    if (init?.method === "POST") writes.push({ path, body });
    if (path === "/profile") return Response.json({ emailAddress: "me@gmail.com", historyId: "1" });
    if (path === "/labels") return Response.json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_1", name: "Invoices", type: "user" }, { id: "Label_2", name: "Friends", type: "user" }, { id: "Label_3", name: "Job Applications/Interviews", type: "user" }, { id: "Label_4", name: "Job Applications/Action needed", type: "user" }] });
    if (path === "/labels/INBOX") return Response.json({ id: "INBOX", threadsUnread: 1, threadsTotal: new Set(inbox.filter((message) => message.labelIds.includes("INBOX")).map((message) => message.threadId)).size });
    if (path === "/threads") return Response.json({ threads: [...new Set(inbox.filter((message) => message.ghost || message.labelIds.includes(url.searchParams.get("labelIds") ?? "INBOX")).sort((a, b) => a.minutesAgo - b.minutesAgo).map((message) => message.threadId))].map((id) => ({ id })) });
    const thread = /^\/threads\/([^/]+)$/.exec(path);
    if (thread) return Response.json({ id: thread[1], messages: inbox.filter((message) => message.threadId === thread[1]).map(full) });
    if (/^\/threads\/[^/]+\/(modify|trash)$/.test(path)) return Response.json({ id: path.split("/")[2] });
    if (path === "/settings/sendAs") return Response.json({ sendAs: [{ sendAsEmail: "me@gmail.com", isPrimary: true, isDefault: true }, ...aliases.map((sendAsEmail) => ({ sendAsEmail, verificationStatus: "accepted" }))] });
    if (path === "/messages/send") return Response.json({ id: `sent-${writes.length}`, threadId: (body as { threadId?: string }).threadId ?? "thread-new" });
    const part = /^\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(path);
    if (part) { const file = inbox.find((entry) => entry.id === part[1])?.files?.find((entry) => entry.id === part[2]); return file ? Response.json({ data: b64(file.data) }) : Response.json({ error: { message: "nope" } }, { status: 404 }); }
    if (path === "/messages") { const from = /^from:(\S+)$/.exec(url.searchParams.get("q") ?? "")?.[1]; return Response.json({ messages: inbox.filter((entry) => from && entry.from.toLowerCase().includes(from)).sort((a, b) => a.minutesAgo - b.minutesAgo).map(({ id }) => ({ id })) }); }
    const message = /^\/messages\/([^/]+)$/.exec(path);
    if (message) { const row = inbox.find((entry) => entry.id === message[1]); return row ? Response.json(full(row)) : Response.json({ error: { message: "nope" } }, { status: 404 }); }
    if (path === "/drafts") return Response.json({ id: "draft-1", message: { id: "draft-msg-1", threadId: "t-draft-1" } });
    const draft = /^\/drafts\/([^/]+)$/.exec(path)?.[1];
    if (/^\/messages\/[^/]+\/trash$/.test(path)) return Response.json({ id: path.split("/")[2] });
    if (draft && init?.method === "DELETE") { deletedDrafts.push(draft); return new Response(null, { status: 204 }); }
    if (draft) return Response.json({ id: draft, message: { id: draftMessages.get(draft) ?? "other-msg" } });
    return Response.json({ error: { message: `unexpected ${path}` } }, { status: 500 });
  }) as unknown as typeof fetch;
  return { fetchImpl, writes, draftMessages, deletedDrafts };
}

const full: ConnectorCapability[] = ["MAIL_READ", "MAIL_COMPOSE", "CALENDAR", "MAIL_ORGANIZE"];
const google: MailCopilotGoogleAccess = {
  googleConfigured: true,
  async googleAccounts() { return [{ email: "me@gmail.com", capabilities: full }]; },
  async googleAccessToken(_owner, email, capability) { if (email !== "me@gmail.com" || !full.includes(capability)) throw new Error("not allowed"); return "token-me"; }
};

/** A signed-in owner, a Mail Copilot pane, the operator's session and the agent's bridge token; the kickoff is recorded, not typed. */
// Φ3 (16), plan 3.2: what each fixture thread's newest mail asks, as the classifier answers it (by the subject on its first line); any other mail asks NOTHING and no mail is a probe.
const THREAD_ASKS: Record<string, string> = { "Re: QNC Reporting Analyst": "ASKS", "Your Application to Full-Stack Node.js & React Developer": "ASKS",
  "Next step in your application with Seven Naps": "JOB_INVITE", "Your AI interview link was extended": "JOB_INVITE", "Quick call": "ASKS", "Interview": "JOB_INVITE", "Staging": "ASKS", "Hirelo1 AI Interview Invitation": "UNREAD", "Unread question": "UNREAD" };
// Φ3 (21): the typed answers for the operator cases' drafts (R12-6), memories and program mail, keyed by the text the model reads; anything else is the last kind.
const READS: Record<string, string> = { "Sign Anna's form?": "YES_NO", "Ευχαριστούμε! Θα σας καλέσουμε αύριο.": "CALL", "Thanks Maria, we will call you tomorrow.": "CALL", "We'll refund the shipping.": "PAYMENT",
  "Θα σας καλέσουμε αύριο.": "CALL", "Hi Sarah, Wednesday at 12:00 noon works for me; I'll call in on Teams then.": "CALL" };
const fixtureClassify = (async ({ kinds, text }) => kinds.includes("JOB_INVITE") && THREAD_ASKS[text.split("\n")[0]!] === "UNREAD" ? null : ({ kind: kinds.includes("PROBE") ? "REAL" : kinds.includes("JOB_INVITE") ? THREAD_ASKS[text.split("\n")[0]!] ?? "NOTHING"
  : kinds.includes("PROGRAM") && text.startsWith("Partner newsletter") ? "PROGRAM"
  : kinds.includes("ALLOWS") ? text.includes("Maria confirms orders by phone call.") ? "ALLOWS" : "NOT_ALLOWED"
  : kinds.includes("REJECTION_RULE") ? text.split(" ")[1] === "rejections" ? "REJECTION_RULE" : "OTHER"
  : READS[text] ?? kinds.at(-1)!, confidence: 0.95 })) as TextClassify;

const FUNDING = ["fund", "startup", "credit", "grant", "invest", "vc", "χρηματοδ", "επενδυτ"];
const read = ruleRead({ "recruiter or ATS mails": NO_REPLY, "recruiter/ATS rejections": NO_REPLY, "Telnyx rejection": NO_REPLY,
  "No question reaches the operator": { ...NO_REPLY, reviewKinds: FUNDING }, "funding / startup program /": { reviewKinds: FUNDING },
  "Ποτέ μην αφήνεις πρόχειρο": { forbids: ["REVIEW"], missingAttachmentOnly: true } });
async function fixture(inbox: FakeMessage[], aliases: string[] = []) {
  const root = await mkdtemp(join(tmpdir(), "space-mail-copilot-run-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-mail-copilot-tests", SPACE_ARTIFACT_ROOT: root
  });
  const store = new InMemorySpaceStore();
  const gmail = fakeGmail("token-me", inbox, aliases);
  const eventBus = new SpaceEventBus();
  const roomEvents: Event[] = [];
  eventBus.subscribe((event) => { if (event.type === "MAIL_COPILOT_UPDATED") roomEvents.push(event); });
  const kickoffs: Array<{ paneId: string; runId: string }> = [];
  const repository = new InMemoryMailCopilotRepository();
  const app = statedByDefault(await createApp({ store, config, eventBus, mailCopilotGoogle: google, mailCopilotGmailFetch: gmail.fetchImpl, jobApplyMailTriage: false, mailCopilotRepository: repository, mailCopilotClassify: fixtureClassify, copilotWordingRead: read,
    mailCopilotKickoff: async (pane: Pane, run: MailCopilotRun) => { kickoffs.push({ paneId: pane.id, runId: run.id }); },
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } }));
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Mail", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!;
  const agent = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
  return { app, store, pane, headers, agent, gmail, roomEvents, kickoffs, repository, paneUrl: `/api/panes/${encodeURIComponent(pane.id)}/mail-copilot` };
}

const cli = "/api/cli/mail-copilot";

describe("mail copilot run loop", () => {
  it("serves any other CLI pane read, delete and review through the owner's Mail Copilot, never send (nous_msg:5321471cb6334fd6ab52a30f)", async () => {
    const { app, store, pane, headers, gmail, paneUrl, repository } = await fixture([
      { id: "m1", threadId: "t1", from: "Shop <affiliate@shop.example>", subject: "Affiliate", minutesAgo: 30, labelIds: ["INBOX"], plain: "Your code is 123456" }
    ]);
    try {
      const plain = store.createPane({ roomId: pane.roomId, title: "Felix/Andy", mode: "TERMINAL", terminalRuntimeId: "cli:codex" });
      const session = store.createPaneCliSession({ paneId: plain.id, roomId: pane.roomId, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
      const config = getApiConfig({ SPACE_CLI_ENABLED: "true", SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-mail-copilot-tests" });
      const other = { [cliBrowserBridgeTokenHeader]: issueCliBrowserBridgeToken(config, { roomId: pane.roomId, paneId: plain.id, cliSessionId: session.sessionId })!, "content-type": "application/json" };
      const read = await app.inject({ method: "GET", url: `${cli}/threads/t1?account=me%40gmail.com`, headers: other });
      expect(read.json().thread.messages[0]).toMatchObject({ text: "Your code is 123456", html: null });
      const draft = { account: "me@gmail.com", to: ["affiliate@shop.example"], subject: "Partnership", text: "Hello" };
      expect((await app.inject({ method: "POST", url: `${cli}/send`, headers: other, payload: draft })).statusCode).toBe(409);
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: other, payload: { waitMs: 0 } })).statusCode).toBe(409);
      // 4/12: a plain pane discards the operator's draft through the Mail pane.
      expect((await app.inject({ method: "POST", url: `${cli}/delete`, headers: other, payload: { account: "me@gmail.com", draftId: "draft-op" } })).json()).toEqual({ ok: true, discarded: "draft-op" });
      expect(gmail.deletedDrafts).toEqual(["draft-op"]);
      const review = await app.inject({ method: "POST", url: `${cli}/review`, headers: other, payload: { draft, summary: "Affiliate application" } });
      expect(review.statusCode).toBe(200);
      // Operator 17/12: no approval by default, the handed-over mail goes out at once.
      expect(review.json()).toMatchObject({ approvedBy: "auto", sent: { threadId: "thread-new" } });
      const reviewId = review.json().reviewId as string;
      // Nobody approved it, so it is Space's answer, never the operator's (countRailDecisions).
      expect((await repository.listEvents((await store.getRoom(pane.roomId)).ownerUserId!, { types: ["REVIEW_DECIDED"] }))[0]?.payload).toMatchObject({ reviewId, by: "space" });
      // Φ1.4: the asking pane is a typed field of the review, so its close hands the outcome to Nous (pane-closed.ts).
      expect((await repository.listEvents((await store.getRoom(pane.roomId)).ownerUserId!, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId)?.payload.askerPaneId).toBe(plain.id);
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().pending).toEqual([]);
      expect((await app.inject({ method: "POST", url: `${cli}/review/wait`, headers: other, payload: { reviewId, waitMs: 0 } })).json()).toMatchObject({ decided: true, decision: "approve" });
      expect(buildCliAgentBootstrapMarkdown({ paneMode: "TERMINAL" })).toContain(SINGLE_MAIL_HINT);
      expect(buildCliAgentBootstrapMarkdown({ paneMode: "MAIL_COPILOT" })).not.toContain(SINGLE_MAIL_HINT);
      expect(gmailWebNote("https://mail.google.com/mail/u/0/#inbox")).toMatch(/space_mail_review_request/);
      expect(gmailWebNote("https://accounts.google.com/signin")).toBe("");
      // 23/12: a fresh operator line no model could read keeps the mail for the operator.
      noteOperatorPaneInput(plain.id, "δειξε μου το mail πριν το στειλεις\r");
      const held = await app.inject({ method: "POST", url: `${cli}/review`, headers: other, payload: { draft: { ...draft, subject: "Second" }, summary: "Second mail" } });
      expect(held.json().reviewId).toBeTruthy();
      expect(held.json().sent).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("gives a trigger check a read-only mail token scoped to its task: search and read, never send, draft, delete or organize (nous_msg:0472aff9bbda44dca2b66e66)", async () => {
    const { app, agent, gmail, headers } = await fixture([
      { id: "m1", threadId: "t1", from: "Support <support@cloud.example>", subject: "Case 1", minutesAgo: 30, labelIds: ["INBOX"], plain: "We reopened the case." }
    ]);
    try {
      const task = (await app.inject({ method: "POST", url: "/api/cli/task-items", headers: agent, payload: { title: "Reply watch", objective: "Read the reply." } })).json();
      const arm = async () => (await app.inject({ method: "POST", url: `/api/cli/task-items/${encodeURIComponent(task.id)}/webhook-token`, headers: agent, payload: {} })).json();
      const { mailToken } = await arm();
      expect(mailToken).toMatch(/^spt_mr\.task:/);
      const check = (token: string) => ({ [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" });
      const read = await app.inject({ method: "GET", url: `${cli}/threads/t1?account=me%40gmail.com`, headers: check(mailToken) });
      expect(read.json().thread.messages[0]).toMatchObject({ text: "We reopened the case." });
      expect((await app.inject({ method: "POST", url: `${cli}/threads`, headers: check(mailToken), payload: { account: "all", labelId: "ALL", q: "from:cloud.example" } })).statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: `${cli}/accounts`, headers: check(mailToken) })).statusCode).toBe(200);
      const draft = { account: "me@gmail.com", to: ["support@cloud.example"], subject: "Re: Case 1", text: "Thanks" };
      const writes = gmail.writes.length;
      for (const [path, payload] of [["send", draft], ["draft", draft], ["review", { draft, summary: "x" }], ["delete", { account: "me@gmail.com", messageId: "m1" }],
        ["threads/t1/modify", { account: "me@gmail.com", action: "archive" }], ["next", { waitMs: 0 }]] as const)
        expect((await app.inject({ method: "POST", url: `${cli}/${path}`, headers: check(mailToken), payload })).statusCode, path).toBe(401);
      expect(gmail.writes.length).toBe(writes);
      // Not a bridge token anywhere else, and a changed signature never opens.
      expect((await app.inject({ method: "GET", url: "/api/cli/task-items", headers: check(mailToken) })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${cli}/accounts`, headers: check(`${mailToken.slice(0, -1)}${mailToken.endsWith("A") ? "B" : "A"}`) })).statusCode).toBe(401);
      // A new trigger revokes the old token; the task's end revokes the new one.
      const again = await arm();
      expect((await app.inject({ method: "GET", url: `${cli}/accounts`, headers: check(mailToken) })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${cli}/accounts`, headers: check(again.mailToken) })).statusCode).toBe(200);
      await app.inject({ method: "PATCH", url: `/api/task-items/${encodeURIComponent(task.id)}`, headers, payload: { status: "DONE" } });
      expect((await app.inject({ method: "GET", url: `${cli}/accounts`, headers: check(again.mailToken) })).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("reads an attachment whose Gmail id is hundreds of characters long, for the agent and the web (23/12)", async () => {
    const id = "A".repeat(600);
    const { app, pane, headers, agent } = await fixture([
      { id: "m1", threadId: "t1", from: "Shop <shop@shop.example>", subject: "Invoice", minutesAgo: 30, labelIds: ["INBOX"], plain: "Attached", files: [{ id, filename: "invoice.pdf", mimeType: "application/pdf", data: "%PDF-1.4" }] }
    ]);
    try {
      const forAgent = (attachmentId: string) => app.inject({ method: "GET", url: `${cli}/messages/m1/attachments/${attachmentId}?account=me%40gmail.com&filename=invoice.pdf`, headers: agent });
      const forWeb = (attachmentId: string) => app.inject({ method: "GET", url: `/api/mail-copilot/messages/m1/attachments/${attachmentId}?account=me%40gmail.com&paneId=${encodeURIComponent(pane.id)}`, headers });
      expect((await forAgent(id)).json()).toMatchObject({ filename: "invoice.pdf", data: Buffer.from("%PDF-1.4").toString("base64") });
      expect((await forWeb(id)).body).toBe("%PDF-1.4");
      expect((await forAgent("by-filename")).json()).toMatchObject({ filename: "invoice.pdf" });
      for (const read of [forAgent, forWeb]) {
        const tooLong = await read("A".repeat(2001));
        expect(tooLong.statusCode).toBe(414);
        expect(tooLong.json()).toMatchObject({ code: "FST_ERR_MAX_PARAM_LENGTH" });
      }
    } finally { await app.close(); }
  });

  it("saves a draft with the agent's local files, the attachmentsFrom a tracked send needs (Moonstone letter 23/11)", async () => {
    const { app, agent, gmail } = await fixture([]);
    try {
      const draft = { account: "me@gmail.com", to: ["owner@example.com"], subject: "Letter", text: "Exhibits attached.", threadId: "t1" };
      const pdf = Buffer.from("%PDF-1.4 exhibit");
      expect((await app.inject({ method: "POST", url: `${cli}/draft`, headers: agent, payload: { ...draft, files: [{ filename: "../x.pdf", mimeType: "application/pdf", data: pdf.toString("base64") }] } })).statusCode).toBe(422);
      const saved = await app.inject({ method: "POST", url: `${cli}/draft`, headers: agent, payload: { ...draft, files: [{ filename: "Exhibit 1.pdf", mimeType: "application/pdf", data: pdf.toString("base64") }] } });
      expect(saved.json()).toEqual({ draftId: "draft-1", messageId: "draft-msg-1", threadId: "t-draft-1" });
      const writes = gmail.writes.filter((write) => write.path === "/drafts");
      expect(writes).toHaveLength(1);
      const mime = Buffer.from(String((writes[0]!.body!.message as { raw: string }).raw), "base64url").toString("utf8");
      expect(mime).toContain('Content-Disposition: attachment; filename="Exhibit 1.pdf"');
      expect(mime).toContain(pdf.toString("base64"));
    } finally {
      await app.close();
    }
  });

  it("never finishes a run as done over an inbox Gmail counts more threads in than the scan saw (5/12 nous_msg:ef603fae)", async () => {
    const { app, gmail, paneUrl, headers, agent } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hello" }]);
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.item.id, outcome: "labeled", summary: "Kept." } });
      const real = gmail.fetchImpl.getMockImplementation()!;
      gmail.fetchImpl.mockImplementation(async (input, init) => String(input).includes("/labels/INBOX") ? Response.json({ id: "INBOX", threadsTotal: 5 }) : real(input, init));
      const finished = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(finished).toMatchObject({ done: true, reason: "QUEUE_EMPTY", needsAction: ["me@gmail.com: Gmail counts 5 INBOX threads, the scan listed 1", "1 INBOX threads no open item, review or decision accounts for (1 labeled)"] });
      expect(finished.report).toContain("NOT CHECKED: me@gmail.com: Gmail counts 5 INBOX threads, the scan listed 1");
      // The agent bridge's account list carries Gmail's own count too.
      expect((await app.inject({ method: "GET", url: `${cli}/accounts`, headers: agent })).json().inbox).toEqual([{ account: "me@gmail.com", threads: 5, error: null }]);
    } finally {
      await app.close();
    }
  });

  it("reads each INBOX thread once when an empty queue runs both the backlog and the whole-inbox scan (goal e803 13/12: 102 threads.get in a refused minute)", async () => {
    const { app, gmail, paneUrl, headers, agent } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hello" }]);
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.item.id, outcome: "labeled", summary: "Kept." } });
      const fetchMock = vi.mocked(gmail.fetchImpl);
      const before = fetchMock.mock.calls.length;
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      const reads = fetchMock.mock.calls.slice(before).map(([input]) => new URL(String(input)).pathname).filter((path) => path.endsWith("/threads/t1"));
      expect(reads).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("does not finish a run while its agent still holds an unreported item, so the item's outcome reaches the run's counters (11/12 report audit, mailrun:iTlNbnAdikFL)", async () => {
    const { app, paneUrl, headers, agent } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hello" }]);
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      // 24/12 mailrun:lfY-RbC4l4Nf: the first answer may have been lost, so the pane gets its item once more, with its context.
      const again = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(again).toMatchObject({ done: false, item: { id: item.item.id }, run: { counters: { taken: 1 } } });
      expect(again.context.thread.messages[0].text).toBe("Hello");
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: false, waiting: true, reason: "EMPTY" });
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.item.id, outcome: "labeled", summary: "Kept." } });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY", run: { counters: { taken: 1, labeled: 1 } } });
    } finally {
      await app.close();
    }
  });

  it("does not finish a run while its agent holds a second item after reporting the first (12/12 report audit, mailrun:rI0imFvCXbkR)", async () => {
    const { app, paneUrl, headers, agent } = await fixture([
      { id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hello" },
      { id: "m2", threadId: "t2", from: "Ben <ben@example.invalid>", subject: "Hey", minutesAgo: 20, labelIds: ["INBOX"], plain: "Hello" }]);
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const first = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item.id).toBe(first.item.id);
      // Offered again once only: an item held on purpose (a review it waits on) does not block the queue.
      const second = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(second.item.id).not.toBe(first.item.id);
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: first.item.id, outcome: "labeled", summary: "Kept." } });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item.id).toBe(second.item.id);
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: false, waiting: true, reason: "EMPTY" });
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: second.item.id, outcome: "labeled", summary: "Kept." } });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY", run: { counters: { taken: 2, labeled: 2 } } });
    } finally {
      await app.close();
    }
  });

  it("hands a pane the item it holds before new mail, and never another pane's (24/12, mailrun:lfY-RbC4l4Nf)", async () => {
    const repository = new InMemoryMailCopilotRepository();
    const item = (type: "TRIAGE" | "FIX_REQUESTED", threadId: string) => repository.createEvent({ ownerUserId: "user:owner", paneId: null, runId: null, accountEmail: "me@gmail.com", threadId, messageId: null, type, status: "PENDING", message: type, payload: {} });
    const take = async (paneId: string) => (await repository.takeNextItem("user:owner", paneId, 60_000))?.threadId;
    const held = await item("TRIAGE", "t1");
    expect(await take("pane:mail0001")).toBe("t1");
    expect(await take("pane:mail0002")).toBeUndefined();
    await item("FIX_REQUESTED", "t2");
    expect(await take("pane:mail0001")).toBe("t1");
    await repository.setItemStatus("user:owner", held.id, "DONE");
    expect(await take("pane:mail0001")).toBe("t2");
  });

  it("counts an item once when the run takes it again after it went stale (13/12 report audit, mailrun:nxsE8Ei0_9se)", async () => {
    const { app, paneUrl, headers, agent, repository } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hello" }]);
    const next = async () => (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const first = await next();
      // The agent went silent for over 30 minutes: its item is stale and offered again.
      const events = (repository as unknown as { events: Array<{ id: string; payload: Record<string, unknown> }> }).events;
      const held = events.find((event) => event.id === first.item.id)!;
      held.payload = { ...held.payload, takenAt: new Date(Date.now() - 31 * 60_000).toISOString() };
      for (const run of (repository as unknown as { runs: Map<string, { startedAt: string }> }).runs.values()) run.startedAt = new Date(Date.now() - 40 * 60_000).toISOString();
      expect((await next()).item.id).toBe(first.item.id);
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: first.item.id, outcome: "labeled", summary: "Kept." } });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY", run: { counters: { taken: 1, labeled: 1 } } });
    } finally {
      await app.close();
    }
  });

  it("an operator-started run re-offers an INBOX thread whose latest decision is an earlier run's skip, a run new mail started once that skip is an hour old, never one waiting on the operator or this run's own (11/12 operator)", async () => {
    const { app, paneUrl, headers, agent, repository, pane, store } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 180, labelIds: ["INBOX"], plain: "Hello" }]);
    const next = async () => (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const first = await next();
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: first.item.id, outcome: "needs_user", summary: "Yours." } });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      // A needs_user with no ask raised only a report: the closing check gives the thread its Needs you card (operator 12/12).
      const asks = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=WAITING&source=MAIL_COPILOT&kind=NEEDS_USER", headers })).json() as { notifications: Array<{ dedupeKey: string }> }).notifications;
      await vi.waitFor(async () => expect((await asks()).map((card) => card.dedupeKey)).toEqual(["mail-copilot:reask:me@gmail.com:t1"]));
      // Waiting on the operator: Start does not raise it again.
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      // A later run skipped it: the older NEEDS_USER no longer hides it (live 11/12: 42 skipped threads kept as "needs user").
      await new Promise((resolve) => setTimeout(resolve, 5));
      await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: "mailrun:earlier", accountEmail: "me@gmail.com", threadId: "t1", messageId: "m1", type: "SKIPPED", status: null, message: "Later.", payload: {} });
      // A run new mail started keeps a skip younger than an hour, or it would re-check the same threads every few minutes.
      await repository.createRun({ ownerUserId: owner, paneId: pane.id, status: "RUNNING" });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      // An hour later the next such run offers it again (live 11/12 15:58: runs new mail started left 47 unhandled threads alone).
      for (const event of (repository as unknown as { events: Array<{ createdAt: string }> }).events) event.createdAt = new Date(Date.parse(event.createdAt) - 61 * 60_000).toISOString();
      await repository.createRun({ ownerUserId: owner, paneId: pane.id, status: "RUNNING" });
      const hourly = await next();
      expect(hourly).toMatchObject({ done: false, item: { threadId: "t1", payload: { previously: { type: "SKIPPED" } } } });
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: hourly.item.id, outcome: "skipped", summary: "Again later." } });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const again = await next();
      expect(again).toMatchObject({ done: false, item: { threadId: "t1", payload: { previously: { type: "SKIPPED" } } } });
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: again.item.id, outcome: "skipped", summary: "Still later." } });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
    } finally {
      await app.close();
    }
  });

  it("14/12 engproj:tNCLYpX2kzvV: an INBOX Skroutz order an earlier run handed on (TRIAGED, skroutzOrder) is kept for a reason: no hourly re-offer, no NOT HANDLED", async () => {
    const { app, headers, agent, repository, pane, store, paneUrl } = await fixture([{ id: "m1", threadId: "t1", from: "Skroutz <noreply@skroutz.gr>", subject: "Νέα παραγγελία για το κατάστημά σας!", minutesAgo: 180, labelIds: ["INBOX"], plain: "Order" }]);
    const next = async () => (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: "mailrun:earlier", accountEmail: "me@gmail.com", threadId: "t1", messageId: "m1", type: "TRIAGED", status: null, message: "Stays for the runner.", payload: { outcome: "needs_user", skroutzOrder: true } });
      for (const event of (repository as unknown as { events: Array<{ createdAt: string }> }).events) event.createdAt = new Date(Date.parse(event.createdAt) - 61 * 60_000).toISOString();
      await repository.createRun({ ownerUserId: owner, paneId: pane.id, status: "RUNNING" });
      const done = await next();
      expect(done).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
      expect(done.needsAction).toBeUndefined();
      expect(done.report).toContain("1 Skroutz order for the API runner");
      // An operator Start keeps it too; the daily pass still re-checks it (offerSkipped true).
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(await next()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });
    } finally {
      await app.close();
    }
  });

  it("22/12 report audit: a Skroutz order the agent reports skipped is kept for a reason, another skipped Skroutz mail is not", async () => {
    const { app, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Skroutz <noreply@skroutz.gr>", subject: "Νέα παραγγελία για το κατάστημά σας!", minutesAgo: 30, labelIds: ["INBOX"], plain: "Order" },
      { id: "m2", threadId: "t2", from: "Skroutz <noreply@skroutz.gr>", subject: "Newsletter Δεκεμβρίου", minutesAgo: 20, labelIds: ["INBOX"], plain: "News" }]);
    const next = async () => (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      for (let count = 0; count < 2; count += 1) {
        const { item } = await next();
        expect((await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.id, outcome: "skipped", summary: "Stays in the inbox." } })).statusCode).toBe(200);
      }
      const done = await next();
      expect(done.report).toContain("1 Skroutz order for the API runner");
      expect(done.needsAction).toEqual([expect.stringContaining("(1 skipped)")]);
    } finally {
      await app.close();
    }
  });

  it("22/12 report audit: archived is refused while Gmail has the thread in the INBOX; mail the operator brought back is kept for a reason once skipped", async () => {
    const subject = "Update required", { app, headers, agent, repository, pane, store, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Shop <info@shop.example>", subject, minutesAgo: 30, labelIds: ["INBOX"], plain: "Update it." }]);
    const report = (eventId: string, outcome: string) => app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId, outcome, summary: "Test copy." } });
    const next = async () => (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      for (const threadId of ["t-old1", "t-old2"]) await repository.recordAction({ ownerUserId: owner, accountEmail: "me@gmail.com", threadId, messageId: null, action: "NOT_SPAM", labelIds: [],
        fromAddress: "info@shop.example", fromDomain: "shop.example", subject, subjectKey: mailSubjectKey(subject), actor: "OPERATOR", source: "GMAIL", ruleId: null });
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const { item } = await next();
      const refused = await report(item.id, "archived");
      expect(refused.statusCode).toBe(409);
      expect(refused.body).toContain("still has this thread in the INBOX");
      expect((await report(item.id, "skipped")).statusCode).toBe(200);
      const done = await next();
      expect(done.report).not.toContain("NOT HANDLED");
      expect(done.report).toContain("1 brought back by the operator");
      expect(done.needsAction).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("23/12 report audit: mail the offer guard keeps in the INBOX is kept for a reason once skipped, another skipped mail is not", async () => {
    const { app, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Network <news@network.example>", subject: "Partner newsletter", minutesAgo: 30, labelIds: ["INBOX"], plain: "Brands of the week." },
      { id: "m2", threadId: "t2", from: "Shop <info@shop.example>", subject: "Hello", minutesAgo: 20, labelIds: ["INBOX"], plain: "News" }]);
    const next = async () => (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
    const report = (eventId: string, outcome: string) => app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId, outcome, summary: "No offer in it." } });
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      for (let count = 0; count < 2; count += 1) {
        const { item } = await next();
        if (item.threadId === "t1") expect((await report(item.id, "archived")).body).toContain("leave it in the inbox and report skipped");
        expect((await report(item.id, "skipped")).statusCode).toBe(200);
      }
      const done = await next();
      expect(done.report).toContain("1 skipped but kept by the offer guard");
      expect(done.needsAction).toEqual([expect.stringContaining("(1 skipped)")]);
    } finally {
      await app.close();
    }
  });

  it("23/12 report audit: a thread Gmail's INBOX list names with no INBOX message is neither offered nor NOT HANDLED", async () => {
    const { app, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", ghost: true, from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["SENT"], plain: "Hello" }]);
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const done = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(done).toMatchObject({ done: true, item: null });
      expect(done.report).toContain("0 in all");
      expect(done.needsAction).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("starts a run with a kickoff, serves the inbox backlog as triage items with context, holds Assist to reviews, learns from the operator's edit and finishes", async () => {
    const { app, pane, headers, agent, gmail, roomEvents, kickoffs, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Anna Client <anna@acme.com>", subject: "Invoice question", minutesAgo: 30, labelIds: ["INBOX", "UNREAD"], plain: "Can you resend the invoice?" },
      // Φ3.1: automated by its header, not its address.
      { id: "m2", threadId: "t2", from: "Shop <no-reply@shop.example>", subject: "Your order", minutesAgo: 20, labelIds: ["INBOX"], plain: "Order shipped", headers: [{ name: "Auto-Submitted", value: "auto-generated" }] },
      { id: "m3", threadId: "t3", from: "Old <old@acme.com>", subject: "Last month", minutesAgo: 60 * 48, labelIds: ["INBOX"], plain: "Stale" }
    ]);
    try {
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "NO_RUN" });
      const idle = await app.inject({ method: "GET", url: `${paneUrl}/run`, headers });
      expect(idle.json()).toMatchObject({ run: null, status: "IDLE", pending: [] });

      const started = await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect(started.statusCode).toBe(200);
      expect(started.json()).toMatchObject({ status: "RUNNING", kickoffSent: true });
      expect(kickoffs).toEqual([{ paneId: pane.id, runId: started.json().run.id }]);

      // The agent's state carries the pane settings and the run; the backlog scan makes one triage item per human conversation of the last 24 h.
      const state = await app.inject({ method: "GET", url: `${cli}/state`, headers: agent });
      expect(state.json()).toMatchObject({ settings: { autonomy: "ASSIST", backlogHours: 24 }, run: { status: "RUNNING" } });
      const next = await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } });
      expect(next.statusCode).toBe(200);
      const packet = next.json();
      expect(packet).toMatchObject({ done: false, autonomy: "ASSIST", item: { type: "TRIAGE", status: "TAKEN", accountEmail: "me@gmail.com", threadId: "t1" }, run: { counters: { taken: 1 } } });
      expect(packet.context.thread.messages[0]).toMatchObject({ text: "Can you resend the invoice?", html: null });
      expect(packet.context.memories).toEqual([]);

      // Assist: sending is refused, a draft is fine, a review hands the reply to the operator (and raises a notification).
      const draft = { account: "me@gmail.com", to: ["anna@acme.com"], subject: "Re: Invoice question", text: "Hi Anna, attached again. Best, Me", threadId: "t1", inReplyToMessageId: "m1" };
      const refused = await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: draft });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toMatch(/MAIL_NEEDS_REVIEW/);
      expect((await app.inject({ method: "POST", url: `${cli}/draft`, headers: agent, payload: draft })).statusCode).toBe(200);
      expect(gmail.writes.map((write) => write.path)).toEqual(["/drafts"]);
      const review = await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { draft, summary: "Reply resending the invoice", reasoning: "Anna asks for it" } });
      expect(review.statusCode).toBe(200);
      const reviewId = review.json().reviewId as string;
      expect(reviewId).toMatch(/^mailrev:/);
      expect((await app.inject({ method: "POST", url: `${cli}/review/wait`, headers: agent, payload: { reviewId, waitMs: 0 } })).json()).toEqual({ decided: false, decision: null });
      const pending = await app.inject({ method: "GET", url: `${paneUrl}/run`, headers });
      expect(pending.json().pending).toEqual([expect.objectContaining({ kind: "REVIEW", id: reviewId })]);
      // A Needs you card reads the review it names by its id (operator 12/11 23:19 BKK).
      const byId = (await app.inject({ method: "GET", url: `/api/mail-copilot/events?reviewId=${encodeURIComponent(reviewId)}`, headers })).json().events as Array<{ type: string; payload: Record<string, unknown> }>;
      expect(byId).toEqual([expect.objectContaining({ type: "REVIEW_REQUESTED", payload: expect.objectContaining({ reviewId, draft: expect.objectContaining({ subject: draft.subject }) }) })]);
      const notifications = await app.inject({ method: "GET", url: "/api/notifications/pending", headers });
      expect(notifications.json()).toMatchObject({ total: 1, bySource: { MAIL_COPILOT: 1 } });

      // The operator edits the reply: the server sends the operator's version, learns the difference, and resolves the notification.
      const decided = await app.inject({ method: "POST", url: `${paneUrl}/review`, headers, payload: { reviewId, decision: "edit", text: "Hi Anna, here it is again. Thanks, Me" } });
      expect(decided.statusCode).toBe(200);
      expect(decided.json()).toMatchObject({ decision: "edit", sent: { threadId: "t1" } });
      const sent = gmail.writes.find((write) => write.path === "/messages/send")!;
      expect(sent.body).toMatchObject({ threadId: "t1" });
      const raw = Buffer.from(String(sent.body!.raw), "base64url").toString("utf8");
      expect(raw).toContain("In-Reply-To: <m1@mail.example>");
      expect(raw.includes("here it is again") || raw.includes(Buffer.from("Hi Anna, here it is again. Thanks, Me", "utf8").toString("base64"))).toBe(true);
      expect((await app.inject({ method: "POST", url: `${cli}/review/wait`, headers: agent, payload: { reviewId, waitMs: 0 } })).json()).toMatchObject({ decided: true, decision: "edit", sent: { threadId: "t1" } });
      // One decision, one send (stable 2026-10-17: one approval reached Hetzner twice): a repeat answers the recorded decision.
      const sends = () => gmail.writes.filter((write) => write.path === "/messages/send").length;
      const before = sends();
      expect((await app.inject({ method: "POST", url: `${paneUrl}/review`, headers, payload: { reviewId, decision: "approve" } })).json()).toMatchObject({ decision: "edit", sent: { threadId: "t1" } });
      expect(sends()).toBe(before);
      const lessons = await app.inject({ method: "POST", url: `${cli}/memory/recall`, headers: agent, payload: { contactEmail: "anna@acme.com" } });
      expect(lessons.json().memories).toEqual([expect.objectContaining({ kind: "LESSON", source: "LEARNED", contactEmail: "anna@acme.com", domain: "acme.com" })]);
      expect(lessons.json().memories[0].text).toContain("Operator's version");
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(0);

      // Closing the item counts it; the next poll finds nothing more (the automated and stale senders were skipped) and finishes the run.
      const reported = await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: packet.item.id, outcome: "replied", summary: "Replied after your edit.", memoryIds: [lessons.json().memories[0].id] } });
      expect(reported.statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: packet.item.id, outcome: "replied", summary: "again" } })).statusCode).toBe(409);
      // 5/12 nous_msg:ef603fae: before it says done the run checks the whole inbox, so the automated and stale ones come too, then it finishes with Gmail's count.
      for (const threadId of ["t2", "t3"]) {
        const rest = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
        expect(rest).toMatchObject({ done: false, item: { threadId } });
        expect((await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: rest.item.id, outcome: threadId === "t2" ? "labeled" : "needs_user", summary: "Kept." } })).statusCode).toBe(200);
      }
      const finished = await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } });
      expect(finished.json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY", run: { status: "STOPPED", counters: { taken: 3, replied: 1 } }, inbox: [{ account: "me@gmail.com", threads: 3, listed: 3 }] });
      // engproj:Zpf7yDain9Ld: a replied and a labeled thread still in the INBOX are nobody's: no clean done.
      expect(finished.json().needsAction).toEqual(["2 INBOX threads no open item, review or decision accounts for (1 labeled, 1 replied)"]);
      expect(finished.json().report).toMatch(/^INBOX now \(Gmail\): me@gmail\.com 3 \(3 in all, 3 left for you\); kept in the inbox by an earlier decision: (1 [a-z ]+(, )?){3}; NOT HANDLED: 2 INBOX threads/);
      // nous_msg:66a235d1, 8/12 Dana (38 said, 39 in Gmail): a done report whose count differs from Gmail's INBOX is refused with both numbers.
      // Φ3 (13), plan 3.2: the count is the typed inboxLeft, never read from the report's words.
      const wrong = await app.inject({ method: "POST", url: "/api/cli/progress", headers: agent, payload: { status: "done", left: [], inboxLeft: 0, summary: "Inbox: 0 archived, 3 left for you" } });
      expect(wrong.statusCode).toBe(409);
      expect(wrong.json().error.message).toContain("Mail Copilot said 0 left for you; Gmail INBOX holds 3 (me@gmail.com 3). Nothing reported");
      const unnamed = await app.inject({ method: "POST", url: "/api/cli/progress", headers: agent, payload: { status: "done", left: [], summary: "Inbox: 0 archived, 3 left for you" } });
      expect(unnamed.statusCode).toBe(409);
      expect(unnamed.json().error.message).toContain("--inbox-left");
      const right = await app.inject({ method: "POST", url: "/api/cli/progress", headers: agent, payload: { status: "done", left: [], inboxLeft: 3, summary: "Inbox: 0 archived, 3 left for you: Anna, the order, last month's mail" } });
      expect(right.json()).toMatchObject({ summary: "Inbox: 0 archived, 3 left for you: Anna, the order, last month's mail" });
      const events = await app.inject({ method: "GET", url: `/api/mail-copilot/events?paneId=${encodeURIComponent(pane.id)}`, headers });
      const types = events.json().events.map((event: { type: string }) => event.type) as string[];
      expect(types[0]).toBe("RUN_FINISHED");
      expect(events.json().events[0].message).toContain("INBOX now (Gmail): me@gmail.com 3");
      expect([...new Set(types)].sort()).toEqual(["DRAFTED", "LABELED", "NEEDS_USER", "REPLIED", "REVIEW_DECIDED", "REVIEW_REQUESTED", "RUN_FINISHED", "RUN_STARTED", "SENT", "TRIAGE"]);
      expect(roomEvents.every((event) => event.paneId === pane.id && event.type === "MAIL_COPILOT_UPDATED")).toBe(true);
      expect(roomEvents.some((event) => (event.payload as { type: string }).type === "REVIEW_REQUESTED")).toBe(true);
      // The lesson counts a use when recalled and another when the report names it.
      expect((await app.inject({ method: "GET", url: "/api/mail-copilot/memory?kinds=LESSON", headers })).json().memories[0].uses).toBe(2);
      // Two approvals of one review racing each other send once.
      const second = (await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { draft: { ...draft, text: `${draft.text} (second)` }, summary: "Second reply", reasoning: "race test" } })).json().reviewId as string;
      const raced = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: `${paneUrl}/review`, headers, payload: { reviewId: second, decision: "approve" } })));
      expect(raced.map((response) => response.statusCode)).toEqual([200, 200]);
      expect(sends()).toBe(before + 1);
      // Organizing is the copilot's own job under Assist too (operator 2026-10-27): archive, label, move and trash go through.
      for (const action of [{ action: "archive" }, { action: "label", labelIds: ["Invoices"] }, { action: "unlabel", labelIds: ["Invoices"] }, { action: "move", labelIds: ["Invoices"] }, { action: "trash" }]) {
        expect((await app.inject({ method: "POST", url: `${cli}/threads/t2/modify`, headers: agent, payload: { account: "me@gmail.com", ...action } })).statusCode).toBe(200);
      }
      expect(gmail.writes.slice(-5).map((write) => write.path)).toEqual(["/threads/t2/modify", "/threads/t2/modify", "/threads/t2/modify", "/threads/t2/modify", "/threads/t2/trash"]);
      // space_mail_label's removeLabelIds: the label's name resolves to its id.
      expect(gmail.writes.at(-3)!.body).toEqual({ addLabelIds: [], removeLabelIds: ["Label_1"] });
    } finally {
      await app.close();
    }
  });

  it("raises no review or question its own memory forbids, naming the memory (R12-5)", async () => {
    // 29/10 09:16 BKK: review mailrev:exampleRev41 (a Telnyx thank-you) reached Needs you although mailmem:HkyoywEn0sDc forbade exactly that.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Telnyx Talent <talent@telnyx.com>", subject: "Your application", minutesAgo: 30, labelIds: ["INBOX"], plain: "We went with another candidate." },
      { id: "m2", threadId: "t2", from: "Anna Client <anna@acme.com>", subject: "Invoice question", minutesAgo: 20, labelIds: ["INBOX"], plain: "Can you resend the invoice?" }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const rule = await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "telnyx rejection", text: "Telnyx rejection thank-you: no draft, no review request, no question, never a notification. Archive it.",
        contactEmail: null, domain: "telnyx.com", accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
      const draft = (to: string, subject: string, threadId: string) => ({ account: "me@gmail.com", to: [to], subject, text: "Thanks.", threadId });
      const refused = await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { draft: draft("talent@telnyx.com", "Re: Your application", "t1"), summary: "Optional short thank-you" } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain(`Not raised: Mail Copilot memory ${rule.id} forbids it`);
      const question = await app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Send Telnyx a thank-you for the rejection?", accountEmail: "me@gmail.com", threadId: "t1" } });
      expect(question.statusCode).toBe(409);
      expect((await repository.listEvents(owner, { types: ["QUESTION", "REVIEW_REQUESTED"], limit: 10 }))).toEqual([]);
      // Another correspondent, another subject: raised as before.
      expect((await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { draft: draft("anna@acme.com", "Re: Invoice question", "t2"), summary: "Reply resending the invoice" } })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("refuses a draft under an attachment rule only when it claims an attachment it does not carry (mailrev:exampleRev24, 15/11)", async () => {
    // 15/11: mailmem:j6H55OdbjIyR (drafts claiming a screenshot they lack) refused a plain "Yes" to an Open Collective invitation.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Open Collective <events@opencollective.com>", subject: "Invitation: Open Collective call", minutesAgo: 30, labelIds: ["INBOX"], plain: "You are invited." }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const rule = await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: null, text: "Ποτέ μην αφήνεις πρόχειρο απάντησης που λέει ότι έχει συνημμένο (screenshot, PNG, αρχείο) χωρίς να το έχει. Αν το αρχείο υπάρχει μόνο εκτός Gmail, μην αφήνεις ασυνόδευτο πρόχειρο στο νήμα.",
        contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
      const review = (text: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: {
        draft: { account: "me@gmail.com", to: ["events@opencollective.com"], subject: "Re: Invitation: Open Collective call", text, threadId: "t1" },
        summary: "Πρόχειρο απάντησης στο νήμα του Gmail" } });
      const refused = await review("Hi, see the attached screenshot.");
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain(`Not raised: Mail Copilot memory ${rule.id} forbids it`);
      expect((await review("Yes, see you then.")).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("raises the review a memory's own exception requires, still refusing the question it forbids (Evalixo 13/11)", async () => {
    // 13/11 ~00:21 BKK, thread 1a1a6d8a2e7817ff: mailmem:IaqhrZdR-y8H refused the Evalixo startup review its EXCEPTION (mailmem:SLvZ9IZgCRc4) requires.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Pat Sales <pat@evalixo.example>", subject: "Evalixo AX startup pricing", minutesAgo: 30, labelIds: ["INBOX"], plain: "How many calls a month?" }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const rule = await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "needs you cards",
        text: "No question reaches the operator: never NEEDS_USER for startup program approvals or a third party asking a fact by email. EXCEPTION (operator 12/11 23:06 BKK): funding / startup program / investor mail always gets a DRAFT + space_mail_review_request.",
        contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
      const question = await app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Evalixo asks about our startup volume by email: what should I answer?", accountEmail: "me@gmail.com", threadId: "t1" } });
      expect(question.statusCode).toBe(409);
      expect(question.json().error.message).toContain(rule.id);
      const review = await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: {
        draft: { account: "me@gmail.com", to: ["pat@evalixo.example"], subject: "Re: Evalixo AX startup pricing", text: "About 120,000 LLM calls a month.", threadId: "t1" },
        summary: "Evalixo AX startup pricing: our monthly volume, by email" } });
      expect(review.statusCode).toBe(200);
      // Nous 13/11 (mailrev:exampleRev38 went out under maySend): the rule that requires this review keeps it the operator's to read.
      const reviews = createMailCopilotService({ google: () => google, repository, read });
      expect(await reviews.reviewRequiredBy(owner, review.json().reviewId)).toMatchObject({ id: rule.id });
      expect(await reviews.reviewRequiredBy(owner, "mailrev:unknown00001")).toBeNull();
      // Akamai 13/11: the review's card names that rule, so "May send" never holds it for Nous (isNousApproval).
      expect((await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] }))[0]?.payload.operatorReads).toBe(rule.id);
    } finally {
      await app.close();
    }
  });

  it("records an example.invalid customer reply's From and holds it for the operator, never for Nous (operator 3/12, mailrev:exampleRev30)", async () => {
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Customer <agkika@gmail.example>", to: "Lumora <info@example.invalid>", subject: "Παραγγελία #160003", minutesAgo: 30, labelIds: ["INBOX"], plain: "Πότε έρχεται;" },
      { id: "m2", threadId: "t2", from: "Ann <ann@acme.example>", subject: "Invoice", minutesAgo: 20, labelIds: ["INBOX"], plain: "Thanks" }], ["info@example.invalid"]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const raise = (threadId: string, to: string, messageId: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: {
        draft: { account: "me@gmail.com", to: [to], subject: "Re: order", text: "Καλησπέρα, φεύγει αύριο.", threadId, inReplyToMessageId: messageId }, summary: "Order reply" } });
      const lumora = await raise("t1", "agkika@gmail.example", "m1");
      const other = await raise("t2", "ann@acme.example", "m2");
      expect([lumora.statusCode, other.statusCode]).toEqual([200, 200]);
      const reviews = createMailCopilotService({ google: () => google, repository, read });
      expect(await reviews.reviewSenders(owner, lumora.json().reviewId)).toContain("info@example.invalid");
      expect(await reviews.reviewSenders(owner, other.json().reviewId)).not.toContain("info@example.invalid");
      expect(await reviews.reviewSenders(owner, "mailrev:unknown00001")).toEqual([]);
      // 4/12 nous_msg:ce8cce07: a refund reply from another mailbox holds as example.invalid mail does (no allowance, "Always approve" or Away grant).
      const refund = await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: {
        draft: { account: "me@gmail.com", to: ["ann@acme.example"], subject: "Re: Invoice", text: "Your refund for order #4411 is on its way.", threadId: "t2", inReplyToMessageId: "m2" }, summary: "Refund reply" } });
      expect(await reviews.reviewSenders(owner, refund.json().reviewId)).toContain("info@example.invalid");
      const events = await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] });
      const payloadOf = (id: string) => events.find((event) => event.payload.reviewId === id)!.payload;
      expect([payloadOf(lumora.json().reviewId).operatorReads, payloadOf(other.json().reviewId).operatorReads]).toEqual(["example.invalid", undefined]);
      // Operator 5/12 nous_msg:0b844c99: a flagged courtesy reply whose text commits nothing is Nous's under "May send"; an edit naming a price, or a flagged order reply, holds again.
      const flagged = (text: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { courtesy: true, summary: "Thank-you",
        draft: { account: "me@gmail.com", to: ["agkika@gmail.example"], subject: "Re: Παραγγελία #160003", text, threadId: "t1", inReplyToMessageId: "m1" } } });
      const thanks = (await flagged("Σας ευχαριστούμε πολύ για τις ευχές σας! Υγεία και καλή συνέχεια.")).json().reviewId;
      const order = (await flagged("Ευχαριστούμε, η παραγγελία σας φεύγει αύριο.")).json().reviewId;
      const after = await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] });
      const payloadAfter = (id: string) => after.find((event) => event.payload.reviewId === id)!.payload;
      expect([payloadAfter(thanks).operatorReads, payloadAfter(thanks).courtesy, payloadAfter(order).operatorReads, payloadAfter(order).courtesy]).toEqual([undefined, true, "example.invalid", undefined]);
      expect(await reviews.reviewSenders(owner, thanks)).toEqual([]);
      expect(await reviews.reviewSenders(owner, thanks, "Ευχαριστούμε! Η τιμή είναι 40 €.")).toContain("info@example.invalid");
      expect(await reviews.reviewSenders(owner, order)).toContain("info@example.invalid");
      expect(await reviews.reviewRequiredBy(owner, thanks)).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("matches rule SLvZ9IZgCRc4 against draft body and reasoning when subject/summary omit funding words (examplevc VC 21/11, mailrev:exampleRev35)", async () => {
    const { app, agent, repository, store, pane, google } = await fixture([
      { id: "m1", threadId: "t1", from: "George Example <gexample@examplevc.example>", subject: "Catching up on OLL4", minutesAgo: 30, labelIds: ["INBOX"], plain: "Great speaking with you." }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const rule = await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "funding-read-first",
        text: "EXCEPTION (operator 12/11 23:06 BKK, mailmem:SLvZ9IZgCRc4): funding / startup program / credits / grant / investor mail always gets a DRAFT + space_mail_review_request so the operator reads it first.",
        contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
      const review = await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: {
        draft: { account: "me@gmail.com", to: ["gexample@examplevc.example"], subject: "Re: Catching up on OLL4",
          text: "Hi George, thank you for the call. We are raising a $500K pre-seed SAFE and enrolled in Anthropic's Claude for Startups program.", threadId: "t1" },
        summary: "Follow-up to George Example after the 11/11 call",
        reasoning: "Funding mail stays draft + review (rule mailmem:SLvZ9IZgCRc4)." } });
      expect(review.statusCode).toBe(200);
      const reviews = createMailCopilotService({ google: () => google, repository, read });
      expect(await reviews.reviewRequiredBy(owner, review.json().reviewId)).toMatchObject({ id: rule.id });
      expect((await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] }))[0]?.payload.operatorReads).toBe(rule.id);
    } finally {
      await app.close();
    }
  });

  it("raises no review naming both CONTOSO and EXAMPLECO (operator 26/11, Space Memory c162dd24)", async () => {
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Hardware <sales@vendor.example>", subject: "Hardware program", minutesAgo: 30, labelIds: ["INBOX"], plain: "Which company applies?" }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const review = (text: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent,
        payload: { draft: { account: "me@gmail.com", to: ["sales@vendor.example"], subject: "Re: Hardware program", text, threadId: "t1" }, summary: "Hardware program reply" } });
      const mixed = await review("SpaceApp is built by CONTOSO; our sister company Exampleco also applies.");
      expect(mixed.statusCode).toBe(409);
      expect(mixed.json().error.message).toContain("names CONTOSO and EXAMPLECO");
      expect(await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"], limit: 10 })).toEqual([]);
      expect((await review("SpaceApp is built by CONTOSO.")).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("raises no review promising a call, a visit or a payment unless a memory allows it, naming the stored policy (R12-6)", async () => {
    // 29/10 09:2x BKK: mailrev:exampleRev39 asked "approve only if you or someone will call" while mailmem:ayKBBtka7V3t said what to write.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Maria <maria@customer.example>", subject: "Νέα παραγγελία 1042", minutesAgo: 30, labelIds: ["INBOX"], plain: "Πότε έρχεται;" }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const policy = await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "orders", text: "Order mails: thank them, give the order number, the courier sends the tracking. Never promise a call.",
        contactEmail: null, domain: null, accountEmail: "me@gmail.com", tags: [], source: "USER", confidence: 1, pinned: false });
      const review = (text: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent,
        payload: { draft: { account: "me@gmail.com", to: ["maria@customer.example"], subject: "Re: Νέα παραγγελία 1042", text, threadId: "t1" }, summary: "Order reply" } });
      for (const text of ["Ευχαριστούμε! Θα σας καλέσουμε αύριο.", "Thanks Maria, we will call you tomorrow.", "We'll refund the shipping."]) {
        const refused = await review(text);
        expect(refused.statusCode).toBe(409);
        expect(refused.json().error.message).toContain(`Write what ${policy.id} says for this mail instead`);
      }
      expect((await review("Thanks Maria, we will call you tomorrow.")).json().error.message).toContain("commits the operator to a phone call, and no memory");
      expect(await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"], limit: 10 })).toEqual([]);
      // No promise, or a memory about the recipient that allows the act: raised.
      expect((await review("Thanks Maria, order 1042 ships today.")).statusCode).toBe(200);
      await repository.upsertMemory({ ownerUserId: owner, kind: "PREFERENCE", key: "maria", text: "Maria confirms orders by phone call.", contactEmail: "maria@customer.example", domain: null,
        accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
      expect((await review("Θα σας καλέσουμε αύριο.")).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("reads a draft's promise from the classifier's typed kind, never its words (Φ3 (21), plan 3.2)", async () => {
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Claire <claire@client.example>", subject: "Commande 88", minutesAgo: 30, labelIds: ["INBOX"], plain: "Quand?" }]);
    const repository = new InMemoryMailCopilotRepository();
    // "we will call" quoted from the customer is no promise of ours; a French promise no regex knew is one.
    const classify = (async ({ kinds, text }) => ({ kind: kinds.includes("CALL") ? text.startsWith("Je vous appellerai") ? "CALL" : "NONE" : kinds.at(-1)!, confidence: 0.95 })) as TextClassify;
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, classify });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const review = (text: string) => service.requestReview("user:owner", pane, { summary: "Order reply", draft: { account: "me@gmail.com", to: ["claire@client.example"], cc: [], bcc: [], subject: "Re: Commande 88", text, threadId: "t1" } });
    expect(await review("You wrote \"we will call you tomorrow\": no need, order 88 ships today.")).toEqual({ reviewId: expect.stringMatching(/^mailrev:/) });
    await expect(review("Je vous appellerai demain pour la commande 88.")).rejects.toThrow("commits the operator to a phone call");
  });

  it("answers a thread asking to schedule an interview although a rejection rule shares its words; a rejection still refused; replied needs a sent message (2/11)", async () => {
    // 2/11 Northwind/QNC: «Would Wednesday or Thursday at 12:00 work?» was read as a rejection by mailmem:HkyoywEn0sDc; the reply sat 4 hours as a draft.
    const { app, agent, repository, store, pane, paneUrl, headers } = await fixture([
      { id: "m1", threadId: "t1", from: "Sarah Recruiter <sarah@northwind.example>", subject: "Re: QNC Reporting Analyst", minutesAgo: 30, labelIds: ["INBOX"],
        plain: "Thanks for your interest. Would Wednesday or Thursday at 12:00 noon Jakarta time work for you for a Teams call? Let me know which day suits you best." },
      { id: "m2", threadId: "t2", from: "Talent <talent@other.example>", subject: "Your application", minutesAgo: 20, labelIds: ["INBOX"],
        plain: "Thank you for applying. Unfortunately we will not move forward with your application." }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "recruiter rejections", contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false,
        text: "Never reply to recruiter or ATS mails that reject (\"we will not move forward\"), close or fill a role, say \"thanks for applying\" or confirm an application. No draft, no review request, no question. Archive them." });
      const review = (to: string, subject: string, threadId: string, text: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent,
        payload: { draft: { account: "me@gmail.com", to: [to], subject, text, threadId }, summary: "Reply to the recruiter" } });
      const scheduled = await review("sarah@northwind.example", "Re: QNC Reporting Analyst", "t1", "Hi Sarah, Wednesday at 12:00 noon works for me; I'll call in on Teams then.");
      expect(scheduled.statusCode).toBe(200);
      const rejected = await review("talent@other.example", "Re: Your application", "t2", "Thanks for letting me know.");
      expect(rejected.statusCode).toBe(409);
      expect(rejected.json().error.message).toContain("forbids it");

      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).statusCode).toBe(200);
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item as { id: string };
      const replied = await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.id, outcome: "replied", summary: "Replied with the slot." } });
      expect(replied.statusCode).toBe(409);
      expect(replied.json().error.message).toContain("so it is not replied");
      expect((await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.id, outcome: "drafted", summary: "Reply with the slot." } })).statusCode).toBe(200);
      const reported = (await repository.listEvents(owner, {})).find((event) => event.payload.itemId === item.id)!;
      expect(reported.message).toBe("DRAFT, not sent: Reply with the slot.");
    } finally {
      await app.close();
    }
  });

  it("raises the review of our own new application on a thread with no mail from the other side; a rejection still refused (GrowMind 5/11)", async () => {
    // space_mailbox_1 thread 1a1a6dd84e85adcd (draft 1a1a74d6eb750c32 with the CV): only our application to Tamara, refused by mailmem:HkyoywEn0sDc's words.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "d1", threadId: "t1", from: "Me <me@gmail.com>", subject: "Your application at GrowMind", minutesAgo: 30, labelIds: ["DRAFT"],
        plain: "Hi Tamara, I applied on LinkedIn and, as the posting asks, I send you my CV directly." },
      { id: "m2", threadId: "t2", from: "Talent <talent@other.example>", subject: "Your application", minutesAgo: 20, labelIds: ["INBOX"],
        plain: "Thank you for applying. Unfortunately we will not move forward with your application." }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "recruiter rejections", contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false,
        text: "Never reply to recruiter or ATS mails that reject (\"we will not move forward\"), close or fill a role, say \"thanks for applying\" or confirm an application. No draft, no review request, no question. Archive them." });
      const review = (to: string, threadId: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent,
        payload: { draft: { account: "me@gmail.com", to: [to], subject: "Your application at GrowMind", text: "Hi Tamara, my CV is attached.", threadId }, summary: "Reply to the recruiter with the application" } });
      expect((await review("tamara@growmind.example", "t1")).statusCode).toBe(200);
      const refused = await review("talent@other.example", "t2");
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain("forbids it");
    } finally {
      await app.close();
    }
  });

  it("raises the review of a new application mail (no thread) although a rejection rule shares its words; a rejection reply still refused (Fluence 16/11)", async () => {
    // 16/11 Fluence (jobapp:u_oEYfHfSnZ_): "To confirm I have read the posting" in a first application was refused by mailmem:HkyoywEn0sDc.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m2", threadId: "t2", from: "Talent <talent@other.example>", subject: "Your application", minutesAgo: 20, labelIds: ["INBOX"],
        plain: "Thank you for applying. Unfortunately we will not move forward with your application." }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "recruiter rejections", contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false,
        text: "Never reply to recruiter or ATS mails that reject (\"we will not move forward\"), close or fill a role, say \"thanks for applying\" or confirm an application. No draft, no review request, no question. Archive them." });
      const review = (to: string, subject: string, threadId?: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent,
        payload: { draft: { account: "me@gmail.com", to: [to], subject, text: "My CV is attached. To confirm I have read the posting carefully: pineapple.", ...(threadId ? { threadId } : {}) },
          summary: "Send the application to confirm interest" } });
      expect((await review("techjobs@fluence.example", "[llm alert] I am an LLM - Full-Stack Developer application - Alex Example")).statusCode).toBe(200);
      const refused = await review("talent@other.example", "Re: Your application", "t2");
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain("forbids it");
    } finally {
      await app.close();
    }
  });

  it("answers a recruiter mail asking the candidate to write although a rejection rule shares its words; a rejection with advice and a plain receipt still refused (3/11)", async () => {
    // 3/11 Woodgrove People BG via Manatal (thread 1a19f88ca18c4c1e): «Please send a message that you have applied to …» was refused by mailmem:HkyoywEn0sDc.
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Recruiter <noreply@manatal.example>", subject: "Your Application to Full-Stack Node.js & React Developer", minutesAgo: 30, labelIds: ["INBOX"],
        plain: "Dear Alex Example, Please send a message that you have applied to recruiter@woodgrovepeoplebg.example This is to confirm we have received your application for Full-Stack Node.js & React Developer." },
      { id: "m2", threadId: "t2", from: "Phasathorn <talent@orbfusion.example>", subject: "Re: Your Application at Orbfusion", minutesAgo: 20, labelIds: ["INBOX"],
        plain: "Thank you for following up. After careful consideration, we have decided not to move forward with your application. Please keep building hands-on GenAI projects, and please send us your updated CV for future roles." },
      { id: "m3", threadId: "t3", from: "Talent <talent@receipt.example>", subject: "Your application", minutesAgo: 10, labelIds: ["INBOX"],
        plain: "Thank you for applying. We have received your application and will be in touch." }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "recruiter rejections", contactEmail: null, domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false,
        text: "Never reply to recruiter or ATS mails that reject (\"we will not move forward\"), close or fill a role, say \"thanks for applying\" or confirm an application. No draft, no review request, no question. Archive them." });
      const review = (to: string, subject: string, threadId: string, text: string) => app.inject({ method: "POST", url: `${cli}/review`, headers: agent,
        payload: { draft: { account: "me@gmail.com", to: [to], subject, text, threadId }, summary: "Reply to the recruiter" } });
      expect((await review("recruiter@woodgrovepeoplebg.example", "Your application to Full-Stack Node.js & React Developer", "t1", "Hi, I have applied for the Full-Stack Node.js & React Developer role.")).statusCode).toBe(200);
      for (const [to, subject, threadId] of [["talent@orbfusion.example", "Re: Your Application at Orbfusion", "t2"], ["talent@receipt.example", "Re: Your application", "t3"]]) {
        const refused = await review(to!, subject!, threadId!, "Thank you for letting me know.");
        expect(refused.statusCode).toBe(409);
        expect(refused.json().error.message).toContain("forbids it");
      }
    } finally {
      await app.close();
    }
  });

  it("raises a review a rejection memory refused when the thread is about a test, or when the operator's own recent order names it (5/11)", async () => {
    // 5/11 nous_msg:8f84e7e6b64443178d24d715: Criteria's Seven Naps test (Event EGH76By2Tw1mSx4v) closed mid-way; the operator asked to write
    // and ask for a new test, and mailmem:HkyoywEn0sDc refused the review.
    const gmail = fakeGmail("token-me", [
      { id: "m1", threadId: "t1", from: "Hiring Team <do-not-reply@criteriacorp.example>", subject: "Next step in your application with Seven Naps", minutesAgo: 60, labelIds: ["INBOX"],
        plain: "Seven Naps has asked you to take 2 assessments for the Senior Backend Engineer position: the CCAT (5-7 minutes) and a personality questionnaire (about 9 minutes). Click Start now to begin. Event ID: EGH76By2Tw1mSx4v" },
      { id: "m2", threadId: "t2", from: "Talent <talent@other.example>", subject: "Your application", minutesAgo: 20, labelIds: ["INBOX"],
        plain: "Thank you for applying. Unfortunately we will not move forward with your application." }]);
    const owner = "user:owner";
    const order = "nous_msg:8f84e7e6b64443178d24d715";
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const refs = [{ id: order, createdAt: hoursAgo(1), person: true }, { id: "nous_msg:fromAnAgentSession", createdAt: hoursAgo(1), person: false },
      { id: "nous_msg:olderThanTwoDays", createdAt: hoursAgo(49), person: true }];
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, classify: fixtureClassify, read, operatorMessages: async (who) => who === owner ? refs : [] });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const rule = await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "criteria rejections", contactEmail: null, domain: "criteriacorp.example", accountEmail: null, tags: [], source: "USER",
      confidence: 1, pinned: true, text: "Criteria (ATS) mails: never reply to recruiter/ATS rejections, closings, thanks-for-applying. No draft, no review request, no question." });
    const review = (who: string, threadId: string, operatorOrder?: string) => service.requestReview(who, pane, { summary: "Ask Criteria for a new test link",
      draft: { account: "me@gmail.com", to: ["do-not-reply@criteriacorp.example"], subject: "Re: Next step in your application with Seven Naps - assessment closed mid-test (Event ID EGH76By2Tw1mSx4v)",
        text: "Hello, my Criteria assessment (Event ID EGH76By2Tw1mSx4v) closed in the middle of the test. Could you kindly send me a new test link?", threadId }, ...(operatorOrder ? { operatorOrder } : {}) });

    expect(await review(owner, "t1")).toEqual({ reviewId: expect.stringMatching(/^mailrev:/) });
    // The same words on a rejection thread are refused by the memory, unless the operator's order names the reply.
    await expect(review(owner, "t2")).rejects.toThrow(`memory ${rule.id} forbids it`);
    const ordered = await review(owner, "t2", order);
    expect(ordered.overrides).toBe(`operator order ${order} overrides memory ${rule.id}`);
    const raised = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === ordered.reviewId)!;
    expect(raised).toMatchObject({ message: expect.stringContaining(ordered.overrides!), payload: { operatorOrder: order, reasoning: ordered.overrides } });
    // Only a person's own message to Nous from the last 48 hours of the same owner counts.
    for (const [who, id] of [[owner, "nous_msg:fromAnAgentSession"], [owner, "nous_msg:olderThanTwoDays"], [owner, "nous_msg:neverWrittenAtAll"], ["user:other", order]] as const) {
      await expect(review(who, "t2", id), id).rejects.toThrow("is not a message the operator wrote to Nous in the last 48 hours");
    }
  });

  it("answers a review drafted with only its thread from the corporate address the mail was written to, or refuses naming it (mailrev:exampleRev15, AWS case 01246620)", async () => {
    const aws = (threadId: string, to: string) => ({ id: `m-${threadId}`, threadId, from: "AWS Activate <aws-activate@amazon.example>", to, subject: "AWS Activate Case: 01246620", minutesAgo: 60, labelIds: ["INBOX"], plain: "Credits do not transfer." });
    const gmail = fakeGmail("token-me", [aws("t-alias", "space_owner@corp.example"), aws("t-none", "space_owner@other.example"),
      { id: "r1", threadId: "t-alias", from: "Me <me@gmail.com>", to: "aws-activate@amazon.example", subject: "Re: AWS Activate Case: 01246620", minutesAgo: 30, labelIds: ["SENT"], plain: "An earlier answer." }], ["space_owner@corp.example"]);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const approve = async (threadId: string) => {
      const { reviewId } = await service.requestReview(owner, pane, { draft: { account: "me@gmail.com", to: ["aws-activate@amazon.example"], cc: [], bcc: [], subject: "Re: AWS Activate Case: 01246620", text: "Please move the credits. space_owner, SpaceApp", threadId }, summary: "AWS case" });
      return service.decideReview(owner, pane, { reviewId, decision: "approve" }, "nous");
    };
    expect(await approve("t-alias")).toMatchObject({ sent: { threadId: "t-alias" } });
    const sends = () => gmail.writes.filter((write) => write.path === "/messages/send");
    expect(Buffer.from(String(sends()[0]!.body!.raw), "base64url").toString("utf8")).toMatch(/^From: space_owner@corp\.example\r\n/);
    await expect(approve("t-none")).rejects.toThrow("This thread was written to space_owner@other.example, which me@gmail.com cannot send as; sending from me@gmail.com would break the rule");
    expect(sends()).toHaveLength(1);
    // 8/12 mailrev:exampleRev21: a placeholder draft (x@example.com, "t") never becomes an empty Approval card.
    const junk = { account: "me@gmail.com", to: ["aws-activate@amazon.example"], cc: [], bcc: [], subject: "t", text: "t" };
    await expect(service.requestReview(owner, pane, { draft: { ...junk, to: ["x@example.com"], text: "Hello there" }, summary: "AWS case" })).rejects.toThrow("x@example.com is a reserved test address");
    await expect(service.requestReview(owner, pane, { draft: junk, summary: "AWS case" })).rejects.toThrow("the draft's text has no words");
    await expect(service.requestReview(owner, pane, { draft: { ...junk, text: "Hello there" }, summary: "t" })).rejects.toThrow("the summary has no words");
    // 23/11 Banggood, 26/11 Affinera: the refusal comes when the review is asked, so no card reaches the operator or an allowance to fail on approval.
    await expect(approve("t-none")).rejects.toThrow("No review was raised: add space_owner@other.example under Gmail's \"Send mail as\"");
    expect((await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).map((event) => event.threadId)).toEqual(["t-alias"]);
    // Queue.md 1219 (decision 7763df63): a review raised before that check, or whose route went since, is named before Nous approves it.
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t-none", messageId: null, type: "REVIEW_REQUESTED", status: null,
      message: "Review: AWS case", payload: { reviewId: "mailrev:oldUnrouted01", draft: { account: "me@gmail.com", to: ["aws-activate@amazon.example"], cc: [], bcc: [], subject: "Re: AWS Activate Case: 01246620", text: "Please.", threadId: "t-none" } } });
    expect((await service.reviewUnsendable(owner, "mailrev:oldUnrouted01"))?.why).toMatch(/cannot send as; .* Add the route: add space_owner@other\.example under Gmail's "Send mail as"/);
    const [alias] = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).filter((event) => event.threadId === "t-alias");
    expect(await service.reviewUnsendable(owner, String(alias!.payload.reviewId))).toBeNull();
    // Daily Nous errors 27/11 (decision e561e184): the card's From is the address the send uses, never the mailbox it is read in.
    expect((await service.reviewDraft(owner, String(alias!.payload.reviewId)))!.headers[0]).toEqual(["From", "space_owner@corp.example"]);
    // 22/12: the card's From is kept, so opening it again searches no mailbox (15-24 s an open).
    const searches = () => gmail.fetchImpl.mock.calls.filter(([url]) => String(url).includes("/threads?")).length;
    const before = searches();
    expect((await service.reviewDraft(owner, String(alias!.payload.reviewId)))!.headers[0]).toEqual(["From", "space_owner@corp.example"]);
    expect(searches()).toBe(before);
    expect((await service.reviewDraft(owner, "mailrev:oldUnrouted01"))!.headers[0]![1]).toMatch(/^me@gmail\.com \(cannot send: This thread was written to space_owner@other\.example/);
    expect(await service.reviewUnsendable(owner, "mailrev:unknown00001")).toBeNull();
    // Daily Nous errors 05/12 (nous_decision:df5fd93b): a replaced review is named before the ask, so no allowance approves a send that fails.
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t-alias", messageId: null, type: "REVIEW_DECIDED", status: null,
      message: "Replaced", payload: { reviewId: String(alias!.payload.reviewId), decision: "superseded", replacedBy: "mailrev:exampleRev36", sent: null } });
    expect(await service.reviewUnsendable(owner, String(alias!.payload.reviewId))).toEqual({ why: `${String(alias!.payload.reviewId)} was replaced by mailrev:exampleRev36; nothing was sent.`, replacedBy: "mailrev:exampleRev36" });
  });

  // Operator 3/12 nous_msg:ce8cce07 («πρέπει πάντα να ελέγχουμε την πληρωμή»): decision 4bf6495e sent the #160003 deposit reply under maySend, unseen, no bank check.
  it("refuses a shop customer's payment reply without paymentCheck, at the request and at approval; with one the card shows it and stays the operator's", async () => {
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Πελάτης <client@example.gr>", subject: "Παραγγελία #160003", minutesAgo: 30, labelIds: ["INBOX"], plain: "Έκανα κατάθεση 7,50€." }]);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const draft = { account: "me@gmail.com", to: ["client@example.gr"], cc: [], bcc: [], subject: "Re: Παραγγελία #160003 Lumora", text: "Λάβαμε την κατάθεσή σας, η παραγγελία φεύγει αύριο.", threadId: "t1" };
    await expect(service.requestReview(owner, pane, { draft, summary: "Deposit received" })).rejects.toThrow("carries no paymentCheck");
    const paymentCheck = { status: "FOUND" as const, bank: "Eurobank", date: "2026-12-02", amount: "€7,50", source: "Eurobank statement export 3/12" };
    const { reviewId } = await service.requestReview(owner, pane, { draft, summary: "Deposit received", paymentCheck });
    const raised = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId)!;
    expect(raised.payload).toMatchObject({ paymentCheck, operatorReads: "lumora-shop", reasoning: expect.stringContaining("Payment check: found €7,50 on 2026-12-02 at Eurobank") });
    // maySend reads this (reviewRequiredBy), so Nous's ask stays the operator's card.
    expect(await service.reviewRequiredBy(owner, reviewId)).toMatchObject({ id: "lumora-shop", text: expect.stringContaining("payment, deposit or refund") });
    // A review raised before this gate has no check: approval is refused, a reject still goes through.
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t1", messageId: null, type: "REVIEW_REQUESTED", status: null,
      message: "Review: Deposit received", payload: { reviewId: "mailrev:noPaymentCheck1", draft } });
    await expect(service.decideReview(owner, pane, { reviewId: "mailrev:noPaymentCheck1", decision: "approve" }, "nous")).rejects.toThrow("Approval refused");
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(0);
    expect(await service.decideReview(owner, pane, { reviewId: "mailrev:noPaymentCheck1", decision: "reject" })).toMatchObject({ decision: "reject", sent: null });
    expect(await service.decideReview(owner, pane, { reviewId, decision: "approve" })).toMatchObject({ sent: { threadId: "t1" } });
    // The payment gate: a NOT_FOUND bank check never rides a reply that confirms the deposit.
    await expect(service.requestReview(owner, pane, { draft: { ...draft, text: "Λάβαμε την κατάθεσή σας." }, summary: "Deposit", paymentCheck: { status: "NOT_FOUND", source: "Eurobank 4/12" } }))
      .rejects.toThrow("found no payment");
  });

  // Nous 18/12 (goal 401b115b): the domain alone read a Greek company on a .com domain as foreign; its own last mail to us shows its language.
  it("lets the copilot's Greek new mail go to a .com recipient who wrote to us in Greek, and refuses it to one who never did", async () => {
    const gmail = fakeGmail("token-me", [{ id: "m9", threadId: "t9", from: "Πωλήσεις <sales@greekco.test>", subject: "Προσφορά", minutesAgo: 600, labelIds: ["INBOX"], plain: "Καλησπέρα, θα θέλαμε μια προσφορά για το έργο." }]);
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository: new InMemoryMailCopilotRepository() });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const mail = { account: "me@gmail.com", cc: [], bcc: [], subject: "Η προσφορά μας", text: "Καλησπέρα σας, σας στέλνουμε την προσφορά για το έργο που ζητήσατε." };
    await expect(service.draft("user:owner", pane, { ...mail, to: ["buyer@foreignco.test"] }, [], "agent")).rejects.toThrow("write it in English");
    await expect(service.draft("user:owner", pane, { ...mail, to: ["Πωλήσεις <sales@greekco.test>"] }, [], "agent")).resolves.toMatchObject({ draftId: "draft-1" });
  });

  // Operator 4/12 nous_msg:ce8cce07: the copilot never sends payment mail on its own; 5/12 nous_msg:9fcf6cc9: a routine order mail goes under its autonomy,
  // and a handled thread closes its shop card like any other.
  it("refuses the copilot's own payment mail under Full autonomy, sends a routine order mail, and closes a shop card when the thread is handled", async () => {
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Πελάτης <client@example.gr>", subject: "Παραγγελία #160003", minutesAgo: 30, labelIds: ["INBOX"], plain: "Έκανα κατάθεση." }]);
    const repository = new InMemoryMailCopilotRepository();
    const resolved: string[] = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, resolveNotice: async (_owner, key) => { resolved.push(key); } });
    const store = new InMemorySpaceStore();
    const created = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const pane = { ...created, mailCopilotMetadata: { version: 1 as const, settings: { ...defaultMailCopilotPaneMetadata().settings, autonomy: "FULL" as const } } };
    const owner = "user:owner";
    const reply = { account: "me@gmail.com", to: ["client@example.gr"], cc: [], bcc: [], threadId: "t1", inReplyToMessageId: "m1" };
    await expect(service.send(owner, pane, { ...reply, subject: "Re: Παραγγελία #160003", text: "Λάβαμε την κατάθεσή σας." }, "agent")).rejects.toThrow("MAIL_NEEDS_REVIEW");
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(0);
    await service.send(owner, pane, { ...reply, subject: "Re: Παραγγελία #160003", text: "Η παραγγελία φεύγει αύριο." }, "agent");
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(1);
    const shop = await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t1", messageId: "m1", type: "NEEDS_USER", status: null,
      message: "Ο πελάτης της παραγγελίας #160003 του Lumora λέει ότι πλήρωσε", payload: {} });
    const plain = await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t1", messageId: "m1", type: "NEEDS_USER", status: null,
      message: "Contract to sign", payload: {} });
    await service.modify(owner, pane, "t1", { account: "me@gmail.com", action: "archive" }, "operator");
    expect(resolved.sort()).toEqual([`mail-copilot:${shop.id}`, `mail-copilot:${plain.id}`, "mail-copilot:must-ask:me@gmail.com:t1", "mail-copilot:reask:me@gmail.com:t1"].sort());
  });

  // Needs you plan stage 7 task 4: Space's own ask (must-ask) and the re-ask are keyed by thread, not by event; handling the thread closes them too.
  it("closes the thread's must-ask and re-ask cards when the operator handles the thread", async () => {
    const account = "someone@example.invalid";
    const access: MailCopilotGoogleAccess = { googleConfigured: true, async googleAccounts() { return [{ email: account, capabilities: full }]; }, async googleAccessToken() { return "token-me"; } };
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Client <client@example.test>", subject: "Invoice", minutesAgo: 30, labelIds: ["INBOX"], plain: "Please pay." }]);
    const repository = new InMemoryMailCopilotRepository();
    const resolved: Array<[string, string | undefined]> = [];
    const service = createMailCopilotService({ google: () => access, gmailFetch: gmail.fetchImpl, repository, resolveNotice: async (_owner, key, reason) => { resolved.push([key, reason]); } });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    await service.modify("user:owner", pane, "t1", { account, action: "archive" }, "operator");
    expect(resolved.map(([key]) => key)).toEqual(expect.arrayContaining([`mail-copilot:must-ask:${account}:t1`, `mail-copilot:reask:${account}:t1`]));
    expect(resolved.every(([, reason]) => Boolean(reason))).toBe(true);
  });

  it("our own reply after the copilot left a mail to us never asks it again; one sent before does, naming no mail of ours (22/12 NomadWing)", async () => {
    const account = "me@gmail.com";
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const own = (minutesAgo: number): FakeMessage => ({ id: "m2", threadId: "t1", from: "Me <me@gmail.com>", to: "insurer@example.test", subject: "Re: Claim", minutesAgo, labelIds: ["SENT"], plain: "Done." });
    const inbox: FakeMessage[] = [{ id: "m1", threadId: "t1", from: "Insurer <insurer@example.test>", subject: "Claim", minutesAgo: 90, labelIds: ["INBOX"], plain: "Send the form." }, own(10)];
    const repository = new InMemoryMailCopilotRepository();
    const reaskNeedsUser = vi.fn<(owner: string, pane: Pane, kept: unknown[]) => Promise<number>>(async () => 1);
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", inbox).fetchImpl, repository, reaskNeedsUser });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const event = await repository.createEvent({ ownerUserId: "user:owner", paneId: pane.id, runId: null, accountEmail: account, threadId: "t1", messageId: "m1", type: "NEEDS_USER", status: null, message: "Yours.", payload: {} });
    (repository as unknown as { events: Array<{ id: string; createdAt: string }> }).events.find((entry) => entry.id === event.id)!.createdAt = at(60);
    await service.scanBacklog("user:owner", pane, null, true, false);
    expect(reaskNeedsUser).not.toHaveBeenCalled();
    inbox[1] = own(70);
    await service.scanBacklog("user:owner", pane, null, true, false);
    expect(reaskNeedsUser.mock.calls[0]![2]).toEqual([{ event: expect.objectContaining({ id: event.id }), subject: expect.stringContaining("Claim"), receivedAt: null }]);
  });

  it("raises the same mail once: an open review is reused, a sent one refuses, a rejected one may be raised again (Pharos 3/12, mailrev:exampleRev29)", async () => {
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Bizdev <bizdev@partner.example>", subject: "Workload details", minutesAgo: 30, labelIds: ["INBOX"], plain: "Send us the details." }]);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const draft = { account: "me@gmail.com", to: ["bizdev@partner.example"], cc: [], bcc: [], subject: "Re: Workload details", text: "Here are the details.", threadId: "t1" };
    const { reviewId } = await service.requestReview(owner, pane, { draft, summary: "Details" });
    expect((await service.requestReview(owner, pane, { draft: { ...draft, text: " Here are  the details.\n" }, summary: "Details again" })).reviewId).toBe(reviewId);
    // 22/12: the same words to other hidden recipients are another mail.
    expect((await service.requestReview(owner, pane, { draft: { ...draft, bcc: ["other@partner.example"] }, summary: "Details, others" })).reviewId).not.toBe(reviewId);
    await service.decideReview(owner, pane, { reviewId, decision: "approve" });
    await expect(service.requestReview(owner, pane, { draft, summary: "Details again" })).rejects.toThrow("already went out");
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(1);
    const other = { ...draft, text: "Other text." };
    const first = await service.requestReview(owner, pane, { draft: other, summary: "Other" });
    await service.decideReview(owner, pane, { reviewId: first.reviewId, decision: "reject" });
    expect((await service.requestReview(owner, pane, { draft: other, summary: "Other" })).reviewId).not.toBe(first.reviewId);
  });

  it("approving an open review whose reply Gmail already lists under SENT sends nothing again and settles the review (Aurora 13/12, mailrev:TldzidMe0pr0)", async () => {
    const reply = "Hi Monica,\n\nThank you for the offer.";
    const inbox: FakeMessage[] = [
      { id: "m1", threadId: "t1", from: "Monica <monica@partner.example>", subject: "Your integration", minutesAgo: 60, labelIds: ["INBOX"], plain: "Co-marketing?" },
      { id: "m2", threadId: "t2", from: "Other <other@partner.example>", subject: "Other", minutesAgo: 60, labelIds: ["INBOX"], plain: "Hello?" }];
    const gmail = fakeGmail("token-me", inbox);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const draft = { account: "me@gmail.com", to: ["monica@partner.example"], cc: [], bcc: [], subject: "Re: Your integration", text: reply, threadId: "t1", inReplyToMessageId: "m1" };
    const { reviewId } = await service.requestReview(owner, pane, { draft, summary: "Accept co-marketing" });
    // The same reply leaves by another path (a Nous MAIL_SEND), so Gmail lists it under SENT while the review is still open.
    inbox.push({ id: "s1", threadId: "t1", from: "Me <me@gmail.com>", to: "Monica <monica@partner.example>", subject: "Re: Your integration", minutesAgo: 5, labelIds: ["SENT"], plain: `${reply}\n` });
    expect(await service.decideReview(owner, pane, { reviewId, decision: "approve" }, "nous")).toMatchObject({ decision: "approve", sent: { messageId: "s1" }, alreadySent: true });
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(0);
    expect((await repository.listEvents(owner, { types: ["REVIEW_DECIDED"] }))[0]?.payload).toMatchObject({ reviewId, alreadySent: true, sent: { messageId: "s1" } });
    // Another thread's reply with no earlier send still goes.
    const other = await service.requestReview(owner, pane, { draft: { ...draft, to: ["other@partner.example"], subject: "Re: Other", threadId: "t2", inReplyToMessageId: "m2" }, summary: "Other" });
    expect(await service.decideReview(owner, pane, { reviewId: other.reviewId, decision: "approve" })).toMatchObject({ sent: { threadId: "t2" } });
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(1);
  });

  it("closes the open review a new one names as replaced, on the same mail only, never as an operator answer (Sproutcamp 1/12, mailrev:exampleRev28)", async () => {
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Sproutcamp <team@sproutcamp.example>", subject: "SpaceApp", minutesAgo: 30, labelIds: ["INBOX"], plain: "Thanks." }]);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const draft = { account: "me@gmail.com", to: ["team@sproutcamp.example"], cc: [], bcc: [], subject: "Re: SpaceApp", text: "Short December update.", threadId: "t1" };
    const short = await service.requestReview(owner, pane, { draft, summary: "December update" });
    const elsewhere = await service.requestReview(owner, pane, { draft: { ...draft, to: ["other@vc.example"], threadId: undefined, text: "Other fund." }, summary: "Other fund" });
    const full = await service.requestReview(owner, pane, { draft: { ...draft, text: "Full December profile." },
      summary: "FULL December profile.", replaces: [short.reviewId, elsewhere.reviewId] });
    const decided = await repository.listEvents(owner, { types: ["REVIEW_DECIDED"] });
    // The other fund's review is another mail: naming it does not close it.
    expect(decided.map((event) => event.payload)).toEqual([expect.objectContaining({ reviewId: short.reviewId, decision: "superseded", replacedBy: full.reviewId, sent: null })]);
    await expect(service.decideReview(owner, pane, { reviewId: short.reviewId, decision: "approve" })).rejects.toThrow(`replaced by ${full.reviewId}`);
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(0);
    expect(await service.decideReview(owner, pane, { reviewId: full.reviewId, decision: "approve" })).toMatchObject({ sent: { threadId: "t1" } });
  });

  it("answers a thread whose newest mail is our own corporate one from that address, never treating its third-party To as us (mailrev:exampleRev18, NVIDIA 21/11)", async () => {
    const ours = (id: string, threadId: string, from: string) => ({ id, threadId, from: `space_owner <${from}>`, to: "NVIDIA Inception <inception@partner.example>", subject: "Inception application", minutesAgo: 30, labelIds: ["SENT"], plain: "Our application." });
    const gmail = fakeGmail("token-me", [ours("o1", "t-ours", "space_owner@corp.example"),
      { id: "a2", threadId: "t-unrouted", from: "AWS Activate <aws-activate@amazon.example>", to: "space_owner@other.example", subject: "Inception application", minutesAgo: 60, labelIds: ["INBOX"], plain: "Apply to Inception." },
      ours("o2", "t-unrouted", "space_owner@other.example")], ["space_owner@corp.example"]);
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository: new InMemoryMailCopilotRepository() });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const approve = async (threadId: string, inReplyToMessageId?: string) => {
      const { reviewId } = await service.requestReview("user:owner", pane, { draft: { account: "me@gmail.com", to: ["inception@partner.example"], cc: [], bcc: [], subject: "Re: Inception application", text: "Following up. space_owner", threadId, ...(inReplyToMessageId ? { inReplyToMessageId } : {}) }, summary: "Inception follow-up" });
      return service.decideReview("user:owner", pane, { reviewId, decision: "approve" }, "nous");
    };
    const froms = () => gmail.writes.filter((write) => write.path === "/messages/send").map((write) => /^From: (.*)\r\n/m.exec(Buffer.from(String(write.body!.raw), "base64url").toString("utf8"))?.[1]);
    await approve("t-ours");
    await approve("t-ours", "o1");
    expect(froms()).toEqual(["space_owner@corp.example", "space_owner@corp.example"]);
    // No Send-as for our address: refused naming it, never the third party it wrote to.
    const refused = approve("t-unrouted");
    await expect(refused).rejects.toThrow("space_owner@other.example is the address this counterpart knows us by (our earlier mail in this thread");
    await expect(refused).rejects.not.toThrow("partner.example");
    expect(froms()).toHaveLength(2);
  });

  it("sends from the address a program was applied with, even when the thread was written to another of ours, and names why on the card (operator 3/12, nous_msg:b8dd0b77)", async () => {
    const inbound = { id: "j1", threadId: "t-jb", from: "Joybuy Affiliates <affiliates@joybuy.example>", to: "space_owner@corp.example", subject: "Your publisher terms", minutesAgo: 60, labelIds: ["INBOX"], plain: "Please confirm." };
    const programs = async () => [{ id: "impact-joybuy", program: "Joybuy on Impact", account: "partners@unbox.example (account 8208473)", appliedAt: "2026-11-14T00:43:00.000Z",
      createdAt: "2026-11-14T00:43:00.000Z", contacts: ["affiliates@joybuy.example"], mails: [], url: null }] as unknown as NousProgram[];
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const draft = { account: "me@gmail.com", to: ["affiliates@joybuy.example"], cc: [], bcc: [], subject: "Re: Your publisher terms", text: "Confirmed. space_owner", threadId: "t-jb" };
    const routed = fakeGmail("token-me", [inbound], ["space_owner@corp.example", "partners@unbox.example"]);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: routed.fetchImpl, repository, programs });
    const { reviewId } = await service.requestReview("user:owner", pane, { draft, summary: "Joybuy terms" });
    const [card] = await repository.listEvents("user:owner", { types: ["REVIEW_REQUESTED"] });
    expect(card!.payload.reasoning).toMatch(/^From partners@unbox\.example: application: program impact-joybuy \(Joybuy on Impact\) applied with partners@unbox\.example \(account 8208473\) \(2026-11-14\)/);
    await service.decideReview("user:owner", pane, { reviewId, decision: "approve" }, "nous");
    const sent = routed.writes.find((write) => write.path === "/messages/send");
    expect(Buffer.from(String(sent!.body!.raw), "base64url").toString("utf8")).toMatch(/^From: partners@unbox\.example\r\n/);
    // No Send-as for the applied address: refused naming it, never sent from the thread's space_owner@ or the Gmail account.
    const unrouted = fakeGmail("token-me", [inbound], ["space_owner@corp.example"]);
    const strict = createMailCopilotService({ google: () => google, gmailFetch: unrouted.fetchImpl, repository: new InMemoryMailCopilotRepository(), programs });
    await expect(strict.requestReview("user:owner", pane, { draft, summary: "Joybuy terms" })).rejects.toThrow(
      "partners@unbox.example is the address this counterpart knows us by (application: program impact-joybuy");
    expect(unrouted.writes.filter((write) => write.path === "/messages/send")).toHaveLength(0);
  });

  it("sends a review with the attachments of the Gmail draft it names, and refuses when they changed after the review (GrowMind 5/11)", async () => {
    // space_mailbox_1 thread 1a1a6dd84e85adcd: Job Copilot's round-10 draft to Tamara carried the CV; review_request could not, so only the operator could send it.
    const pdf = "%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n";
    const draftMail = { id: "d1", threadId: "t1", from: "Me <me@gmail.com>", subject: "Re: Your application at GrowMind", minutesAgo: 10, labelIds: ["DRAFT"], plain: "Hi Tamara, my CV is attached.",
      files: [{ id: "att-cv", filename: "Alex-CV.pdf", mimeType: "application/pdf", data: pdf }] };
    const inbox = [{ id: "m1", threadId: "t1", from: "Tamara <tamara@growmind.example>", subject: "Your application at GrowMind", minutesAgo: 60, labelIds: ["INBOX"],
      plain: "Thanks Alex, could you send us your CV? Please reply with it attached." }, draftMail];
    const gmail = fakeGmail("token-me", inbox);
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const draft = { account: "me@gmail.com", to: ["tamara@growmind.example"], cc: [], bcc: [], subject: "Re: Your application at GrowMind", text: "Hi Tamara, my CV is attached.", threadId: "t1", inReplyToMessageId: "m1" };
    const review = (attachmentsFrom: string) => service.requestReview(owner, pane, { draft, summary: "Send Tamara the CV", attachmentsFrom });

    await expect(review("m1")).rejects.toThrow("m1 holds no attachments");
    const { reviewId } = await review("d1");
    const raised = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] }))[0]!;
    expect(raised.message).toContain("[attachments: Alex-CV.pdf]");
    // A Nous decision on this review shows its own draft under "What it sends" (operator 13/11 21:43 BKK), and an edit the text it sends.
    const action = { type: "COPILOT" as const, copilot: "MAIL" as const, item: "REVIEW" as const, itemId: reviewId, paneId: null, decision: "approve" };
    expect(await reviewDraftFile(owner, action, { MAIL: service })).toEqual([{ ref: `${reviewId} (the review's own draft)`, truncated: false, total: expect.any(Number),
      text: expect.stringMatching(/^From: me@gmail\.com\nTo: tamara@growmind\.example\nSubject: Re: Your application at GrowMind\nAttachments: Alex-CV\.pdf\n\nHi Tamara, my CV is attached\.\n\n/) }]);
    // Operator 5/12 nous_msg:0b844c99: and the mail it answers, below the reply.
    expect((await reviewDraftFile(owner, action, { MAIL: service }))[0]!.text).toMatch(/\n--- The mail it answers ---\nFrom: Tamara <tamara@growmind\.example>\nDate: \S+\nSubject: Your application at GrowMind\n\nThanks Alex, could you send us your CV\? Please reply with it attached\.$/);
    expect((await reviewDraftFile(owner, { ...action, decision: "edit", text: "Hi Tamara, CV attached." }, { MAIL: service }))[0]!.text).toMatch(/\n\nHi Tamara, CV attached\.\n\n--- The mail it answers ---\n/);
    expect(await reviewDraftFile(owner, { ...action, itemId: "mailrev:unknown" }, { MAIL: service })).toEqual([expect.objectContaining({ text: null, error: "The copilot has no draft for this review." })]);
    expect(await reviewDraftFile(owner, { ...action, copilot: "SECURITY" }, { MAIL: service })).toEqual([]);
    // 13/12 (decision cards ≥1 s, p50 2.3 s): the sender and the answered thread are read together, not one after the other.
    let open = 0, overlapped = false;
    const slow = createMailCopilotService({ google: () => google, repository, gmailFetch: async (input, init) => {
      open += 1; overlapped ||= open > 1;
      try { await new Promise((resolve) => setTimeout(resolve, 20)); return await gmail.fetchImpl(input, init); } finally { open -= 1; }
    } });
    expect((await reviewDraftFile(owner, action, { MAIL: slow }))[0]!.text).toMatch(/^From: me@gmail\.com\n[\s\S]*\n--- The mail it answers ---\n/);
    expect(overlapped).toBe(true);
    expect(raised.payload).toMatchObject({ attachmentsFrom: "d1", attachments: [{ filename: "Alex-CV.pdf", mimeType: "application/pdf", size: Buffer.byteLength(pdf) }] });
    expect(await service.decideReview(owner, pane, { reviewId, decision: "approve" })).toMatchObject({ decision: "approve", sent: { messageId: expect.stringMatching(/^sent-/) } });
    const sends = gmail.writes.filter((write) => write.path === "/messages/send");
    expect(sends).toHaveLength(1);
    const mime = Buffer.from(String(sends[0]!.body!.raw), "base64url").toString("utf8");
    expect(mime).toMatch(/Content-Type: multipart\/mixed; boundary="([^"]+)"/);
    expect(mime).toContain('Content-Type: application/pdf; name="Alex-CV.pdf"');
    expect(mime).toContain('Content-Disposition: attachment; filename="Alex-CV.pdf"');
    expect(mime).toContain(Buffer.from(pdf).toString("base64"));
    expect(mime).toContain(Buffer.from(draft.text).toString("base64"));
    expect((await repository.listEvents(owner, { types: ["SENT"] }))[0]!.payload.attachments).toEqual(["Alex-CV.pdf"]);

    // The draft's files changed after the review: nothing is sent, a new review is needed.
    const second = await service.requestReview(owner, pane, { draft: { ...draft, text: `${draft.text} Again.` }, summary: "Send Tamara the CV", attachmentsFrom: "d1" });
    draftMail.files = [{ id: "att-other", filename: "Other.pdf", mimeType: "application/pdf", data: pdf }];
    await expect(service.decideReview(owner, pane, { reviewId: second.reviewId, decision: "approve" })).rejects.toThrow("changed since the review");
    expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(1);
  });

  it("answers a calendar invitation only once the operator approves it, and names the re-consent for an account without Google Calendar (12/11)", async () => {
    const tool = vi.fn(async (_owner: string, _tool: string, args: Record<string, unknown>) => args.iCalUID === "crew@spaceapp.dev"
      ? { status: "BLOCKED" as const, statusReason: "The invitation is not in this account's calendar." }
      : { status: "COMPLETED" as const, result: { account: "me@gmail.com", eventId: "g1", response: "accepted" } });
    const repository = new InMemoryMailCopilotRepository();
    const service = createMailCopilotService({ google: () => ({ ...google, tool }), repository });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const rsvp = { account: "me@gmail.com", iCalUID: "abc@google.com", response: "accepted" as const, summary: "Yes to the Statuta call", threadId: "t1" };

    const { reviewId } = await service.requestRsvp(owner, pane, rsvp);
    // The ask only reads the event (15/11, decision f4996c2b); nothing is answered before the approval.
    expect(tool.mock.calls).toEqual([[owner, "calendar.respond", { iCalUID: "abc@google.com", response: "accepted", account: "me@gmail.com", check: true }]]);
    expect((await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] }))[0]).toMatchObject({ threadId: "t1",
      message: 'Review: answer "Yes" to the invitation: Yes to the Statuta call', payload: { reviewId, rsvp: { iCalUID: "abc@google.com", response: "accepted" } } });
    expect(await service.decideReview(owner, pane, { reviewId, decision: "approve" })).toEqual({ decision: "approve", sent: null });
    expect(tool).toHaveBeenLastCalledWith(owner, "calendar.respond", { iCalUID: "abc@google.com", response: "accepted", account: "me@gmail.com" });
    expect(await service.waitForReview(owner, { reviewId, waitMs: 0 })).toMatchObject({ decided: true, decision: "approve", answered: { eventId: "g1" } });
    // A rejected answer never reaches the calendar.
    const declined = await service.requestRsvp(owner, pane, { ...rsvp, response: "declined" });
    await service.decideReview(owner, pane, { reviewId: declined.reviewId, decision: "reject", note: "not now" });
    expect(tool.mock.calls.filter(([, , args]) => !args.check)).toHaveLength(1);
    // An invitation in no connected calendar (crew@spaceapp.dev, 15/11) is refused before the ask: no review, no decision to fail after the yes.
    const before = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).length;
    await expect(service.requestRsvp(owner, pane, { ...rsvp, iCalUID: "crew@spaceapp.dev" })).rejects.toThrow("The invitation is not in this account's calendar. No review was raised");
    expect(await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).toHaveLength(before);
    // A reject Nous's decision ran carries by "nous" (the decision ledger leaves it out); the operator's own carries none.
    const byNous = await service.requestRsvp(owner, pane, { ...rsvp, response: "declined" });
    await service.decideReview(owner, pane, { reviewId: byNous.reviewId, decision: "reject", note: "Duplicate" }, "nous");
    const decided = await repository.listEvents(owner, { types: ["REVIEW_DECIDED"] });
    expect(decided.find((event) => event.payload.reviewId === byNous.reviewId)!.payload.by).toBe("nous");
    expect(decided.find((event) => event.payload.reviewId === declined.reviewId)!.payload.by).toBeUndefined();

    const mailOnly = createMailCopilotService({ repository: new InMemoryMailCopilotRepository(),
      google: () => ({ ...google, tool, async googleAccounts() { return [{ email: "me@gmail.com", capabilities: ["MAIL_READ", "MAIL_COMPOSE"] as ConnectorCapability[] }]; } }) });
    await expect(mailOnly.requestRsvp(owner, pane, rsvp)).rejects.toThrow("me@gmail.com has not allowed Google Calendar for Space, so the copilot cannot answer invitations. "
      + "Allow Gmail & Calendar again for it in Job Copilot Setup → Google account.");
  });

  it("answers a question its own memory may answer with the memories first, and asks only with afterMemory (R13-5)", async () => {
    const { app, agent, repository, store, pane } = await fixture([]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const fact = await repository.upsertMemory({ ownerUserId: owner, kind: "FACT", key: "courier for lumora orders", text: "ACS Courier, tracking within 24 hours.", contactEmail: null, domain: null,
        accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
      const ask = (afterMemory?: boolean) => app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Which courier do lumora orders use?", ...(afterMemory ? { afterMemory } : {}) } });
      expect((await ask()).json()).toMatchObject({ questionId: null, memoryHits: [{ id: fact.id, text: "ACS Courier, tracking within 24 hours." }], note: expect.stringContaining("afterMemory: true") });
      expect(await repository.listEvents(owner, { types: ["QUESTION"], limit: 5 })).toEqual([]);
      expect((await ask(true)).json().questionId).toMatch(/^mailq:/);
    } finally {
      await app.close();
    }
  });

  it("brings back the approved rules that match a mail and the memories that answer the ask before needs_user, and records it only with afterRules (plan clipboard:CHtRG1NBudx_ 3.3)", async () => {
    const { app, agent, repository, store, pane, paneUrl, headers } = await fixture([
      { id: "m1", threadId: "t1", from: "Rex Courier <info@rex.example>", subject: "Shipment 881 waits at the depot", minutesAgo: 30, labelIds: ["INBOX"], plain: "Your parcel waits at our depot." }
    ]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const rule = await repository.createRule({ ownerUserId: owner, accountEmail: "me@gmail.com", name: "Rex depot notices", condition: { domain: "rex.example" },
        action: { type: "ARCHIVE" }, status: "APPROVED", confidence: 1, evidence: [], proposedBy: "USER" });
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item;
      const report = (extra: Record<string, unknown> = {}) => app.inject({ method: "POST", url: `${cli}/report`, headers: agent,
        payload: { eventId: item.id, outcome: "needs_user", summary: "The parcel waits at the depot.", ask: "Pick up the Rex parcel?", ...extra } });
      const refused = await report();
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.message).toContain(`${rule.id} "Rex depot notices" (ARCHIVE)`);
      expect(await repository.listEvents(owner, { types: ["NEEDS_USER"], limit: 5 })).toEqual([]);
      expect((await report({ afterRules: true, why: "The rule archives depot notices, but this parcel needs a pickup only you can arrange." })).statusCode).toBe(200);
      expect(await repository.listEvents(owner, { types: ["NEEDS_USER"], limit: 5 })).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it("recommends Approve on a review card whose reply an approved REPLY rule covers (R12-4)", async () => {
    const { app, agent, repository, store, pane } = await fixture([
      { id: "m1", threadId: "t1", from: "Anna Client <anna@acme.com>", subject: "Invoice question", minutesAgo: 30, labelIds: ["INBOX"], plain: "Can you resend the invoice?" }]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      let raised = 0;
      const review = async (to: string, subject = "Re: Invoice question") => {
        const draft = { account: "me@gmail.com", to: [to], subject, text: `Attached again (${++raised}).`, threadId: "t1" };
        const { reviewId } = (await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { draft, summary: "Resend the invoice" } })).json();
        const event = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"], limit: 50 })).find((item) => item.payload.reviewId === reviewId)!;
        const raise = vi.fn(async () => null);
        await notifyMailCopilotEvent(event, { roomId: pane.roomId, pane, owner, notifications: { raise, resolve: vi.fn(async () => 0) } as never });
        const payload = (raise.mock.calls[0] as unknown as [{ payload: { ask: { recommended?: string }; review?: unknown } }])[0].payload;
        // Operator 5/12 nous_msg:0b844c99: the card carries the reply Approve sends, for the Nous app that reads no Mail Copilot events.
        expect(payload.review).toEqual({ text: draft.text, from: "me@gmail.com", to: [to], cc: [], bcc: [], subject, attachments: [], inReplyTo: null });
        return payload.ask.recommended ?? null;
      };
      expect(await review("anna@acme.com")).toBeNull();
      await repository.createRule({ ownerUserId: owner, accountEmail: "me@gmail.com", name: "Invoices for acme", condition: { domain: "acme.com", subjectPattern: "^invoice" },
        action: { type: "REPLY" }, status: "APPROVED", confidence: 1, evidence: [], proposedBy: "USER" });
      expect(await review("anna@acme.com")).toBe("Approve");
      // Φ3 (19): the rule matches the thread's own inbound subject, never a reply prefix the draft's language adds.
      expect(await review("anna@acme.com", "SV: Invoice question")).toBe("Approve");
      expect(await review("bob@other.example")).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("C15: the backlog scan makes no triage item for a copy of our own send (a send-as alias), a must-surface one still gets one", async () => {
    const clock = "2026-12-06T11:21:58.000Z";
    const repository = new InMemoryMailCopilotRepository(() => clock);
    vi.spyOn(Date, "now").mockImplementation(() => Date.parse(clock));
    const gmail = fakeGmail("token-me", [
      { id: "o1", threadId: "ot1", from: "Office <office@myshop.example>", subject: "Our offer to Acme", minutesAgo: 8, labelIds: ["INBOX"], plain: "Copy of our send" },
      { id: "o2", threadId: "ot2", from: "Office <office@myshop.example>", subject: "Your payment failed", minutesAgo: 9, labelIds: ["INBOX"], plain: "Your card was declined" },
      { id: "o3", threadId: "ot3", from: "Anna <anna@acme.com>", subject: "Interview", minutesAgo: 10, labelIds: ["INBOX"], plain: "Tuesday?" }
    ], ["office@myshop.example"]);
    // Φ3 (20): the classifier's typed answer for the payment failure; every other mail is NONE.
    const classify: TextClassify = async ({ text }) => ({ kind: text.includes("Subject: Your payment failed") ? "PAYMENT_FAILURE" : "NONE", confidence: 0.95 }) as never;
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, now: () => clock, classify });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    // The sync recorded the copy as no work (status null, ownCopy); operator 22/12: every inbox mail is handed to the copilot, so the hourly pass offers it.
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "ot1", messageId: "o1", type: "MAIL_RECEIVED", status: null, message: "New mail", payload: { ownCopy: true } });
    const scan = await service.scanBacklog(owner, pane, null, true, false);
    const items = await repository.listEvents(owner, { paneId: pane.id, types: ["TRIAGE"], limit: 50 });
    expect(items.map((item) => item.threadId).sort()).toEqual(["ot1", "ot2", "ot3"]);
    expect(scan.kept).toEqual({});
  });

  it("Nous 11/12 (plan gOeW-GAtCN5T): operator 22/12: the inbox scan offers our own campaign mail too", async () => {
    const clock = "2026-12-11T21:00:00.000Z";
    const repository = new InMemoryMailCopilotRepository(() => clock);
    vi.spyOn(Date, "now").mockImplementation(() => Date.parse(clock));
    const gmail = fakeGmail("token-me", [
      { id: "c1", threadId: "ct1", from: "Brand <info@brand.example>", subject: "Three game keys", minutesAgo: 8, labelIds: ["INBOX"], plain: "Offers", headers: [{ name: "List-Unsubscribe", value: "<mailto:u@brand.example>" }] },
      // Operator 13/12: the shop's contact form writes from the campaign address without List-Unsubscribe; it is a customer question.
      { id: "c4", threadId: "ct4", from: "Brand <info@brand.example>", subject: "Question: [SK1] Phone case", minutesAgo: 14, labelIds: ["INBOX"], plain: "Is it in stock?" },
      { id: "c2", threadId: "ct2", from: "Anna <anna@acme.com>", subject: "Interview", minutesAgo: 10, labelIds: ["INBOX"], plain: "Tuesday?" },
      // engproj:LEvZRsHzqTf6: the shop's internal alert shares the campaign sender and must still reach the copilot.
      { id: "c3", threadId: "ct3", from: "Brand <info@brand.example>", subject: "401 - Έλεγχος παραγγελιών: προβλήματα προς έλεγχο", minutesAgo: 12, labelIds: ["INBOX"], plain: "#157826 refund document missing" }
    ]);
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, now: () => clock, campaignSenders: async () => ["info@brand.example"] });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const scan = await service.scanBacklog("user:owner", pane, null, true, false);
    expect((await repository.listEvents("user:owner", { paneId: pane.id, types: ["TRIAGE"], limit: 50 })).map((item) => item.threadId).sort()).toEqual(["ct1", "ct2", "ct3", "ct4"]);
    expect(scan.kept).toEqual({});
  });

  it("14/12 audit: a run end that repeats the last one's NOT HANDLED line tells Nous once; a changed line tells it again", async () => {
    const repository = new InMemoryMailCopilotRepository();
    const gmail = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hi", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hello" }]);
    const notices: string[] = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, notice: async (_owner, _key, line) => { notices.push(line); } });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const run = async () => {
      await service.startRun("user:owner", pane.id, true);
      for (let step = 0; step < 5; step++) {
        const next = await service.nextItem("user:owner", pane, { waitMs: 0 }) as { done: boolean; item: MailCopilotEvent | null; needsAction?: string[] };
        if (next.done) return next.needsAction;
        if (next.item) await service.reportItem("user:owner", pane, { eventId: next.item.id, outcome: "labeled", summary: "Kept.", memoryIds: [] });
      }
      throw new Error("the run did not finish");
    };
    expect(await run()).toEqual(["1 INBOX threads no open item, review or decision accounts for (1 labeled)"]);
    expect(await run()).toEqual(["1 INBOX threads no open item, review or decision accounts for (1 labeled)"]);
    expect(notices).toHaveLength(1);
    const real = gmail.fetchImpl.getMockImplementation()!;
    gmail.fetchImpl.mockImplementation(async (input, init) => String(input).includes("/labels/INBOX") ? Response.json({ id: "INBOX", threadsTotal: 5 }) : real(input, init));
    await run();
    expect(notices).toHaveLength(2);
    expect(notices[1]).toContain("WITHOUT checking the whole inbox");
  });

  it("operator 7/12 nous_msg:3ba3b416: a Skroutz order the copilot hands on goes to Nous as decided, never a need-you card or count", async () => {
    const clock = "2026-12-12T10:00:00.000Z";
    const repository = new InMemoryMailCopilotRepository(() => clock);
    const notices: string[] = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", []).fetchImpl, repository, now: () => clock,
      notice: async (_owner, _key, line) => { notices.push(line); } });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const run = await repository.createRun({ ownerUserId: owner, paneId: pane.id, status: "RUNNING" });
    const item = await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: run.id, accountEmail: "me@gmail.com", threadId: null, messageId: "k1", type: "TRIAGE", status: "PENDING",
      message: "Triage", payload: { from: { address: "noreply@skroutz.gr" }, subject: "Νέα παραγγελία για το κατάστημά σας!" } });
    const reported = await service.reportItem(owner, pane, { eventId: item.id, outcome: "needs_user", summary: "Skroutz order 261205-1600004", memoryIds: [], ask: "Accept it?" });
    expect(reported).toMatchObject({ type: "TRIAGED", payload: { skroutzOrder: true } });
    expect((await repository.getActiveRun(pane.id))!.counters).toMatchObject({ toNous: 1, needsUser: 0 });
    expect(notices.join("\n")).toContain("never yours to accept");
  });

  it("keeps a needs_user report's typed alert (security alert, failed payment) for Space's must-ask, and refuses an unknown one (Φ3 (11))", async () => {
    const repository = new InMemoryMailCopilotRepository(() => "2026-12-21T10:00:00.000Z");
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", []).fetchImpl, repository, now: () => "2026-12-21T10:00:00.000Z" });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    const run = await repository.createRun({ ownerUserId: owner, paneId: pane.id, status: "RUNNING" });
    const item = await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: run.id, accountEmail: "someone@example.invalid", threadId: "t1", messageId: "a1", type: "TRIAGE", status: "PENDING",
      message: "Triage", payload: { from: { address: "alerts@example.invalid" }, subject: "Alert" } });
    const reported = await service.reportItem(owner, pane, { eventId: item.id, outcome: "needs_user", summary: "Workspace: a sign-in I cannot confirm.", memoryIds: [], afterRules: true, alert: "SECURITY_ALERT", stated: { hands: "SIGN_IN" } });
    expect(reported).toMatchObject({ type: "NEEDS_USER", payload: { alert: "SECURITY_ALERT", stated: { hands: "SIGN_IN" } } });
    expect(mailCopilotReportRequestSchema.safeParse({ eventId: item.id, outcome: "needs_user", summary: "x", alert: "PAYMENT_FAILED" }).success).toBe(true);
    expect(mailCopilotReportRequestSchema.safeParse({ eventId: item.id, outcome: "needs_user", summary: "x", alert: "suspicious" }).success).toBe(false);
  });

  it("hides the daily sort while another pane's mail waits: the queue is shared and starts this pane first", async () => {
    let clock = "2026-10-27T00:00:00.000Z";
    const repository = new InMemoryMailCopilotRepository(() => clock);
    const kickoffs: string[] = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", []).fetchImpl, repository, now: () => clock,
      kickoff: { ready: async () => true, send: async (_pane, run) => { kickoffs.push(run.id); } } });
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Mail", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const next = async () => (await service.runView("user:owner", pane.id, { pane, timeZone: "UTC" })).next;
    expect(await next()).toMatchObject({ reason: "DAILY_SORT" });
    await repository.createEvent({ ownerUserId: "user:owner", paneId: "pane:othermail1", runId: null, accountEmail: "other@example.invalid", threadId: "t9", messageId: "m9", type: "MAIL_RECEIVED", status: "PENDING", message: "New mail", payload: {} });
    expect(await next()).toBeNull();
    clock = "2026-10-27T01:00:00.000Z";
    expect(await service.startForNewMail("user:owner", pane)).toBe(true);
    expect(kickoffs).toHaveLength(1);
  });

  it("a daily start that meets a new-mail start shares its run and one kickoff, under the starter that came first", async () => {
    const kickoffs: string[] = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", []).fetchImpl, repository: new InMemoryMailCopilotRepository(),
      kickoff: { ready: async () => true, send: async (_pane, run) => { kickoffs.push(run.id); } } });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    expect(await Promise.all([service.autostart("user:owner", pane), service.autostart("user:owner", pane, false, "SCHEDULE")])).toEqual([true, true]);
    expect(kickoffs).toHaveLength(1);
    expect((await service.runView("user:owner", pane.id)).started).toMatchObject({ by: "NEW_MAIL" });
  });

  it("Start after Stop keeps the last 24 hours' counts and the activity", async () => {
    let clock = Date.now();
    const repository = new InMemoryMailCopilotRepository(() => new Date(clock += 1).toISOString()); // no two events share a millisecond
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", []).fetchImpl, repository });
    const { run } = await service.startRun("user:owner", "pane:mail0001", "OPERATOR");
    await repository.updateRun("user:owner", run.id, { counters: { ...run.counters, taken: 4 } });
    await service.stopRun("user:owner", "pane:mail0001");
    const before = (await repository.listEvents("user:owner", { paneId: "pane:mail0001" })).map((event) => event.id);
    const again = await service.startRun("user:owner", "pane:mail0001", "OPERATOR");
    expect(again.run.id).not.toBe(run.id);
    expect(await service.runView("user:owner", "pane:mail0001")).toMatchObject({ status: "RUNNING", last24h: { taken: 4 }, started: { by: "OPERATOR" } });
    expect((await repository.listEvents("user:owner", { paneId: "pane:mail0001" })).map((event) => event.id)).toEqual(expect.arrayContaining(before));
    expect(before.length).toBeGreaterThan(1);
  });

  it("the daily start leaves a run the operator paused alone, and a scheduled resume is not marked as the operator's", async () => {
    const repository = new InMemoryMailCopilotRepository();
    const send = vi.fn(async () => {});
    const service = createMailCopilotService({ google: () => google, gmailFetch: fakeGmail("token-me", []).fetchImpl, repository, kickoff: { ready: async () => true, send } });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const { run } = await service.startRun("user:owner", pane.id, "OPERATOR");
    await service.pauseRun("user:owner", pane.id);
    expect(await service.autostart("user:owner", pane, false, "SCHEDULE")).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect((await service.runView("user:owner", pane.id)).status).toBe("PAUSED");
    expect(await service.startRun("user:owner", pane.id, "SCHEDULE")).toMatchObject({ run: { id: run.id, status: "RUNNING" }, resumed: true });
    expect((await repository.listEvents("user:owner", { types: ["RUN_RESUMED"] })).map((event) => event.payload)).toEqual([{ startedBy: "SCHEDULE" }]);
  });

  it("starts the daily organize run once a day at the pane's hour in the owner's zone, only unpaused with a CLI, over the whole inbox (operator 2026-10-27), and an hourly pass (operator 26/11)", async () => {
    let clock = "2026-10-27T01:30:00.000Z"; // 08:30 in Jakarta
    const repository = new InMemoryMailCopilotRepository(() => clock);
    vi.spyOn(Date, "now").mockImplementation(() => Date.parse(clock)); // the fake Gmail dates its mail from Date.now
    const inbox: FakeMessage[] = [
      { id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Interview", minutesAgo: 30, labelIds: ["INBOX"], plain: "Tuesday?" },
      { id: "m2", threadId: "t2", from: "Canislog <no-reply@greenhouse.io>", subject: "Thank you for applying", minutesAgo: 60 * 24 * 5, labelIds: ["INBOX"], plain: "Received" },
      { id: "m3", threadId: "t3", from: "Shop <news@shop.example>", subject: "Sale", minutesAgo: 60 * 24 * 3, labelIds: ["INBOX"], plain: "50% off" },
      { id: "m4", threadId: "t4", from: "Bob <bob@acme.com>", subject: "Contract", minutesAgo: 60 * 24 * 2, labelIds: ["INBOX"], plain: "Sign it" },
      { id: "m7", threadId: "t7", from: "Carol <carol@acme.com>", subject: "Quote", minutesAgo: 60 * 24 * 4, labelIds: ["INBOX"], plain: "Price?" }
    ];
    const gmail = fakeGmail("token-me", inbox);
    let cliUp = false;
    const kickoffs: string[] = [];
    const cliStarts: string[] = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, now: () => clock,
      kickoff: { ready: async () => cliUp, cliRunning: async () => cliUp, startCli: async (pane) => { cliStarts.push(pane.id); return true; }, send: async (_pane, run) => { kickoffs.push(run.id); } } });
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Mail", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    // t3 was skipped, t4 decided already: the hourly pass leaves both, the daily pass checks them again (5/12 nous_msg:b1206293); t7 waits on an open review.
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t3", messageId: "m3", type: "TRIAGE", status: "DONE", message: "Triage: Sale", payload: {} });
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t3", messageId: "m3", type: "SKIPPED", status: null, message: "Skipped", payload: {} });
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t4", messageId: "m4", type: "NEEDS_USER", status: null, message: "Contract to sign", payload: {} });
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t7", messageId: "m7", type: "REVIEW_REQUESTED", status: null, message: "Review: quote", payload: { reviewId: "mailrev:t7" } });
    const zone = "Asia$1Jakarta";

    expect(await service.nextStart(owner, pane, zone)).toEqual({ reason: "DAILY_SORT", at: "2026-10-27T02:00:00.000Z" });
    expect(await service.dailyRun(owner, pane, zone)).toBe(false); // before 09:00: the hourly pass only, its kickoff waits for the CLI
    const pendingThreads = async () => (await repository.listEvents(owner, { paneId: pane.id, types: ["TRIAGE"], status: ["PENDING"], limit: 50 })).map((item) => item.threadId).sort();
    // Undecided mail, automated senders included; the skipped t3 waits for the daily pass.
    expect(await pendingThreads()).toEqual(["t1", "t2"]);
    clock = "2026-10-27T02:30:00.000Z"; // 09:30
    expect(await service.nextStart(owner, pane, zone)).toBeNull(); // due already: no time to show
    expect(await service.dailyRun(owner, pane, zone)).toBe(false); // the CLI is down: Space starts it, the pass waits for its prompt
    expect(cliStarts).toEqual([pane.id]);
    const paused = { ...pane, mailCopilotMetadata: { version: 1 as const, settings: { ...defaultMailCopilotPaneMetadata().settings, paused: true } } };
    cliUp = true;
    expect(await service.dailyRun(owner, paused, zone)).toBe(false);
    expect(kickoffs).toEqual([]);

    expect(await service.dailyRun(owner, pane, zone)).toBe(true);
    expect(kickoffs).toHaveLength(1);
    expect((await service.runView(owner, pane.id)).started).toMatchObject({ by: "SCHEDULE" });
    expect(await service.nextStart(owner, pane, zone)).toEqual({ reason: "DAILY_SORT", at: "2026-10-28T02:00:00.000Z" });
    expect(await service.nextStart(owner, paused, zone)).toBeNull();
    // Every inbox conversation, decided before or not, automated senders and old mail included, once; never one whose review still waits.
    const items = await repository.listEvents(owner, { paneId: pane.id, types: ["TRIAGE"], status: ["PENDING"], limit: 50 });
    expect(items.map((item) => item.threadId).sort()).toEqual(["t1", "t2", "t3", "t4"]);
    const t4Item = items.find((item) => item.threadId === "t4")!;
    expect(t4Item.payload.previously).toMatchObject({ type: "NEEDS_USER", message: "Contract to sign" });
    // The copilot checks t4 again and still leaves it for the operator: the hourly passes keep that decision.
    await repository.setItemStatus(owner, t4Item.id, "DONE");
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t4", messageId: "m4", type: "NEEDS_USER", status: null, message: "Contract still to sign", payload: {} });
    expect(await service.dailyRun(owner, pane, zone)).toBe(false); // once a day
    clock = "2026-10-27T10:00:00.000Z";
    expect(await service.dailyRun(owner, pane, zone)).toBe(false);
    expect((await repository.listEvents(owner, { paneId: pane.id, types: ["TRIAGE"], limit: 50 })).length).toBe(5);
    // New automated mail the sync makes no item for goes to the copilot within the hour, once.
    inbox.push({ id: "m5", threadId: "t5", from: "Google <sc-noreply@google.com>", subject: "Indexing", minutesAgo: 5, labelIds: ["INBOX"], plain: "Pages" });
    expect(await service.dailyRun(owner, pane, zone)).toBe(false); // the 17:00 pass already ran
    clock = "2026-10-27T11:00:00.000Z";
    await service.dailyRun(owner, pane, zone);
    expect(await pendingThreads()).toEqual(["t1", "t2", "t3", "t5"]);
    clock = "2026-10-27T12:00:00.000Z";
    await service.dailyRun(owner, pane, zone);
    expect((await repository.listEvents(owner, { paneId: pane.id, types: ["TRIAGE"], limit: 50 })).length).toBe(6);
    // Our own reply in a decided conversation is no new mail: it stays decided (REV1127-006).
    inbox.push({ id: "m4r", threadId: "t4", from: "Me <me@gmail.com>", subject: "Re: Contract", minutesAgo: 20, labelIds: ["SENT"], plain: "Will do" });
    clock = "2026-10-27T13:00:00.000Z"; // the next hourly pass
    await service.dailyRun(owner, pane, zone);
    expect(await pendingThreads()).not.toContain("t4");
    // New mail in a decided conversation brings it back: its older decision no longer counts (26/11).
    inbox.push({ id: "m6", threadId: "t4", from: "Bob <bob@acme.com>", subject: "Re: Contract", minutesAgo: 10, labelIds: ["INBOX"], plain: "Signed" });
    clock = "2026-10-27T14:00:00.000Z";
    await service.dailyRun(owner, pane, zone);
    expect(await pendingThreads()).toEqual(["t1", "t2", "t3", "t4", "t5"]);

    clock = "2026-10-28T02:30:00.000Z"; // the next day; waiting items are not made twice; the run idle since yesterday gets its kickoff again
    expect(await service.dailyRun(owner, pane, zone)).toBe(true);
    expect((await repository.listEvents(owner, { paneId: pane.id, types: ["TRIAGE"], limit: 50 })).length).toBe(7);
    expect(await pendingThreads()).not.toContain("t7");
    const kicked = kickoffs.length; // the daily one, the 18:00 pass's when the run sat idle
    expect(kicked).toBeGreaterThanOrEqual(2);
    // New mail with work items starts the run on its own; a run kicked a minute ago is not kicked again; nothing pending starts nothing.
    expect(await service.startForNewMail(owner, pane)).toBe(true);
    expect(kickoffs).toHaveLength(kicked);
    expect(await service.startForNewMail("user:nobody", pane)).toBe(false);
    expect((await repository.listEvents(owner, { paneId: pane.id, types: ["NOTE"], limit: 50 })).map((event) => event.payload.dailyRun).sort()).toEqual(["2026-10-27", "2026-10-28"]);
  });

  it("5/12: an account Gmail refuses is tried again, not counted as read, and one pass serves every Mail pane of the owner", async () => {
    let clock = "2026-10-27T01:30:00.000Z"; // 08:30 in Jakarta
    const repository = new InMemoryMailCopilotRepository(() => clock);
    vi.spyOn(Date, "now").mockImplementation(() => Date.parse(clock));
    const me = fakeGmail("token-me", [{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hello", minutesAgo: 30, labelIds: ["INBOX"], plain: "Hi" }]);
    const shop = fakeGmail("token-shop", [
      { id: "s1", threadId: "s1", from: "Skroutz <noreply@skroutz.gr>", subject: "New order", minutesAgo: 20, labelIds: ["INBOX"], plain: "Order 1" },
      { id: "s2", threadId: "s2", from: "Courier <info@courier.example>", subject: "Pickup", minutesAgo: 60 * 24, labelIds: ["INBOX"], plain: "Tomorrow" }
    ]);
    let refused = true;
    const listings: string[] = [];
    const gmailFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const token = (init?.headers as Record<string, string>)?.authorization;
      if (String(input).includes("/threads?")) listings.push(token ?? "");
      if (token === "Bearer token-shop") return refused && String(input).includes("/threads?") ? Response.json({ error: { message: "Quota exceeded" } }, { status: 400 }) : shop.fetchImpl(input, init);
      return me.fetchImpl(input, init);
    }) as typeof fetch;
    const accounts = { ...google, async googleAccounts() { return [{ email: "me@gmail.com", capabilities: full }, { email: "shop@lumora.example", capabilities: full }]; },
      async googleAccessToken(_owner: string, email: string) { return email === "shop@lumora.example" ? "token-shop" : "token-me"; } };
    const service = createMailCopilotService({ google: () => accounts, gmailFetch, repository, now: () => clock,
      kickoff: { ready: async () => true, cliRunning: async () => true, startCli: async () => true, send: async () => undefined } });
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Mail", initialPaneCount: 0 });
    const first = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const second = store.createPane({ roomId: room.id, title: "Mail Copilot 2", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const owner = "user:owner";
    await repository.createEvent({ ownerUserId: owner, paneId: first.id, runId: null, accountEmail: "shop@lumora.example", threadId: "s2", messageId: "s2", type: "SKIPPED", status: null, message: "Skipped", payload: {} });
    const triaged = async () => (await repository.listEvents(owner, { types: ["TRIAGE"], limit: 50 })).map((item) => item.threadId).sort();
    const zone = "Asia$1Jakarta";

    await service.dailyRun(owner, first, zone);
    expect(await triaged()).toEqual(["t1"]); // the shop's refused page made no item and is owed
    const read = listings.length;
    await service.dailyRun(owner, second, zone);
    expect(listings).toHaveLength(read); // the second pane reads no inbox the first read this hour; the refused one waits its retry
    refused = false;
    clock = "2026-10-27T01:32:00.000Z";
    await service.dailyRun(owner, first, zone);
    expect(await triaged()).toEqual(["t1"]);
    clock = "2026-10-27T01:36:00.000Z"; // retried, without the skipped s2 (hourly)
    await service.dailyRun(owner, second, zone);
    expect(await triaged()).toEqual(["s1", "t1"]);

    // The daily pass refused for the shop: a NOTE names it and the retry offers its skipped s2 again.
    refused = true;
    clock = "2026-10-27T02:30:00.000Z";
    await service.dailyRun(owner, first, zone);
    expect((await repository.listEvents(owner, { types: ["NOTE"], limit: 50 })).some((event) => /Daily inbox scan failed for shop@lumora\.example/.test(event.message))).toBe(true);
    expect(await triaged()).toEqual(["s1", "t1"]);
    refused = false;
    clock = "2026-10-27T02:36:00.000Z";
    await service.dailyRun(owner, second, zone);
    expect(await triaged()).toEqual(["s1", "s2", "t1"]);
  });

  it("types a kickoff only into a running CLI at an empty prompt, and starts a stopped CLI at most once in 10 minutes", async () => {
    let session: unknown = null;
    let screen: Partial<RoomPaneObservation> = { state: "WORKING" };
    const starts: string[] = [];
    const kickoff = createMailCopilotKickoff({ store: { getActivePaneCliSession: async () => session } as never, terminal: {} as never,
      inspect: async () => ({ sessionId: "cli_session:mail1", promptFingerprint: "fp", text: "────\n❯ \n────", ...screen }) as RoomPaneObservation,
      start: async (pane) => { starts.push(pane.id); } });
    const pane = { id: "pane:mail0001" } as Pane;
    expect(await kickoff.cliRunning!(pane)).toBe(false);
    await kickoff.startCli!(pane);
    await kickoff.startCli!(pane);
    expect(starts).toEqual([pane.id]);
    session = { sessionId: "cli_session:mail1", purpose: "NORMAL", isActive: true, status: "RUNNING" };
    expect(await kickoff.cliRunning!(pane)).toBe(true);
    expect(await kickoff.ready(pane)).toBe(false); // the agent is working
    screen = { state: "IDLE" };
    expect(await kickoff.ready(pane)).toBe(true);
    screen = { state: "IDLE", text: "────\n❯ half-written draft\n────" };
    expect(await kickoff.ready(pane)).toBe(false);
    // Nous 03:20 BKK: a session that never got a kickoff from Space (a restart) is new until one goes in; a restart makes it new again.
    const typed = createMailCopilotKickoff({ store: { getActivePaneCliSession: async () => session } as never, terminal: { runSerializedTerminalMutation: async () => undefined } as never });
    expect(await typed.newSession!(pane)).toBe(true);
    await typed.send(pane, { id: "mailrun:run00001" } as MailCopilotRun);
    expect(await typed.newSession!(pane)).toBe(false);
    session = { ...(session as object), sessionId: "cli_session:mail2" };
    expect(await typed.newSession!(pane)).toBe(true);
  });

  it("counts a session record with no host process as stopped, so the keep-alive starts it (20/11 Bob: allocated, never attached)", async () => {
    const session = { sessionId: "cli_session:mail3", purpose: "NORMAL", isActive: true, status: "IDLE" };
    let hostRuns = false;
    const kickoff = createMailCopilotKickoff({ store: { getActivePaneCliSession: async () => session } as never, terminal: {} as never,
      start: async () => undefined, hostRunning: async (checked) => checked.sessionId === session.sessionId && hostRuns });
    const pane = { id: "pane:mail0001" } as Pane;
    expect(await kickoff.cliRunning!(pane)).toBe(false);
    hostRuns = true;
    expect(await kickoff.cliRunning!(pane)).toBe(true);
  });

  it("compacts an idle Claude conversation before a new run's kickoff, never before a run's repeated kickoff (plan qH5emwVaV6yO step 9)", async () => {
    const typed: string[] = [];
    const terminal = { runSerializedTerminalMutation: async (_id: string, run: () => Promise<void>) => { await run(); },
      observeRoomScreenUndimmed: async () => "────\n❯ \n────", sendInput: async (_id: string, data: string, _trace: string, _turn: null, key: string) => { typed.push(data); keys.push(key); } };
    const keys: string[] = [];
    const session = { sessionId: "cli_session:mail1", runtimeId: "cli:claude", purpose: "NORMAL", isActive: true, status: "RUNNING" };
    const kickoff = createMailCopilotKickoff({ store: { getActivePaneCliSession: async () => session } as never, terminal: terminal as never });
    const pane = { id: "pane:mail0001" } as Pane;
    await kickoff.send(pane, { id: "mailrun:run00001", kickoffSentAt: null } as MailCopilotRun);
    expect(typed[0]).toBe("\u001b[200~/compact\u001b[201~");
    expect(typed.filter((data) => data.includes("Mail Copilot run mailrun:run00001"))).toHaveLength(1);
    typed.length = 0;
    await kickoff.send(pane, { id: "mailrun:run00001", kickoffSentAt: "2026-11-06T05:00:00.000Z" } as MailCopilotRun);
    expect(typed.some((data) => data.includes("/compact"))).toBe(false);
    // The host keeps an input key until the CLI exits: the keep-alive's re-kick of the same run types under its own key, never the first one's.
    const prompts = keys.filter((key) => key.endsWith(":prompt") && !key.includes(":compact"));
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toMatch(/^mail-copilot:mailrun:run00001:kickoff:/);
    expect(prompts[1]).not.toBe(prompts[0]);
  });

  it("asks what to do with a mail left to the operator, and stops asking once they handled the thread (plan clipboard:5AQvaoSR-IZa)", async () => {
    const { app, pane, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Anna Client <anna@acme.com>", subject: "Sign the form", minutesAgo: 30, labelIds: ["INBOX"], plain: "Please sign the attached form." }
    ]);
    const open = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ kind: string; payload: Record<string, unknown> }>)
      .filter((entry) => entry.kind === "NEEDS_USER");
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item;
      const report = (stated: Record<string, unknown>, summary = "Only you can sign this form.") => app.inject({ method: "POST", url: `${cli}/report`, headers: agent,
        payload: { eventId: item.id, outcome: "needs_user", summary, ask: "Sign Anna's form?", ...stated } });
      // Operator 12/12 (stage 6): an ask that becomes a card says what it is about and why it needs the operator, or nothing is asked; the
      // refusal names the field, and a tool loaded before the fields writes them as lines of its summary.
      const refused = await report({ about: undefined });
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error.message).toMatch(/`about` is missing.*`why` is missing.*"About: …", "Why you: …".*Nothing asked\./s);
      expect((await report({ about: "Anna's contract form for the spring order" })).json().error.message).toMatch(/^(?!.*`about` is missing).*`why` is missing/s);
      expect(await open()).toEqual([]);
      expect((await report({ about: undefined, hands: "SIGNATURE" }, "Only you can sign this form.\nAbout: Anna's contract form for the spring order\nWhy you: it takes your own signature")).statusCode).toBe(200);
      const [asked] = await open();
      // "I handled it" is a completion, never the default recommendation (70a0523a19, operator 16/11).
      expect(asked!.payload.ask).toEqual({ question: "Sign Anna's form?", about: "Anna's contract form for the spring order", options: ["Yes", "No", "I handled it", "Ignore it"], answer: { kind: "MAIL_FIX", account: "me@gmail.com", threadId: "t1" } });
      // Φ1.6: the hands its agent declared are on the card, where declaredHands reads them.
      expect((await report({ hands: "SOMETHING" })).statusCode).toBe(422);
      expect(asked!.payload).toMatchObject({ hands: "SIGNATURE", why: "it takes your own signature", brief: { subject: "Anna's contract form for the spring order", why: "it takes your own signature" } });
      expect((await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t1/modify", headers, payload: { account: "me@gmail.com", action: "archive", paneId: pane.id } })).statusCode).toBe(200);
      expect(await open()).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("raises no card for a job test or interview invite left to the operator (operator rule 28/11, card 4016c8f8), but still for a plain meeting ask", async () => {
    const { app, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "hirelo1 <talent@hirelo1.example>", subject: "Your AI interview link was extended", minutesAgo: 30, labelIds: ["INBOX", "Label_3"],
        plain: "We have invited you to an AI interview for Sr. Full-Stack Engineer. The link is extended by 24 hours." },
      { id: "m2", threadId: "t2", from: "Anna Client <anna@acme.com>", subject: "Quick call", minutesAgo: 20, labelIds: ["INBOX"], plain: "Please book a time for a call next week." },
      // REV1130-005: an invite in a thread Job Copilot never filed, and a filed one whose "test" is in another sentence, keep their cards.
      { id: "m3", threadId: "t3", from: "Bob <bob@acme.com>", subject: "Interview", minutesAgo: 15, labelIds: ["INBOX"], plain: "We have invited you to an interview next week." },
      { id: "m4", threadId: "t4", from: "Cleo <cleo@acme.com>", subject: "Staging", minutesAgo: 10, labelIds: ["INBOX", "Label_3"], plain: "Could you pick a time for a call this week? The load tests on staging passed." }]);
    const open = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ kind: string; link: { target: string } }>)
      .filter((entry) => entry.kind === "NEEDS_USER");
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const seen = new Set<string>();
      for (let i = 0; i < 4; i += 1) {
        const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item;
        await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.id, outcome: "needs_user", summary: "Left in the inbox for you.", ask: "Reply to this mail?" } });
        // The pane's one needs-you card is refreshed by each raise, so its thread is read after every report.
        await vi.waitFor(async () => { if (item.threadId !== "t1") expect((await open()).map((card) => card.link.target)).toContain(`thread:me@gmail.com:${item.threadId}`); });
        for (const card of await open()) seen.add(card.link.target);
      }
      expect([...seen].sort()).toEqual(["thread:me@gmail.com:t2", "thread:me@gmail.com:t3", "thread:me@gmail.com:t4"]);
    } finally {
      await app.close();
    }
  });

  it("raises no card for an Action needed mail the classifier could not read (operator 23/12, hirelo1 x9); other unread mail keeps its card", async () => {
    const { app, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Support <support@interviews.example>", subject: "Hirelo1 AI Interview Invitation", minutesAgo: 30, labelIds: ["INBOX", "Label_4"], plain: "This interview link will expire in 48 hours." },
      { id: "m2", threadId: "t2", from: "Anna Client <anna@client.example>", subject: "Unread question", minutesAgo: 20, labelIds: ["INBOX", "Label_3"], plain: "Which one do you want?" }]);
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const seen = new Set<string>();
      for (let i = 0; i < 2; i += 1) {
        const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item;
        await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.id, outcome: "needs_user", summary: "Left in the inbox for you.", ask: "Reply to this mail?" } });
        const open = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ kind: string; link: { target: string } }>).filter((entry) => entry.kind === "NEEDS_USER");
        if (item.threadId === "t2") await vi.waitFor(async () => { expect(await open()).toHaveLength(1); });
        for (const card of await open()) seen.add(card.link.target);
      }
      expect([...seen]).toEqual(["thread:me@gmail.com:t2"]);
    } finally {
      await app.close();
    }
  });

  it("closes the thread's needs-you card once a review in that thread was sent (2/11: Orbfusion's card stayed after REVIEW_DECIDED sent)", async () => {
    const { app, headers, agent, paneUrl } = await fixture([
      { id: "m1", threadId: "t1", from: "Anna Client <anna@acme.com>", subject: "Invoice question", minutesAgo: 30, labelIds: ["INBOX"], plain: "Can you resend the invoice?" }]);
    const open = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ kind: string }>)
      .filter((entry) => entry.kind === "NEEDS_USER");
    try {
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const item = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json().item;
      await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: item.id, outcome: "needs_user", summary: "Anna wants the invoice again.", ask: "Resend Anna's invoice?" } });
      expect(await open()).toHaveLength(1);
      const draft = { account: "me@gmail.com", to: ["anna@acme.com"], subject: "Re: Invoice question", text: "Attached again.", threadId: "t1" };
      const { reviewId } = (await app.inject({ method: "POST", url: `${cli}/review`, headers: agent, payload: { draft, summary: "Resend the invoice" } })).json();
      expect((await app.inject({ method: "POST", url: `${paneUrl}/review`, headers, payload: { reviewId, decision: "approve" } })).json()).toMatchObject({ sent: { threadId: "t1" } });
      expect(await open()).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("holds a NEEDS_USER card for Nous under \"Copilot questions go to Nous first\", and raises it as before when Nous does not hold (queue item 32)", async () => {
    for (const holds of [true, false]) {
      const repository = new InMemorySpaceNotificationsRepository();
      const notifications = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
        recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
        nous: { held: async () => false, raised: () => {}, holdsCopilotQuestions: async () => holds } });
      const pane = { id: "pane:mail0001", title: "Mail", mailCopilotMetadata: defaultMailCopilotPaneMetadata() } as Pane;
      const event = { id: "mailevt:sign00001", type: "NEEDS_USER", accountEmail: "me@gmail.com", threadId: "t1", message: "Only you can sign this form.", payload: { ask: "Sign the form?" } } as unknown as MailCopilotEvent;
      await notifyMailCopilotEvent(event, { roomId: "room:mail0001", pane, owner: "user:operator", notifications });
      const card = (await notifications.list("user:operator", { status: "ALL", limit: 10 })).find((entry) => entry.kind === "NEEDS_USER");
      expect(Boolean(card!.payload.heldForNous)).toBe(holds);
      // goal ee5a573e: the card says what the copilot read, so the daily REVIEW does not count it as bare; since 12/12 (stage 5) its details are the body.
      expect(card!.body).toBe("Only you can sign this form.\n\nChecked first:\n• Thread: me@gmail.com t1, read by Mail\n• Labels and rules: none of Mail's rules settles this mail alone");
    }
  });

  it("deletes only a draft the copilot saved itself and nobody changed since", async () => {
    const { app, agent, gmail, repository, store, pane } = await fixture([]);
    try {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const remove = (draftId: string) => app.inject({ method: "POST", url: `${cli}/draft/delete`, headers: agent, payload: { account: "me@gmail.com", draftId } });
      expect((await app.inject({ method: "POST", url: `${cli}/draft`, headers: agent, payload: { account: "me@gmail.com", to: ["anna@acme.com"], subject: "Quote", text: "Quote draft" } })).json())
        .toEqual({ draftId: "draft-1", messageId: "draft-msg-1", threadId: "t-draft-1" });
      // 2/12: a new conversation's DRAFTED event carries Gmail's thread id, so watchDrafts follows it.
      expect((await repository.listEvents(owner, { types: ["DRAFTED"] }))[0]).toMatchObject({ threadId: "t-draft-1" });
      expect((await remove("draft-op")).json().error.message).toMatch(/did not save that draft/);
      gmail.draftMessages.set("draft-1", "draft-msg-edited");
      expect((await remove("draft-1")).json().error.message).toMatch(/changed after the copilot saved it/);
      gmail.draftMessages.set("draft-1", "draft-msg-1");
      expect((await remove("draft-1")).json()).toEqual({ ok: true });
      expect(gmail.deletedDrafts).toEqual(["draft-1"]);
    } finally {
      await app.close();
    }
  });

  it("deletes any mail or draft at every autonomy: a message to the Trash, a draft discarded", async () => {
    const { app, agent, gmail, pane, headers } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Invoice", minutesAgo: 5, labelIds: ["INBOX"], plain: "Hi" }]);
    try {
      const remove = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `${cli}/delete`, headers: agent, payload: { account: "me@gmail.com", ...payload } });
      // The pane is on Assist, where space_mail_trash asks for a review; delete does not.
      expect((await remove({ messageId: "m1" })).json()).toEqual({ ok: true, trashed: "m1" });
      expect(gmail.writes.map((write) => write.path)).toContain("/messages/m1/trash");
      expect((await remove({ draftId: "draft-op" })).json()).toEqual({ ok: true, discarded: "draft-op" });
      expect(gmail.deletedDrafts).toEqual(["draft-op"]);
      expect((await remove({ messageId: "m1", draftId: "draft-op" })).statusCode).toBe(422);
      expect((await remove({})).statusCode).toBe(422);
      const events = (await app.inject({ method: "GET", url: `/api/mail-copilot/events?paneId=${encodeURIComponent(pane.id)}&limit=10`, headers })).json().events as Array<{ type: string; message: string }>;
      expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ type: "TRASHED", message: "The copilot deleted: Invoice from Anna <anna@acme.com>" }), expect.objectContaining({ type: "NOTE", message: "The copilot discarded a draft" })]));
    } finally {
      await app.close();
    }
  });

  it("pauses and resumes, answers questions into memory, sends alone under Full within the hourly cap, and keeps the operator's memory editable", async () => {
    const { app, headers, agent, gmail, paneUrl, repository, pane, store } = await fixture([{ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Hello", minutesAgo: 5, labelIds: ["INBOX"], plain: "Hi" },
      { id: "m-auto", threadId: "t-auto", from: "Shop <orders@shop.example>", subject: "Shipped", minutesAgo: 600, labelIds: [], plain: "On its way", headers: [{ name: "Auto-Submitted", value: "auto-generated" }] }]);
    try {
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { version: 1, settings: { autonomy: "FULL", sendsPerHour: 2 } } });
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/pause`, headers })).json().status).toBe("PAUSED");
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: false, waiting: true, reason: "PAUSED" });
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers })).json()).toMatchObject({ status: "RUNNING", kickoffSent: false });

      // A question becomes a pending card for the operator; the answer is a FACT memory the agent can wait for.
      await repository.createEvent({ ownerUserId: (await store.getRoom(pane.roomId)).ownerUserId!, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t1", messageId: "m1", type: "MAIL_RECEIVED", status: null, message: "New mail", payload: { from: { name: "Anna", address: "Anna@acme.com" } } });
      const asked = await app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Should I answer Anna in English?", options: ["Yes", "No"], accountEmail: "me@gmail.com", threadId: "t1" } });
      const questionId = asked.json().questionId as string;
      expect(questionId).toMatch(/^mailq:/);
      // The agent asking the same open question again (a retry) gets the same card, not a second one.
      const again = await app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Should I answer Anna in English?", options: ["Yes", "No"], accountEmail: "me@gmail.com", threadId: "t1" } });
      expect(again.json().questionId).toBe(questionId);
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().pending).toEqual([expect.objectContaining({ kind: "QUESTION", id: questionId, threadId: "t1" })]);
      const answered = await app.inject({ method: "POST", url: `${paneUrl}/answer`, headers, payload: { questionId, answer: "Yes, always English" } });
      // Scoped to the thread's sender and account, never read for every mail (audit 19/12).
      expect(answered.json().memory).toMatchObject({ kind: "FACT", source: "USER", text: "Yes, always English", contactEmail: "anna@acme.com", domain: "acme.com", accountEmail: "me@gmail.com" });
      expect((await app.inject({ method: "POST", url: `${cli}/question/wait`, headers: agent, payload: { questionId, waitMs: 0 } })).json()).toMatchObject({ answered: true, answer: "Yes, always English" });

      // Full: the agent sends on its own, archives, and the hourly cap stops the third send.
      const reply = { account: "me@gmail.com", to: ["anna@acme.com"], subject: "Re: Hello", text: "Hello Anna", threadId: "t1", inReplyToMessageId: "m1" };
      expect((await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: reply })).statusCode).toBe(200);
      expect((await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: reply })).statusCode).toBe(200);
      const capped = await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: reply });
      expect(capped.statusCode).toBe(409);
      expect(capped.json().error.message).toMatch(/hour/i);
      expect((await app.inject({ method: "POST", url: `${cli}/threads/t1/modify`, headers: agent, payload: { account: "me@gmail.com", action: "archive" } })).statusCode).toBe(200);
      expect(gmail.writes.filter((write) => write.path === "/messages/send")).toHaveLength(2);
      expect(gmail.writes.at(-1)).toMatchObject({ path: "/threads/t1/modify", body: { removeLabelIds: ["INBOX"] } });
      // Never to an automated sender, whatever the level: a reply to mail whose headers say it is automated (Φ3.1).
      const automated = await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: { ...reply, to: ["orders@shop.example"], threadId: "t-auto", inReplyToMessageId: "m-auto" } });
      expect(automated.statusCode).toBe(409);
      expect(automated.json().error.message).toContain("automated");

      // Memory: the agent remembers, the operator searches, pins, edits and forgets.
      const remembered = await app.inject({ method: "POST", url: `${cli}/memory`, headers: agent, payload: { kind: "STYLE", key: "sign-off", text: "Signs off with 'Best, Me'", source: "AGENT", confidence: 0.8, tags: [], pinned: false } });
      expect(remembered.statusCode).toBe(200);
      const id = remembered.json().memory.id as string;
      expect((await app.inject({ method: "GET", url: "/api/mail-copilot/memory?query=sign", headers })).json().memories.map((memory: { id: string }) => memory.id)).toEqual([id]);
      expect((await app.inject({ method: "PATCH", url: `/api/mail-copilot/memory/${encodeURIComponent(id)}`, headers, payload: { pinned: true, text: "Signs off with 'Thanks, Me'" } })).json().memory).toMatchObject({ pinned: true, text: "Signs off with 'Thanks, Me'" });
      expect((await app.inject({ method: "POST", url: `${cli}/memory/recall`, headers: agent, payload: { query: "anything" } })).json().memories[0]).toMatchObject({ id, pinned: true });
      expect((await app.inject({ method: "DELETE", url: `/api/mail-copilot/memory/${encodeURIComponent(id)}`, headers })).json()).toEqual({ forgotten: true });
      expect((await app.inject({ method: "GET", url: "/api/mail-copilot/memory", headers })).json().memories.map((memory: { kind: string }) => memory.kind)).toEqual(["FACT"]);

      // Stop ends the run; the view goes back to idle and the agent's next poll finds no run.
      expect((await app.inject({ method: "POST", url: `${paneUrl}/run/stop`, headers })).json()).toMatchObject({ status: "IDLE", run: null });
      expect((await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "NO_RUN" });
    } finally {
      await app.close();
    }
  });

  it("Send to AI hands a mail to the copilot to check and fix: logged, a work item, the run starts, a fixed report notifies, and three hand-offs make a FIX rule", async () => {
    const pve = (n: number) => ({ id: `p${n}`, threadId: `pt${n}`, from: "PVE <root@pve.example>", subject: "vzdump backup status (pve): backup failed: multiple problems", minutesAgo: 5 + n, labelIds: ["INBOX"], plain: "can't acquire lock" });
    const { app, pane, headers, agent, kickoffs, repository, store } = await fixture([pve(1), pve(2), pve(3)]);
    const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
    const fix = (threadId: string, note?: string) => app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(pane.id)}/mail-copilot/fix`, headers, payload: { account: "me@gmail.com", threadId, ...(note ? { note } : {}) } });
    const openTitles = async () => ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ title: string; body: string }>);
    try {
      const sent = await fix("pt1", "Check why the backup failed and fix it");
      expect(sent.statusCode).toBe(200);
      expect(sent.json()).toMatchObject({ runStarted: true, event: { type: "FIX_REQUESTED", status: "PENDING", threadId: "pt1", payload: { by: "operator", note: "Check why the backup failed and fix it", subject: "vzdump backup status (pve): backup failed: multiple problems" } } });
      expect(kickoffs).toHaveLength(1);
      // The operator's own click raises no notice.
      expect((await openTitles()).some((entry) => entry.title.includes("took a mail to fix"))).toBe(false);
      const [row] = await repository.listActions(owner, { actions: ["FIX"], limit: 5 });
      expect(row).toMatchObject({ action: "FIX", actor: "OPERATOR", source: "PANE", fromAddress: "root@pve.example", subjectKey: "vzdump backup status (pve): backup failed: multiple problems" });

      const next = await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } });
      expect(next.json().item).toMatchObject({ type: "FIX_REQUESTED", threadId: "pt1", payload: { note: "Check why the backup failed and fix it" } });
      expect(next.json().context.thread.messages[0].text).toBe("can't acquire lock");
      // The copilot asks before changing anything; the operator decides in the rail.
      const asked = (await app.inject({ method: "POST", url: `${cli}/question`, headers: agent, payload: { question: "Disable the duplicate backup job?", options: ["Yes", "No"], accountEmail: "me@gmail.com", threadId: "pt1" } })).json();
      await app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(pane.id)}/mail-copilot/answer`, headers, payload: { questionId: asked.questionId, answer: "Yes, disable the job" } });
      const done = await app.inject({ method: "POST", url: `${cli}/report`, headers: agent, payload: { eventId: next.json().item.id, outcome: "fixed", summary: "A stuck vzdump held the lock; cleared it and the backup ran again." } });
      expect(done.json().event).toMatchObject({ type: "FIXED", message: "A stuck vzdump held the lock; cleared it and the backup ran again." });
      // Activity → Sent to AI shows the request, the exchange and the result together.
      const [shown] = (await app.inject({ method: "GET", url: `/api/panes/${encodeURIComponent(pane.id)}/mail-copilot/fix-requests`, headers })).json().requests;
      expect(shown).toMatchObject({ subject: "vzdump backup status (pve): backup failed: multiple problems", from: "root@pve.example", note: "Check why the backup failed and fix it", by: "operator", status: "DONE",
        exchanges: [{ question: "Disable the duplicate backup job?", answer: "Yes, disable the job" }], outcome: { type: "FIXED", summary: "A stuck vzdump held the lock; cleared it and the backup ran again." } });
      // The fix is remembered for the next mail of this kind: the request, the operator's decision and what fixed it.
      const lesson = (await repository.listMemory(owner, { kinds: ["LESSON"], limit: 10 })).find((memory) => memory.tags.includes("fix"));
      expect(lesson).toMatchObject({ id: shown.memoryId, key: "fix: vzdump backup status (pve): backup failed: multiple problems", contactEmail: "root@pve.example", accountEmail: "me@gmail.com", source: "LEARNED" });
      expect(lesson!.text).toContain('the operator answered "Yes, disable the job"');
      expect(lesson!.text).toContain("What fixed it: A stuck vzdump held the lock");
      expect((await openTitles()).find((entry) => entry.title.startsWith("Mail Copilot fixed a mail"))).toMatchObject({ body: "A stuck vzdump held the lock; cleared it and the backup ran again." });

      // Three hand-offs of the same kind of mail make an approved FIX rule.
      await fix("pt2");
      expect((await repository.listRules(owner)).filter((rule) => rule.action.type === "FIX")).toEqual([]);
      // The next mail of that kind comes with the lesson.
      const second = (await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } })).json();
      expect(second.item).toMatchObject({ type: "FIX_REQUESTED", threadId: "pt2" });
      expect(second.context.memories.map((memory: { id: string }) => memory.id)).toContain(lesson!.id);
      await fix("pt3");
      const [rule] = (await repository.listRules(owner)).filter((entry) => entry.action.type === "FIX");
      expect(rule).toMatchObject({ status: "APPROVED", proposedBy: "LEARNED", condition: { fromAddress: "root@pve.example" }, name: "Send to the copilot to fix mail from root@pve.example" });

      // The log reads back through the API with who, what, where.
      const log = (await app.inject({ method: "GET", url: `/api/mail-copilot/actions?paneId=${encodeURIComponent(pane.id)}&limit=10`, headers })).json().actions as Array<{ action: string; threadId: string; labelNames: string[] }>;
      expect(log.map((entry) => [entry.action, entry.threadId])).toEqual([["FIX", "pt3"], ["FIX", "pt2"], ["FIX", "pt1"]]);
      expect(log[0]!.labelNames).toEqual([]);
      expect((await app.inject({ method: "GET", url: "/api/mail-copilot/actions?source=GMAIL", headers })).json().actions).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it("learns approved rules from consistent operator actions per account (sender, or sender and subject shape) and retires one the operator takes back", async () => {
    const deals = (n: number) => ({ id: `d${n}`, threadId: `s${n}`, from: "Deals <deals@shop.example>", subject: `Weekly deals ${n}`, minutesAgo: 10 + n, labelIds: ["INBOX"], plain: "Deals" });
    const billing = (n: number, subject: string) => ({ id: `b${n}`, threadId: `i${n}`, from: "Acme Billing <billing@acme.com>", subject, minutesAgo: 20 + n, labelIds: ["INBOX"], plain: "Bill" });
    const { app, pane, headers, agent, paneUrl, repository, store } = await fixture([deals(1), deals(2), deals(3), deals(4), deals(5),
      billing(1, "Invoice 1"), billing(2, "Invoice 2"), billing(3, "Invoice 3"), billing(4, "Acme newsletter"), billing(5, "Invoice 5")]);
    const operator = (threadId: string, action: string, labelIds?: string[]) => app.inject({ method: "POST", url: `/api/mail-copilot/threads/${threadId}/modify`, headers, payload: { paneId: pane.id, account: "me@gmail.com", action, ...(labelIds ? { labelIds } : {}) } });
    const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
    const learned = async () => (await repository.listRules(owner)).filter((rule) => rule.proposedBy === "LEARNED");
    try {
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { version: 1, settings: { autonomy: "RULES" } } });
      await operator("s1", "archive");
      await operator("s2", "archive");
      expect(await learned()).toEqual([]);
      await operator("s3", "archive");
      const [rule] = await learned();
      expect(rule).toMatchObject({ status: "APPROVED", accountEmail: "me@gmail.com", condition: { fromAddress: "deals@shop.example" }, action: { type: "ARCHIVE" }, confidence: 1, name: "Archive mail from deals@shop.example" });
      expect(rule!.evidence[0]).toBe("You did this 3 of 3 times on me@gmail.com in the last 90 days");
      const open = (await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ title: string; severity: string; body: string }>;
      expect(open.find((entry) => entry.title.startsWith("Mail Copilot learned a rule"))).toMatchObject({ severity: "INFO", body: "Rule learned from your actions: Archive mail from deals@shop.example" });

      // The learned rule lets the copilot act alone under Rules; the operator taking that back retires it, and it is never learned again.
      expect((await app.inject({ method: "POST", url: `${cli}/threads/s4/modify`, headers: agent, payload: { account: "me@gmail.com", action: "archive", ruleId: rule!.id } })).statusCode).toBe(200);
      await operator("s4", "unarchive");
      expect((await repository.getRule(owner, rule!.id))?.status).toBe("RETIRED");
      const retired = (await app.inject({ method: "GET", url: `/api/mail-copilot/events?paneId=${encodeURIComponent(pane.id)}&limit=5`, headers })).json().events.find((event: { type: string }) => event.type === "RULE_RETIRED");
      expect(retired.message).toBe("Rule retired: Archive mail from deals@shop.example (you took back what it did)");
      await operator("s5", "archive");
      expect((await learned()).map((entry) => entry.status)).toEqual(["RETIRED"]);

      // Mixed handling of a sender: invoices go to Invoices, the newsletter is archived; the subject shape makes the rule.
      await operator("i4", "archive");
      for (const thread of ["i1", "i2", "i3"]) await operator(thread, "move", ["Invoices"]);
      const invoices = (await learned()).find((entry) => entry.action.type === "MOVE");
      expect(invoices).toMatchObject({ condition: { fromAddress: "billing@acme.com" }, action: { type: "MOVE", labels: ["Label_1"] }, name: 'Move to Invoices mail from billing@acme.com about "Invoice 3"' });
      expect(invoices!.condition.subjectPattern).toMatch(/invoice\\s\+\\d\+$/);
      expect((await app.inject({ method: "POST", url: `${cli}/threads/i5/modify`, headers: agent, payload: { account: "me@gmail.com", action: "move", labelIds: ["Invoices"], ruleId: invoices!.id } })).statusCode).toBe(200);

      // The Memory tab lists each sender's habit per account; Forget drops the sender's rows and retires the rules learned from them.
      const listed = (await app.inject({ method: "GET", url: `/api/mail-copilot/habits?paneId=${encodeURIComponent(pane.id)}`, headers })).json().habits as Array<{ account: string; sender: string; summary: string }>;
      expect(listed.find((habit) => habit.sender === "billing@acme.com")).toMatchObject({ account: "me@gmail.com", summary: "moved to Invoices 3 of 4 (75%); archived 1 of 4 (25%)" });
      expect(listed.find((habit) => habit.sender === "deals@shop.example")?.summary).toBe("archived 4 of 4 (100%); moved back to the inbox once");
      const forgot = await app.inject({ method: "DELETE", url: `/api/mail-copilot/habits?${new URLSearchParams({ paneId: pane.id, account: "me@gmail.com", sender: "billing@acme.com" })}`, headers });
      expect(forgot.json()).toEqual({ forgotten: 5, retired: 1 });
      expect((await repository.getRule(owner, invoices!.id))?.status).toBe("RETIRED");
      expect((await app.inject({ method: "GET", url: `/api/mail-copilot/habits?paneId=${encodeURIComponent(pane.id)}`, headers })).json().habits.map((habit: { sender: string }) => habit.sender)).toEqual(["deals@shop.example"]);
    } finally {
      await app.close();
    }
  });

  it("under Rules the agent organizes alone and replies only under an approved rule, the operator's own actions become learn items, and proposals wait for the operator", async () => {
    const { app, store, pane, headers, agent, gmail, paneUrl, repository } = await fixture([
      { id: "m1", threadId: "t1", from: "Acme Billing <billing@acme.com>", subject: "Invoice 42", minutesAgo: 5, labelIds: ["INBOX"], plain: "Please pay" },
      { id: "m2", threadId: "t2", from: "Anna <anna@other.org>", subject: "Lunch?", minutesAgo: 3, labelIds: ["INBOX"], plain: "Friday?" }
    ]);
    try {
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { version: 1, settings: { autonomy: "RULES" } } });
      const archive = { account: "me@gmail.com", action: "archive" };
      // Organizing needs no rule (operator 2026-10-27); a reply does.
      expect((await app.inject({ method: "POST", url: `${cli}/threads/t1/modify`, headers: agent, payload: archive })).statusCode).toBe(200);
      expect(gmail.writes.at(-1)).toMatchObject({ path: "/threads/t1/modify", body: { removeLabelIds: ["INBOX"] } });
      const reply = { account: "me@gmail.com", to: ["billing@acme.com"], subject: "Re: Invoice 42", text: "Paid", threadId: "t1", inReplyToMessageId: "m1" };
      expect((await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: reply })).json().error.message).toMatch(/ruleId/);
      // The agent proposes a rule; the operator gets a notification and decides in the rail.
      const proposed = await app.inject({ method: "POST", url: `${cli}/rules/propose`, headers: agent, payload: { name: "Archive Acme invoices", accountEmail: "me@gmail.com", condition: { domain: "acme.com", subjectPattern: "invoice" }, action: { type: "ARCHIVE" }, confidence: 0.8, evidence: ["You archived Invoice 41 on Monday", "You archived Invoice 40 last week"] } });
      expect(proposed.statusCode).toBe(200);
      const ruleId = proposed.json().rule.id as string;
      expect(proposed.json().rule).toMatchObject({ status: "PROPOSED", proposedBy: "AGENT", appliedCount: 0 });
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json()).toMatchObject({ total: 1, bySource: { MAIL_COPILOT: 1 } });
      // A proposed rule grants nothing.
      expect((await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: { ...reply, ruleId } })).json().error.message).toMatch(/not an approved rule/);
      const approved = await app.inject({ method: "POST", url: `/api/mail-copilot/rules/${encodeURIComponent(ruleId)}/decide`, headers, payload: { decision: "approve" } });
      expect(approved.json().rule).toMatchObject({ status: "APPROVED" });
      expect(approved.json().rule.decidedAt).not.toBeNull();
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(0);
      expect((await app.inject({ method: "GET", url: `${cli}/rules?status=APPROVED`, headers: agent })).json().rules.map((rule: { id: string }) => rule.id)).toEqual([ruleId]);
      // A rule for another action never covers a send.
      expect((await app.inject({ method: "POST", url: `${cli}/send`, headers: agent, payload: { ...reply, ruleId } })).json().error.message).toMatch(/allows ARCHIVE, not send/);

      // A rule the copilot organizes under is logged with the action; a label's name resolves to the account's label id.
      const labelRule = (await app.inject({ method: "POST", url: "/api/mail-copilot/rules", headers, payload: { name: "Acme to Invoices", accountEmail: "me@gmail.com", condition: { fromAddress: "billing@acme.com" }, action: { type: "LABEL", labels: ["Label_1"] } } })).json().rule.id as string;
      expect((await app.inject({ method: "POST", url: `${cli}/threads/t1/modify`, headers: agent, payload: { account: "me@gmail.com", action: "label", labelIds: ["Invoices"], ruleId: labelRule } })).statusCode).toBe(200);
      expect(gmail.writes.at(-1)).toMatchObject({ path: "/threads/t1/modify", body: { addLabelIds: ["Label_1"] } });

      // What the operator does by hand lands in the account's action log with the correspondent and the subject; an Undo takes it back out.
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t2/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "star" } });
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t2/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "archive" } });
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t2/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "unarchive" } });
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t2/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "move", labelIds: ["Friends"] } });
      expect(gmail.writes.at(-1)).toMatchObject({ path: "/threads/t2/modify", body: { addLabelIds: ["Label_2"], removeLabelIds: ["INBOX"] } });
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t2/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "read" } });
      await app.inject({ method: "POST", url: "/api/mail-copilot/messages/send", headers, payload: { paneId: pane.id, account: "me@gmail.com", to: ["anna@other.org"], subject: "Re: Lunch?", text: "Friday works, see you at 1. Best, Me", threadId: "t2", inReplyToMessageId: "m2" } });
      const owner = (await store.getRoom(pane.roomId)).ownerUserId!;
      const log = await repository.listActions(owner, { accountEmail: "me@gmail.com", limit: 20 });
      expect(log.map((row) => [row.action, row.actor, row.threadId])).toEqual([["REPLY", "OPERATOR", "t2"], ["MOVE", "OPERATOR", "t2"], ["STAR", "OPERATOR", "t2"], ["LABEL", "AGENT", "t1"], ["ARCHIVE", "AGENT", "t1"]]);
      expect(log[1]).toMatchObject({ labelIds: ["Label_2"], fromAddress: "anna@other.org", fromDomain: "other.org", subject: "Lunch?", subjectKey: "lunch?", source: "PANE" });
      expect(log[3]).toMatchObject({ ruleId: labelRule, fromAddress: "billing@acme.com", subjectKey: "invoice 0" });
      // Only the hand-written reply is still a learn item; archive, trash and labels are learned from the log.
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const first = await app.inject({ method: "POST", url: `${cli}/next`, headers: agent, payload: { waitMs: 0 } });
      expect(first.json().item).toMatchObject({ type: "USER_ACTION", threadId: "t2", payload: { action: "reply", text: "Friday works, see you at 1. Best, Me", from: "Anna <anna@other.org>" } });
      expect(first.json().context.thread.messages[0].text).toBe("Friday?");
      // Each item carries the operator's habits with its correspondent on this account (label names resolved); the copilot's own actions never count.
      const habits = first.json().context.habits;
      expect(habits).toMatchObject({ account: "me@gmail.com", sender: "anna@other.org", domain: "other.org", subjectKey: "lunch?" });
      expect(habits.levels[0]).toMatchObject({ level: "sender", decisions: 1 });
      expect(habits.levels[0].actions.find((entry: { action: string }) => entry.action === "MOVE")).toMatchObject({ observed: 1, inferred: 0, share: 1, labels: [{ id: "Label_2", name: "Friends" }] });
      expect(habits.levels[0].actions.find((entry: { action: string }) => entry.action === "REPLY")).toMatchObject({ observed: 1, share: null });
      expect(habits.summary[0]).toMatch(/^anna@other.org on me@gmail.com: moved to Friends 1 of 1 \(100%\); replied to once; starred once$/);
      const billing = await app.inject({ method: "POST", url: `${cli}/habits`, headers: agent, payload: { account: "me@gmail.com", from: "Acme Billing <billing@acme.com>", subject: "Invoice 43" } });
      expect(billing.json()).toMatchObject({ sender: "billing@acme.com", subjectKey: "invoice 0", levels: [], summary: [] });
    } finally {
      await app.close();
    }
  });
});
