// Nous › Contacts paces its Gmail reads per account and waits out a rate limit quietly (operator 3/12, nous_msg:276b9068f1a74e458dabcaaf).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GmailMailboxError } from "../src/job-apply/gmail-mailbox.js";
import { createGmailClient, type GmailMetadataReader } from "../src/mail-copilot/gmail-client.js";
import { GmailBusy, pacedGmailReader } from "../src/nous/contacts-gmail-pace.js";

// Fake timers fire the pacer's waits in order; `clock` is the time since the test began.
function clocked() {
  const start = Date.now();
  const state = { get clock() { return Date.now() - start; }, at: [] as Array<[string, number]> };
  return { state, now: Date.now, sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) };
}
const settle = async <T>(work: Promise<T>) => { await vi.runAllTimersAsync(); return work; };
const reader = (state: { clock: number; at: Array<[string, number]> }, fail?: (call: string) => GmailMailboxError | null): GmailMetadataReader => {
  const run = async (call: string) => { state.at.push([call, state.clock]); const error = fail?.(call); if (error) throw error; return {}; };
  return { profile: async () => ({ emailAddress: "", historyId: "" }), sendAs: async () => [], listThreads: async () => ({ ids: [], nextPageToken: null }),
    thread: (id) => run(`thread ${id}`), message: (id) => run(`message ${id}`), history: () => run("history") };
};

describe("Contacts Gmail pacing", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("spaces the reads by their unit cost (threads.get 10, messages.get 5 at 50 units a second)", async () => {
    const { state, now, sleep } = clocked();
    const paced = pacedGmailReader(reader(state), { deadline: Date.now() + 60_000, now, sleep });
    await settle(Promise.all([paced.thread("a"), paced.thread("b"), paced.message("c"), paced.thread("d")]));
    expect(state.at).toEqual([["thread a", 0], ["thread b", 200], ["message c", 400], ["thread d", 500]]);
  });

  it("a rate limit holds every read of the account (2 s, then 4 s without Retry-After), then goes on", async () => {
    const { state, now, sleep } = clocked();
    let refusals = 2;
    const paced = pacedGmailReader(reader(state, (call) => call === "thread a" && refusals-- > 0 ? new GmailMailboxError(403, "rate", true) : null), { deadline: Date.now() + 60_000, now, sleep, unitsPerSecond: Infinity });
    await settle(Promise.all([paced.thread("a"), paced.thread("b")]));
    expect(state.at).toEqual([["thread a", 0], ["thread b", 0], ["thread a", 2000], ["thread a", 6000]]);
    await paced.message("c");
    expect(state.at.at(-1)).toEqual(["message c", 6000]);
  });

  it("honours Retry-After; past the round's deadline it ends the account's round as busy, and no read reaches Gmail after", async () => {
    const { state, now, sleep } = clocked();
    const paced = pacedGmailReader(reader(state, (call) => call === "thread a" ? new GmailMailboxError(429, "rate", true, 90_000) : null), { deadline: Date.now() + 40_000, now, sleep, unitsPerSecond: Infinity });
    await expect(paced.thread("a")).rejects.toEqual(new GmailBusy(Date.now() + 90_000));
    await expect(paced.message("b")).rejects.toBeInstanceOf(GmailBusy);
    expect(state.at).toEqual([["thread a", 0]]);
  });

  it("a real error is not a rate limit: it is thrown at once", async () => {
    const { state, now, sleep } = clocked();
    const paced = pacedGmailReader(reader(state, () => new GmailMailboxError(401, "Google access to Gmail expired.")), { deadline: Date.now() + 40_000, now, sleep });
    await expect(paced.thread("a")).rejects.toThrow("Google access to Gmail expired.");
  });

  it("the Gmail client marks a rate limit and reads when to try again from Retry-After or Gmail's message", async () => {
    vi.useRealTimers();
    const at = new Date(Date.now() + 45_000).toISOString();
    const answer = (headers: Record<string, string>, message: string) => async () => new Response(JSON.stringify({ error: { message, errors: [{ reason: "rateLimitExceeded" }] } }), { status: 403, headers });
    const byMessage = await createGmailClient({ accessToken: "t", retryDelayMs: 0, fetchImpl: answer({}, `User-rate limit exceeded.  Retry after ${at}`) }).message("x", "metadata").catch((error: GmailMailboxError) => error);
    expect(byMessage).toMatchObject({ status: 403, rateLimited: true });
    expect((byMessage as GmailMailboxError).retryAfterMs).toBeGreaterThan(40_000);
    const byHeader = await createGmailClient({ accessToken: "t", retryDelayMs: 0, fetchImpl: answer({ "retry-after": "30" }, "Quota exceeded") }).message("x", "metadata").catch((error: GmailMailboxError) => error);
    expect(byHeader).toMatchObject({ rateLimited: true, retryAfterMs: 30_000 });
    const scope = await createGmailClient({ accessToken: "t", retryDelayMs: 0, fetchImpl: async () => new Response(JSON.stringify({ error: { errors: [{ reason: "insufficientPermissions" }] } }), { status: 403 }) }).message("x", "metadata").catch((error: GmailMailboxError) => error);
    expect(scope).toMatchObject({ rateLimited: false, retryAfterMs: null });
  });
});
