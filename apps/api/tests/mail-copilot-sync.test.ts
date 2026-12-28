import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceConflictError } from "@space/runtime";
import { InMemoryMailCopilotRepository } from "@space/db";
import type { ConnectorCapability } from "@space/contracts";
import { createApp } from "../src/app.js";
import { cliBrowserBridgeTokenHeader, issueCliBrowserBridgeToken } from "../src/cli-browser-bridge.js";
import { getApiConfig } from "../src/config.js";
import { createMailCopilotService, type MailCopilotGoogleAccess } from "../src/mail-copilot/service.js";
import { arrivalSignal, type ArrivalKind } from "../src/mail-copilot/arrival-signal.js";
import type { TextClassify } from "../src/text-classifier.js";
import { NO_REPLY, ruleRead } from "./support/text-read-fake.js";
import { createMailCopilotSync, syncPaneAccounts } from "../src/mail-copilot/sync.js";
import { EMPTY_PROMPT_WHY } from "../src/copilot-brief-watch.js";
import { classifyThreadChange } from "../src/mail-copilot/history.js";

vi.setConfig({ testTimeout: 30_000 });
const temporaryRoots: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
interface FakeMessage { id: string; threadId: string; from: string; to?: string; subject: string; labelIds: string[]; plain: string; date?: string; headers?: Array<{ name: string; value: string }> }

/** A Gmail whose history grows as the test "receives" mail; `expireHistory` makes history.list answer 404 once. */
function fakeGmail(token: string) {
  const messages = new Map<string, FakeMessage>();
  const history: Array<{ id: number; entry: Record<string, unknown> }> = [];
  let historyId = 100;
  let expired = false;
  let draftsDown = false;
  const full = (message: FakeMessage) => ({ id: message.id, threadId: message.threadId, labelIds: message.labelIds, internalDate: String(message.date ? Date.parse(message.date) : Date.now()), snippet: message.plain.slice(0, 80),
    payload: { mimeType: "text/plain", headers: [{ name: "From", value: message.from }, { name: "To", value: message.to ?? "Me <me@gmail.com>" }, { name: "Subject", value: message.subject }, { name: "Message-ID", value: `<${message.id}@x>` }, ...(message.headers ?? [])], body: { data: b64(message.plain) } } });
  /** Drafts Gmail still holds; any other id answers 404 (sent or discarded). */
  const drafts = new Set<string>();
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if ((init?.headers as Record<string, string>)?.authorization !== `Bearer ${token}`) return Response.json({ error: { message: "bad token" } }, { status: 401 });
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    const draft = /^\/drafts\/([^/]+)$/.exec(path)?.[1];
    if (draft) return drafts.has(draft) ? Response.json({ id: draft, message: { id: `${draft}-msg` } }) : Response.json({ error: { message: "Requested entity was not found." } }, { status: 404 });
    if (path === "/profile") return Response.json({ emailAddress: "me@gmail.com", historyId: String(historyId) });
    if (path === "/labels") return Response.json({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_1", name: "Clients", type: "user" }, { id: "Label_9", name: "Job Applications/Confirmations", type: "user" }, { id: "Label_8", name: "Job Applications/Rejections", type: "user" }] });
    if (path === "/labels/INBOX") return Response.json({ id: "INBOX", threadsUnread: 0, threadsTotal: 0 });
    if (path === "/settings/sendAs") return Response.json({ sendAs: [{ sendAsEmail: "me@gmail.com", isPrimary: true, isDefault: true }, { sendAsEmail: "Office@MyShop.example", verificationStatus: "accepted" }] });
    if (path === "/history") {
      if (expired) { expired = false; return Response.json({ error: { message: "startHistoryId is too old" } }, { status: 404 }); }
      const start = Number(url.searchParams.get("startHistoryId"));
      const page = Number(url.searchParams.get("pageToken") ?? 0);
      const rows = history.filter((entry) => entry.id > start);
      const slice = rows.slice(page, page + 1);
      return Response.json({ historyId: String(historyId), history: slice.map((entry) => ({ id: String(entry.id), ...entry.entry })),
        ...(rows.length > page + 1 ? { nextPageToken: String(page + 1) } : {}) });
    }
    // An expired history's gap (DATA-001): the inbox's threads, read by date, with every message the fake holds.
    if (path === "/threads" && /\bafter:\d+/.test(url.searchParams.get("q") ?? "")) return Response.json({ threads: [...new Set([...messages.values()].filter((message) => message.labelIds.includes("INBOX")).map((message) => message.threadId))].map((id) => ({ id })) });
    // Drafts and Spam (26/11): a DRAFT message `<draftId>-msg` is that draft's current version.
    if (path === "/drafts" && draftsDown) return Response.json({ error: { message: "Backend Error" } }, { status: 500 });
    if (path === "/drafts") return Response.json({ drafts: [...messages.values()].filter((message) => message.labelIds.includes("DRAFT")).map((message) => ({ id: message.id.replace(/-msg$/, ""), message: { id: message.id, threadId: message.threadId } })) });
    if (path === "/threads" && url.searchParams.getAll("labelIds").includes("SPAM")) return Response.json({ threads: [...new Set([...messages.values()].filter((message) => message.labelIds.includes("SPAM")).map((message) => message.threadId))].map((id) => ({ id })) });
    if (path === "/threads") return Response.json({ threads: url.searchParams.get("q")?.includes("newer_than:30d") ? [...new Set([...messages.values()].map((message) => message.threadId))].map((id) => ({ id })) : [] });
    if (/^\/threads\/[^/]+\/(modify|trash)$/.test(path)) return Response.json({ id: path.split("/")[2] });
    const thread = /^\/threads\/([^/]+)$/.exec(path);
    if (thread) return Response.json({ id: thread[1], messages: [...messages.values()].filter((message) => message.threadId === thread[1]).map(full) });
    const message = /^\/messages\/([^/]+)$/.exec(path);
    if (message) { const row = messages.get(message[1]!); return row ? Response.json(full(row)) : Response.json({ error: { message: "nope" } }, { status: 404 }); }
    return Response.json({ error: { message: `unexpected ${path}` } }, { status: 500 });
  }) as unknown as typeof fetch;
  return {
    fetchImpl,
    drafts,
    receive(message: FakeMessage) {
      messages.set(message.id, message);
      historyId += 1;
      history.push({ id: historyId, entry: { messagesAdded: [{ message: { id: message.id, threadId: message.threadId, labelIds: message.labelIds } }] } });
    },
    /** Mail already in the mailbox before Space looked (no history record). */
    seed(message: FakeMessage) { messages.set(message.id, message); },
    /** Something done to mail in Gmail itself (web, phone): one history record of label changes or deletions. */
    change(entry: Record<string, unknown>) { historyId += 1; history.push({ id: historyId, entry }); },
    expireHistory() { expired = true; },
    breakDrafts(down: boolean) { draftsDown = down; },
    calls: () => fetchImpl.mock.calls.map((call) => new URL(String(call[0] instanceof URL ? call[0].href : call[0])).pathname.replace("/gmail/v1/users/me", ""))
  };
}

const full: ConnectorCapability[] = ["MAIL_READ", "MAIL_COMPOSE", "CALENDAR", "MAIL_ORGANIZE"];
const google: MailCopilotGoogleAccess = {
  googleConfigured: true,
  async googleAccounts() { return [{ email: "me@gmail.com", capabilities: full }]; },
  async googleAccessToken(_owner, email) { if (tokenFailure) throw tokenFailure; if (email !== "me@gmail.com") throw new Error("not allowed"); return "token-me"; }
};
let tokenFailure: Error | null = null;

// Φ3 (20): the classifier's typed answer for each operator case's subject (the model reads the mail; the test gives its answer).
const ARRIVALS: Record<string, ArrivalKind> = {
  "Υπογραφές": "DEADLINE", "Update on your application": "DEADLINE",
  "vzdump backup status (pve): backup successful": "SYSTEM_ROUTINE", "New software packages available (pve)": "SYSTEM_ROUTINE",
  "vzdump backup status (pve): backup failed": "SYSTEM_BACKUP_FAILURE", "vzdump backup status (pve): backup failed: interrupted by signal": "SYSTEM_BACKUP_FAILURE",
  "401 - Έλεγχος παραγγελιών: προβλήματα προς έλεγχο": "SHOP_ORDER_ALERT",
  "Payment failure: Google Workspace Business Starter for me@gmail.com": "PAYMENT_FAILURE",
  "Action required: your billing account 01DB67 is past due or has invalid payment information.": "PAYMENT_FAILURE",
  "Η πρόσβασή σου στο πρόγραμμα Plus θα λήξει σύντομα": "SERVICE_SUSPENSION", "Έχετε μια νέα παραγγελία. Αποστολή τώρα": "MARKETPLACE_ORDER",
  "Νέα παραγγελία για το κατάστημά σας!": "MARKETPLACE_ORDER", "Ανάρτηση μηνύματος στον προσωπικό σας λογαριασμό στο TaxisNet": "TAX_NOTICE",
  "Votre paiement a été refusé": "PAYMENT_FAILURE", "Your payment failed": "PAYMENT_FAILURE"
};
// Φ3 (21): a memory marking the operator's own mailbox, and program mail, as the model reads them; anything else is the last kind.
const READS: Record<string, string> = { "me2@example.invalid is the operator's own mailbox at the shop.": "OWN_ADDRESS",
  "Re: Z.ai Startup Program | Following Up on Your Application\nFollowing up on our application.": "PROGRAM", "Bria\nAbout the $100 Bria API credits for Fibo": "PROGRAM" };
