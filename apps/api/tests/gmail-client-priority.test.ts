import { describe, expect, it } from "vitest";
import { GmailMailboxError } from "../src/job-apply/gmail-mailbox.js";
import { createGmailClient } from "../src/mail-copilot/gmail-client.js";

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
