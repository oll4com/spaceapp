import type { z } from "zod";
import type { NousDecisionAction } from "@space/contracts";
import { readBufferText } from "../attachment-readers.js";
import type { MailCopilotService } from "../mail-copilot/service.js";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

type Args<K extends keyof typeof schemas> = z.infer<(typeof schemas)[K]>;
const fail = (display: string, result = display): NousToolOutcome => ({ ok: false, display, result });
/** Nous's mail (read, attachments, drafts, organize) over the Mail Copilot service, owner-scoped with no pane. */
export function nousMailDeps(mail: MailCopilotService): NonNullable<NousToolDeps["mail"]> {
  return {
    search: (owner, input) => mail.threads(owner, null, input),
    read: (owner, account, threadId) => mail.thread(owner, null, account, threadId),
    accounts: async (owner) => (await mail.accounts(owner, null)).filter((account) => account.access !== "none").map((account) => account.email),
    attachmentText: async (owner, account, messageId, attachmentId, filename) => {
      const file = await mail.attachment(owner, null, account, messageId, attachmentId, filename);
      return readBufferText(file.data, file.filename, file.mimeType, { maxChars: 60_000 });
    },
    draft: (owner, input) => mail.draft(owner, null, input),
    modify: (owner, threadId, input) => mail.modify(owner, null, threadId, input, "agent"),
    attachment: (owner, account, messageId, attachmentId, filename) => mail.attachment(owner, null, account, messageId, attachmentId, filename)
  };
}
/**
 * A MAIL_SEND decision the operator approved: the mail exactly as its card showed it, sent as a reviewed mail (no copilot rule or hourly cap applies).
 * "Sent" only when Gmail lists the message under SENT (operator 30/11); otherwise the outcome says it is not verified, never a resend.
 */
export async function sendApprovedMail(mail: Pick<MailCopilotService, "send" | "thread"> | undefined, owner: string, action: Extract<NousDecisionAction, { type: "MAIL_SEND" }>): Promise<string> {
  if (!mail) throw new Error("Mail is unavailable on this SpaceApp.");
  const sent = await mail.send(owner, null, action.mail, "review");
  const what = `"${action.mail.subject || "(no subject)"}" from ${action.mail.account} to ${action.mail.to.join(", ")} (message ${sent.messageId}, thread ${sent.threadId})`;
  const thread = await mail.thread(owner, null, action.mail.account, sent.threadId).catch(() => null);
  if (thread?.messages.some((message) => message.messageId === sent.messageId && message.labelIds.includes("SENT"))) return `Sent ${what}; Gmail lists it under SENT.`;
  return `NOT verified as sent: Gmail accepted ${what} but does not list it under SENT${thread ? "" : " (the thread could not be read)"}. Do not send it again; read the thread with space_mail_read before telling the operator it was sent.`;
}
const fold = (name: string) => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Nous's mail writes (plan pmNfryW0N_6D step 1, operator 30/11 «τωρα διαβζει μονο εμαιλ»): compose (a preview and the MAIL_SEND action the operator
 * approves; Nous never sends on its own), organize a thread, and file an attachment in Agent Files, where the Nous app previews it.
 */
