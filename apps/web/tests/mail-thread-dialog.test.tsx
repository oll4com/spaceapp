import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailMessage } from "@space/contracts";
import { MAIL_VIEW_MAXIMIZED_KEY, MAIL_VIEW_RETRY_BUDGET_MS, MAIL_VIEW_UNDO_MS, MailThreadDialog } from "../src/features/mail-copilot-pane/MailThreadDialog.js";

const apiMock = vi.hoisted(() => ({
  mailThread: vi.fn(), modifyMailThread: vi.fn(), requestMailFix: vi.fn(),
  mailAttachmentUrl: (_paneId: string | undefined, account: string, messageId: string, attachmentId: string) => `/api/mail-copilot/messages/${messageId}/attachments/${attachmentId}?account=${account}`
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));

const message: MailMessage = {
  account: "me@gmail.com", messageId: "m1", threadId: "t1", from: { name: "Anna", address: "anna@acme.com" }, to: [{ name: "Me", address: "me@gmail.com" }], cc: [], replyTo: [],
  subject: "Invoice", receivedAt: new Date().toISOString(), rfcMessageId: "<m1@x>", references: null, labelIds: ["INBOX"], unread: false, starred: false,
  text: "Please find the invoice.", html: null, blockedImages: false, attachments: []
};
const mail = { paneId: "pane:mail00001", account: "me@gmail.com", threadId: "t1", title: "Invoice" };

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (cause: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

// Operator 3/12 (nous_msg:edee23faf5e547cca6a78327): the notification's mail preview maximizes, archives with Undo, stars and goes to an agent.
describe("MailThreadDialog actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Invoice", messages: [message] } });
    apiMock.modifyMailThread.mockResolvedValue({ ok: true });
    apiMock.requestMailFix.mockResolvedValue({ event: { id: "mailevt:e1" }, runStarted: true });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("marks an unread mail read when it opens here, and leaves a read one alone (17/12)", async () => {
    const { unmount } = render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    expect(apiMock.modifyMailThread).not.toHaveBeenCalled();
    unmount();
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Invoice", messages: [{ ...message, unread: true }] } });
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenCalledWith("pane:mail00001", "t1", { account: "me@gmail.com", action: "read" }));
  });

  it("maximizes, restores and remembers the choice", async () => {
    const { unmount } = render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    const dialog = screen.getByRole("dialog", { hidden: true });
    expect(dialog.className).not.toContain("maximized");
    fireEvent.click(screen.getByRole("button", { name: "Maximize", hidden: true }));
    expect(dialog.className).toContain("maximized");
    expect(window.localStorage.getItem(MAIL_VIEW_MAXIMIZED_KEY)).toBe("1");
    unmount();
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    expect(screen.getByRole("dialog", { hidden: true }).className).toContain("maximized");
    fireEvent.click(screen.getByRole("button", { name: "Restore size", hidden: true }));
    expect(screen.getByRole("dialog", { hidden: true }).className).not.toContain("maximized");
    expect(window.localStorage.getItem(MAIL_VIEW_MAXIMIZED_KEY)).toBe("0");
  });

  it("stars at once, then unstars; a failure puts the star back", async () => {
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    const star = await screen.findByRole("button", { name: "Star", hidden: true });
    await waitFor(() => expect((star as HTMLButtonElement).disabled).toBe(false));
    const pending = deferred<{ ok: true }>();
    apiMock.modifyMailThread.mockReturnValueOnce(pending.promise);
    fireEvent.click(star);
    // Shown before Gmail answers.
    expect(screen.getByRole("button", { name: "Unstar", hidden: true }).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenCalledWith("pane:mail00001", "t1", { account: "me@gmail.com", action: "star" }));
    await act(async () => { pending.resolve({ ok: true }); await pending.promise; });
    apiMock.modifyMailThread.mockRejectedValueOnce(new Error("Gmail said no"));
    fireEvent.click(screen.getByRole("button", { name: "Unstar", hidden: true }));
    expect(screen.getByRole("button", { name: "Star", hidden: true })).toBeTruthy();
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenLastCalledWith("pane:mail00001", "t1", { account: "me@gmail.com", action: "unstar" }));
    // Never Gmail's own text.
    expect((await screen.findByRole("alert", { hidden: true })).textContent).toBe("The action failed.");
    expect(screen.getByRole("button", { name: "Unstar", hidden: true })).toBeTruthy();
  });

  it("archives at once with Undo, then closes", async () => {
    const onClose = vi.fn();
    render(<MailThreadDialog mail={mail} onClose={onClose} />);
    await screen.findByText("Please find the invoice.");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Archive", hidden: true }));
    expect(screen.getByText("Conversation archived")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("dialog", { hidden: true }).hasAttribute("open")).toBe(false);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(apiMock.modifyMailThread).toHaveBeenCalledWith("pane:mail00001", "t1", { account: "me@gmail.com", action: "archive" });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(MAIL_VIEW_UNDO_MS); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Undo brings the conversation back to the inbox after the archive lands", async () => {
    const onClose = vi.fn();
    render(<MailThreadDialog mail={mail} onClose={onClose} />);
    await screen.findByText("Please find the invoice.");
    const archiving = deferred<{ ok: true }>();
    apiMock.modifyMailThread.mockReturnValueOnce(archiving.promise);
    fireEvent.click(screen.getByRole("button", { name: "Archive", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.queryByText("Conversation archived")).toBeNull();
    expect(screen.getByRole("dialog", { hidden: true }).hasAttribute("open")).toBe(true);
    // The unarchive waits for the archive it undoes.
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenCalledTimes(1));
    await act(async () => { archiving.resolve({ ok: true }); await archiving.promise; });
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenLastCalledWith("pane:mail00001", "t1", { account: "me@gmail.com", action: "unarchive" }));
    expect(screen.getByRole("button", { name: "Archive", hidden: true })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends to the Mail Copilot in one click, or with instructions", async () => {
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    fireEvent.click(screen.getByRole("button", { name: "Send to agent", hidden: true }));
    expect(screen.getByRole("status", { hidden: true }).textContent).toBe("Sending to Mail Copilot…");
    await waitFor(() => expect(apiMock.requestMailFix).toHaveBeenCalledWith("pane:mail00001", { account: "me@gmail.com", threadId: "t1" }));
    expect((await screen.findByText("Sent to Mail Copilot: it works on this mail now.")).closest("[role=status]")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Send to agent with instructions", hidden: true }));
    fireEvent.change(screen.getByRole("textbox", { name: "Instructions for the agent", hidden: true }), { target: { value: "Reply that we pay on Friday" } });
    fireEvent.submit(screen.getByRole("form", { name: "Send to agent", hidden: true }));
    await waitFor(() => expect(apiMock.requestMailFix).toHaveBeenLastCalledWith("pane:mail00001", { account: "me@gmail.com", threadId: "t1", note: "Reply that we pay on Friday" }));
    expect(screen.queryByRole("form", { name: "Send to agent", hidden: true })).toBeNull();
  });

  it("a failed archive reopens the dialog with the error and does not close it", async () => {
    const onClose = vi.fn();
    render(<MailThreadDialog mail={mail} onClose={onClose} />);
    await screen.findByText("Please find the invoice.");
    vi.useFakeTimers();
    apiMock.modifyMailThread.mockRejectedValueOnce(new Error("Gmail is down"));
    fireEvent.click(screen.getByRole("button", { name: "Archive", hidden: true }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.queryByText("Conversation archived")).toBeNull();
    expect(screen.getByRole("dialog", { hidden: true }).hasAttribute("open")).toBe(true);
    expect(screen.getByRole("alert", { hidden: true }).textContent).toBe("The action failed.");
    expect(screen.getByRole("button", { name: "Archive", hidden: true })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(MAIL_VIEW_UNDO_MS * 2); });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notice", hidden: true }));
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
  });

  it("sends once while a send is on its way and keeps the instructions when it fails", async () => {
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    const pending = deferred<{ event: { id: string }; runStarted: boolean }>();
    apiMock.requestMailFix.mockReturnValueOnce(pending.promise);
    const send = screen.getByRole("button", { name: "Send to agent", hidden: true });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(apiMock.requestMailFix).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve({ event: { id: "mailevt:e1" }, runStarted: false }); await pending.promise; });
    expect(await screen.findByText("Sent to Mail Copilot: it works on this mail when its run starts.")).toBeTruthy();

    apiMock.requestMailFix.mockRejectedValueOnce(new Error("Copilot is offline"));
    fireEvent.click(screen.getByRole("button", { name: "Send to agent with instructions", hidden: true }));
    fireEvent.change(screen.getByRole("textbox", { name: "Instructions for the agent", hidden: true }), { target: { value: "Ask for the PO number" } });
    fireEvent.submit(screen.getByRole("form", { name: "Send to agent", hidden: true }));
    const failure = await screen.findByRole("alert", { hidden: true });
    expect(failure.textContent).toBe("The mail could not be sent to the copilot.");
    // Inside the reopened box, which would cover a floating notice.
    expect(failure.closest("form")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Instructions for the agent", hidden: true }) as HTMLTextAreaElement).value).toBe("Ask for the PO number");
  });

  it("Esc closes the instructions box first, then the dialog", async () => {
    const onClose = vi.fn();
    render(<MailThreadDialog mail={mail} onClose={onClose} />);
    await screen.findByText("Please find the invoice.");
    fireEvent.click(screen.getByRole("button", { name: "Send to agent with instructions", hidden: true }));
    const dialog = screen.getByRole("dialog", { hidden: true });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("form", { name: "Send to agent", hidden: true })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reads the mail without the pane when the notification's Mail Copilot pane was removed", async () => {
    apiMock.mailThread.mockRejectedValueOnce(Object.assign(new Error("NOT_FOUND: Pane pane:mail00001 was not found."), { status: 404 }));
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    expect(apiMock.mailThread).toHaveBeenLastCalledWith(undefined, "me@gmail.com", "t1", false);
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send to agent", hidden: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive", hidden: true }));
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenCalledWith(undefined, "t1", { account: "me@gmail.com", action: "archive" }));
  });

  it("shows no Move to Inbox for a conversation of only sent mail", async () => {
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Invoice", messages: [{ ...message, labelIds: ["SENT"] }] } });
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    expect(screen.queryByRole("button", { name: "Move to Inbox", hidden: true })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive", hidden: true })).toBeNull();
  });

  it("shows Move to Inbox for an archived conversation and no Send to agent without a Mail Copilot pane", async () => {
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Invoice", messages: [{ ...message, labelIds: ["STARRED"], starred: true }] } });
    render(<MailThreadDialog mail={{ ...mail, paneId: undefined }} onClose={() => undefined} />);
    const back = await screen.findByRole("button", { name: "Move to Inbox", hidden: true });
    expect(screen.getByRole("button", { name: "Unstar", hidden: true }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Send to agent", hidden: true })).toBeNull();
    fireEvent.click(back);
    expect(screen.getByRole("button", { name: "Archive", hidden: true })).toBeTruthy();
    await waitFor(() => expect(apiMock.modifyMailThread).toHaveBeenCalledWith(undefined, "t1", { account: "me@gmail.com", action: "unarchive" }));
  });

  // Operator 3/12 (nous_msg:5825a3384dc0460890f5b243): a compact header, one row of icons, never a raw Gmail error.
  it("heads with the subject, folds the notification text into a note and keeps one row of icon buttons", async () => {
    const title = "Invoice\nAnna asks for the PO number.\nWhat you need to do: reply with it.";
    render(<MailThreadDialog mail={{ ...mail, title }} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    const heading = screen.getByRole("heading", { hidden: true });
    expect(heading.textContent).toBe("Invoice");
    expect(heading.getAttribute("title")).toBe("Invoice");
    expect(screen.getByText(/Anna asks for the PO number/).closest("details")?.hasAttribute("open")).toBe(false);
    expect(screen.getByText("Anna → Me")).toBeTruthy();
    const group = screen.getByRole("group", { name: "Mail actions", hidden: true });
    const buttons = [...group.querySelectorAll("button")];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Star", "Archive", "Send to agent", "Send to agent with instructions", "Maximize", "Close"]);
    // Icons only: no text label to wrap.
    for (const button of buttons) expect(button.textContent).toBe("");
    // The CSS (one row, two-line clamp) is held by mail-thread-dialog-style.test.ts.
  });

  it("waits quietly through a Gmail rate limit and loads the mail on a retry", async () => {
    vi.useFakeTimers();
    apiMock.mailThread.mockRejectedValueOnce(Object.assign(new Error("GMAIL_RATE_LIMITED: me@gmail.com: Gmail rate limit reached (rateLimitExceeded: Quota exceeded); try again in a minute."), { code: "GMAIL_RATE_LIMITED", status: 429 }));
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByRole("status", { hidden: true }).textContent).toBe("Loading… (Gmail asks for a short wait)");
    expect(screen.queryByText(/rateLimitExceeded|GMAIL_RATE_LIMITED/)).toBeNull();
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
    expect(apiMock.mailThread).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(2_000); await Promise.resolve(); await Promise.resolve(); });
    expect(apiMock.mailThread).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Please find the invoice.")).toBeTruthy();
  });

  it("waits only for a rate limit, never for a refusal that merely says so", async () => {
    apiMock.mailThread.mockRejectedValueOnce(Object.assign(new Error("CONFLICT: Subject \"rate limit\" was changed"), { code: "CONFLICT", status: 409 }));
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    expect((await screen.findByRole("alert", { hidden: true })).textContent).toContain("The mail could not be loaded.");
    expect(apiMock.mailThread).toHaveBeenCalledTimes(1);
  });

  it("honors the server's Retry-After, then after the retries says so in words with Retry and Open in Gmail", async () => {
    vi.useFakeTimers();
    const limited = Object.assign(new Error("Gmail rate limit reached"), { status: 429, details: { retryAfterSeconds: 7 } });
    apiMock.mailThread.mockRejectedValue(limited);
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(6_999); await Promise.resolve(); });
    expect(apiMock.mailThread).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(1); await Promise.resolve(); await Promise.resolve(); });
    expect(apiMock.mailThread).toHaveBeenCalledTimes(2);
    for (let elapsed = 7_000; elapsed <= MAIL_VIEW_RETRY_BUDGET_MS; elapsed += 7_000) await act(async () => { vi.advanceTimersByTime(7_000); await Promise.resolve(); await Promise.resolve(); });
    const failure = screen.getByRole("alert", { hidden: true });
    expect(failure.textContent).toContain("The mail could not be loaded.");
    expect(failure.textContent).not.toMatch(/rate limit/);
    expect(screen.getByRole("link", { name: "Open in Gmail", hidden: true }).getAttribute("href")).toBe("https://mail.google.com/mail/u/me%40gmail.com/#all/t1");
    const calls = apiMock.mailThread.mock.calls.length;
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Invoice", messages: [message] } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry", hidden: true })); await Promise.resolve(); await Promise.resolve(); });
    expect(apiMock.mailThread).toHaveBeenCalledTimes(calls + 1);
    expect(screen.getByText("Please find the invoice.")).toBeTruthy();
  });

  it("keeps a reply's notification text as the note once the thread's subject differs", async () => {
    render(<MailThreadDialog mail={{ ...mail, title: "Re: Invoice — Anna asks for the PO number" }} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    expect(screen.getByRole("heading", { hidden: true }).textContent).toBe("Invoice");
    expect(screen.getByText("Re: Invoice — Anna asks for the PO number").closest("details")).toBeTruthy();
  });

  it("keeps retrying for the whole minute even when each request takes a while", async () => {
    vi.useFakeTimers();
    // Each answer takes 3 s (the server retries Gmail too).
    apiMock.mailThread.mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("Gmail rate limit reached"), { status: 429 })), 3_000)));
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(50_000); });
    expect(screen.queryByRole("alert", { hidden: true })).toBeNull();
    expect(screen.getByRole("status", { hidden: true }).textContent).toBe("Loading… (Gmail asks for a short wait)");
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(screen.getByRole("alert", { hidden: true }).textContent).toContain("Gmail may be busy");
  });

  it("Load images reloads every time and says so when the images could not come, keeping the mail", async () => {
    apiMock.mailThread.mockResolvedValue({ thread: { account: "me@gmail.com", threadId: "t1", subject: "Invoice", messages: [{ ...message, blockedImages: true }] } });
    render(<MailThreadDialog mail={mail} onClose={() => undefined} />);
    await screen.findByText("Please find the invoice.");
    apiMock.mailThread.mockRejectedValue(new Error("INTERNAL: boom"));
    fireEvent.click(screen.getByRole("button", { name: "Load images", hidden: true }));
    expect((await screen.findByRole("alert", { hidden: true })).textContent).toBe("The images could not be loaded.");
    expect(screen.getByText("Please find the invoice.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Load images", hidden: true }));
    await waitFor(() => expect(apiMock.mailThread).toHaveBeenCalledTimes(3));
    expect(apiMock.mailThread).toHaveBeenLastCalledWith("pane:mail00001", "me@gmail.com", "t1", true);
  });
});
