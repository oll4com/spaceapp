import { describe, expect, it, vi } from "vitest";
import { GmailMailboxError, searchGmail } from "../src/job-apply/gmail-mailbox.js";
import { jobGmailAccount, jobGmailCall } from "../src/job-apply/gmail-organize.js";
import { createGmailClient, gmailCallScope } from "../src/mail-copilot/gmail-client.js";

const limited = (headers: Record<string, string> = {}) => new Response(JSON.stringify({ error: { errors: [{ reason: "rateLimitExceeded" }], message: "Quota exceeded" } }), { status: 403, headers });
const ok = (body: object) => new Response(JSON.stringify(body), { status: 200 });

// Operator 3/12 (nous_msg:5825a338): the mail preview failed on the per-user quota the account's background readers had spent.
describe("Gmail operator read priority", () => {
  it("holds the account's other reads while the operator's read waits out a rate limit, then lets them go", async () => {
    const order: string[] = [];
    let tries = 0;
    const operator = createGmailClient({ accessToken: "a", account: "Me@example.com", foreground: true, retryDelayMs: 4,
      fetchImpl: (async () => { order.push(`operator${++tries}`); return tries < 3 ? limited() : ok({ id: "t1", messages: [] }); }) as typeof fetch });
    const reader = (name: string, account: string) => createGmailClient({ accessToken: "b", account,
      fetchImpl: (async () => { order.push(name); return ok({ emailAddress: account, historyId: "1" }); }) as typeof fetch });
    const read = operator.thread("t1", "full");
    const [thread] = await Promise.all([read, reader("same account", "me@example.com").profile(), reader("other account", "other@example.com").profile()]);
    expect(thread.id).toBe("t1");
    expect(order).toEqual(["operator1", "other account", "operator2", "operator3", "same account"]);
  });

  it("backs off on a Retry-After of 0 and never holds the account's writes", async () => {
    let tries = 0;
    const operator = createGmailClient({ accessToken: "a", account: "me@example.com", foreground: true, retryDelayMs: 20,
      fetchImpl: (async () => (++tries < 3 ? limited({ "retry-after": "0" }) : ok({ id: "t1", messages: [] }))) as typeof fetch });
    const started = Date.now();
    const read = operator.thread("t1", "full");
    let wroteAt = 0;
    await createGmailClient({ accessToken: "b", account: "me@example.com", fetchImpl: (async () => { wroteAt = Date.now(); return ok({}); }) as typeof fetch })
      .modifyThread("t1", { addLabelIds: [], removeLabelIds: ["INBOX"] });
    await read;
    expect(tries).toBe(3);
    expect(Date.now() - started).toBeGreaterThanOrEqual(140);
    expect(wroteAt - started).toBeLessThan(100);
  });

  it("stops at Retry-After past its window with a rate-limit error and releases the hold", async () => {
    const operator = createGmailClient({ accessToken: "a", account: "me@example.com", foreground: true, fetchImpl: (async () => limited({ "retry-after": "120" })) as typeof fetch });
    const error = await operator.thread("t1", "full").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(GmailMailboxError);
    expect((error as GmailMailboxError).rateLimited).toBe(true);
    expect((error as GmailMailboxError).retryAfterMs).toBeGreaterThan(100_000);
    const started = Date.now();
    await createGmailClient({ accessToken: "b", account: "me@example.com", fetchImpl: (async () => ok({ emailAddress: "me@example.com", historyId: "1" })) as typeof fetch }).profile();
    expect(Date.now() - started).toBeLessThan(200);
  });
});

// 5/12 (goal e803a663): Mail Copilot /state took ~3.7 s per call while one account sat on Gmail's per-minute quota.
describe("Gmail call cost", () => {
  it("an unread badge gives up at the first rate limit instead of the 0.4 + 0.8 + 1.6 s retry ladder", async () => {
    let calls = 0;
    const client = createGmailClient({ accessToken: "a", account: "me@example.com", fetchImpl: (async () => { calls += 1; return limited(); }) as typeof fetch });
    const started = Date.now();
    expect(await client.labelCounts("INBOX")).toBeNull();
    expect(calls).toBe(1);
    expect(Date.now() - started).toBeLessThan(300);
    calls = 0;
    await createGmailClient({ accessToken: "a", retryDelayMs: 0, fetchImpl: (async () => { calls += 1; return limited(); }) as typeof fetch }).thread("t1", "full").catch(() => null);
    expect(calls).toBe(4);
  });

  it("logs a routed call over 2.5 s (a background one over 5 s) with its route, account count, kind and ms, and nothing for a fast one", async () => {
    let clock = 1_000_000;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const slow = createGmailClient({ accessToken: "a", account: "me@example.com", fetchImpl: (async () => { clock += 3_000; return ok({ id: "t1", messages: [] }); }) as typeof fetch });
      const fast = createGmailClient({ accessToken: "b", account: "other@example.com", fetchImpl: (async () => ok({ threadsUnread: 2, threadsTotal: 7 })) as typeof fetch });
      await gmailCallScope.run({ route: "GET /api/cli/mail-copilot/state", accounts: new Set() }, async () => {
        expect(await fast.labelCounts("INBOX")).toEqual({ unread: 2, total: 7 });
        await slow.thread("t1", "full");
      });
      await slow.thread("t1", "full"); // background (no route): 3 s is under its 5 s bar
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(warn.mock.calls[0]![0]))).toMatchObject({ event: "mail_gmail.slow_call", route: "GET /api/cli/mail-copilot/state", accounts: 2, kind: "GET /threads/:id", ms: 3_000, attempts: 1, status: 200 });
      const stalled = createGmailClient({ accessToken: "c", fetchImpl: (async () => { clock += 6_000; return ok({ id: "t2", messages: [] }); }) as typeof fetch });
      await stalled.thread("t2", "full");
      expect(JSON.parse(String(warn.mock.calls[1]![0]))).toMatchObject({ route: null, ms: 6_000 });
    } finally { now.mockRestore(); warn.mockRestore(); }
  });
});

