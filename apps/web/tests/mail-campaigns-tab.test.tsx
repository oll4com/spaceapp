// Mail Copilot → Campaigns (plan clipboard:IJ2ovfLg1Lbw step 9): the operator reads every mail of a campaign (list, search, next and
// previous, text and HTML) and their Approve carries the fingerprint of exactly the mails they read; a campaign that changed meanwhile
// cannot be approved until it is read again.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignsTab } from "../src/features/mail-copilot-pane/CampaignsTab.js";
import { resetNousReviewing } from "../src/features/copilot-kit/nous-reviewing.js";

const apiMock = vi.hoisted(() => ({
  mailCampaigns: vi.fn(), mailCampaign: vi.fn(), mailCampaignChecks: vi.fn(), mailCampaignPreview: vi.fn(), mailCampaignPreviewMail: vi.fn(), decideMailCampaign: vi.fn(),
  mailCampaignControl: vi.fn(), mailCampaignLists: vi.fn(), mailCampaignListContacts: vi.fn(), mailCampaignSuppressions: vi.fn(), mailCampaignTemplates: vi.fn(),
  mailCampaignTemplate: vi.fn(), mailCampaignSenders: vi.fn(), setMailSenderWarmup: vi.fn(), setMailSenderBulk: vi.fn(), mailOpens: vi.fn(), setMailListConsent: vi.fn(),
  nousApprovals: vi.fn(async () => ({ nousReviewing: false }))
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));

const fingerprint = "f".repeat(64);
const campaign = { id: "mcamp:abcdefgh", ownerUserId: "user:o", paneId: null, name: "oll4 support", goal: "", templateId: "mtpl:abcdefgh", templateVersion: 1, senderId: "msender:abcdefgh",
  listIds: ["mlist:abcdefgh"], schedule: { startAt: null, timeZone: "Europe/Athens", days: [1, 2, 3, 4, 5], fromHour: 9, toHour: 18 },
  pacing: { perMinute: 1, perDay: 90, intervalSeconds: 360, maxHardBounces: 3 }, status: "IN_REVIEW", fingerprint, approval: null, audience: null, testSeeds: [], pauseReason: null,
  createdBy: "t", createdAt: "2026-10-29T10:00:00.000Z", updatedAt: "2026-10-29T10:00:00.000Z" };
const items = [
  { index: 0, contactId: "mcontact:aaaaaaaa", address: "z@shop-z.gr", name: "Z", priority: 0, subject: "Τεχνική παρατήρηση για το shop-z.gr" },
  { index: 1, contactId: "mcontact:bbbbbbbb", address: "a@shop-a.gr", name: "A", priority: 1, subject: "Τεχνική παρατήρηση για το shop-a.gr" }
];
const mailFor = (index: number, print = fingerprint) => ({ fingerprint: print, index, total: 2, previous: index ? items[0]!.contactId : null, next: index ? null : items[1]!.contactId,
  contactId: items[index]!.contactId, to: items[index]!.address, name: items[index]!.name, priority: items[index]!.priority, from: "Alex Example | oll4.com <space_owner@example.invalid>",
  replyTo: null, subject: items[index]!.subject, preheader: "", html: "<p>html</p>", text: `Καλημέρα, ${items[index]!.address}`, renderHash: "h" });

beforeEach(() => {
  apiMock.mailCampaigns.mockResolvedValue({ campaigns: [campaign] });
  apiMock.mailCampaign.mockResolvedValue({ campaign, stats: { byStatus: {}, bounced: { hard: 0, soft: 0 }, complained: 0, replied: 0, unsubscribed: 0 }, recent: [] });
  apiMock.mailCampaignChecks.mockResolvedValue({ fingerprint, current: [], older: [] });
  apiMock.mailCampaignPreview.mockResolvedValue({ fingerprint, total: 2, matched: 2, skipped: { suppressed: 1 }, status: "IN_REVIEW", items });
  apiMock.mailCampaignPreviewMail.mockImplementation(async (_id: string, contactId: string) => mailFor(items.findIndex((item) => item.contactId === contactId)));
  apiMock.decideMailCampaign.mockResolvedValue({ display: "Approved", campaign: { ...campaign, status: "APPROVED" } });
  apiMock.nousApprovals.mockResolvedValue({ nousReviewing: false });
  resetNousReviewing();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

/** jsdom has no HTMLDialogElement.close: the close event is what the browser fires. */
const closeFullView = () => fireEvent(document.querySelector("dialog.mc-camp-full")!, new Event("close"));

describe("Campaigns tab", () => {
  it("filters campaigns by a search that ignores case and Greek accents (operator 29/11)", async () => {
    apiMock.mailCampaigns.mockResolvedValue({ campaigns: [campaign, { ...campaign, id: "mcamp:bbbbbbbb", name: "ExampleStore δοκιμή 100", status: "DRAFT", goal: "" }] });
    render(<CampaignsTab isVisible />);
    await screen.findByText("oll4 support");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search campaigns" }), { target: { value: "ΔΟΚΙΜΗ" } });
    expect(screen.queryByText("oll4 support")).toBeNull();
    expect(screen.getByText("ExampleStore δοκιμή 100")).toBeTruthy();
  });

  it("marks an opened list CONSENT with one button and hides the button after (operator 29/11)", async () => {
    const list = { id: "mlist:abcdefgh", ownerUserId: "user:o", name: "ExampleStore", description: "", source: "CS_CART", consentBasis: "NO_CONSENT", site: null, archivedAt: null,
      createdAt: "2026-11-29T03:20:43.565Z", updatedAt: "2026-11-29T03:20:43.565Z", health: { listId: "mlist:abcdefgh", members: 2, byHealth: { VALID: 2 }, suppressed: 0, sendable: 2 } };
    apiMock.mailCampaignLists.mockResolvedValue({ lists: [list] });
    apiMock.mailCampaignListContacts.mockResolvedValue({ contacts: [] });
    apiMock.mailCampaignSuppressions.mockResolvedValue({ suppressions: [] });
    const { health: _health, ...plain } = list;
    apiMock.setMailListConsent.mockResolvedValue({ list: { ...plain, consentBasis: "CONSENT" } });
    render(<CampaignsTab isVisible />);
    fireEvent.click(screen.getByRole("tab", { name: "Lists" }));
    fireEvent.click(await screen.findByText("ExampleStore"));
    fireEvent.click(await screen.findByRole("button", { name: "Mark as CONSENT" }));
    await waitFor(() => expect(apiMock.setMailListConsent).toHaveBeenCalledWith("mlist:abcdefgh", "CONSENT"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark as CONSENT" })).toBeNull());
    expect(screen.getByText("CONSENT")).toBeTruthy();
  });

  it("shows every mail with next and previous, and approves with the fingerprint of what was read", async () => {
    render(<CampaignsTab isVisible target={{ id: campaign.id, at: 1 }} />);
    // Operator 13/12: from its card the first mail opens in Full view, with Previous and Next there too.
    expect(await screen.findAllByText("Mail 1 of 2")).toHaveLength(2);
    closeFullView();
    // Redesign 2/11: a mail opens as the whole rendered mail (sandboxed: only the link script, no same-origin cookie), plain text one tab away.
    expect(screen.getByTitle("HTML of the mail to z@shop-z.gr").getAttribute("sandbox")).toBe("allow-scripts");
    expect(screen.getByLabelText("In the inbox").textContent).toContain("Τεχνική παρατήρηση για το shop-z.gr");
    expect(screen.getByText(/one every 6 min, at most 90 a day · stops after 3 hard bounces/)).toBeTruthy();
    expect(screen.getByText("Left out: 1 suppressed")).toBeTruthy();
    expect(screen.getByText("You opened 1 of 2 mails")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Plain text" }));
    expect(screen.getByText("Καλημέρα, z@shop-z.gr")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Καλημέρα, a@shop-a.gr")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByTitle("HTML of the mail to a@shop-a.gr")).toBeTruthy();
    expect(screen.getByText("You opened 2 of 2 mails")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Full view" }));
    expect(screen.getAllByTitle("HTML of the mail to a@shop-a.gr")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the mails" }), { target: { value: "shop-a" } });
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => expect(apiMock.mailCampaignPreview).toHaveBeenLastCalledWith(campaign.id, { q: "shop-a", offset: 0, limit: 50 }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, approve" }));
    await waitFor(() => expect(apiMock.decideMailCampaign).toHaveBeenCalledWith(campaign.id, { decision: "approve", fingerprint }));
  });

  it("keeps Approve and Decline the operator's while May send is on: he approves every campaign (operator 12/12)", async () => {
    apiMock.nousApprovals.mockResolvedValue({ nousReviewing: true });
    render(<CampaignsTab isVisible target={{ id: campaign.id, at: 1 }} />);
    expect(await screen.findAllByText("Mail 1 of 2")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    expect(screen.queryByText("Nous reviewing")).toBeNull();
  });

  it("keeps Approve off when the mails read are not the ones asked about", async () => {
    apiMock.mailCampaignPreviewMail.mockImplementation(async (_id: string, contactId: string) => mailFor(items.findIndex((item) => item.contactId === contactId), "e".repeat(64)));
    render(<CampaignsTab isVisible target={{ id: campaign.id, at: 1 }} />);
    expect(await screen.findByText(/changed while you read it/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(apiMock.decideMailCampaign).toHaveBeenCalledWith(campaign.id, { decision: "decline" }));
  });
  it("shows a proxied open's IP only as the proxy it came through, and a direct hit's IP as the reader's (operator 22/11)", async () => {
    const hit = { userAgent: null, url: null, rdns: null, device: null };
    apiMock.mailOpens.mockResolvedValue({ campaigns: [], messages: [{ token: "t".repeat(32), recipient: "x@gmail.com", recipientName: "", subject: "Hi", createdAt: "2026-11-22T15:00:00.000Z",
      links: [], campaignId: null, count: 1, scanned: [], firstOpenedAt: "2026-11-22T15:48:30.000Z", lastOpenedAt: "2026-11-22T15:48:30.000Z", clicks: [{ ...hit, kind: "CLICK", at: "2026-11-22T15:49:00.000Z",
        ip: "115.87.152.160", isp: "AS17552 True Online", geo: "Jakarta, TH", client: "Chrome", device: "Android", proxy: null, url: "https://oll4.com/" }],
      opens: [{ ...hit, kind: "OPEN", at: "2026-11-22T15:48:30.000Z", ip: "66.249.84.169", isp: "AS15169 Google LLC", geo: "The Dalles, Oregon, US", client: "Gmail", proxy: "Google Image Proxy" }] }] });
    render(<CampaignsTab isVisible />);
    fireEvent.click(screen.getByRole("tab", { name: "Opens" }));
    const open = (await screen.findByText(/^Open #1/)).closest("li")!;
    expect(open.textContent).toContain("Reader IP: hidden by Google Image Proxy · Gmail");
    expect(open.textContent).toContain("via 66.249.84.169 · AS15169 Google LLC · The Dalles, Oregon, US");
    expect(open.textContent!.indexOf("66.249.84.169")).toBeGreaterThan(open.textContent!.indexOf("hidden"));
    const click = screen.getByText(/^Click #1/).closest("li")!;
    expect(click.textContent).toContain("115.87.152.160 · AS17552 True Online · Jakarta, TH · Chrome on Android");
    expect(click.textContent).not.toMatch(/hidden|via /);
  });
  it("groups opens by campaign with each campaign's totals, single mails apart (plan ES4AQEtVuDon step 2)", async () => {
    const message = { recipientName: "", subject: "Hi", createdAt: "2026-11-22T15:00:00.000Z", links: [], firstOpenedAt: null, lastOpenedAt: null, opens: [], clicks: [], scanned: [] };
    const stats = { byStatus: { SENT: 2 }, bounced: { hard: 1, soft: 0 }, complained: 0, replied: 0, unsubscribed: 1 };
    apiMock.mailOpens.mockResolvedValue({ campaigns: [{ id: "mcamp:abcdefgh", name: "Kits offer", status: "SENDING", stats }], messages: [
      { ...message, token: "a".repeat(32), recipient: "a@shop.gr", campaignId: "mcamp:abcdefgh", count: 1 },
      { ...message, token: "b".repeat(32), recipient: "b@shop.gr", campaignId: "mcamp:abcdefgh", count: 0 },
      { ...message, token: "c".repeat(32), recipient: "c@shop.gr", campaignId: null, count: 0 }] });
    render(<CampaignsTab isVisible />);
    fireEvent.click(screen.getByRole("tab", { name: "Opens" }));
    expect((await screen.findByText(/Kits offer/)).textContent).toContain("2 sent · 1 opened · 0 clicked · 1 bounced · 1 unsubscribed");
    expect(screen.getByText("Single mails")).toBeTruthy();
  });
});