const arrivals: TextClassify = async ({ kinds, text }) => ({ kind: kinds.includes("SYSTEM_ROUTINE") ? ARRIVALS[/^Subject: (.*)$/m.exec(text)?.[1] ?? ""] ?? "NONE"
  : READS[text] ?? kinds.at(-1)!, confidence: 0.95 }) as never;
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "space-mail-copilot-sync-"));
  temporaryRoots.push(root);
  const wrapper = join(root, "codex-vscode-parity");
  await writeFile(wrapper, "#!/bin/sh\nexit 0\n", "utf8");
  await chmod(wrapper, 0o755);
  const config = getApiConfig({
    SPACE_CLI_ENABLED: "true", SPACE_CLI_COMMAND_PATH: root, SPACE_CLI_HOST_SOCKET: join(root, "pane-host.sock"), SPACE_CLI_CODEX_CREDENTIAL_SMOKE: "true",
    SPACE_CLI_WORKSPACE_ROOT: join(root, "workspaces"), SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "internal-token-for-mail-copilot-tests", SPACE_ARTIFACT_ROOT: root
  });
  const store = new InMemorySpaceStore();
  const gmail = fakeGmail("token-me");
  const repository = new InMemoryMailCopilotRepository();
  const kickoffs: string[] = [];
  const app = await createApp({ store, config, mailCopilotGoogle: google, mailCopilotGmailFetch: gmail.fetchImpl, jobApplyMailTriage: false, mailCopilotSync: false, mailCopilotRepository: repository, mailCopilotClassify: arrivals,
    mailCopilotKickoff: async (_pane, run) => { await new Promise((resolve) => setTimeout(resolve, 50)); kickoffs.push(run.id); }, auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "space@space.local", password: "space-dev" } });
  const cookie = `space_session=${login.cookies.find((entry) => entry.name === "space_session")?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  const headers = { cookie, "x-space-csrf-token": csrf.json().csrfToken as string };
  const room = (await app.inject({ method: "POST", url: "/api/rooms", headers, payload: { name: "Mail", initialPaneCount: 0 } })).json();
  const pane = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:codex" });
  const cliSession = store.createPaneCliSession({ paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex", agentId: "codex", status: "RUNNING", purpose: "NORMAL" });
  const token = issueCliBrowserBridgeToken(config, { roomId: room.id, paneId: pane.id, cliSessionId: cliSession.sessionId })!;
  const agent = { [cliBrowserBridgeTokenHeader]: token, "content-type": "application/json" };
  const paneUrl = `/api/panes/${encodeURIComponent(pane.id)}/mail-copilot`;
  // The operator's "check now" runs the same sync the poller runs for this pane.
  const sync = { tick: async () => (await app.inject({ method: "POST", url: `${paneUrl}/sync`, headers })).json() as { accounts: number; created: number } };
  return { app, store, pane, headers, agent, gmail, sync, paneUrl, repository, kickoffs, owner: (await store.getRoom(room.id)).ownerUserId! };
}

describe("mail copilot sync poller", () => {
  it("says an account has not allowed Gmail only for a missing or revoked grant; a token refresh lost to the network keeps its reason (8/12)", async () => {
    const { app, pane, headers } = await fixture();
    const modify = async () => (await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t1/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "archive" } })).json().error?.message as string;
    try {
      tokenFailure = new TypeError("fetch failed");
      expect(await modify()).toBe("Google gave no Gmail token for me@gmail.com (fetch failed); its access is still allowed.");
      tokenFailure = Object.assign(new Error("me@gmail.com has not allowed this access."), { code: "CONNECTOR_NEEDS_CONNECTION" });
      expect(await modify()).toContain("me@gmail.com has not allowed full Gmail access for Space");
    } finally { tokenFailure = null; await app.close(); }
  });

  it("syncs each owner's account once per tick across open Mail Copilot panes, skips rooms without an owner and closed panes, and holds an account after repeated failures", async () => {
    const calls: string[] = [];
    const states: Record<string, { consecutiveFailures: number; updatedAt: string }> = { "u1|held@gmail.com": { consecutiveFailures: 3, updatedAt: new Date().toISOString() } };
    const service = {
      async accounts(_owner: string, pane: { id: string }) { return pane.id === "pane:b" ? [{ email: "me@gmail.com", access: "full", inPane: true }, { email: "held@gmail.com", access: "read", inPane: true }, { email: "off@gmail.com", access: "none", inPane: true }] : [{ email: "me@gmail.com", access: "full", inPane: true }]; },
      async syncState(owner: string, email: string) { const state = states[`${owner}|${email}`]; return state ? { ownerUserId: owner, accountEmail: email, historyId: "1", lastSyncedAt: null, lastError: null, ...state } : null; },
      async syncAccount(owner: string, pane: { id: string }, email: string) { calls.push(`${owner}:${pane.id}:${email}`); if (email === "fails@gmail.com") throw new Error("boom"); return { created: 1, reset: false }; },
      // The pane always runs (operator 2026-10-27): new mail starts its run, and each pane gets its daily pass in the owner's zone.
      async startForNewMail(owner: string, pane: { id: string }) { calls.push(`start ${owner}:${pane.id}`); return true; },
      async dailyRun(owner: string, pane: { id: string }, zone: string) { calls.push(`daily ${owner}:${pane.id}:${zone}`); return false; }
    };
    const store = {
      // room:4 is an Agent Proof room: its Mail Copilot (a proof's own pane, plan clipboard:32etNsBgtbI-) never syncs, runs or starts on real mail.
      listRooms: async () => [{ id: "room:1", ownerUserId: "u1" }, { id: "room:2", ownerUserId: null }, { id: "room:3", ownerUserId: "u2" }, { id: "room:4", ownerUserId: "u1", kind: "AGENT_PROOF" }],
      listPanes: async (roomId: string) => roomId === "room:1" ? [{ id: "pane:a", mode: "MAIL_COPILOT", isClosed: false }, { id: "pane:b", mode: "MAIL_COPILOT", isClosed: false }, { id: "pane:c", mode: "MAIL_COPILOT", isClosed: true }, { id: "pane:d", mode: "TERMINAL", isClosed: false }]
        : roomId === "room:3" ? [{ id: "pane:e", mode: "MAIL_COPILOT", isClosed: false }] : [{ id: "pane:f", mode: "MAIL_COPILOT", isClosed: false }],
      getUserSettings: async (owner: string) => owner === "u1" ? { dateTime: { timeZone: "Asia$1Jakarta" } } : null
    };
    const sync = createMailCopilotSync({ service: service as never, store: store as never, log: { warn: () => undefined } });
    expect(await sync.tick()).toEqual({ accounts: 3, created: 2 });
    expect(calls).toEqual(["u1:pane:a:me@gmail.com", "start u1:pane:a", "daily u1:pane:a:Asia$1Jakarta", "daily u1:pane:b:Asia$1Jakarta",
      "u2:pane:e:me@gmail.com", "start u2:pane:e", "daily u2:pane:e:UTC"]);
  });

  it("2/12: a failing mailbox never stops the others in the same round", async () => {
    const synced: string[] = [];
    const service = {
      accounts: async () => ["fails@gmail.com", "operator@example.invalid", "info@example.invalid"].map((email) => ({ email, access: "full", inPane: true })),
      syncState: async (_owner: string, email: string) => { if (email === "info@example.invalid") throw new Error("database busy"); return null; },
      syncAccount: async (_owner: string, _pane: unknown, email: string) => { if (email === "fails@gmail.com") throw new Error("invalid_grant"); synced.push(email); return { created: 1, reset: false }; }
    };
    expect(await syncPaneAccounts(service as never, "u1", { id: "pane:a" } as never, { warn: () => undefined })).toEqual({ accounts: 3, created: 1 });
    expect(synced).toEqual(["operator@example.invalid"]);
  });

  it("18/12 operator: a Mail pane the operator closed stays closed: the sync neither reads nor reopens it, and ends its run", async () => {
    const asked: Array<boolean | undefined> = [], synced: string[] = [], stopped: string[] = [];
    const service = {
      async accounts() { return [{ email: "someone@example.invalid", access: "full", inPane: true }]; },
      async syncState() { return null; },
      async syncAccount(_owner: string, pane: { id: string }) { synced.push(pane.id); return { created: 0, reset: false }; },
      // Report audit 18/12: a closed pane's run read RUNNING for 7 h; a pane with no run answers SpaceConflictError, which stays quiet.
      async stopRun(_owner: string, paneId: string) { if (stopped.includes(paneId)) throw new SpaceConflictError("No run is active in this pane."); stopped.push(paneId); }
    };
    const panes = [{ id: "pane:closed", mode: "MAIL_COPILOT", isClosed: true }, { id: "pane:open", mode: "MAIL_COPILOT", isClosed: false }];
    const store = {
      listRooms: async () => [{ id: "room:1", name: "Bruno", ownerUserId: "u1", archivedAt: null }],
      listPanes: async (_roomId: string, includeClosed?: boolean) => { asked.push(includeClosed); return panes.filter((pane) => includeClosed || !pane.isClosed); }
    };
    const warn = vi.fn();
    const sync = createMailCopilotSync({ service: service as never, store: store as never, log: { warn } });
    await sync.tick();
    await sync.tick();
    expect(asked).toEqual([true, true]);
    expect(synced).toEqual(["pane:open", "pane:open"]);
    expect(stopped).toEqual(["pane:closed"]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("mail copilot learns from Gmail history", () => {
  it("queues mail sent to the AI ahead of the backlog, closes triage items of mail already handled, and starts the run once for back-to-back hand-offs", async () => {
    const { app, pane, headers, agent, gmail, sync, kickoffs, paneUrl } = await fixture();
    try {
      await sync.tick();
      gmail.receive({ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Invoice", labelIds: ["INBOX"], plain: "Pay" });
      gmail.receive({ id: "m2", threadId: "t2", from: "PVE <root@pve.example>", subject: "backup failed", labelIds: ["INBOX"], plain: "lock" });
      gmail.receive({ id: "m3", threadId: "t3", from: "Bob <bob@acme.com>", subject: "Promo", labelIds: ["INBOX"], plain: "Sale" });
      gmail.receive({ id: "m4", threadId: "t4", from: "PVE <root@pve.example>", subject: "New packages", labelIds: ["INBOX"], plain: "apt" });
      await sync.tick();
      // The operator trashes Bob's mail: its waiting triage item closes.
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t3/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "trash" } });
      // Two hand-offs at once: two queued items, one run, one kickoff.
      const fix = (threadId: string, note: string) => app.inject({ method: "POST", url: `${paneUrl}/fix`, headers, payload: { account: "me@gmail.com", threadId, note } });
      const [first, second] = await Promise.all([fix("t2", "Fix the backup"), fix("t4", "Run the upgrade")]);
      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      expect(kickoffs).toHaveLength(1);
      const events = (await app.inject({ method: "GET", url: "/api/mail-copilot/events?limit=50", headers })).json().events as Array<{ type: string; threadId: string | null; status: string | null; payload: Record<string, unknown> }>;
      expect(events.filter((event) => event.type === "RUN_STARTED")).toHaveLength(1);
      // Score 6/11: a received mail keeps its To/Cc addresses, so a Bcc copy of our own send names whom it went to.
      expect(events.find((event) => event.type === "MAIL_RECEIVED" && event.threadId === "t1")?.payload.to).toEqual(["me@gmail.com"]);
      expect(Object.fromEntries(events.filter((event) => event.type === "MAIL_RECEIVED").map((event) => [event.threadId, event.status]))).toEqual({ t1: "PENDING", t2: "DONE", t3: "DONE", t4: "DONE" });
      // The hand-offs come first, then the rest of the inbox.
      const order: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        const next = (await app.inject({ method: "POST", url: "/api/cli/mail-copilot/next", headers: agent, payload: { waitMs: 0 } })).json();
        order.push(`${next.item.type}:${next.item.threadId}`);
        await app.inject({ method: "POST", url: "/api/cli/mail-copilot/report", headers: agent, payload: { eventId: next.item.id, outcome: next.item.type === "FIX_REQUESTED" ? "fixed" : "skipped", summary: "Done." } });
      }
      expect(order.slice(0, 2).sort()).toEqual(["FIX_REQUESTED:t2", "FIX_REQUESTED:t4"]);
      expect(order[2]).toBe("MAIL_RECEIVED:t1");
    } finally {
      await app.close();
    }
  });

  it("sends new mail matching an approved FIX rule to the copilot on its own, with a notification and the run started", async () => {
    const { app, headers, gmail, sync, repository, owner, paneUrl } = await fixture();
    try {
      await sync.tick();
      const rule = (await app.inject({ method: "POST", url: "/api/mail-copilot/rules", headers, payload: { name: "Backups to the copilot", accountEmail: "me@gmail.com", condition: { fromAddress: "root@pve.example", subjectPattern: "backup failed" }, action: { type: "FIX" } } })).json().rule;
      gmail.receive({ id: "f1", threadId: "ft1", from: "PVE <root@pve.example>", subject: "vzdump backup status (pve): backup failed", labelIds: ["INBOX"], plain: "lock" });
      gmail.receive({ id: "f2", threadId: "ft2", from: "PVE <root@pve.example>", subject: "vzdump backup status (pve): backup successful", labelIds: ["INBOX"], plain: "ok" });
      expect(await sync.tick()).toMatchObject({ created: 2 });
      const events = (await app.inject({ method: "GET", url: "/api/mail-copilot/events?limit=20", headers })).json().events as Array<{ type: string; threadId: string | null; status: string | null; payload: Record<string, unknown> }>;
      expect(events.find((event) => event.type === "FIX_REQUESTED")).toMatchObject({ threadId: "ft1", status: "PENDING", payload: { by: "rule", ruleId: rule.id } });
      expect(events.find((event) => event.type === "MAIL_RECEIVED" && event.threadId === "ft1")?.status).toBeNull();
      expect(events.find((event) => event.type === "MAIL_RECEIVED" && event.threadId === "ft2")?.status).toBe("PENDING");
      const titles = ((await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ title: string; body: string }>);
      expect(titles.find((entry) => entry.title.startsWith("Mail Copilot took a mail to fix"))?.body).toBe('Sent to the copilot to check and fix (rule "Backups to the copilot"): vzdump backup status (pve): backup failed');
      expect((await repository.listActions(owner, { actions: ["FIX"], limit: 5 }))[0]).toMatchObject({ threadId: "ft1", actor: "AGENT", source: "SPACE", ruleId: rule.id });
      expect((await repository.getRule(owner, rule.id))?.appliedCount).toBe(1);
      expect((await app.inject({ method: "GET", url: `${paneUrl}/run`, headers })).json().status).toBe("RUNNING");
    } finally {
      await app.close();
    }
  });

  it("trashes new mail matching an approved TRASH rule on arrival, never a must-surface mail (plan 7CXNVWatGSsd C1)", async () => {
    const { app, headers, gmail, sync, repository, owner } = await fixture();
    try {
      await sync.tick();
      const rule = (await app.inject({ method: "POST", url: "/api/mail-copilot/rules", headers, payload: { name: "Deals to the trash", accountEmail: "me@gmail.com", condition: { fromAddress: "deals@shop.example" }, action: { type: "TRASH" } } })).json().rule;
      gmail.receive({ id: "r1", threadId: "rt1", from: "Deals <deals@shop.example>", subject: "Weekly deals", labelIds: ["INBOX"], plain: "Sale" });
      gmail.receive({ id: "r2", threadId: "rt2", from: "Deals <deals@shop.example>", subject: "Your payment failed", labelIds: ["INBOX"], plain: "Your card was declined" });
      gmail.receive({ id: "r3", threadId: "rt3", from: "Shop <office@myshop.example>", subject: "Our offer to Acme", labelIds: ["INBOX"], plain: "Copy of our send" });
      expect(await sync.tick()).toMatchObject({ created: 3 });
      expect((await repository.listActions(owner, { actions: ["TRASH"], limit: 5 })).map((row) => [row.threadId, row.actor, row.ruleId])).toEqual([["rt1", "AGENT", rule.id]]);
      const events = (await app.inject({ method: "GET", url: "/api/mail-copilot/events?limit=20", headers })).json().events as Array<{ type: string; threadId: string | null; status: string | null }>;
      expect(events.find((event) => event.type === "MAIL_RECEIVED" && event.threadId === "rt1")?.status).toBeNull();
      expect((await repository.getRule(owner, rule.id))?.appliedCount).toBe(1);
      // No new-mail notice for the mail the rule already trashed; the must-surface one still gets its notice.
      const notices = (await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers })).json().notifications as Array<{ link: { target: string } }>;
      expect(notices.map((row) => row.link.target)).not.toContain("thread:me@gmail.com:rt1");
      expect(notices.map((row) => row.link.target)).toContain("thread:me@gmail.com:rt2");
      // C15: a copy of our own send (a send-as alias) is no news either.
      expect(notices.map((row) => row.link.target)).not.toContain("thread:me@gmail.com:rt3");
      // ...and no work item for the copilot.
      expect(events.find((event) => event.type === "MAIL_RECEIVED" && event.threadId === "rt3")?.status).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("leaves a rule naming several Job Applications labels to the copilot on arrival (report audit 8/12: every rejection went under the last label)", async () => {
    const { app, headers, gmail, sync, repository, owner } = await fixture();
    try {
      await sync.tick();
      await app.inject({ method: "POST", url: "/api/mail-copilot/rules", headers, payload: { name: "Applications to one of the folders", accountEmail: "me@gmail.com", condition: { subjectPattern: "application" }, action: { type: "MOVE", labels: ["Label_9", "Job Applications/Rejections"] } } });
      const single = (await app.inject({ method: "POST", url: "/api/mail-copilot/rules", headers, payload: { name: "Receipts", accountEmail: "me@gmail.com", condition: { subjectPattern: "receipt" }, action: { type: "MOVE", labels: ["Label_9", "Label_1"] } } })).json().rule;
      gmail.receive({ id: "j1", threadId: "jt1", from: "Acme <no-reply@acme.example>", subject: "Your application", labelIds: ["INBOX"], plain: "We will not move forward." });
      gmail.receive({ id: "j2", threadId: "jt2", from: "Acme <no-reply@acme.example>", subject: "Your receipt", labelIds: ["INBOX"], plain: "Thanks." });
      await sync.tick();
      expect((await repository.listActions(owner, { actions: ["MOVE"], limit: 5 })).map((row) => [row.threadId, row.ruleId])).toEqual([["jt2", single.id]]);
    } finally {
      await app.close();
    }
  });

  it("learns a TRASH rule from mail the operator deletes for good in Gmail (plan 7CXNVWatGSsd C1)", async () => {
    const { gmail, sync, repository, owner, app } = await fixture();
    try {
      await sync.tick();
      for (const n of [1, 2, 3]) gmail.receive({ id: `x${n}`, threadId: `xt${n}`, from: "Deals <deals@shop.example>", subject: `Weekly deals ${n}`, labelIds: ["INBOX"], plain: "Sale" });
      await sync.tick();
      for (const n of [1, 2, 3]) gmail.change({ messagesDeleted: [{ message: { id: `x${n}`, threadId: `xt${n}`, labelIds: [] } }] });
      await sync.tick();
      await sync.tick();
      const learned = (await repository.listRules(owner)).filter((rule) => rule.proposedBy === "LEARNED");
      expect(learned).toMatchObject([{ status: "APPROVED", condition: { fromAddress: "deals@shop.example" }, action: { type: "TRASH" } }]);
    } finally {
      await app.close();
    }
  });

  it("first looks at the last 30 days of the mailbox once and records where mail ended up as inferred habits", async () => {
    const { gmail, sync, repository, owner, app } = await fixture();
    try {
      const seed = (id: string, from: string, labelIds: string[]) => gmail.seed({ id, threadId: `t${id}`, from, subject: `Subject ${id}`, labelIds, plain: "x" });
      seed("1", "Shop <deals@shop.example>", ["TRASH"]);
      seed("2", "Anna <anna@acme.com>", ["Label_1"]);
      seed("3", "Bob <bob@acme.com>", ["INBOX", "Label_1"]);
      seed("4", "News <news@paper.example>", ["STARRED"]);
      seed("5", "Me <me@gmail.com>", ["SENT"]);
      seed("6", "Anna <anna@acme.com>", ["INBOX"]);
      seed("7", "Jobs <jobs@board.example>", ["Label_9"]);
      await sync.tick();
      const rows = await repository.listActions(owner, { limit: 20 });
      expect(rows.map((row) => [row.threadId, row.action, row.labelIds.join(","), row.source]).sort()).toEqual([
        ["t1", "TRASH", "", "BACKFILL"], ["t2", "MOVE", "Label_1", "BACKFILL"], ["t3", "LABEL", "Label_1", "BACKFILL"], ["t4", "ARCHIVE", "", "BACKFILL"], ["t4", "STAR", "", "BACKFILL"]
      ]);
      expect(rows.find((row) => row.threadId === "t2")).toMatchObject({ fromAddress: "anna@acme.com", subject: "Subject 2", actor: "OPERATOR" });
      expect((await repository.getSyncState(owner, "me@gmail.com"))?.backfillDoneAt).not.toBeNull();
      // Once is enough: the next tick reads history only.
      await sync.tick();
      expect(await repository.listActions(owner, { limit: 20 })).toHaveLength(5);
    } finally {
      await app.close();
    }
  });

  it("classifies a thread's net label change the way the pane names its actions", () => {
    const change = (added: string[], removed: string[], extra: Partial<Parameters<typeof classifyThreadChange>[0]> = {}) => classifyThreadChange({ threadId: "t", messageIds: ["m"], added, removed, deleted: false, sent: [], ...extra }, new Set(["Label_9"]));
    expect(change(["SPAM"], ["INBOX"])).toEqual([{ action: "SPAM", labelIds: [] }]);
    expect(change(["INBOX"], ["SPAM"])).toEqual([{ action: "NOT_SPAM", labelIds: [] }]);
    expect(change(["TRASH"], ["SPAM"])).toEqual([{ action: "TRASH", labelIds: [] }]);
    expect(change([], ["TRASH"])).toEqual([{ action: "UNTRASH", labelIds: [] }]);
    expect(change(["INBOX"], [])).toEqual([{ action: "UNARCHIVE", labelIds: [] }]);
    expect(change(["Label_3"], ["Label_4"])).toEqual([{ action: "LABEL", labelIds: ["Label_3"] }, { action: "UNLABEL", labelIds: ["Label_4"] }]);
    expect(change(["UNREAD", "IMPORTANT", "CATEGORY_UPDATES"], [])).toEqual([]);
    expect(change(["Label_9", "Label_3"], ["INBOX"])).toEqual([]);
    expect(change(["TRASH"], [], { deleted: true })).toEqual([{ action: "DELETE", labelIds: [] }]);
    expect(change([], [], { sent: ["m2"] })).toEqual([{ action: "REPLY", labelIds: [] }]);
  });

  it("logs what the operator does in Gmail web or on the phone, per thread and net, without Space's own writes, in budgeted steps", async () => {
    const { app, pane, headers, gmail, sync, repository, owner } = await fixture();
    const message = (id: string, threadId: string, labelIds: string[]) => ({ message: { id, threadId, labelIds } });
    try {
      await sync.tick();
      gmail.receive({ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Invoice 42", labelIds: ["INBOX"], plain: "Pay" });
      gmail.receive({ id: "m2", threadId: "t2", from: "Shop <deals@shop.example>", subject: "Weekly deals", labelIds: ["INBOX"], plain: "Deals" });
      gmail.receive({ id: "m3", threadId: "t3", from: "Bob <bob@acme.com>", subject: "Hello", labelIds: ["INBOX"], plain: "Hi" });
      gmail.receive({ id: "m5", threadId: "t5", from: "News <news@paper.example>", subject: "Today", labelIds: ["INBOX"], plain: "News" });
      await sync.tick();
      expect(await repository.listActions(owner, { limit: 10 })).toEqual([]);

      // In Gmail: Anna's invoice moved to Clients (one record), the deals trashed, Bob archived and put back (an undo), Job Copilot filed one,
      gmail.change({ labelsRemoved: [{ ...message("m1", "t1", ["Label_1"]), labelIds: ["INBOX"] }], labelsAdded: [{ ...message("m1", "t1", ["Label_1"]), labelIds: ["Label_1"] }] });
      gmail.change({ labelsAdded: [{ ...message("m2", "t2", ["TRASH"]), labelIds: ["TRASH"] }], labelsRemoved: [{ ...message("m2", "t2", ["TRASH"]), labelIds: ["INBOX"] }] });
      gmail.change({ labelsRemoved: [{ ...message("m3", "t3", []), labelIds: ["INBOX"] }] });
      gmail.change({ labelsAdded: [{ ...message("m3", "t3", ["INBOX"]), labelIds: ["INBOX"] }] });
      gmail.change({ labelsAdded: [{ ...message("m9", "t9", ["Label_9"]), labelIds: ["Label_9"] }], labelsRemoved: [{ ...message("m9", "t9", ["Label_9"]), labelIds: ["INBOX"] }] });
      // a reply to Anna sent from the phone, and the newspaper starred and read (read marks say nothing).
      gmail.receive({ id: "m6", threadId: "t1", from: "Me <me@gmail.com>", subject: "Re: Invoice 42", labelIds: ["SENT"], plain: "Paid" });
      // Φ3 (19): Bob's mail sent on to Carol, who was never in the thread, is a forward whatever its subject says (a Greek client writes «ΠΡΘ:»).
      gmail.receive({ id: "m7", threadId: "t3", from: "Me <me@gmail.com>", to: "Carol <carol@other.example>", subject: "ΠΡΘ: Hello", labelIds: ["SENT"], plain: "See below" });
      gmail.change({ labelsAdded: [{ ...message("m5", "t5", ["STARRED"]), labelIds: ["STARRED"] }], labelsRemoved: [{ ...message("m5", "t5", ["STARRED"]), labelIds: ["UNREAD"] }] });
      // The pane archived the newspaper itself: history shows it, the log already has it.
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t5/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "archive" } });
      gmail.change({ labelsRemoved: [{ ...message("m5", "t5", ["STARRED"]), labelIds: ["INBOX"] }] });

      // Eight records: one tick reads four pages (one record each in this fake), the next one the rest.
      await sync.tick();
      await sync.tick();
      await sync.tick();
      const rows = await repository.listActions(owner, { limit: 20 });
      expect(rows.map((row) => [row.threadId, row.action, row.source]).sort()).toEqual([
        ["t1", "MOVE", "GMAIL"], ["t1", "REPLY", "GMAIL"], ["t2", "TRASH", "GMAIL"], ["t3", "FORWARD", "GMAIL"], ["t5", "ARCHIVE", "PANE"], ["t5", "STAR", "GMAIL"], ["t9", "LABEL", "GMAIL"]
      ]);
      // Job Copilot's filing is in the thread's label history as Space's, never as the operator's habit (operator 3/11).
      expect(rows.find((row) => row.threadId === "t9")).toMatchObject({ labelIds: ["Label_9"], actor: "SPACE" });
      expect(rows.find((row) => row.action === "MOVE")).toMatchObject({ labelIds: ["Label_1"], fromAddress: "anna@acme.com", fromDomain: "acme.com", subject: "Invoice 42", subjectKey: "invoice 0", actor: "OPERATOR", accountEmail: "me@gmail.com" });
      expect(rows.find((row) => row.action === "REPLY")).toMatchObject({ messageId: "m6", fromAddress: "anna@acme.com" });

      // Job Copilot takes its label off again: the removal is recorded too.
      gmail.change({ labelsRemoved: [{ ...message("m9", "t9", []), labelIds: ["Label_9"] }] });
      await sync.tick();
      expect((await repository.listActions(owner, { threadId: "t9", limit: 5 })).map((row) => [row.action, row.labelIds.join(","), row.actor]).sort()).toEqual([["LABEL", "Label_9", "SPACE"], ["UNLABEL", "Label_9", "SPACE"]]);

      // Trash emptied: the deleted message has no metadata left, the log still knows the sender.
      gmail.change({ messagesDeleted: [message("m2", "t2", [])] });
      await sync.tick();
      expect((await repository.listActions(owner, { actions: ["DELETE"], limit: 5 }))[0]).toMatchObject({ threadId: "t2", fromAddress: "deals@shop.example", subject: "Weekly deals" });
      // A draft replaced while the operator types, and a message Space never saw, are no deleted mail.
      gmail.change({ messagesDeleted: [message("dr1", "t1", ["DRAFT"]), message("old1", "t77", [])] });
      await sync.tick();
      expect((await repository.listActions(owner, { actions: ["DELETE"], limit: 5 })).map((row) => row.threadId)).toEqual(["t2"]);
      expect(gmail.calls().filter((path) => path === "/history").length).toBeGreaterThan(4);
    } finally {
      await app.close();
    }
  });

  it("the pane's label of INBOX is never logged as the operator's unarchive (17/12: 110 such rows blocked archives as restores)", async () => {
    const { app, pane, headers, gmail, sync, repository, owner } = await fixture();
    try {
      await sync.tick();
      gmail.receive({ id: "m1", threadId: "t1", from: "Bank <alerts@bank.example>", subject: "Transaction", labelIds: [], plain: "Paid" });
      await sync.tick();
      await app.inject({ method: "POST", url: "/api/mail-copilot/threads/t1/modify", headers, payload: { paneId: pane.id, account: "me@gmail.com", action: "label", labelIds: ["INBOX"] } });
      gmail.change({ labelsAdded: [{ message: { id: "m1", threadId: "t1", labelIds: ["INBOX"] }, labelIds: ["INBOX"] }] });
      await sync.tick();
      expect((await repository.listActions(owner, { threadId: "t1", limit: 5 })).map((row) => [row.action, row.actor])).toEqual([["LABEL", "OPERATOR"]]);
    } finally {
      await app.close();
    }
  });

  it("a reply sent from a send-as alias logs the correspondent, not the alias (13/11 cbc40ebc: the Vultr reply from space_owner@ never reached the Score's sentTo)", async () => {
    const { app, gmail, sync, repository, owner } = await fixture();
    try {
      await sync.tick();
      gmail.receive({ id: "v1", threadId: "tv", from: "Aydyn <aydyn@vultr.example>", subject: "Start Up + Migration", labelIds: ["INBOX"], plain: "Hi" });
      await sync.tick();
      gmail.receive({ id: "v2", threadId: "tv", from: "Office <Office@MyShop.example>", subject: "Re: Start Up + Migration", labelIds: ["SENT"], plain: "Thanks" });
      await sync.tick();
      expect((await repository.listActions(owner, { actions: ["REPLY"], limit: 5 }))[0]).toMatchObject({ threadId: "tv", messageId: "v2", fromAddress: "aydyn@vultr.example" });
    } finally {
      await app.close();
    }
  });
});

describe("mail copilot new-mail sync", () => {
  it("records where to start, then turns new inbox mail into notifications and work items, pages history, skips automated senders as items, and resets on an expired history", async () => {
    const { app, pane, headers, agent, gmail, sync, paneUrl } = await fixture();
    try {
      // First tick: only the starting history id is stored; nothing is reported.
      expect(await sync.tick()).toEqual({ accounts: 1, created: 0 });
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(0);

      gmail.receive({ id: "m1", threadId: "t1", from: "Anna <anna@acme.com>", subject: "Invoice question", labelIds: ["INBOX", "UNREAD"], plain: "Can you resend?" });
      // Φ3.1: automated by its header, not its address.
      gmail.receive({ id: "m2", threadId: "t2", from: "Shop <no-reply@shop.example>", subject: "Your order", labelIds: ["INBOX"], plain: "Shipped", headers: [{ name: "Auto-Submitted", value: "auto-generated" }] });
      gmail.receive({ id: "m3", threadId: "t3", from: "Bob <bob@acme.com>", subject: "Sent folder", labelIds: ["SENT"], plain: "not inbox" });
      expect(await sync.tick()).toEqual({ accounts: 1, created: 2 });
      // Two history pages were read (one entry per page in the fake).
      expect(gmail.calls().filter((path) => path === "/history").length).toBeGreaterThanOrEqual(2);
      const notifications = await app.inject({ method: "GET", url: "/api/notifications?status=OPEN", headers });
      // Order-free: both arrive within the same tick and may share a timestamp.
      expect(notifications.json().notifications.map((row: { title: string; body: string; severity: string; link: { target: string } }) => [row.title, row.body, row.severity, row.link.target]).sort().reverse()).toEqual([
        ["Shop · me@gmail.com", "Your order — Shipped", "INFO", "thread:me@gmail.com:t2"],
        ["Anna · me@gmail.com", "Invoice question — Can you resend?", "INFO", "thread:me@gmail.com:t1"]
      ]);
      // A second tick finds nothing new; the same message never becomes a second item.
      expect(await sync.tick()).toEqual({ accounts: 1, created: 0 });
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(2);

      // The run serves the human mail as a work item with its text; the automated one never becomes an item.
      await app.inject({ method: "POST", url: `${paneUrl}/run/start`, headers });
      const next = await app.inject({ method: "POST", url: "/api/cli/mail-copilot/next", headers: agent, payload: { waitMs: 0 } });
      expect(next.json()).toMatchObject({ done: false, item: { type: "MAIL_RECEIVED", threadId: "t1", messageId: "m1" } });
      expect(next.json().context.thread.messages[0].text).toBe("Can you resend?");
      await app.inject({ method: "POST", url: "/api/cli/mail-copilot/report", headers: agent, payload: { eventId: next.json().item.id, outcome: "skipped", summary: "Nothing to do." } });
      expect((await app.inject({ method: "POST", url: "/api/cli/mail-copilot/next", headers: agent, payload: { waitMs: 0 } })).json()).toMatchObject({ done: true, reason: "QUEUE_EMPTY" });

      // An expired history (a week behind: a restore from an older backup, a long outage) restarts from now with a note, and the mail
      // that arrived in the gap is read from the inbox by date (DATA-001): it becomes its item once; mail already seen does not.
      gmail.receive({ id: "m3b", threadId: "t3b", from: "Tax Office <office@gov.example>", subject: "Deadline today", labelIds: ["INBOX"], plain: "Reply today" });
      gmail.expireHistory();
      expect(await sync.tick()).toEqual({ accounts: 1, created: 1 });
      const events = await app.inject({ method: "GET", url: `/api/mail-copilot/events?paneId=${encodeURIComponent(pane.id)}&limit=3`, headers });
      // The note and the gap's mail can share a millisecond, and a tie orders by random id (CI 42895663412).
      const [reset, gap] = ["SYNC_RESET", "MAIL_RECEIVED"].map((type) => events.json().events.slice(0, 2).find((event: { type: string }) => event.type === type));
      expect(reset).toMatchObject({ type: "SYNC_RESET", accountEmail: "me@gmail.com" });
      expect(reset.message).toContain("1 message");
      expect(gap).toMatchObject({ type: "MAIL_RECEIVED", messageId: "m3b", status: "PENDING" });
      expect(await sync.tick()).toEqual({ accounts: 1, created: 0 });
      gmail.receive({ id: "m4", threadId: "t4", from: "Anna <anna@acme.com>", subject: "Again", labelIds: ["INBOX"], plain: "Hi" });
      expect(await sync.tick()).toEqual({ accounts: 1, created: 1 });

      // The pane's new-mail toggle off: items still exist for the run, notifications stop.
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { version: 1, settings: { notifications: { newMail: false, needsYou: true, telegram: false } } } });
      gmail.receive({ id: "m5", threadId: "t5", from: "Anna <anna@acme.com>", subject: "Quiet", labelIds: ["INBOX"], plain: "Hi" });
      expect(await sync.tick()).toEqual({ accounts: 1, created: 1 });
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(4);

      // The toggle back on with this account muted: its new mail stays quiet too.
      await app.inject({ method: "PUT", url: `${paneUrl}/settings`, headers, payload: { version: 1, settings: { notifications: { newMail: true, needsYou: true, telegram: false, mutedAccounts: ["Me@gmail.com"] } } } });
      gmail.receive({ id: "m6", threadId: "t6", from: "Anna <anna@acme.com>", subject: "Muted", labelIds: ["INBOX"], plain: "Hi" });
      expect(await sync.tick()).toEqual({ accounts: 1, created: 1 });
      expect((await app.inject({ method: "GET", url: "/api/notifications/pending", headers })).json().total).toBe(4);
    } finally {
      await app.close();
    }
  });
});

describe("always-on Mail Copilot health and important mail (operator P0 1/11 03:15 BKK)", () => {
  const owner = "user:owner";
  function setup(kickoff: Partial<import("../src/mail-copilot/kickoff.js").MailCopilotKickoff> = {}, campaignSenders: string[] = []) {
    let clock = "2026-10-31T07:06:51.000Z";
    const repository = new InMemoryMailCopilotRepository(() => clock);
    const gmail = fakeGmail("token-me");
    const lines: Array<{ key: string; line: string; urgent: boolean }> = [];
    const service = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, now: () => clock, campaignSenders: async () => campaignSenders, classify: arrivals, read: ruleRead({ "Telnyx rejection": NO_REPLY }),
      notice: (_owner, key, line, urgent) => { lines.push({ key, line, urgent: urgent === true }); },
      kickoff: { ready: async () => true, send: async () => undefined, ...kickoff } });
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Cleo", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Mail Copilot 24", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    return { repository, gmail, lines, service, pane, tick: (at: string) => { clock = at; } };
  }
  const mail = (id: string, from: string, subject: string, plain: string) => ({ id, threadId: `t-${id}`, from, subject, labelIds: ["INBOX"], plain });
  // Φ3.1: bulk and automated mail says so in its headers (List-Unsubscribe, Auto-Submitted), as real senders do.
  const bulk = (message: ReturnType<typeof mail>) => ({ ...message, headers: [{ name: "List-Unsubscribe", value: "<mailto:unsubscribe@list.example>" }] });

  it("brings Nous one urgent line for mail from the accountant, a deadline or a government sender, never for an automated job rejection", async () => {
    const { repository, gmail, lines, service, pane } = setup();
    await repository.recordAction({ ownerUserId: owner, accountEmail: "me@gmail.com", threadId: "t-old", messageId: null, action: "REPLY", labelIds: [], fromAddress: "client@example.invalid",
      fromDomain: "gmail.com", subject: "ΟΙΚΟΝΟΜΙΚΕΣ ΚΑΤΑΣΤΑΣΕΙΣ 2025", subjectKey: null, actor: "OPERATOR", source: "GMAIL", ruleId: null, occurredAt: "2026-10-30T09:21:17.851Z" });
    await service.syncAccount(owner, pane, "me@gmail.com"); // the first look only sets the cursor
    gmail.receive(mail("acc", "client@example.invalid", "Να περιμένω κατι  ή να τα ανεβασω όπως μου τα έστειλες?", ""));
    gmail.receive(mail("dl", "Anna Lawyer <anna@law.example>", "Υπογραφές", "Η προθεσμία λήγει σήμερα στις 17:00"));
    gmail.receive(mail("gemi", "no-reply@businessportal.gr", "Επιτυχής ολοκλήρωση της αίτησής σας", "Αγαπητέ κύριε / κυρία σας ενημερώνουμε"));
    gmail.receive(bulk(mail("rej", "Greenhouse <no-reply@us.greenhouse-mail.io>", "Update on your application", "Unfortunately we decided today not to move forward; urgent roles open")));
    gmail.receive(mail("shop", "Shop <offers@shop.example>", "New arrivals", "Fresh styles for autumn"));
    // The fake history serves one record a page, and a tick reads a few pages: two ticks take all five.
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created + (await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(5);
    expect(lines.map((entry) => entry.key).sort()).toEqual(["important-mail:me@gmail.com:acc", "important-mail:me@gmail.com:dl", "important-mail:me@gmail.com:gemi"]);
    expect(lines.every((entry) => entry.urgent)).toBe(true);
    expect(lines.find((entry) => entry.key.endsWith(":acc"))!.line).toContain("the operator wrote to client@example.invalid on 2026-10-30");
    expect(lines.find((entry) => entry.key.endsWith(":dl"))!.line).toContain("it names a deadline");
    expect(lines.find((entry) => entry.key.endsWith(":gemi"))!.line).toContain("a government or bank sender (businessportal.gr)");
  });

  it("R23-1 (1/11 00:07-00:52 UTC: routine vzdump mails from info@example.invalid read as \"the operator wrote to\"): no line for system mail or the operator's own addresses", async () => {
    const { repository, gmail, lines, service, pane } = setup();
    const wrote = (fromAddress: string) => repository.recordAction({ ownerUserId: owner, accountEmail: "me@gmail.com", threadId: `t-w-${fromAddress}`, messageId: null, action: "REPLY", labelIds: [],
      fromAddress, fromDomain: fromAddress.split("@")[1]!, subject: "Re: hello", subjectKey: null, actor: "OPERATOR", source: "GMAIL", ruleId: null, occurredAt: "2026-10-30T09:21:17.851Z" });
    for (const address of ["info@example.invalid", "office@myshop.example", "me2@example.invalid", "client@example.invalid"]) await wrote(address);
    await repository.upsertMemory({ ownerUserId: owner, kind: "FACT", key: "own: me2@example.invalid", text: "me2@example.invalid is the operator's own mailbox at the shop.", contactEmail: "me2@example.invalid",
      domain: null, accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
    await service.syncAccount(owner, pane, "me@gmail.com");
    const vzdump = (id: string, vm: string) => mail(id, "Proxmox VE <info@example.invalid>", "vzdump backup status (pve): backup successful",
      `Details VMID Name Status Time Size Filename ${vm} ok 2m 44s 150 GiB Logs vzdump ${vm} --notification-mode`);
    for (const [id, vm] of [["v224", "224"], ["v401", "401"], ["v105", "105"], ["v100", "100"]]) gmail.receive(vzdump(id!, vm!));
    gmail.receive(mail("pkg", "Proxmox VE <info@example.invalid>", "New software packages available (pve)", "The following updates are available: libnss3"));
    gmail.receive(mail("alias", "Shop Office <office@myshop.example>", "Invoice copy", "The copy you asked for"));
    gmail.receive(mail("mine", "Me <me2@example.invalid>", "Notes", "A note to myself"));
    gmail.receive(mail("fail", "Proxmox VE <info@example.invalid>", "vzdump backup status (pve): backup failed", "Details VMID Name Status 203 win-ts2022 err"));
    gmail.receive(mail("acc", "client@example.invalid", "ΓΕΜΗ: Να περιμένω κατι ή να τα ανεβασω όπως μου τα έστειλες?", ""));
    for (let pass = 0; pass < 6; pass++) await service.syncAccount(owner, pane, "me@gmail.com");
    expect(lines.map((entry) => entry.key).sort()).toEqual(["important-mail:me@gmail.com:acc", "important-mail:me@gmail.com:fail"]);
    expect(lines.find((entry) => entry.key.endsWith(":fail"))!.line).toContain("(system mail reporting a failure)");
    expect(lines.find((entry) => entry.key.endsWith(":acc"))!.line).toContain("the operator wrote to client@example.invalid on 2026-10-30");
  });

  it("B (operator 2/11 10:37 BKK: the QNC reply sat 4 hours as a draft): an unsent draft 15 minutes on, or at once after its review was blocked, brings Nous ONE line", async () => {
    const { repository, gmail, lines, service, pane, tick } = setup();
    const drafted = (draftId: string, threadId: string, subject: string) => repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId,
      messageId: null, type: "DRAFTED", status: null, message: `The copilot drafted: ${subject} → them@example.com`, payload: { draftId, draftMessageId: `${draftId}-msg`, summary: `${subject} → them@example.com` } });
    const later = (type: string, threadId: string, payload: Record<string, unknown> = {}) => repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com",
      threadId, messageId: type === "SENT" ? "sent-1" : null, type: type as never, status: null, message: type, payload });
    for (const id of ["d-qnc", "d-sent", "d-review"]) gmail.drafts.add(id); // d-gone was sent or discarded in Gmail
    await drafted("d-qnc", "t-qnc", "Re: QNC Reporting Analyst");
    await drafted("d-sent", "t-sent", "Re: Invoice");
    await drafted("d-gone", "t-gone", "Re: Hello");
    await drafted("d-review", "t-review", "Re: Offer");
    tick("2026-10-31T07:08:00.000Z");
    await later("SENT", "t-sent");
    await later("REVIEW_REQUESTED", "t-review", { reviewId: "mailrev:open" });
    tick("2026-10-31T07:15:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(lines.filter((entry) => entry.key.startsWith("mail-draft-unsent:"))).toEqual([]); // 8 minutes: not yet
    tick("2026-10-31T07:22:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    tick("2026-10-31T07:40:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    const unsent = lines.filter((entry) => entry.key.startsWith("mail-draft-unsent:"));
    expect(unsent.map((entry) => entry.key)).toEqual(["mail-draft-unsent:d-qnc"]);
    expect(unsent[0]).toMatchObject({ urgent: true });
    expect(unsent[0]!.line).toContain("Mail Copilot draft NOT sent: Re: QNC Reporting Analyst → them@example.com (me@gmail.com, thread t-qnc, draft d-qnc) has sat unsent since 07:06 UTC");
    expect(unsent[0]!.line).toContain("never say it was answered");

    // Across an API restart (fresh service, same repository), the already-noticed draft does not re-fire.
    const afterRestart: string[] = [];
    const restarted = createMailCopilotService({ google: () => google, gmailFetch: gmail.fetchImpl, repository, now: () => "2026-10-31T07:50:00.000Z",
      notice: (_owner, key) => { afterRestart.push(key); }, kickoff: { ready: async () => true, send: async () => undefined } });
    await restarted.keepAlive(owner, pane, "Cleo");
    expect(afterRestart.filter((key) => key.startsWith("mail-draft-unsent:"))).toEqual([]);

    // A review a rule blocks: one line naming the rule at once, and its draft is named with the block without waiting 15 minutes.
    await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: "telnyx rejection", text: "Telnyx rejection thank-you: no draft, no review request, no question. Archive it.",
      contactEmail: null, domain: "telnyx.com", accountEmail: null, tags: [], source: "USER", confidence: 1, pinned: false });
    const draft = { account: "me@gmail.com", to: ["talent@telnyx.com"], subject: "Re: Your application", text: "Thanks.", threadId: "t-tel" };
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(service.requestReview(owner, pane, { draft, summary: "Telnyx rejection thank-you" })).rejects.toThrow("forbids it");
    }
    const blocked = lines.filter((entry) => entry.key.startsWith("mail-send-blocked:"));
    expect(blocked.map((entry) => entry.key)).toEqual(["mail-send-blocked:me@gmail.com:t-tel"]);
    expect(blocked[0]!.line).toContain("Mail Copilot reply blocked by policy, NOT sent: \"Re: Your application\" → talent@telnyx.com");
    gmail.drafts.add("d-tel");
    await drafted("d-tel", "t-tel", "Re: Your application");
    await service.keepAlive(owner, pane, "Cleo");
    const tel = lines.find((entry) => entry.key === "mail-draft-unsent:d-tel")!;
    expect(tel.line).toContain("Its review was blocked: Not raised: Mail Copilot memory");
  });

  it("operator 26/11: every check offers each draft idle 30 minutes and each Spam conversation once; not_spam takes one back to the inbox", async () => {
    const { repository, gmail, service, pane, tick } = setup();
    const draft = (id: string, threadId: string, date: string) => gmail.seed({ id: `${id}-msg`, threadId, from: "Me <me@gmail.com>", subject: `Draft ${id}`, labelIds: ["DRAFT"], plain: "Hello", date });
    draft("d-old", "t-old", "2026-10-31T06:00:00.000Z");
    draft("d-new", "t-new", "2026-10-31T07:00:00.000Z"); // saved 7 minutes ago: maybe still being written
    draft("d-rev", "t-rev", "2026-10-31T05:00:00.000Z"); // a review is open on its thread
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t-rev", messageId: null, type: "REVIEW_REQUESTED", status: null, message: "review", payload: { reviewId: "mailrev:open" } });
    gmail.seed({ ...mail("s-real", "Anna <anna@client.example>", "Invoice 42", "Here it is"), labelIds: ["SPAM"] });
    gmail.seed({ ...mail("s-junk", "Shop <offers@shop.example>", "Win", "Click"), labelIds: ["SPAM"] });
    await repository.recordAction({ ownerUserId: owner, accountEmail: "me@gmail.com", threadId: "t-s-junk", messageId: null, action: "SPAM", labelIds: [], fromAddress: "offers@shop.example",
      fromDomain: "shop.example", subject: "Win", subjectKey: null, actor: "OPERATOR", source: "GMAIL", ruleId: null, occurredAt: "2026-10-30T09:00:00.000Z" });
    // 2/12: the first look (a restart) checks the folders too, not only the history delta.
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(2);
    const items = () => repository.listEvents(owner, { types: ["TRIAGE"], status: ["PENDING"] });
    expect((await items()).map((item) => [item.payload.folder, item.threadId]).sort()).toEqual([["DRAFT", "t-old"], ["SPAM", "t-s-real"]]);
    expect((await items()).find((item) => item.payload.folder === "DRAFT")).toMatchObject({ messageId: "d-old-msg", payload: { draftId: "d-old" } });
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(0); // once each
    tick("2026-10-31T07:31:00.000Z");
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(1);
    expect((await items()).some((item) => item.threadId === "t-new")).toBe(true);
    // Sent or discarded in Gmail itself while its item waited: the item closes instead of the copilot sending it again.
    gmail.seed({ id: "d-old-msg", threadId: "t-old", from: "Me <me@gmail.com>", subject: "Draft d-old", labelIds: ["SENT"], plain: "Hello" });
    await service.syncAccount(owner, pane, "me@gmail.com");
    expect((await items()).some((item) => item.threadId === "t-old")).toBe(false);

    await service.modify(owner, pane, "t-s-real", { account: "me@gmail.com", action: "not_spam" }, "agent");
    expect(gmail.calls()).toContain("/threads/t-s-real/modify");
    expect((await repository.listActions(owner, { threadId: "t-s-real", actions: ["NOT_SPAM"] })).map((action) => action.actor)).toEqual(["AGENT"]);
  });

  it("Nous 11/12 (plan gOeW-GAtCN5T): our own campaign mail is never triaged, in Spam or the inbox, so seed copies stay where Gmail put them", async () => {
    const { repository, gmail, service, pane } = setup({}, ["Info@Brand.example"]);
    const unsubscribe = [{ name: "List-Unsubscribe", value: "<mailto:unsubscribe@brand.example>" }];
    gmail.seed({ ...mail("s-seed", "Brand <info@brand.example>", "[ΔΟΚΙΜΗ] Offers", "Three keys"), labelIds: ["SPAM"], headers: unsubscribe });
    gmail.seed({ ...mail("s-other", "Anna <anna@client.example>", "Invoice 42", "Here it is"), labelIds: ["SPAM"] });
    await service.syncAccount(owner, pane, "me@gmail.com");
    gmail.receive({ ...mail("i-seed", "Brand <info@brand.example>", "Offers", "Three keys"), headers: unsubscribe });
    // Operator 13/12: the shop's contact form writes from the campaign address without List-Unsubscribe; it is a customer question.
    gmail.receive(mail("i-form", "Brand <info@brand.example>", "Question: [SK1] Phone case", "Is it in stock?"));
    gmail.receive(mail("i-anna", "Anna <anna@client.example>", "Re: Invoice", "Paid"));
    gmail.receive(mail("i-alert", "Brand <info@brand.example>", "401 - Έλεγχος παραγγελιών: προβλήματα προς έλεγχο", "#157826 refund document missing"));
    await service.syncAccount(owner, pane, "me@gmail.com");
    const triage = await repository.listEvents(owner, { types: ["TRIAGE"] });
    expect(triage.map((item) => item.threadId)).toEqual(["t-s-other"]);
    const received = await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] });
    expect(received.find((event) => event.threadId === "t-i-seed")).toMatchObject({ status: null, payload: { campaignMail: true } });
    expect(received.find((event) => event.threadId === "t-i-anna")).toMatchObject({ status: "PENDING" });
    expect(received.find((event) => event.threadId === "t-i-form")).toMatchObject({ status: "PENDING" });
    // engproj:LEvZRsHzqTf6: the shop's internal alert from the campaign sender is no campaign mail; it surfaces.
    expect(received.find((event) => event.threadId === "t-i-alert")).toMatchObject({ status: "PENDING", payload: { mustSurface: "an internal shop order alert" } });
    expect(received.find((event) => event.threadId === "t-i-alert")!.payload.campaignMail).toBeUndefined();
  });
  it("operator 2/12: folders on every sync path, a failed scan shown once, the copilot's own drafts not offered back, Spam looked at again", async () => {
    const { repository, gmail, service, pane, tick } = setup();
    const notes = async () => (await repository.listEvents(owner, { types: ["NOTE"] })).filter((event) => event.payload.folderScanError);
    const items = async () => repository.listEvents(owner, { types: ["TRIAGE"], status: ["PENDING"] });
    const draft = (id: string, threadId: string) => gmail.seed({ id: `${id}-msg`, threadId, from: "Me <me@gmail.com>", subject: `Draft ${id}`, labelIds: ["DRAFT"], plain: "Hello", date: "2026-10-31T05:00:00.000Z" });
    // A failing scan is a visible NOTE once per error, not swallowed; the restart path runs it too.
    gmail.breakDrafts(true);
    await service.syncAccount(owner, pane, "me@gmail.com");
    await service.syncAccount(owner, pane, "me@gmail.com");
    expect((await notes()).map((note) => note.message)).toEqual([expect.stringContaining("me@gmail.com: the Drafts and Spam check failed:")]);
    gmail.breakDrafts(false);
    // The copilot's own draft (its DRAFTED event names it) is not a forgotten draft while watchDrafts follows it; the operator's is.
    draft("d-own", "t-own");
    draft("d-mine", "t-mine");
    draft("d-asked", "t-asked");
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: null, messageId: null, type: "DRAFTED", status: null,
      message: "The copilot drafted: Z.ai follow-up → z@z.ai", payload: { draftId: "d-own", draftMessageId: "d-own-msg" } });
    // The operator was already asked about this thread after the draft was saved.
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "t-asked", messageId: null, type: "NEEDS_USER", status: null, message: "asked", payload: {} });
    // The 404 reset path scans the folders too.
    gmail.expireHistory();
    expect(await service.syncAccount(owner, pane, "me@gmail.com")).toMatchObject({ reset: true, created: 1 });
    expect((await items()).map((item) => item.threadId)).toEqual(["t-mine"]);
    // Spam: offered once; new mail comes again only in a thread we wrote in or from a known correspondent, never junk.
    gmail.seed({ id: "s-ours-1", threadId: "t-s-ours", from: "Me <me@gmail.com>", subject: "Quote", labelIds: ["SENT"], plain: "Our quote" });
    gmail.seed({ id: "s-ours-2", threadId: "t-s-ours", from: "Bob <bob@client.example>", subject: "Re: Quote", labelIds: ["SPAM"], plain: "Accepted" });
    gmail.seed({ id: "s-known-1", threadId: "t-s-known", from: "Anna <anna@law.example>", subject: "Contract", labelIds: ["SPAM"], plain: "Draft attached" });
    gmail.seed({ id: "s-junk-1", threadId: "t-s-junk", from: "Shop <offers@shop.example>", subject: "Win", labelIds: ["SPAM"], plain: "Click" });
    await repository.recordAction({ ownerUserId: owner, accountEmail: "me@gmail.com", threadId: "t-law", messageId: null, action: "REPLY", labelIds: [], fromAddress: "anna@law.example",
      fromDomain: "law.example", subject: "Contract", subjectKey: null, actor: "OPERATOR", source: "GMAIL", ruleId: null, occurredAt: "2026-10-30T09:00:00.000Z" });
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(3);
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(0);
    gmail.seed({ id: "s-ours-3", threadId: "t-s-ours", from: "Bob <bob@client.example>", subject: "Re: Quote", labelIds: ["SPAM"], plain: "When do you start?" });
    gmail.seed({ id: "s-known-2", threadId: "t-s-known", from: "Anna <anna@law.example>", subject: "Re: Contract", labelIds: ["SPAM"], plain: "Signed" });
    gmail.seed({ id: "s-junk-2", threadId: "t-s-junk", from: "Shop <offers@shop.example>", subject: "Win again", labelIds: ["SPAM"], plain: "Click now" });
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(2);
    const again = (await items()).filter((item) => item.payload.again);
    expect(again.map((item) => [item.threadId, item.messageId, item.payload.again]).sort()).toEqual([
      ["t-s-known", "s-known-2", "the operator wrote to anna@law.example on 2026-10-30"], ["t-s-ours", "s-ours-3", "we wrote in this thread"]]);
    expect(again[0]!.message).toContain("New mail in a Spam conversation offered before");
    expect((await service.syncAccount(owner, pane, "me@gmail.com")).created).toBe(0);
    expect((await notes()).length).toBe(1);
    // 11/12 operator («110 spam»): a junk thread the copilot left in Spam comes again an hour on, never while its item still waits.
    const junk = async () => (await repository.listEvents(owner, { threadId: "t-s-junk", types: ["TRIAGE"] })).length;
    expect(await junk()).toBe(1);
    // 48 hours on, a copilot draft never sent and never asked about is a forgotten one after all.
    tick("2026-11-02T08:00:00.000Z");
    await service.syncAccount(owner, pane, "me@gmail.com");
    expect(await junk()).toBe(1);
    const [left] = await repository.listEvents(owner, { threadId: "t-s-junk", types: ["TRIAGE"] });
    await repository.setItemStatus(owner, left!.id, "DONE");
    await service.syncAccount(owner, pane, "me@gmail.com");
    expect(await junk()).toBe(2);
    expect((await items()).some((item) => item.threadId === "t-own")).toBe(true);
    expect((await items()).some((item) => item.threadId === "t-asked")).toBe(false);
  });

  it("rule 12/11: the copilot never drafts a credits or startup-program mail from a shared address; the operator's own draft is theirs", async () => {
    const { service, pane } = setup();
    const program = { account: "me@gmail.com", to: ["sam@z.example"], subject: "Re: Z.ai Startup Program | Following Up on Your Application", text: "Following up on our application." };
    await expect(service.draft(owner, pane, program, [], "agent")).rejects.toThrow("Operator rule 12/11");
    await expect(service.draft(owner, pane, { ...program, subject: "Bria", text: "About the $100 Bria API credits for Fibo" }, [], "agent")).rejects.toThrow("Nothing was saved");
    await expect(service.draft(owner, pane, { ...program, subject: "Lunch", text: "See you at noon." }, [], "agent")).resolves.toBeTruthy();
    await expect(service.draft(owner, pane, program)).resolves.toBeTruthy();
  });

  it("starts a stopped CLI within a minute and tells Nous; kicks a stalled run and, after one kick that brought nothing (Nous 2/12), sends ONE urgent line", async () => {
    let cliUp = false;
    let stuck: string | null = null;
    const starts: string[] = [];
    const kicks: string[] = [];
    const { repository, lines, service, pane, tick } = setup({ cliRunning: async () => cliUp, startCli: async (target) => { starts.push(target.id); return true; },
      send: async (_target, run) => { kicks.push(run.id); }, stuck: async () => stuck });
    // 07:06 the kickoff went in; 07:09:55 the Gateway's 429 ended the turn and nothing moved again.
    const run = await service.startRun(owner, pane.id);
    await service.markKickoff(owner, run.run.id);
    tick("2026-10-31T07:09:50.000Z");
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "info@example.invalid", threadId: "t1", messageId: "m1", type: "MAIL_RECEIVED", status: "PENDING",
      message: "New mail: RE: ΟΙΚΟΝΟΜΙΚΕΣ ΚΑΤΑΣΤΑΣΕΙΣ", payload: { important: "the operator wrote to them", from: { name: "", address: "client@example.invalid" }, subject: "RE: ΟΙΚΟΝΟΜΙΚΕΣ ΚΑΤΑΣΤΑΣΕΙΣ" } });
    // The CLI exited: started again at once, once per start, with a line to Nous.
    await service.keepAlive(owner, pane, "Cleo");
    expect(starts).toEqual([pane.id]);
    expect(lines).toEqual([expect.objectContaining({ key: `mail-copilot-cli:${pane.id}`, urgent: false })]);
    expect(lines[0]!.line).toContain("Space started Mail Copilot");
    cliUp = true;
    tick("2026-10-31T07:20:00.000Z");
    await service.keepAlive(owner, pane, "Cleo"); // 10 minutes of mail waiting: not stalled yet
    expect(kicks).toEqual([]);
    tick("2026-10-31T07:25:00.000Z");
    await service.keepAlive(owner, pane, "Cleo"); // 15 minutes: kick 1
    expect(kicks).toHaveLength(1);
    tick("2026-10-31T07:30:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toHaveLength(1); // the kick gets its 10 minutes
    expect(lines).toHaveLength(1);
    tick("2026-10-31T07:35:00.000Z");
    stuck = "its CLI is at a usage limit";
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toHaveLength(2);
    const urgent = lines.filter((entry) => entry.key === `mail-copilot-stalled:${pane.id}`);
    expect(urgent).toHaveLength(1);
    expect(urgent[0]!.urgent).toBe(true);
    expect(urgent[0]!.line).toMatch(/URGENT: Mail Copilot .* 1 kick brought nothing \(its CLI is at a usage limit\); its run mailrun:\S+ is RUNNING but its last activity was 07:25 UTC and it took 0 items\..*client@example\.invalid "RE: ΟΙΚΟΝΟΜΙΚΕΣ ΚΑΤΑΣΤΑΣΕΙΣ"/);
    tick("2026-10-31T07:56:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(lines.filter((entry) => entry.key === `mail-copilot-stalled:${pane.id}`)).toHaveLength(1); // once per stall
    // The agent takes the mail: the stall is over.
    await repository.setItemStatus(owner, (await repository.listEvents(owner, { status: ["PENDING"] }))[0]!.id, "DONE");
    await service.keepAlive(owner, pane, "Cleo");
    const before = kicks.length;
    tick("2026-10-31T09:00:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toHaveLength(before);
  });

  it("counts a kick refused at a prompt Space cannot type into as failed (a busy CLI is not), and tells Nous one refusal in", async () => {
    let stuck: string | null = null;
    const { repository, lines, service, pane, tick } = setup({ ready: async () => false, cliRunning: async () => true, startCli: async () => true, stuck: async () => stuck });
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "info@example.invalid", threadId: "t1", messageId: "m1", type: "MAIL_RECEIVED", status: "PENDING",
      message: "New mail", payload: { from: { name: "", address: "client@example.invalid" }, subject: "Να περιμένω κατι;" } });
    for (const at of ["2026-10-31T07:22:00.000Z", "2026-10-31T07:23:00.000Z", "2026-10-31T07:24:00.000Z"]) { tick(at); await service.keepAlive(owner, pane, "Cleo"); }
    expect(lines).toEqual([]); // working on a turn: busy, not stuck
    stuck = "its prompt holds text Space reads as a draft, so the kickoff waits";
    for (const at of ["2026-10-31T07:25:00.000Z", "2026-10-31T07:26:00.000Z", "2026-10-31T07:27:00.000Z"]) { tick(at); await service.keepAlive(owner, pane, "Cleo"); }
    expect(lines.map((entry) => entry.key)).toEqual([`mail-copilot-stalled:${pane.id}`]);
    expect(lines[0]!.line).toContain("it has no run");
  });

  it("2/12: a stall at an empty prompt restarts the CLI once and says so; a draft in the prompt is never restarted", async () => {
    let stuck: string | null = null;
    const restarts: string[] = [];
    const { repository, lines, service, pane, tick } = setup({ ready: async () => false, cliRunning: async () => true, startCli: async () => true, stuck: async () => stuck,
      restartCli: async (target) => { restarts.push(target.id); } });
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "info@example.invalid", threadId: "t1", messageId: "m1", type: "MAIL_RECEIVED", status: "PENDING",
      message: "New mail", payload: { from: { name: "", address: "payments-noreply@google.com" }, subject: "Payment failure" } });
    stuck = "its prompt holds text Space reads as a draft, so the kickoff waits";
    for (const at of ["2026-10-31T07:25:00.000Z", "2026-10-31T07:26:00.000Z", "2026-10-31T07:27:00.000Z"]) { tick(at); await service.keepAlive(owner, pane, "Cleo"); }
    expect(restarts).toEqual([]);
    expect(lines[0]!.line).toContain("get it going (space_restart_pane)");
    // The operator cleared the draft; the next stall sits at an empty prompt that kicks do not start.
    await repository.setItemStatus(owner, (await repository.listEvents(owner, { status: ["PENDING"] }))[0]!.id, "DONE");
    await service.keepAlive(owner, pane, "Cleo");
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "info@example.invalid", threadId: "t2", messageId: "m2", type: "MAIL_RECEIVED", status: "PENDING",
      message: "New mail", payload: { from: { name: "", address: "seller@orders.example.invalid" }, subject: "New order" } });
    stuck = EMPTY_PROMPT_WHY;
    for (const at of ["2026-10-31T07:43:00.000Z", "2026-10-31T07:44:00.000Z", "2026-10-31T07:45:00.000Z", "2026-10-31T07:46:00.000Z"]) { tick(at); await service.keepAlive(owner, pane, "Cleo"); }
    expect(restarts).toEqual([pane.id]);
    expect(lines.at(-1)!.line).toContain("Space restarted its CLI");
  });

  it("2/12 (nous_msg:453d1250): payment failures, a suspension, a backup failure, a marketplace order and a tax notice are, from any sender, an item, one needs-you per thread and a Nous line at once", async () => {
    const { repository, gmail, lines, service, pane } = setup();
    await service.syncAccount(owner, pane, "me@gmail.com"); // the first look only sets the cursor
    gmail.receive(mail("pay", "The Google Workspace Team <workspace-noreply@google.com>", "Payment failure: Google Workspace Business Starter for me@gmail.com", "We could not charge your card"));
    gmail.receive({ ...mail("pay2", "The Google Workspace Team <workspace-noreply@google.com>", "Payment failure: Google Workspace Business Starter for me@gmail.com", "We could not charge your card"), threadId: "t-pay" });
    gmail.receive(mail("gcp", "Google Cloud <cloudplatform-noreply@google.com>", "Action required: your billing account 01DB67 is past due or has invalid payment information.", ""));
    gmail.receive(mail("plus", "ChatGPT <noreply@tm.openai.com>", "Η πρόσβασή σου στο πρόγραμμα Plus θα λήξει σύντομα", "Ενημέρωσε τον τρόπο πληρωμής"));
    gmail.receive(mail("temu", "Temu Seller <seller@orders.example.invalid>", "Έχετε μια νέα παραγγελία. Αποστολή τώρα", "PO-079"));
    // Operator 5/12 nous_msg:9fcf6cc9: a Skroutz order is an item and Nous's line naming the auto-accept runner (7/12 3ba3b416), never a card.
    gmail.receive(mail("skz", "Skroutz <noreply@skroutz.gr>", "Νέα παραγγελία για το κατάστημά σας!", "Κωδικός παραγγελίας 261205-1600004"));
    gmail.receive(mail("aade", "no-reply@aade.gr", "Ανάρτηση μηνύματος στον προσωπικό σας λογαριασμό στο TaxisNet", "Αγαπητέ κύριε"));
    gmail.receive(mail("vzd", "Proxmox VE <info@example.invalid>", "vzdump backup status (pve): backup failed: interrupted by signal", "207 codex-dev err"));
    // Look-alikes stay ordinary mail.
    gmail.receive(bulk(mail("ads", "ADS Solutions <newsletter@ads-solutions.gr>", "Σας προτείνει το ChatGPT στους πελάτες σας;", "Newsletter")));
    gmail.receive(mail("promo", "Promo <someone@example.com>", "TEMU × Η επιχείρησή σας: Προλάβετε την περίοδο της Black Friday", ""));
    gmail.receive(mail("ok", "Proxmox VE <info@example.invalid>", "vzdump backup status (pve): backup successful", "207 codex-dev ok --notification-mode"));
    for (let pass = 0; pass < 8; pass++) await service.syncAccount(owner, pane, "me@gmail.com");
    const surfaced = ["pay", "pay2", "gcp", "plus", "temu", "skz", "aade", "vzd"];
    const items = await repository.listEvents(owner, { types: ["MAIL_RECEIVED"], status: ["PENDING"] });
    expect(items.map((item) => item.messageId).filter((id) => surfaced.includes(id!)).sort()).toEqual([...surfaced].sort());
    expect((await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] })).find((item) => item.messageId === "ads")!.status).toBeNull();
    const cards = await repository.listEvents(owner, { types: ["NEEDS_USER"] });
    expect(cards.map((card) => card.threadId).sort()).toEqual(["t-aade", "t-gcp", "t-pay", "t-plus", "t-temu", "t-vzd"]);
    expect(cards.find((card) => card.threadId === "t-temu")!.payload).toMatchObject({ mustSurface: "a marketplace order", ask: expect.stringContaining("Will you handle it"), stated: { why: expect.stringContaining("a marketplace order to you at once") } });
    expect(cards.find((card) => card.threadId === "t-temu")!.message).not.toMatch(/^Needs you/);
    expect(lines.map((entry) => entry.key.split(":").at(-1)).sort()).toEqual([...surfaced].sort());
    expect(lines.every((entry) => entry.urgent)).toBe(true);
    expect(lines.find((entry) => entry.key.endsWith(":pay"))!.line).toContain("(a payment or billing failure)");
    expect(lines.find((entry) => entry.key.endsWith(":vzd"))!.line).toContain("(system mail reporting a failure)");
    expect(lines.find((entry) => entry.key.endsWith(":skz"))!.line).toContain("the automatic API runner accepts it");
    expect(lines.find((entry) => entry.key.endsWith(":skz"))!.line).toContain("never accept by hand");
    expect(lines.find((entry) => entry.key.endsWith(":temu"))!.line).not.toContain("Skroutz Merchants");
    // Φ3 (20): the label is the typed kind's; a tax-authority domain surfaces with no answer at all.
    expect(await arrivalSignal({ from: "orders@skroutz.gr", subject: "Νέα παραγγελία για το κατάστημά σας!", snippet: "" }, arrivals)).toEqual({ surface: "a marketplace order", system: null, deadline: false });
    expect(await arrivalSignal({ from: "no-reply@aade.gr", subject: "Ενημέρωση", snippet: "" })).toEqual({ surface: "a tax-authority notice", system: null, deadline: false });
  });

  it("surfaces a new mail from the classifier's typed kind, never from its words (Φ3 (20), plan 3.2)", async () => {
    const { repository, gmail, lines, service, pane } = setup();
    await service.syncAccount(owner, pane, "me@gmail.com");
    // Words the old regexes knew, in a newsletter the model calls NONE; a refused payment in French no regex knew.
    gmail.receive(mail("look", "Billing Tips <tips@news.example>", "Payment failed? Five ways to avoid a declined card", "Our weekly tips"));
    gmail.receive(mail("fr", "Fournisseur <factures@fournisseur.example>", "Votre paiement a été refusé", "Mettez à jour votre carte"));
    for (let pass = 0; pass < 3; pass++) await service.syncAccount(owner, pane, "me@gmail.com");
    const received = await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] });
    expect(received.find((event) => event.messageId === "look")!.payload.mustSurface).toBeUndefined();
    expect(received.find((event) => event.messageId === "fr")!.payload).toMatchObject({ mustSurface: "a payment or billing failure" });
    expect(lines.map((entry) => entry.key)).toEqual(["important-mail:me@gmail.com:fr"]);
    // Unsure (below 0.8) is no signal.
    expect(await arrivalSignal({ from: "a@b.example", subject: "x", snippet: "" }, async () => ({ kind: "PAYMENT_FAILURE", confidence: 0.5 }) as never)).toEqual({ surface: null, system: null, deadline: false });
  });

  it("22/12: archives on arrival a shape the copilot archived three times, until anyone decided otherwise on it", async () => {
    const { repository, gmail, service, pane } = setup();
    await service.syncAccount(owner, pane, "me@gmail.com");
    const log = (threadId: string, fromAddress: string, action: "ARCHIVE" | "UNARCHIVE", actor: "AGENT" | "OPERATOR") => repository.recordAction({ ownerUserId: owner, accountEmail: "me@gmail.com", threadId, messageId: null, action, labelIds: [],
      fromAddress, fromDomain: "digest.example", subject: "Report 1", subjectKey: "report 0", actor, source: "PANE", ruleId: null, occurredAt: "2026-10-30T09:21:17.851Z" });
    for (const sender of ["settled@digest.example", "asked@digest.example", "undone@digest.example"]) for (const n of [1, 2, 3]) await log(`${sender}-${n}`, sender, "ARCHIVE", "AGENT");
    for (const n of [1, 2]) await log(`few-${n}`, "few@digest.example", "ARCHIVE", "AGENT");
    await log("undone@digest.example-1", "undone@digest.example", "UNARCHIVE", "OPERATOR");
    await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: "asked@digest.example-1", messageId: null, type: "NEEDS_USER", status: null, message: "Asked", payload: {} });
    for (const name of ["settled", "asked", "undone", "few"]) gmail.receive(mail(name, `${name} <${name}@digest.example>`, "Report 9", "Numbers"));
    gmail.receive(mail("failed", "settled <settled@digest.example>", "Your payment failed", "Declined"));
    await service.syncAccount(owner, pane, "me@gmail.com");
    await service.syncAccount(owner, pane, "me@gmail.com"); // four history pages a sync, one mail a page here
    const status = Object.fromEntries((await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] })).map((event) => [event.messageId, [event.status, event.payload.organizedBy]]));
    expect(status).toEqual({ settled: [null, "settled"], asked: ["PENDING", undefined], undone: ["PENDING", undefined], few: ["PENDING", undefined], failed: ["PENDING", undefined] });
    expect(gmail.calls().filter((path) => path.endsWith("/modify"))).toEqual(["/threads/t-settled/modify"]);
  });

  it("22/12: ordinary new mail waits up to 30 minutes for company; important mail starts the run at once", async () => {
    const kicks: string[] = [];
    const { repository, service, pane, tick } = setup({ cliRunning: async () => true, startCli: async () => true, newSession: async () => true, send: async (_target, run) => { kicks.push(run.id); } });
    const arrive = (id: string, payload: Record<string, unknown>) => repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "me@gmail.com", threadId: id, messageId: id, type: "MAIL_RECEIVED", status: "PENDING", message: "New mail", payload });
    const first = await arrive("a", {});
    expect(await service.startForNewMail(owner, pane)).toBe(false);
    tick("2026-10-31T07:36:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toEqual([]);
    tick("2026-10-31T07:37:00.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toHaveLength(1);
    await repository.setItemStatus(owner, first.id, "DONE");
    tick("2026-10-31T09:00:00.000Z");
    await arrive("b", {});
    expect(await service.startForNewMail(owner, pane)).toBe(false);
    await arrive("c", { important: "it names a deadline" });
    expect(await service.startForNewMail(owner, pane)).toBe(true);
  });

  it("Nous 03:20 BKK: a RUNNING run idle since 07:06 with counters 0 and 20 mails waiting is dead; a restarted CLI gets the kickoff at its first empty prompt", async () => {
    let session = "cli_session:o5-DZ9JwkSi_";
    const kicked = new Set<string>();
    const kicks: string[] = [];
    const { repository, service, pane, tick } = setup({ cliRunning: async () => true, startCli: async () => true,
      newSession: async () => !kicked.has(session), send: async (_target, run) => { kicks.push(run.id); kicked.add(session); } });
    const run = await service.startRun(owner, pane.id);
    await service.markKickoff(owner, run.run.id);
    kicked.add(session);
    for (let index = 0; index < 20; index += 1) await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "info@example.invalid", threadId: `t${index}`,
      messageId: `m${index}`, type: "MAIL_RECEIVED", status: "PENDING", message: `New mail ${index}`, payload: {} });
    // 13 hours later the run still says RUNNING with nothing taken: health goes by its last activity, so it is kicked.
    tick("2026-10-31T20:16:00.000Z");
    expect((await repository.getActiveRun(pane.id))).toMatchObject({ status: "RUNNING", counters: { taken: 0 } });
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toEqual([run.run.id]);
    // The CLI restarts a minute later (start_agent): the new session never saw the kickoff, so it gets it at once, not 10 minutes on.
    session = "cli_session:A-unMcicsiDN";
    tick("2026-10-31T20:17:30.000Z");
    await service.keepAlive(owner, pane, "Cleo");
    expect(kicks).toEqual([run.run.id, run.run.id]);
    tick("2026-10-31T20:18:30.000Z");
    await service.keepAlive(owner, pane, "Cleo"); // once per session
    expect(kicks).toHaveLength(2);
  });
});