// 12/12: ~130 background Mail Copilot calls a day spent 4 tries each on an account Gmail had already limited.
describe("Gmail rate-limit hold", () => {
  it.each(["seconds", "date", "message"])("defers background calls at the first positive Retry-After (%s), without repeating the query", async (kind) => {
    let calls = 0;
    const account = `retry-${kind}@example.invalid`;
    const future = new Date(Date.now() + 120_000);
    const client = createGmailClient({ accessToken: "a", account, retryDelayMs: 0, fetchImpl: (async () => {
      calls += 1;
      return kind === "message"
        ? new Response(JSON.stringify({ error: { errors: [{ reason: "rateLimitExceeded" }], message: `Retry after ${future.toISOString()}` } }), { status: 403 })
        : limited({ "retry-after": kind === "seconds" ? "120" : future.toUTCString() });
    }) as typeof fetch });
    const first = await client.thread("t1", "metadata").catch((cause: unknown) => cause);
    expect(first).toBeInstanceOf(GmailMailboxError);
    expect((first as GmailMailboxError).retryAfterMs).toBeGreaterThan(100_000);
    expect(calls).toBe(1);
    const again = await createGmailClient({ accessToken: "b", account: account.toUpperCase(), fetchImpl: (async () => { calls += 1; return ok({}); }) as typeof fetch })
      .thread("t1", "metadata").catch((cause: unknown) => cause);
    expect((again as GmailMailboxError).rateLimited).toBe(true);
    expect((again as GmailMailboxError).retryAfterMs).toBeGreaterThan(100_000);
    expect(calls).toBe(1);
  });

  it("after a background call's retries end on a rate limit, the account's other background calls fail without asking Gmail until the hold ends", async () => {
    let calls = 0;
    const background = (account: string, answer: () => Response) => createGmailClient({ accessToken: "a", account, retryDelayMs: 0, fetchImpl: (async () => { calls += 1; return answer(); }) as typeof fetch });
    const first = await background("held@example.com", () => limited()).thread("t1", "full").catch((cause: unknown) => cause);
    expect((first as GmailMailboxError).rateLimited).toBe(true);
    expect(calls).toBe(4);
    calls = 0;
    const second = await background("Held@example.com", () => ok({})).modifyThread("t1", { addLabelIds: [], removeLabelIds: ["INBOX"] }).catch((cause: unknown) => cause);
    expect(second).toBeInstanceOf(GmailMailboxError);
    expect((second as GmailMailboxError).rateLimited).toBe(true);
    expect((second as GmailMailboxError).retryAfterMs).toBeGreaterThan(25_000);
    expect(calls).toBe(0);
    // The operator's own read and other accounts still go to Gmail.
    await createGmailClient({ accessToken: "a", account: "held@example.com", foreground: true, fetchImpl: (async () => { calls += 1; return ok({ id: "t1", messages: [] }); }) as typeof fetch }).thread("t1", "full");
    await background("free@example.com", () => ok({ emailAddress: "free@example.com", historyId: "1" })).profile();
    expect(calls).toBe(2);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now + 31_000);
    try {
      await background("held@example.com", () => ok({ emailAddress: "held@example.com", historyId: "1" })).profile();
      expect(calls).toBe(3);
    } finally { clock.mockRestore(); }
  });

  it("holds as long as Gmail's Retry-After, and a single badge probe sets no hold", async () => {
    let calls = 0;
    const client = (account: string, answer: () => Response) => createGmailClient({ accessToken: "a", account, retryDelayMs: 0, fetchImpl: (async () => { calls += 1; return answer(); }) as typeof fetch });
    await client("later@example.com", () => limited({ "retry-after": "120" })).thread("t1", "full").catch(() => null);
    const held = await client("later@example.com", () => ok({})).profile().catch((cause: unknown) => cause);
    expect((held as GmailMailboxError).retryAfterMs).toBeGreaterThan(100_000);
    calls = 0;
    expect(await client("badge@example.com", () => limited()).labelCounts("INBOX")).toBeNull();
    await client("badge@example.com", () => ok({ emailAddress: "badge@example.com", historyId: "1" })).profile();
    expect(calls).toBe(2);
  });
});

