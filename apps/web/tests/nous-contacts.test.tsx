import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NousContactAddress, NousContactCompany, NousContactMessage } from "@space/contracts";
import { NousContacts } from "../src/features/nous/NousContacts.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

// Nous › Contacts (plan clipboard:D-VJNPQKyV41): companies, then a company's people with the automatic senders folded, then one address's
// mail newest first; a mail opens in the bell's preview (MailThreadDialog, stubbed here) and a pin is a person's PATCH.
vi.mock("../src/features/mail-copilot-pane/MailThreadDialog.js", () => ({
  MailThreadDialog: ({ mail }: { mail: { account: string; threadId: string; title: string } }) => <div role="dialog" aria-label="Mail preview">{mail.account} {mail.threadId} {mail.title}</div>
}));

const crew = "crew@spaceapp.dev";
const anthropic: NousContactCompany = { id: "registry:anthropic", name: "Anthropic", category: "AI_PROVIDER", pinned: false, note: null, source: "PROGRAMS",
  domains: ["anthropic.com", "claude.com", "mail.anthropic.com"], people: 3, automatic: 1, messagesIn: 4, messagesOut: 4, lastAt: "2026-12-03T05:47:00.000Z",
  createdAt: "2026-12-03T06:00:00.000Z", updatedAt: "2026-12-03T06:00:00.000Z" };
const acme: NousContactCompany = { ...anthropic, id: "domain:acme.io", name: "Acme", category: "OTHER", source: "MAIL", domains: ["acme.io"], people: 1, automatic: 0,
  messagesIn: 0, messagesOut: 1, lastAt: "2026-11-10T09:00:00.000Z" };
const address = (row: Partial<NousContactAddress> & { address: string }): NousContactAddress => ({ name: null, role: null, note: null, companyId: anthropic.id, automatic: false,
  manual: false, messagesIn: 1, messagesOut: 1, firstAt: "2026-12-02T10:00:00.000Z", lastAt: "2026-12-02T19:36:00.000Z", ...row });
const addresses = [address({ address: "someone30@example.invalid", name: "John Robison", messagesIn: 1, messagesOut: 2, lastAt: "2026-12-03T05:47:00.000Z" }),
  address({ address: "startups@anthropic.com" }), address({ address: "no-reply-abc123@mail.anthropic.com", name: "Anthropic", automatic: true, messagesOut: 0 })];
const johnr: NousContactMessage[] = [
  { account: crew, threadId: "1a23a7170f2538d4", messageId: "m4", direction: "OUT", subject: "Update: SpaceApp on Claude", from: `Crew <${crew}>`, sentAt: "2026-12-03T05:47:00.000Z" },
  { account: crew, threadId: "1a235f0a0e57ecf5", messageId: "m3", direction: "OUT", subject: "Re: OpenRouter credits", from: `Crew <${crew}>`, sentAt: "2026-12-03T04:55:00.000Z" },
  { account: crew, threadId: "1a235f0a0e57ecf5", messageId: "m2", direction: "IN", subject: "Re: OpenRouter credits", from: "John Robison <someone30@example.invalid>", sentAt: "2026-12-02T19:36:00.000Z" }
];

function serve() {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  let pinned = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.startsWith("/api/csrf")) return Response.json({ token: "t" });
    if (url.startsWith("/api/nous/contacts/companies/registry%3Aanthropic") && method === "PATCH") { pinned = true; return Response.json({ company: { ...anthropic, pinned } }); }
    if (url.startsWith("/api/nous/contacts/companies/registry%3Aanthropic")) return Response.json({ company: { ...anthropic, pinned }, addresses });
    if (url.startsWith("/api/nous/contacts/messages")) return Response.json({ messages: johnr, next: null });
    if (url.startsWith("/api/nous/contacts?") || url === "/api/nous/contacts") {
      const q = new URL(url, "http://x").searchParams.get("q") ?? "";
      return Response.json({ companies: [anthropic, acme].filter((company) => company.name.toLowerCase().includes(q.toLowerCase())),
        sync: { running: false, accounts: [{ account: crew, lastSyncedAt: "2026-12-03T06:00:00.000Z", error: null, catchingUp: false }] } });
    }
    return Response.json({});
  }));
  return calls;
}

beforeEach(() => installSpaceRuntime(liveRuntime));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("goes company → people → mail newest first → the thread's preview, and pins only through the person's PATCH", async () => {
  const calls = serve();
  render(<NousContacts active />);
  const company = await screen.findByRole("button", { name: /Anthropic/ });
  expect(company.textContent).toContain("3 people · 4 in · 4 sent");
  expect(screen.getByRole("button", { name: /Acme/ })).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search companies, domains and people" }), { target: { value: "anthr" } });
  await waitFor(() => expect(screen.queryByRole("button", { name: /Acme/ })).toBeNull());
  expect(calls.some((call) => call.url.includes("q=anthr"))).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: /Anthropic/ }));
  const people = await screen.findByRole("region", { name: "People" });
  expect(within(people).getAllByRole("button").map((button) => button.querySelector(".nous-program-name")?.firstChild?.textContent)).toEqual(["John Robison", "startups@anthropic.com"]);
  // The automatic sender is folded under «Automatic», apart from people.
  expect(screen.getByText("Automatic").closest("details")?.textContent).toContain("no-reply-abc123@mail.anthropic.com");

  fireEvent.click(screen.getByRole("button", { name: "Pin" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Unpin" })).toBeTruthy());
  expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([{ pinned: true }]);

  fireEvent.click(within(people).getByRole("button", { name: /John Robison/ }));
  const mails = await screen.findAllByRole("button", { name: /Sent|Received/ });
  expect(mails.map((button) => button.querySelector(".nous-program-mail-subject")?.textContent)).toEqual(["Update: SpaceApp on Claude", "Re: OpenRouter credits", "Re: OpenRouter credits"]);
  expect(mails.map((button) => button.closest("li")?.className)).toEqual(["is-sent", "is-sent", "is-received"]);
  expect(calls.some((call) => call.url === "/api/nous/contacts/messages?address=johnr%40anthropic.com")).toBe(true);
  fireEvent.click(mails[2]!);
  expect((await screen.findByRole("dialog", { name: "Mail preview" })).textContent).toBe(`${crew} 1a235f0a0e57ecf5 Re: OpenRouter credits`);
  // Reading never writes: the only write was the pin.
  expect(calls.filter((call) => call.method !== "GET" && !call.url.startsWith("/api/csrf")).map((call) => call.url)).toEqual(["/api/nous/contacts/companies/registry%3Aanthropic"]);
});
