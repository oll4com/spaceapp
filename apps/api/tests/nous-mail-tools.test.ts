import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { MOBILE_ROUTE_SCOPES, mobileRouteAllows, nousDecisionActionSchema, type MailThread } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { getApiConfig } from "../src/config.js";
import { registerMailCopilotRoutes } from "../src/mail-copilot/routes.js";
import { mailToolHandlers, sendApprovedMail } from "../src/nous/mail-tools.js";
import { NOUS_CLOUD_OPERATOR_TOOLS } from "../src/nous/nous-cloud-operator.js";
import { schemas } from "../src/nous/tool-definitions.js";
import type { NousToolContext } from "../src/nous/tool-deps.js";

// Plan clipboard:pmNfryW0N_6D step 1 (operator 30/11: Nous Cloud only read mail): compose with a preview, send only on the operator's yes, organize, file attachments.
const ctx = { owner: "user:o" } as NousToolContext;
const thread: MailThread = { threadId: "t1", account: "me@gmail.com", subject: "Invoice", messages: [
  { messageId: "m1", attachments: [{ attachmentId: "inline", filename: "logo.png", mimeType: "image/png", size: 3, contentId: "logo" }, { attachmentId: "a1", filename: "Invoice 7.pdf", mimeType: "application/pdf", size: 4 }] }
] } as unknown as MailThread;
function deps() {
  const mail = {
    search: vi.fn(), read: vi.fn(async () => thread), accounts: vi.fn(async () => ["me@gmail.com"]),
    draft: vi.fn(async () => ({ draftId: "d1", messageId: "dm1" })), modify: vi.fn(async () => ({})),
    attachment: vi.fn(async () => ({ data: Buffer.from("%PDF"), filename: "Invoice 7.pdf", mimeType: "application/pdf" }))
  };
  const agentFiles = { add: vi.fn(async () => ({ id: "artifact:x", byteSize: 4 })) };
  return { mail, agentFiles, rooms: vi.fn(async () => [{ id: "room:a", name: "Main" }]) as never, tools: mailToolHandlers({ mail, agentFiles, rooms: async () => [{ id: "room:a", name: "Main" }] as never }) };
}