describe("Gmail rate-limit window log", () => {
  it("on a refusal logs the account's calls of the last minute by route and kind, once a minute", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const account = "window@example.com";
      let n = 0;
      const client = createGmailClient({ accessToken: "a", account, retryDelayMs: 0,
        fetchImpl: (async () => (++n <= 3 ? ok({ id: "t", messages: [] }) : limited())) as typeof fetch });
      await gmailCallScope.run({ route: "POST /api/cli/mail-copilot/next", accounts: new Set() }, async () => { await client.thread("t1", "metadata"); await client.thread("t2", "metadata"); });
      await client.profile();
      // Job Copilot triage spends the same account's quota, so its calls join the log.
      await jobGmailAccount.run("Window@example.com", () => jobGmailCall("a", (async () => ok({})) as typeof fetch)("/messages/m1?format=full"));
      // So do its mail searches ("Check with Gmail" reads up to 1000 messages).
      await jobGmailAccount.run("Window@example.com", () => searchGmail({ accessToken: "a", query: "q", max: 5, sleep: async () => undefined,
        fetchImpl: (async () => ok({ messages: [{ id: "m2" }] })) as typeof fetch }));
      // Mail Campaigns' bounce read of the same mailbox names itself (13/12: refusals came 1-3 min after each start, when it reads every bounce ever).
      await createGmailClient({ accessToken: "a", account: "Window@example.com", caller: "mail-campaigns bounces", fetchImpl: (async () => ok({ threads: [] })) as typeof fetch }).listThreads({ q: "x" });
      await expect(client.thread("t3", "metadata")).rejects.toBeInstanceOf(GmailMailboxError);
      const logged = warn.mock.calls.map(([line]) => JSON.parse(String(line))).filter((line) => line.event === "mail_gmail.rate_limited");
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ account, byCall: { "POST /api/cli/mail-copilot/next | GET /threads/:id": 2, "background | GET /profile": 1, "background | GET /threads/:id": 1, "job-copilot | GET /messages/:id": 2, "job-copilot | GET /messages": 1, "mail-campaigns bounces | GET /threads": 1 }, calls: 8 });
    } finally { warn.mockRestore(); }
  });
  it("lists the message ids matching a query, one page with its next token (13/12: bounce notices without a thread read)", async () => {
    const urls: string[] = [];
    const client = createGmailClient({ accessToken: "a", fetchImpl: (async (url: string) => { urls.push(url); return ok({ messages: [{ id: "m1", threadId: "t1" }, { id: 2 }], nextPageToken: "p2" }); }) as typeof fetch });
    expect(await client.listMessages({ q: "from:mailer-daemon newer_than:7d", maxResults: 100, pageToken: "p1" })).toEqual({ ids: ["m1"], nextPageToken: "p2" });
    expect(new URL(urls[0]!).pathname).toMatch(/\/messages$/);
    expect(Object.fromEntries(new URL(urls[0]!).searchParams)).toEqual({ q: "from:mailer-daemon newer_than:7d", maxResults: "100", pageToken: "p1" });
  });
});

// 14/12 (goal e803a663): 150-275 threads.get a minute re-read threads a list had just shown unchanged.
describe("Gmail listed thread copies", () => {
  it("answers a metadata read of a just-listed unchanged thread from its copy, and reads again after a change or a write", async () => {
    const paths: string[] = [];
    let history = "h1";
    const client = createGmailClient({ accessToken: "a", account: "cache@example.com", fetchImpl: (async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^.*\/users\/me/, "");
      paths.push(`${init?.method ?? "GET"} ${path.split("?")[0]}`);
      if (path.startsWith("/threads?")) return ok({ threads: [{ id: "t1", historyId: history }] });
      return ok({ id: "t1", historyId: history, messages: [{ id: "m1", labelIds: ["INBOX"] }] });
    }) as typeof fetch });
    const reads = () => paths.filter((entry) => entry === "GET /threads/t1").length;
    await client.listThreads({ labelIds: ["INBOX"], maxResults: 50 });
    const first = await client.thread("t1", "metadata");
    (first.messages as Array<{ labelIds: string[] }>)[0]!.labelIds.push("MUTATED");
    await client.listThreads({ labelIds: ["INBOX"], maxResults: 50 });
    expect(await client.thread("t1", "metadata")).toEqual({ id: "t1", historyId: "h1", messages: [{ id: "m1", labelIds: ["INBOX"] }] });
    expect(reads()).toBe(1);
    await client.thread("t1", "full");
    await client.thread("t1", "metadata", ["From"]);
    expect(reads()).toBe(3);
    history = "h2";
    await client.listThreads({ labelIds: ["INBOX"], maxResults: 50 });
    expect((await client.thread("t1", "metadata")).historyId).toBe("h2");
    expect(reads()).toBe(4);
    await client.modifyThread("t1", { addLabelIds: [], removeLabelIds: ["INBOX"] });
    await client.thread("t1", "metadata");
    expect(reads()).toBe(5);
  });
});
