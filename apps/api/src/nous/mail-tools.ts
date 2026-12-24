import { randomUUID } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { z } from "zod";
import { SPACE_AGENT_HOME, SPACE_AGENT_USER, SPACE_INSTALL_ROOT, type MailComposeInput, type NousDecisionAction } from "@space/contracts";
import { readBufferText } from "../attachment-readers.js";
import { decisionMailRoute, reviewedReply, reserveReply } from "../mail-copilot/reviewed-reply-pair.js";
import { buildMime } from "../mail-copilot/gmail-mime.js";
import type { MailCopilotService } from "../mail-copilot/service.js";
import { execFile } from "../safe-child-process.js";
import type { NousActionResult } from "./decision-outcome.js";
import type { OrderedAct } from "./order-act.js";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

/** How the lock of a sent decision ends once Exim took the mail. */
const DELIVERED = " delivered";

type Args<K extends keyof typeof schemas> = z.infer<(typeof schemas)[K]>;
const fail = (display: string, result = display): NousToolOutcome => ({ ok: false, display, result });
/** Nous's mail (read, attachments, drafts, organize) over the Mail Copilot service, owner-scoped with no pane. */
export function nousMailDeps(mail: MailCopilotService): NonNullable<NousToolDeps["mail"]> {
  return {
    search: (owner, input) => mail.threads(owner, null, input),
    read: (owner, account, threadId) => mail.thread(owner, null, account, threadId),
    accounts: async (owner) => (await mail.accounts(owner, null)).filter((account) => account.access !== "none").map((account) => account.email),
    inboxCounts: (owner) => mail.inboxCounts(owner, null),
    attachmentText: async (owner, account, messageId, attachmentId, filename) => {
      const file = await mail.attachment(owner, null, account, messageId, attachmentId, filename);
      return readBufferText(file.data, file.filename, file.mimeType, { maxChars: 60_000 });
    },
    draft: (owner, input) => mail.draft(owner, null, input),
    modify: (owner, threadId, input, ordered) => mail.modify(owner, null, threadId, input, ordered ? "operator" : "agent"),
    sender: (owner, input) => mail.knownSender(owner, input),
    sendsFrom: (owner, input) => mail.draftSender(owner, input),
    attachment: (owner, account, messageId, attachmentId, filename) => mail.attachment(owner, null, account, messageId, attachmentId, filename)
  };
}
/** space_mail_search on the INBOX: Gmail's own thread count per account first, so nobody counts pages by hand (5/12 nous_msg:ef603fae). */
export async function inboxTotalsLine(mail: NonNullable<NousToolDeps["mail"]>, owner: string, account: string): Promise<string[]> {
  const counts = (await mail.inboxCounts?.(owner).catch(() => []) ?? []).filter((entry) => account === "all" || entry.account === account);
  return counts.length ? [`INBOX threads now (Gmail's count, every page): ${counts.map((entry) => `${entry.account} ${entry.threads ?? `? (${entry.error})`}`).join(", ")}`
    + ` = ${counts.reduce((sum, entry) => sum + (entry.threads ?? 0), 0)} in all.`] : [];
}
type ApprovedMail = Pick<MailCopilotService, "send" | "thread" | "threads" | "readableAccounts" | "readMailbox">;
type MailSendDraft = Extract<NousDecisionAction, { type: "MAIL_SEND" }>["mail"];
/** One raw mail into public-host Exim (relayed by Hetzner postfix-out): envelope From, envelope recipients. Tests pass a mock. */
export type EximDeliver = (from: string, recipients: string[], raw: Buffer) => Promise<void>;
/** deploy/space-exim-send, run as the agent user: its ssh key reaches vm_lab_f, the API's own user has none. */
export const eximDeliver: EximDeliver = (from, recipients, raw) => new Promise((resolve, reject) => {
  const child = execFile("/usr/bin/sudo", ["-n", "-u", SPACE_AGENT_USER, `${SPACE_INSTALL_ROOT}/bin/space-exim-send`, from, ...recipients], { timeout: 120_000 },
    (error, stdout, stderr) => error ? reject(new Error(`public-host Exim did not take it: ${String(stderr || stdout || error.message).trim()}`)) : resolve());
  child.stdin?.end(raw);
});
export interface EximRoute { identitiesFile: string; deliver: EximDeliver; pause: (ms: number) => Promise<void> }
/**
 * A MAIL_SEND decision the operator approved: the mail exactly as its card showed it, sent as a reviewed mail (no copilot rule or hourly cap applies).
 * "Sent" only when Gmail lists the message under SENT (operator 30/11); otherwise the outcome says it is not verified, never a resend.
 */
