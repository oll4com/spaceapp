import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SPACE_AGENT_HOME, type MailComposeInput } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";

export type ReplyPair = { gmail: string; company: string; content: string };
// Operator 20/12: two specific Azure capacity replies, not a domain exception. Pin the private drafts without publishing their addresses.
const capacityReplies: ReplyPair = {
  gmail: "881db869a8a567ecaa570610f323adb8919ae7ec2ec29abd483f8a9a66ba06fd",
  company: "7d2e25910add44c5ebd9b1c763031be008efe78e591980a4511d16718432c4b8",
  content: "c71755bf21aa1f16d923138de033724238226b7ab240b991f5521d36a3f0c4ef"
};
const fingerprint = (fields: unknown[]) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");

export function reviewedReply(owner: string, mail: MailComposeInput, pair = capacityReplies) {
  if (!mail.threadId || !mail.inReplyToMessageId) return null;
  const binding = fingerprint([owner, mail.account, mail.threadId, mail.inReplyToMessageId]);
  const route = binding === pair.gmail ? "gmail" : binding === pair.company ? "company" : null;
  if (!route || mail.to.length !== 1 || mail.cc.length || mail.bcc.length || mail.track || fingerprint([mail.to, mail.subject, mail.text]) !== pair.content) return null;
  return { route, binding } as const;
}

// A readable IMAP inbox must not change the transport of the exact reviewed company copy.
export function decisionMailRoute(owner: string, mail: MailComposeInput, accounts: readonly string[], pair = capacityReplies) {
  if (reviewedReply(owner, mail, pair)?.route === "company") return "reviewed-company";
  return accounts.some((address) => address.toLowerCase() === mail.account.toLowerCase()) ? "mailbox" : "lookup-company";
}

// Reserve before delivery, even on an unknown transport outcome. Two different decisions must not deliver the same reply twice.
export async function reserveReply(reply: NonNullable<ReturnType<typeof reviewedReply>>, directory = join(SPACE_AGENT_HOME, "agent-workspace/nous/mail")) {
  try {
    await writeFile(join(directory, `reviewed-reply-${reply.binding}.lock`), new Date().toISOString(), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new SpaceConflictError("This one-time reply was already reserved. Check delivery before taking any further action. Nothing was resent.");
  }
}