export function mailToolHandlers(deps: Pick<NousToolDeps, "mail" | "agentFiles" | "rooms" | "sharedFiles">) {
  return {
    async space_mail_compose(args: Args<"space_mail_compose">, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.mail) return fail("Mail is unavailable");
      const accounts = await deps.mail.accounts?.(ctx.owner);
      const account = accounts?.find((email) => email.toLowerCase() === args.account.toLowerCase()) ?? args.account;
      if (accounts && !accounts.includes(account)) return fail(`${args.account} is not a connected account`, `Send from one of: ${accounts.join(", ") || "none (connect Gmail first)"}. Nothing written.`);
      const mail = { account, to: args.to, cc: args.cc ?? [], bcc: args.bcc ?? [], subject: args.subject, text: args.text,
        ...(args.threadId ? { threadId: args.threadId } : {}), ...(args.inReplyToMessageId ? { inReplyToMessageId: args.inReplyToMessageId } : {}) };
      let draft = "";
      if (args.saveDraft) {
        if (!deps.mail.draft) return fail("Drafts are unavailable");
        draft = `\nSaved as Gmail draft ${(await deps.mail.draft(ctx.owner, mail)).draftId} in ${account}'s Drafts.`;
      }
      const action: NousDecisionAction = { type: "MAIL_SEND", mail };
      const preview = [`From: ${account}`, `To: ${mail.to.join(", ")}`, ...(mail.cc.length ? [`Cc: ${mail.cc.join(", ")}`] : []), ...(mail.bcc.length ? [`Bcc: ${mail.bcc.join(", ")}`] : []),
        `Subject: ${mail.subject || "(no subject)"}`, ...(mail.threadId ? [`In thread ${mail.threadId}${mail.inReplyToMessageId ? `, answering ${mail.inReplyToMessageId}` : ""}`] : []), "", mail.text].join("\n");
      return { ok: true, display: `Wrote a mail to ${mail.to.join(", ").slice(0, 80)}${draft ? " (draft saved)" : ""}`,
        result: `NOT sent. The mail as it leaves:\n${preview}\n${draft}\nTo send it, ask the operator once with space_ask_operator {"category": "EXTERNAL", "action": ${JSON.stringify(action)}, ...}: `
          + "the card shows this mail and Space sends it on their yes; never say it was sent before that decision is APPROVED with its outcome." };
    },
    async space_mail_modify(args: Args<"space_mail_modify">, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.mail?.modify) return fail("Mail organizing is unavailable");
      if (["label", "unlabel", "move"].includes(args.action) && !args.labels?.length) return fail(`${args.action} needs labels`, `Give "labels" (Gmail label names or ids) for ${args.action}. Nothing changed.`);
      await deps.mail.modify(ctx.owner, args.threadId, { account: args.account, action: args.action, ...(args.labels ? { labelIds: args.labels } : {}) });
      return { ok: true, display: `Mail: ${args.action} on thread ${args.threadId}`, result: `Done: ${args.action}${args.labels ? ` (${args.labels.join(", ")})` : ""} on thread ${args.threadId} in ${args.account}.` };
    },
    async space_mail_save_attachment(args: Args<"space_mail_save_attachment">, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.mail?.attachment || !deps.agentFiles) return fail("Saving attachments is unavailable");
      const thread = await deps.mail.read(ctx.owner, args.account, args.threadId);
      // The same list and numbering space_mail_read shows (inline images left out), matched by #n, id or name.
      const all = thread.messages.flatMap((message) => (message.attachments ?? []).filter((file) => !(file.contentId && file.mimeType.startsWith("image/"))).map((file) => ({ message, file })));
      const number = /^#?(\d{1,4})$/.exec(args.attachment)?.[1];
      const hit = (number ? all[Number(number) - 1] : undefined) ?? all.find(({ file }) => file.attachmentId === args.attachment) ?? all.find(({ file }) => fold(file.filename) === fold(args.attachment));
      if (!hit) return fail("No such attachment", `No attachment "${args.attachment.slice(0, 80)}" in thread ${thread.threadId}. Its attachments: ${all.map(({ file }, index) => `#${index + 1} "${file.filename}"`).join("; ") || "none"}.`);
      const rooms = await deps.rooms(ctx.owner);
      const room = args.room ? rooms.find((entry) => entry.id === args.room || entry.name.toLowerCase() === args.room!.toLowerCase()) : rooms[0];
      if (!room) return fail(`Could not find ${args.room ?? "a room"}`, `Rooms: ${rooms.map((entry) => entry.name).join(", ") || "none"}.`);
      const file = await deps.mail.attachment(ctx.owner, args.account, hit.message.messageId, hit.file.attachmentId, hit.file.filename);
      const folder = args.folder ?? "Documents/Mail";
      const artifact = await deps.agentFiles.add(ctx.owner, { roomId: room.id, buffer: file.data, filename: file.filename, folder });
      // As space_agent_files_add: a file filed while the operator waits is shared to the Nous app.
      const shared = ctx.turn?.operatorMessage && deps.sharedFiles ? await deps.sharedFiles.share(ctx.owner, { artifactId: artifact.id }).catch(() => null) : null;
      return { ok: true, display: `Saved ${file.filename} to Agent Files › ${folder}`,
        result: `Agent File ${artifact.id} (${artifact.byteSize} bytes) "${file.filename}" in ${room.name}, folder ${folder}.${shared?.ok ? ` ${shared.result}` : ""}` };
    }
  };
}