export async function sendApprovedMail(mail: ApprovedMail | undefined, owner: string, action: Extract<NousDecisionAction, { type: "MAIL_SEND" }>, decisionId: string,
  route: EximRoute = { identitiesFile: NOUS_SENDER_IDENTITIES_FILE, deliver: eximDeliver, pause: (ms) => delay(ms) }): Promise<NousActionResult> {
  if (!mail) throw new Error("Mail is unavailable on this SpaceApp.");
  const connected = await mail.readableAccounts(owner);
  // Operator nous_msg:1d430271 (decisions 11a554c2, 9529ec6c failed "is not a mail account of this pane"): a company identity with no Gmail account leaves through public-host Exim.
  if (decisionMailRoute(owner, action.mail, connected) !== "mailbox") return sendCompanyMail(mail, owner, action.mail, decisionId, connected, route);
  const sent = await mail.send(owner, null, action.mail, "review");
  const what = `"${action.mail.subject || "(no subject)"}" from ${action.mail.account} to ${action.mail.to.join(", ")} (message ${sent.messageId}, thread ${sent.threadId})`;
  const thread = await mail.thread(owner, null, action.mail.account, sent.threadId).catch(() => null);
  if (thread?.messages.some((message) => message.messageId === sent.messageId && message.labelIds.includes("SENT"))) return `Sent ${what}; Gmail lists it under SENT.`;
  return { outcomeCode: "UNCONFIRMED", outcome: `NOT verified as sent: Gmail accepted ${what} but does not list it under SENT${thread ? "" : " (the thread could not be read)"}. Do not send it again; read the thread with space_mail_read before telling the operator it was sent.` };
}
/** send.py's envelope copy, for an identity whose catalog entry names no public-host forward. */
const EXIM_COPY = "space_mailbox_2@gmail.com";
/** Waits before each look for the Gmail copy under SENT (Exim → postfix-out → Gmail takes seconds); after the last the outcome says NOT verified. */
const COPY_LOOKS_MS = [2_000, 4_000, 8_000, 16_000];
// The helper hands the recipients to a remote shell on vm_lab_f: plain addresses only.
const PLAIN_ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
/** An approved mail from a company identity with no Gmail account: exactly that mail through public-host Exim, once per decision (a lock file), verified by its Gmail copy. */
async function sendCompanyMail(mail: ApprovedMail, owner: string, draft: MailSendDraft, decisionId: string, connected: string[], route: EximRoute): Promise<NousActionResult> {
  const paired = reviewedReply(owner, draft);
  const from = draft.account;
  const known = await companyIdentity(from, route.identitiesFile);
  if (!known) throw new Error(`${from} is neither a connected Gmail account nor a company identity in sender-identities.json${known === undefined ? " (it could not be read)" : ""}; nothing was sent.`);
  const copy = known.vm_lab_f?.forwardsTo?.[0] ?? EXIM_COPY;
  const recipients = [...draft.to, ...draft.cc, ...draft.bcc, copy];
  const odd = [from, ...recipients].filter((address) => !PLAIN_ADDRESS.test(address));
  if (odd.length) throw new Error(`Not plain mail addresses: ${odd.join(", ")}; nothing was sent.`);
  let inReplyTo: string | null = null, references: string | null = null;
  if (draft.threadId) {
    // A reply carries the answered message's In-Reply-To/References, read in the mailbox that holds the thread (the copy's first).
    let thread = null;
    for (const account of [copy, ...connected.filter((email) => email !== copy)]) if ((thread = await mail.thread(owner, null, account, draft.threadId).catch(() => null))) break;
    if (paired && thread?.messages.length !== 1) throw new Error("The original thread changed. Nothing was sent.");
    const answered = draft.inReplyToMessageId ? thread?.messages.find((message) => message.messageId === draft.inReplyToMessageId) : thread?.messages.at(-1);
    if (!answered) throw new Error(`Thread ${draft.threadId}${draft.inReplyToMessageId ? ` (message ${draft.inReplyToMessageId})` : ""} is in no connected mailbox, so the reply could not carry In-Reply-To; nothing was sent.`);
    inReplyTo = answered.rfcMessageId; references = answered.references;
  }
  if (paired && (paired.route !== "company" || !inReplyTo)) throw new Error("The original company reply could not be verified. Nothing was sent.");
  const lock = join(dirname(route.identitiesFile), "exim-sent", `${decisionId.replace(/[^\w.-]/g, "_")}.lock`);
  await mkdir(dirname(lock), { recursive: true });
  const handle = await open(lock, "wx").catch((error: NodeJS.ErrnoException) => { if (error.code === "EEXIST") return null; throw error; });
  if (!handle) {
    const log = (await readFile(lock, "utf8")).trim();
    // A retry of a delivered decision verifies its copy again, never resends (findings 9/12: decisions 042c3c9d, 792ec58d).
    const earlier = log.split("\n").some((line) => line.endsWith(DELIVERED)) ? /<[^<>\s]+@[^<>\s]+>/.exec(log)?.[0] : undefined;
    const seen = earlier ? await eximCopySeen(mail, owner, copy, earlier) : null;
    if (seen) return { outcomeCode: "UNCONFIRMED", outcome: `Not sent again: decision ${decisionId} already went to public-host Exim (Message-ID ${earlier}); ${seen}` };
    return { outcomeCode: "UNCONFIRMED", outcome: `Not sent again: decision ${decisionId} already went to public-host Exim (${log.replace(/\n/g, "; ")}). Look for its copy in ${copy} before telling the operator it was sent.` };
  }
  const messageId = `<${randomUUID()}@${from.split("@")[1]}>`;
  const what = `"${draft.subject || "(no subject)"}" from ${from} to ${draft.to.join(", ")} via public-host Exim (Message-ID ${messageId})`;
  try {
    const name = await mail.readMailbox(owner, copy).then((box) => box.sendAs()).then((aliases) => aliases.find((alias) => alias.email.toLowerCase() === from.toLowerCase())?.name ?? "", () => "");
    const raw = Buffer.from(buildMime({ from, fromName: name, to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text, inReplyTo, references, messageId, date: new Date().toUTCString() }), "base64url");
    await handle.write(`${new Date().toISOString()} ${messageId} ${from} -> ${recipients.join(", ")}\n`);
    if (paired) await reserveReply(paired);
    await route.deliver(from, recipients, raw);
    await handle.write(`${new Date().toISOString()}${DELIVERED}\n`);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    await handle.write(`failed: ${why}\n`).catch(() => undefined);
    throw new Error(`${why} It is not sent again (lock ${lock}); remove that file only once ${copy} has no copy of ${messageId}.`, { cause: error });
  } finally {
    await handle.close();
  }
  for (const wait of COPY_LOOKS_MS) {
    await route.pause(wait);
    const seen = await eximCopySeen(mail, owner, copy, messageId);
    if (seen?.startsWith("bounced")) throw new Error(`public-host Exim took ${what}, but it ${seen}. It is not sent again (decision ${decisionId} is locked).`);
    if (seen) return `Sent ${what}; ${seen}`;
  }
  return { outcomeCode: "UNCONFIRMED", outcome: `NOT verified as sent: public-host Exim took ${what}, but its copy in ${copy} is not under SENT yet. Do not send it again (decision ${decisionId} is locked); `
    + `search rfc822msgid:${messageId.slice(1, -1)} in ${copy} before telling the operator it was sent.` };
}
/**
 * The Exim copy of `messageId` in `copy`: under SENT, or delivered under another label (Gmail files a relayed envelope copy in INBOX and no client may add SENT),
 * which counts once no bounce names that Message-ID. "bounced …" when one does; null when no copy shows yet.
 */
