import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureJobApplyLabels, jobGmailAccount } from "../src/job-apply/gmail-organize.js";
import { createGmailClient } from "../src/mail-copilot/gmail-client.js";
import { forgetGmailLabels, GMAIL_LABELS_TTL_MS } from "../src/mail-copilot/gmail-labels-cache.js";

const ok = (body: object) => new Response(JSON.stringify(body), { status: 200 });

function mailbox() {
  const labels = [{ id: "INBOX", name: "INBOX", type: "system" }];
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*\/users\/me/, "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (init?.method === "POST" && path === "/labels") {
      const { name } = JSON.parse(String(init.body)) as { name: string };
      labels.push({ id: `Label_${labels.length}`, name, type: "user" });
      return ok(labels.at(-1)!);
    }
    return ok({ labels });
  }) as typeof fetch;
  return { calls, fetchImpl, labelReads: () => calls.filter((call) => call === "GET /labels").length };
}

describe("Gmail label list cache", () => {
  afterEach(() => { vi.useRealTimers(); forgetGmailLabels(); });

  it("answers an account's labels from memory within the TTL, shares a read in flight, and reads again after it", async () => {
    vi.useFakeTimers();
    const box = mailbox();
    const client = createGmailClient({ accessToken: "a", account: "Me@example.invalid", fetchImpl: box.fetchImpl });
    const [first, second] = await Promise.all([client.labels(), client.labels()]);
    first.push({ id: "x", name: "caller's own change", type: "user" });
    expect(await createGmailClient({ accessToken: "b", account: "me@example.invalid", fetchImpl: box.fetchImpl }).labels()).toEqual(second);
    expect(box.labelReads()).toBe(1);
    await createGmailClient({ accessToken: "c", account: "other@example.invalid", fetchImpl: box.fetchImpl }).labels();
    expect(box.labelReads()).toBe(2);
    vi.advanceTimersByTime(GMAIL_LABELS_TTL_MS + 1);
    await client.labels();
    expect(box.labelReads()).toBe(3);
  });

  it("forgets the account's list when Space creates a label, and never keeps a failed read", async () => {
    const box = mailbox();
    const client = createGmailClient({ accessToken: "a", account: "me@example.invalid", fetchImpl: box.fetchImpl });
    expect((await client.labels()).map((label) => label.name)).toEqual(["INBOX"]);
    await jobGmailAccount.run("me@example.invalid", () => ensureJobApplyLabels({ accessToken: "j", fetchImpl: box.fetchImpl }));
    expect((await client.labels()).map((label) => label.name)).toContain("Job Applications");

    let fail = true;
    const flaky = createGmailClient({ accessToken: "f", account: "flaky@example.invalid", retryDelayMs: 1,
      fetchImpl: (async () => fail ? new Response("{}", { status: 400 }) : ok({ labels: [{ id: "L", name: "Kept" }] })) as typeof fetch });
    await expect(flaky.labels()).rejects.toThrow();
    fail = false;
    expect(await flaky.labels()).toEqual([{ id: "L", name: "Kept", type: "user" }]);
  });
});

it("shares a label count asked for at once, and counts again after a write", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => { calls.push(`${init?.method ?? "GET"} ${String(url).split("/me")[1]}`); return ok({ threadsUnread: 2, threadsTotal: 5 }); }) as typeof fetch;
  const client = () => createGmailClient({ accessToken: "a", account: "counts@example.invalid", fetchImpl });
  const reads = () => calls.filter((call) => call === "GET /labels/INBOX").length;
  expect(await Promise.all([client().labelCounts("INBOX"), client().labelCounts("INBOX")])).toEqual([{ unread: 2, total: 5 }, { unread: 2, total: 5 }]);
  expect(reads()).toBe(1);
  const before = client().labelCounts("INBOX");
  await client().modifyThread("t1", { addLabelIds: [], removeLabelIds: ["UNREAD"] });
  await Promise.all([before, client().labelCounts("INBOX")]);
  expect(reads()).toBe(3);
});
