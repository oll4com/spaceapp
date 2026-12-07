import { describe, expect, it, vi } from "vitest";
import { GmailMailboxError } from "../src/job-apply/gmail-mailbox.js";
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
    expect(await client.labelUnread("INBOX")).toBeNull();
    expect(calls).toBe(1);
    expect(Date.now() - started).toBeLessThan(300);
    calls = 0;
    await createGmailClient({ accessToken: "a", retryDelayMs: 0, fetchImpl: (async () => { calls += 1; return limited(); }) as typeof fetch }).thread("t1", "full").catch(() => null);
    expect(calls).toBe(4);
  });

  it("logs a routed call over 1 s (a background one over 5 s) with its route, account count, kind and ms, and nothing for a fast one", async () => {
    let clock = 1_000_000;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const slow = createGmailClient({ accessToken: "a", account: "me@example.com", fetchImpl: (async () => { clock += 1_500; return ok({ id: "t1", messages: [] }); }) as typeof fetch });
      const fast = createGmailClient({ accessToken: "b", account: "other@example.com", fetchImpl: (async () => ok({ threadsUnread: 2 })) as typeof fetch });
      await gmailCallScope.run({ route: "GET /api/cli/mail-copilot/state", accounts: new Set() }, async () => {
        expect(await fast.labelUnread("INBOX")).toBe(2);
        await slow.thread("t1", "full");
      });
      await slow.thread("t1", "full"); // background (no route): 1.5 s is under its 5 s bar
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(warn.mock.calls[0]![0]))).toMatchObject({ event: "mail_gmail.slow_call", route: "GET /api/cli/mail-copilot/state", accounts: 2, kind: "GET /threads/:id", ms: 1_500, attempts: 1, status: 200 });
      const stalled = createGmailClient({ accessToken: "c", fetchImpl: (async () => { clock += 6_000; return ok({ id: "t2", messages: [] }); }) as typeof fetch });
      await stalled.thread("t2", "full");
      expect(JSON.parse(String(warn.mock.calls[1]![0]))).toMatchObject({ route: null, ms: 6_000 });
    } finally { now.mockRestore(); warn.mockRestore(); }
  });
});