async function eximCopySeen(mail: ApprovedMail, owner: string, copy: string, messageId: string): Promise<string | null> {
  const id = messageId.slice(1, -1);
  const page = await mail.threads(owner, null, { account: copy, labelId: "ALL", q: `rfc822msgid:${id}`, max: 1 }).catch(() => null);
  const found = page?.threads[0];
  if (!found) return null;
  if (found.labelIds.includes("SENT")) return `its copy in ${copy} is listed under SENT (thread ${found.threadId}).`;
  const bounce = await mail.threads(owner, null, { account: copy, labelId: "ALL", q: `from:(mailer-daemon OR postmaster) "${id}"`, max: 1 }).catch(() => null);
  if (bounce?.threads[0]) return `bounced: ${copy} holds a delivery failure naming it (thread ${bounce.threads[0].threadId}).`;
  if (!bounce) return null;
  return `its copy reached ${copy} through the relay (thread ${found.threadId}, filed under ${found.labelIds.join(", ") || "no label"}), and no bounce names it.`;
}
/** Queue.md 1219 for a MAIL_SEND being asked: a connected account's Send-as check; a From with no Gmail account goes only as a known company identity (public-host Exim). */
export async function approvedMailUnsendable(mail: Pick<MailCopilotService, "readableAccounts" | "draftUnsendable">, owner: string, draft: MailComposeInput,
  identitiesFile = NOUS_SENDER_IDENTITIES_FILE): Promise<string | null> {
  // An unreadable mailbox leaves a connected account to the send's own check.
  if (decisionMailRoute(owner, draft, await mail.readableAccounts(owner)) === "mailbox") return mail.draftUnsendable(owner, draft).catch(() => null);
  const known = await companyIdentity(draft.account, identitiesFile);
  return known ? null : `${draft.account} is no connected Gmail account and ${known === null ? "no company identity in ~/agent-workspace/nous/mail/sender-identities.json"
    : "sender-identities.json could not be read"}, so nothing could send it.`;
}
type CompanyIdentity = { address?: string; role?: string; vm_lab_f?: { forwardsTo?: string[] } };
/** `from`'s entry in sender-identities.json: null when it has none, undefined when the file cannot be read. */
async function companyIdentity(from: string, file: string): Promise<CompanyIdentity | null | undefined> {
  const catalog = await readFile(file, "utf8").then((text) => JSON.parse(text) as { addresses?: CompanyIdentity[] }).catch(() => undefined);
  return catalog && (catalog.addresses?.find((entry) => entry.address?.toLowerCase() === from.toLowerCase()) ?? null);
}
/** The address catalog (mail-sender-identity.md): which company address each counterpart knows us by. */
export const NOUS_SENDER_IDENTITIES_FILE = `${SPACE_AGENT_HOME}/agent-workspace/nous/mail/sender-identities.json`;
const EXIM_SEND = "~/agent-workspace/active/20261203-investor-applications/send/send.py";
/** Queue.md 4/12 (Nous composed "from" space_owner@spaceapp.example 2/12, founders@nouscloud.example 3/12): why a From that is no connected mailbox is refused, and the
 * public-host Exim step for a known company identity. The From is never changed (lessons-sender-from-thread-mailbox, lessons-e2b-from-address). */