describe("Nous mail tools", () => {
  it("compose previews the mail, sends nothing, and hands the exact MAIL_SEND action; saveDraft also keeps a Gmail draft", async () => {
    const { mail, tools } = deps();
    const args = schemas.space_mail_compose.parse({ account: "ME@gmail.com", to: ["anna@acme.com"], subject: "Re: Invoice", text: "Paid today.", threadId: "t1", inReplyToMessageId: "m1" });
    const out = await tools.space_mail_compose(args, ctx);
    expect(out.ok).toBe(true);
    expect(out.result).toContain("NOT sent.");
    expect(out.result).toContain("From: me@gmail.com\nTo: anna@acme.com\nSubject: Re: Invoice\nIn thread t1, answering m1\n\nPaid today.");
    const action = JSON.parse(/"action": (\{.*?\}\}), \.\.\./.exec(out.result)![1]!);
    expect(nousDecisionActionSchema.parse(action)).toEqual({ type: "MAIL_SEND", mail: { account: "me@gmail.com", to: ["anna@acme.com"], cc: [], bcc: [], subject: "Re: Invoice", text: "Paid today.", threadId: "t1", inReplyToMessageId: "m1" } });
    expect(mail.draft).not.toHaveBeenCalled();
    expect((await tools.space_mail_compose({ ...args, saveDraft: true }, ctx)).result).toContain("Saved as Gmail draft d1");
    expect(mail.draft).toHaveBeenCalledTimes(1);
    expect(await tools.space_mail_compose({ ...args, account: "other@gmail.com" }, ctx)).toMatchObject({ ok: false, result: "Send from one of: me@gmail.com. Nothing written." });
  });

  it("an approved MAIL_SEND sends that mail as a reviewed one and says sent only when Gmail lists it under SENT (operator 30/11)", async () => {
    const send = vi.fn(async () => ({ messageId: "s1", threadId: "t1" }));
    const listed = (labelIds: string[]) => vi.fn(async () => ({ threadId: "t1", messages: [{ messageId: "s1", labelIds }] }));
    const action = { type: "MAIL_SEND" as const, mail: { account: "me@gmail.com", to: ["anna@acme.com"], cc: [], bcc: [], subject: "Hi", text: "Hello" } };
    const thread = listed(["SENT"]);
    expect(await sendApprovedMail({ send, thread } as never, "user:o", action)).toBe('Sent "Hi" from me@gmail.com to anna@acme.com (message s1, thread t1); Gmail lists it under SENT.');
    expect(send).toHaveBeenCalledWith("user:o", null, action.mail, "review");
    expect(thread).toHaveBeenCalledWith("user:o", null, "me@gmail.com", "t1");
    expect(await sendApprovedMail({ send, thread: listed(["DRAFT"]) } as never, "user:o", action)).toMatch(/^NOT verified as sent: .* does not list it under SENT\. Do not send it again/);
    expect(await sendApprovedMail({ send, thread: vi.fn(async () => { throw new Error("rate limit"); }) } as never, "user:o", action)).toContain("(the thread could not be read)");
    await expect(sendApprovedMail(undefined, "user:o", action)).rejects.toThrow("Mail is unavailable");
  });

  it("modify needs labels for label actions; save_attachment files the numbered attachment in Agent Files", async () => {
    const { mail, agentFiles, tools } = deps();
    expect((await tools.space_mail_modify({ account: "me@gmail.com", threadId: "t1", action: "label" }, ctx)).ok).toBe(false);
    expect((await tools.space_mail_modify({ account: "me@gmail.com", threadId: "t1", action: "archive" }, ctx)).ok).toBe(true);
    expect(mail.modify).toHaveBeenCalledWith("user:o", "t1", { account: "me@gmail.com", action: "archive" });
    // #1 is the first listed file: the inline logo is not listed, as in space_mail_read.
    const saved = await tools.space_mail_save_attachment({ account: "me@gmail.com", threadId: "t1", attachment: "#1" }, ctx);
    expect(saved).toMatchObject({ ok: true, display: "Saved Invoice 7.pdf to Agent Files › Documents/Mail" });
    expect(mail.attachment).toHaveBeenCalledWith("user:o", "me@gmail.com", "m1", "a1", "Invoice 7.pdf");
    expect(agentFiles.add).toHaveBeenCalledWith("user:o", { roomId: "room:a", buffer: Buffer.from("%PDF"), filename: "Invoice 7.pdf", folder: "Documents/Mail" });
    expect((await tools.space_mail_save_attachment({ account: "me@gmail.com", threadId: "t1", attachment: "nope.doc" }, ctx)).result).toContain('#1 "Invoice 7.pdf"');
  });

  it("a Nous Cloud turn lists the mail tools, and a phone reaches the mailbox (send as the person)", () => {
    for (const name of ["space_mail_compose", "space_mail_modify", "space_mail_save_attachment"]) expect(NOUS_CLOUD_OPERATOR_TOOLS.has(name)).toBe(true);
    expect(mobileRouteAllows(["read"], "GET", "/api/mail-copilot/threads/:threadId")).toBeTruthy();
    expect(mobileRouteAllows(["read"], "POST", "/api/mail-copilot/messages/send")).toBeNull();
    expect(MOBILE_ROUTE_SCOPES["POST /api/mail-copilot/messages/send"]).toEqual({ scope: "act", person: true });
  });

  it("an attachment's ?text=1 gives a Word, Excel or PowerPoint file's text to read in the app; other files and plain requests stay downloads (step 2)", async () => {
    const files: Record<string, { data: Buffer; filename: string; mimeType: string }> = {
      x: { data: Buffer.from("XLSX"), filename: "Prices.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      p: { data: Buffer.from("%PDF"), filename: "Invoice.pdf", mimeType: "application/pdf" } };
    const readText = vi.fn(async () => ({ status: "FULL" as const, reason: null, text: "Item\tPrice\nTea\t4" }));
    const app = Fastify();
    registerMailCopilotRoutes(app, { attachment: vi.fn(async (_o: string, _p: unknown, _a: string, _m: string, id: string) => files[id]) } as never, {
      store: {} as never, routeOptions: {}, authenticatedOwner: async () => "user:o", assertPaneAccess: async () => {}, audit: async () => {}, readText: readText as never,
      parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query) });
    const get = (id: string, query: string) => app.inject({ method: "GET", url: `/api/mail-copilot/messages/m1/attachments/${id}?account=me@gmail.com${query}` });
    const text = await get("x", "&text=1");
    expect([text.statusCode, text.headers["content-type"], text.body]).toEqual([200, "text/plain; charset=utf-8", "Item\tPrice\nTea\t4"]);
    expect(readText).toHaveBeenCalledWith(Buffer.from("XLSX"), "Prices.xlsx", files.x!.mimeType, { maxChars: 200_000 });
    for (const [id, query] of [["x", ""], ["p", "&text=1"]] as const) expect((await get(id, query)).headers["content-type"]).toBe("application/octet-stream");
    expect(readText).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("a Nous Cloud box serves the mailbox routes with no optional modules; a plain public install does not", async () => {
    const route = async (env: Record<string, string>) => {
      const app = await createApp({ store: new InMemorySpaceStore(), config: getApiConfig({ SPACE_LOG_LEVEL: "silent", SPACE_OPTIONAL_MODULES: "none", ...env }),
        auth: { sessionSecret: "nous-mail-tools-secret-long-enough", devLogin: false, secureCookies: false } });
      try { await app.ready(); return app.hasRoute({ method: "GET", url: "/api/mail-copilot/threads" }); } finally { await app.close(); }
    };
    expect(await route({})).toBe(false);
    expect(await route({ SPACE_NOUS_CLOUD_GATEWAY_URL: "https://gateway.example", SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE: "/nonexistent/box.key" })).toBe(true);
  }, 300_000);
});