async function unconnectedFrom(from: string, accounts: string[], args: Args<"space_mail_compose">, file: string,
  pick: { from: string | null; reason: string; candidates: string[] } | null): Promise<string> {
  // A known identity reaches here only when resolveSender named another address: that pick is the next step, and one line names this From's own path.
  const known = await companyIdentity(from, file);
  const route = known ? ` ${from} itself sends only through public-host Exim (${known.role ?? "company address"} in sender-identities.json), to a counterpart that knows us by it.`
    : ` ${await companyRoute(from, args, file)}`;
  return `${from} is not a connected Gmail account (Gmail sends only from ${accounts.join(", ") || "none"}), and Nous never changes a From. Nothing written: no draft, no decision.${senderPick(from, accounts, args.to, pick)}${route}`;
}
/** How company mail from `from` leaves: the public-host Exim step for a known identity in sender-identities.json, else where to look it up. */
async function companyRoute(from: string, args: Args<"space_mail_compose">, file: string): Promise<string> {
  const known = await companyIdentity(from, file);
  if (!known) return `Company mail leaves from the address the counterpart knows us by: look it up in ~/agent-workspace/nous/mail/sender-identities.json`
    + ` (${known === null ? `${from} is not in it` : "it could not be read"}) and send through the public-host Exim route (${EXIM_SEND}), never SMTP2GO or a Gmail account.`;
  return `${from} is a known identity in ~/agent-workspace/nous/mail/sender-identities.json (${known.role ?? "company address"}); company mail goes through public-host Exim, not SMTP2GO or a Gmail account. `
    + `Next step: compose it again with account "${from}"; on the operator's yes Space sends it through public-host Exim.`;
}
/** Queue.md 4/12 (founders@nouscloud.example refused 3/12 with no pick named): the sender resolveSender chose for these recipients, and how to use it. */
function senderPick(from: string, accounts: string[], to: string[], pick: { from: string | null; reason: string; candidates: string[] } | null): string {
  if (!pick) return " (resolveSender could not be asked.)";
  const lead = ` For ${to.join(", ")} resolveSender`;
  if (!pick.from) return `${lead} chose no sender: ${pick.reason}${pick.candidates.length ? ` Candidates: ${pick.candidates.join(", ")}.` : ""}`;
  const connected = accounts.find((email) => email.toLowerCase() === pick.from!.toLowerCase());
  const use = connected ? `compose again with account "${connected}".` : pick.from.toLowerCase() === from.toLowerCase() ? "that is this From." : `use ${pick.from}, not ${from}.`;
  return `${lead} chose ${pick.from} (${pick.reason}): ${use}`;
}
const fold = (name: string) => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Nous's mail writes (plan pmNfryW0N_6D step 1, operator 30/11 «τωρα διαβζει μονο εμαιλ»): compose (a preview and the MAIL_SEND action the operator
 * approves; Nous never sends on its own), organize a thread, and file an attachment in Agent Files, where the Nous app previews it.
 */
export function mailToolHandlers(deps: Pick<NousToolDeps, "mail" | "agentFiles" | "rooms" | "sharedFiles">, identitiesFile = NOUS_SENDER_IDENTITIES_FILE,
  operatorOrder: (ctx: NousToolContext, messageId: string | undefined, act: OrderedAct) => Promise<{ id: string } | null> = async () => null) {
  return {
    async space_mail_compose(args: Args<"space_mail_compose">, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.mail) return fail("Mail is unavailable");
      const accounts = await deps.mail.accounts?.(ctx.owner);
      const account = accounts?.find((email) => email.toLowerCase() === args.account.toLowerCase()) ?? args.account;
      const mail = { account, to: args.to, cc: args.cc ?? [], bcc: args.bcc ?? [], subject: args.subject, text: args.text,
        ...(args.threadId ? { threadId: args.threadId } : {}), ...(args.inReplyToMessageId ? { inReplyToMessageId: args.inReplyToMessageId } : {}) };
      const transport = decisionMailRoute(ctx.owner, mail, accounts ?? [account]);
      const pick = transport === "lookup-company" ? await deps.mail.sender?.(ctx.owner, mail).catch(() => null) ?? null : null;
      // Operator nous_msg:1d430271: a known company identity with no Gmail account, unless the counterpart knows us by another address, is composed like
      // any mail; its approved MAIL_SEND goes through public-host Exim.
      const agrees = !pick || (pick.from ? pick.from.toLowerCase() === args.account.toLowerCase() : !pick.candidates.length);
      const company = transport !== "mailbox" && agrees ? await companyIdentity(args.account, identitiesFile) : null;
      if (transport !== "mailbox" && !company) {
        const refusal = fail(`${args.account} is not a connected account`, await unconnectedFrom(args.account, accounts ?? [], args, identitiesFile, pick));
        // Daily Nous errors 4/12 13:53Z (space_owner@nouscloud.example to Huawei, resolveSender: space_owner@spaceapp.example, composed next): an answer naming the From that goes is a gate.
        const next = pick?.from && pick.from.toLowerCase() !== args.account.toLowerCase() ? pick.from : null;
        const usable = next && (accounts?.some((email) => email.toLowerCase() === next.toLowerCase()) || await companyIdentity(next, identitiesFile));
        return usable ? { ...refusal, refused: true } : refusal;
      }
      // Queue.md 3/12 (metric:tool:space_mail_compose): the preview names the From the send uses, and a mail that cannot go is refused before any draft.
      const route = company ? null : await deps.mail.sendsFrom?.(ctx.owner, mail).catch(() => null);
      if (route?.unsendable) {
        // Queue.md 3/12 REVIEW (metric:tool:space_mail_compose): name the account that is the needed From, else its company route, never only "add Send mail as".
        const own = route.need ? accounts?.find((email) => email.toLowerCase() === route.need!.toLowerCase() && email !== account) : undefined;
        const next = own ? ` ${own} is a connected account: compose again with account "${own}".` : route.need ? ` ${await companyRoute(route.need, args, identitiesFile)}` : "";
        const refusal = fail(`${account} cannot send this mail`, `${route.unsendable} Nothing written: no draft, no decision.${next}`);
        // Daily Nous errors 6/12 04:22Z (civo.com via space_mailbox_1@gmail.com, composed next from space_owner@spaceapp.example): an answer naming the From that goes is a gate.
        return own || (route.need && await companyIdentity(route.need, identitiesFile)) ? { ...refusal, refused: true } : refusal;
      }
      const from = route?.from ?? account;
      let draft = "";
      if (args.saveDraft && company) draft = `\nNo Gmail draft: ${account} has no Gmail account.`;
      else if (args.saveDraft) {
        if (!deps.mail.draft) return fail("Drafts are unavailable");
        draft = `\nSaved as Gmail draft ${(await deps.mail.draft(ctx.owner, mail)).draftId} in ${account}'s Drafts.`;
      }
      const action: NousDecisionAction = { type: "MAIL_SEND", mail };
      const via = company ? ` (public-host Exim, copy to ${company.vm_lab_f?.forwardsTo?.[0] ?? EXIM_COPY})` : from.toLowerCase() === account.toLowerCase() ? "" : ` (Send mail as of ${account})`;
      const preview = [`From: ${from}${via}`, `To: ${mail.to.join(", ")}`, ...(mail.cc.length ? [`Cc: ${mail.cc.join(", ")}`] : []), ...(mail.bcc.length ? [`Bcc: ${mail.bcc.join(", ")}`] : []),
        `Subject: ${mail.subject || "(no subject)"}`, ...(mail.threadId ? [`In thread ${mail.threadId}${mail.inReplyToMessageId ? `, answering ${mail.inReplyToMessageId}` : ""}`] : []), "", mail.text].join("\n");
      return { ok: true, display: `Wrote a mail to ${mail.to.join(", ").slice(0, 80)}${draft ? " (draft saved)" : ""}`,
        result: `NOT sent. The mail as it leaves:\n${preview}\n${draft}\nTo send it, ask the operator once with space_ask_operator {"category": "EXTERNAL", "action": ${JSON.stringify(action)}, ...}: `
          + "the card shows this mail and Space sends it on their yes; never say it was sent before that decision is APPROVED with its outcome." };
    },
    async space_mail_modify(args: Args<"space_mail_modify">, ctx: NousToolContext): Promise<NousToolOutcome> {
      if (!deps.mail?.modify) return fail("Mail organizing is unavailable");
      if (["label", "unlabel", "move"].includes(args.action) && !args.labels?.length) return { ...fail(`${args.action} needs labels`, `Give "labels" (Gmail label names or ids) for ${args.action}. Nothing changed.`), refused: true };
      // The message names a mail by its subject or sender, never by its thread id.
      const thread = args.operatorMessageId ? await deps.mail.read(ctx.owner, args.account, args.threadId).catch(() => null) : null;
      const ordered = Boolean(thread && await operatorOrder(ctx, args.operatorMessageId, { tool: "space_mail_modify", account: args.account, action: args.action, labels: args.labels,
        subject: thread.subject, from: thread.messages.map((message) => message.from) }));
      // 13/12 08:19Z: an INBOX turn trashed three drafts on its own judgement; a mail that turn read could ask for the same.
      const trashing = args.action === "trash" || args.labels?.some((label) => label.toUpperCase() === "TRASH");
      if (trashing && !ordered && ctx.turn && ctx.turn.reason !== "OPERATOR" && ctx.turn.reason !== "DECISION") {
        return { ...fail("Not trashed: the operator did not ask for it", "Nothing changed. In a turn the operator did not start, mail goes to the Trash only on their own message: "
          + "give its id as operatorMessageId, or ask them with space_ask_operator. Archive needs neither."), refused: true };
      }
      await deps.mail.modify(ctx.owner, args.threadId, { account: args.account, action: args.action, ...(args.labels ? { labelIds: args.labels } : {}) }, ordered);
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
