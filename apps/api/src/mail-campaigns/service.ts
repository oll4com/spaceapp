import { createHash, randomUUID } from "node:crypto";
import { consumerMailDomain, mailAddressDomain, mailSenderCapsSchema, mailAttachmentInfo, mailTemplateContentSchema, mailTemplateFingerprintInput, mailTemplateVariablesUsed, renderMailTemplate,
  type MailCampaignEvent, type MailCampaignEventType, type MailDeliveryReport, type MailListCreate, type MailMadeBy, type MailSenderCreate, type MailSenderUpdate, type MailSuppressionInput, type MailEgressRouteCreate, type MailEgressRouteUpdate,
  type MailTemplateContent, type MailTemplateCreate, type NotificationRaiseInput } from "@space/contracts";
import type { MailCampaignsRepository, MailListPatch } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError } from "@space/runtime";
import { contactsFromCsv, contactsFromRows, contactsFromText, type CsvColumns, type ParsedContacts } from "./import.js";
import { sanitizeTemplateHtml } from "./template-html.js";
import { mailSite } from "./site.js";
import type { MailTransports } from "./transports.js";
import { createCampaignEngine, type CampaignEngineDeps } from "./campaigns.js";
import { encodeHeader, mailbox, readUnsubscribeToken, wrap } from "./mime.js";
import { checkContactHealth, createDomainCheck } from "./health.js";
import { systemDns } from "./lab.js";
import { parseCampaignSignal, type CampaignSignal } from "./signals.js";
import { mailVmMaildirs, type MailVmSignals } from "./vm_lab_f-signals.js";
import type { TextClassify } from "../text-classifier.js";

// Mail Campaigns (plan clipboard:IJ2ovfLg1Lbw): templates, lists, contacts and suppressions for the operator, Nous and every agent.
// Nothing here sends mail; campaigns, the approval gate and the sender job build on it.

export interface MailCampaignsServiceOptions {
  repository: MailCampaignsRepository;
  /** Sender routes (Gmail, Workspace delegation, SMTP); absent in tests that send nothing. */
  transports?: MailTransports;
  now?(): string;
  /** The people a connected Gmail account wrote to in the last days (read only), for a CONTACT list. */
  mailboxCorrespondents?(owner: string, account: string, days: number): Promise<Array<{ name: string; address: string }>>;
  /** A Mail Copilot thread's participants (Gmail, read only), for "add this thread's people to a list". */
  threadParticipants?(owner: string, account: string, threadId: string): Promise<Array<{ name: string; address: string }>>;
  /** public-host's (Hestia) mailboxes and one-click queues, read by the health job hourly; absent where the API has no key for public-host (dev, tests). */
  vm_lab_f?: MailVmSignals;
  /** The API log: one line per public-host read. */
  log?: { info(details: unknown, message: string): void; warn(details: unknown, message: string): void };
  /** The 3.2 classifier: whether a reply to our mail asks to stop (Φ3 (8)); absent, every reply is unsure and raises a card. */
  classify?: TextClassify;
  /** The room stream learns that the owner's campaign data changed (ids only). */
  changed?(owner: string, event: MailCampaignEvent): void;
  /** Campaigns: review cards, the Mail Copilot pane they show in, the owner's own seed mailboxes, unsubscribe tokens. */
  campaigns?: Pick<CampaignEngineDeps, "notify" | "mailPane" | "ownMailboxes" | "unsubscribeKey" | "unsubscribeBase" | "unsubscribeBases" | "dns" | "seedMessage" | "coversApproval" | "trackingRelay" | "trackingRelays">;
}

export type ImportSource = { csv: string; columns?: CsvColumns; overwrite?: boolean } | { text: string } | { rows: Array<{ address: string; name?: string; attributes?: Record<string, string> }>; overwrite?: boolean }
  | { thread: { account: string; threadId: string } };
export interface ImportResult { received: number; invalid: number; duplicates: number; suppressed: number; added: number; alreadyMembers: number }

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const REPLY_KINDS = ["OPT_OUT", "OTHER"] as const;

/** A template's content cleaned for sending, with every variable it uses declared. */
export function prepareTemplate(raw: MailTemplateContent): { content: MailTemplateContent; fingerprint: string } {
  const content = mailTemplateContentSchema.parse({ ...raw, html: sanitizeTemplateHtml(raw.html) });
  const declared = new Set(content.variables.map((variable) => variable.name));
  const undeclared = mailTemplateVariablesUsed(content).filter((name) => !declared.has(name));
  if (undeclared.length) throw new SpaceConflictError(`Declare the template's variables: ${undeclared.map((name) => `{{${name}}}`).join(", ")} (variables: [{name, default, required}]).`);
  return { content, fingerprint: sha256(mailTemplateFingerprintInput(content)) };
}

export function createMailCampaignsService(options: MailCampaignsServiceOptions) {
  const { repository } = options;
  const now = options.now ?? (() => new Date().toISOString());
  const receives = createDomainCheck(options.campaigns?.dns ?? systemDns());
  /** Gmail message ids already read per sender (bounded), so a pass reads each message once. */
  const seenGmail = new Map<string, Set<string>>();
  /** Per sender, each thread of its last pass with the historyId it was read at and its message ids (CPU plan 4.4). */
  const threadsGmail = new Map<string, Map<string, { historyId: string; ids: string[] }>>();
  const bouncesRead = new Set<string>();
  let mailVmReadAt = 0;
  const MAIL_VM_EVERY_MS = 60 * 60_000; // hourly: the pane task it replaced ran every 6 h, and signals ignore repeats
  /**
   * Every thread a Gmail search finds (every page), each message not in `seen` read once; returns the message ids it saw. A thread in
   * `known` whose historyId has not changed since is not read again (its messages are the same); `known` keeps only this pass's threads.
   */
  async function readMailbox(owner: string, address: string, gmail: NonNullable<Awaited<ReturnType<MailTransports["gmailFor"]>>>, q: string, seen: Set<string>,
    known = new Map<string, { historyId: string; ids: string[] }>()) {
    const window = new Set<string>();
    const ids: string[] = [];
    const historyIds = new Map<string, string>();
    for (let pageToken: string | null = null, first = true; first || pageToken; first = false) {
      const page: { ids: string[]; nextPageToken: string | null; historyIds?: Map<string, string> } = await gmail.listThreads({ q, maxResults: 100, ...(pageToken ? { pageToken } : {}) })
        .catch(() => ({ ids: [] as string[], nextPageToken: null }));
      ids.push(...page.ids);
      for (const [threadId, historyId] of page.historyIds ?? []) historyIds.set(threadId, historyId);
      pageToken = page.nextPageToken;
    }
    const listed = new Set(ids);
    for (const threadId of known.keys()) if (!listed.has(threadId)) known.delete(threadId);
    for (const threadId of ids) {
      const historyId = historyIds.get(threadId);
      const cached = known.get(threadId);
      if (historyId && cached?.historyId === historyId) {
        for (const id of cached.ids) window.add(id);
        continue;
      }
      const thread = await gmail.thread(threadId, "metadata").catch(() => null);
      const messageIds = ((thread?.messages as Array<{ id?: string }> | undefined) ?? []).flatMap((message) => message.id ? [message.id] : []);
      // The historyId listed before this read: a change after it gives the next pass another historyId, so the thread is read again.
      if (thread && historyId) known.set(threadId, { historyId, ids: messageIds });
      else known.delete(threadId);
      for (const messageId of messageIds) {
        if (!seen.has(messageId)) {
          const raw = await gmail.message(messageId, "raw").catch(() => null);
          // A read that failed (Gmail's per-user rate limit, 4/12) stays unseen and its thread uncached, so the next pass reads it again.
          if (typeof raw?.raw !== "string") { known.delete(threadId); continue; }
          seen.add(messageId);
          await signals(owner, [Buffer.from(raw.raw, "base64url")], `mailbox ${address}`);
        }
        window.add(messageId);
      }
    }
    return window;
  }
  /**
   * Bounce notices: the messages matching `q` (every page), each not in `seen` read raw once; returns the ids read or seen. Lists messages, not
   * threads: a thread read (10 units) per notice was half the boot-minute calls Gmail refused on stable (13/12 08:05Z and 09:37Z, 80 of 208 and 76 of 166).
   */
  async function readNotices(owner: string, address: string, gmail: NonNullable<Awaited<ReturnType<MailTransports["gmailFor"]>>>, q: string, seen: Set<string>) {
    const listed = new Set<string>();
    for (let pageToken: string | null = null, first = true; first || pageToken; first = false) {
      const page: { ids: string[]; nextPageToken: string | null } = await gmail.listMessages({ q, maxResults: 100, ...(pageToken ? { pageToken } : {}) })
        .catch(() => ({ ids: [] as string[], nextPageToken: null }));
      for (const id of page.ids) listed.add(id);
      pageToken = page.nextPageToken;
    }
    const window = new Set<string>();
    for (const messageId of listed) {
      if (!seen.has(messageId)) {
        const raw = await gmail.message(messageId, "raw").catch(() => null);
        // A read that failed (Gmail's per-user rate limit, 4/12) stays out of the returned set, so the next pass reads it again.
        if (typeof raw?.raw !== "string") continue;
        seen.add(messageId);
        await signals(owner, [Buffer.from(raw.raw, "base64url")], `mailbox ${address}`);
      }
      window.add(messageId);
    }
    return window;
  }
  async function applySignal(owner: string, signal: CampaignSignal, source: string) {
    let applied = 0;
    if (signal.kind === "UNSUBSCRIBE" && !signal.messageIds.length) {
      const contact = signal.from ? await repository.getContact(owner, signal.from) : null;
      if (!contact) return 0;
      await repository.updateContactHealth(owner, contact.id, { health: "UNSUBSCRIBED", reasons: ["sent the unsubscribe mail"] });
      await repository.addSuppressions(owner, [{ pattern: contact.address, reason: "UNSUBSCRIBE", source, note: "mailto unsubscribe" }]);
      await event(owner, "HEALTH", `${contact.address} unsubscribed by mail (${source}).`, { contactId: contact.id });
      return 1;
    }
    if ((signal.kind === "HARD_BOUNCE" || signal.kind === "SOFT_BOUNCE") && (signal.recipient || signal.originalRecipient)
      && !(await Promise.all(signal.messageIds.map((id) => repository.findSendByMessageId(owner, id)))).some(Boolean)) return bounceByRecipient(owner, signal, source);
    // A reply's own first lines go to the classifier once, as data, and only when they answer one of our sends (Φ3 (8), plan 3.2).
    let replyKind: (typeof REPLY_KINDS)[number] | "UNSURE" | undefined;
    for (const messageId of signal.messageIds) {
      const send = await repository.findSendByMessageId(owner, messageId);
      const contact = send ? await repository.getContact(owner, send.contactId) : null;
      if (!send || !contact) continue;
      const at = now();
      if (signal.kind === "HARD_BOUNCE") {
        if (contact.health === "BOUNCED" && send.bounce?.kind === "HARD") continue;
        await repository.updateSend(owner, send.campaignId, send.contactId, { bounce: { at, kind: "HARD", code: signal.status } });
        await repository.updateContactHealth(owner, contact.id, { health: "BOUNCED", reasons: [`hard bounce ${signal.status}`] });
        await repository.addSuppressions(owner, [{ pattern: contact.address, reason: "HARD_BOUNCE", source, note: `${signal.status} from ${send.campaignId}` }]);
      } else if (signal.kind === "SOFT_BOUNCE") {
        if (send.bounce) continue;
        await repository.updateSend(owner, send.campaignId, send.contactId, { bounce: { at, kind: "SOFT", code: signal.status } });
        // A second delay (another send) means the mailbox does not take our mail: INVALID; the first one is RISKY with its note.
        const soft = contact.softBounces + 1;
        const sendable = contact.health === "VALID" || contact.health === "UNKNOWN" || contact.health === "RISKY";
        await repository.updateContactHealth(owner, contact.id, { health: sendable ? (soft >= 2 ? "INVALID" : "RISKY") : contact.health,
          reasons: sendable ? [soft >= 2 ? `${soft} delivery delays, last ${signal.status}` : `delivery delayed ${signal.status}`] : contact.healthReasons, softBounces: soft });
      } else if (signal.kind === "COMPLAINT") {
        await repository.updateSend(owner, send.campaignId, send.contactId, { complainedAt: at });
        await repository.updateContactHealth(owner, contact.id, { health: "COMPLAINED", reasons: ["marked our mail as spam"] });
        await repository.addSuppressions(owner, [{ pattern: contact.address, reason: "COMPLAINT", source, note: send.campaignId }]);
      } else if (signal.kind === "UNSUBSCRIBE" || (signal.kind === "REPLY" && (replyKind ??= await askReply(signal.text)) === "OPT_OUT")) {
        await repository.updateSend(owner, send.campaignId, send.contactId, { unsubscribedAt: at, repliedAt: at });
        await repository.updateContactHealth(owner, contact.id, { health: "UNSUBSCRIBED", reasons: ["replied asking to stop"] });
        await repository.addSuppressions(owner, [{ pattern: contact.address, reason: "UNSUBSCRIBE", source, note: `reply to ${send.campaignId}` }]);
      } else {
        await repository.updateSend(owner, send.campaignId, send.contactId, { repliedAt: at });
        await repository.updateContactHealth(owner, contact.id, { health: contact.health === "UNKNOWN" || contact.health === "RISKY" ? "VALID" : contact.health,
          reasons: contact.health === "UNKNOWN" || contact.health === "RISKY" ? ["replied to our mail"] : contact.healthReasons, engagedAt: at });
        if (replyKind === "UNSURE") await unsureReply(owner, send.campaignId, contact, messageId);
      }
      applied++;
    }
    const kind = replyKind === "OPT_OUT" ? "UNSUBSCRIBE" : signal.kind;
    if (applied) await event(owner, "HEALTH", `${kind.replace("_", " ").toLowerCase()} for ${applied} send${applied === 1 ? "" : "s"} (${source}).`, { kind });
    return applied;
  }
  async function askReply(text: string): Promise<(typeof REPLY_KINDS)[number] | "UNSURE"> {
    const answer = text ? await options.classify?.({ question: "Does this reply to our marketing mail ask us to stop mailing them (unsubscribe, remove me, no thanks)?", kinds: REPLY_KINDS, text }) : null;
    return answer && answer.confidence >= 0.8 ? answer.kind : "UNSURE";
  }
  /** A reply the classifier could not judge: it counts as engagement and suppresses nothing, and the card asks whether it was an opt-out. */
  async function unsureReply(owner: string, campaignId: string, contact: { id: string; address: string }, messageId: string) {
    const notify = options.campaigns?.notify;
    if (!notify) return;
    const where = await options.campaigns?.mailPane?.(owner) ?? null;
    await notify.raise({ ownerUserId: owner, roomId: where?.roomId ?? null, paneId: where?.id ?? null, source: "MAIL_COPILOT", kind: "CAMPAIGN_REPLY_UNSURE", severity: "ATTENTION",
      title: `Does ${contact.address}'s reply ask to stop our mail?`,
      body: `Space could not tell whether ${contact.address}'s reply to a campaign asks to stop. If it does, add the address to the do-not-mail list (reason UNSUBSCRIBE).`,
      link: where ? { roomId: where.roomId, paneId: where.id, target: `campaign:${campaignId}` } : {}, dedupeKey: `mail-copilot:campaign-reply:${campaignId}:${contact.id}`,
      payload: { campaignId, contactId: contact.id, address: contact.address, messageId }, telegram: null } as NotificationRaiseInput);
  }
  /**
   * A bounce that names none of our sends (mail sent outside a campaign, or a DSN that does not quote our Message-ID), applied by its failed
   * recipient, only to an address that is already a contact. Hard: BOUNCED and on the do-not-mail list; a 5.7.x policy rejection: RISKY
   * with its note; a delay counts once by the notice's own id (kept on the contact, so a full mailbox pass after a restart counts nothing
   * again): the first RISKY, the second distinct one INVALID (Nous 6/11, eco-led). Idempotent.
   */
  async function bounceByRecipient(owner: string, signal: Extract<CampaignSignal, { kind: "HARD_BOUNCE" | "SOFT_BOUNCE" }>, source: string) {
    const contact = (signal.recipient ? await repository.getContact(owner, signal.recipient) : null)
      ?? (signal.originalRecipient ? await repository.getContact(owner, signal.originalRecipient) : null);
    if (!contact) return 0;
    const via = signal.recipient && signal.recipient !== contact.address ? `forwarded to ${signal.recipient}` : "by recipient";
    // 5.7.x is a policy or integrity rejection of that message (public-host's DSNs of 6/11: 5.7.7), not a mailbox that does not exist: RISKY.
    const policy = /^5\.7\./.test(signal.status);
    if (signal.kind === "HARD_BOUNCE" && !policy) {
      if (contact.health === "BOUNCED") return 0;
      await repository.updateContactHealth(owner, contact.id, { health: "BOUNCED", reasons: [`hard bounce ${signal.status}`] });
      await repository.addSuppressions(owner, [{ pattern: contact.address, reason: "HARD_BOUNCE", source, note: `${signal.status} ${via}` }]);
    } else if (policy) {
      if (contact.health !== "VALID" && contact.health !== "UNKNOWN") return 0;
      await repository.updateContactHealth(owner, contact.id, { health: "RISKY", reasons: [`rejected by policy ${signal.status}`] });
    } else {
      if (contact.health !== "VALID" && contact.health !== "UNKNOWN" && contact.health !== "RISKY") return 0;
      const delays = await repository.addDelayNotice(owner, contact.id, signal.noticeId);
      if (delays === null) return 0;
      await repository.updateContactHealth(owner, contact.id, delays >= 2
        ? { health: "INVALID", reasons: [`${delays} delivery delays, last ${signal.status}`] } : { health: "RISKY", reasons: [`delivery delayed ${signal.status}`] });
    }
    const after = await repository.getContact(owner, contact.id);
    await event(owner, "HEALTH", `${contact.address}: ${signal.kind === "HARD_BOUNCE" && !policy ? `hard bounce ${signal.status}, now BOUNCED and not mailed again` : `${policy ? "rejected by policy" : "delivery delayed"} ${signal.status}, now ${after?.health ?? "RISKY"}`} (${source}).`, { kind: signal.kind, contactId: contact.id });
    return 1;
  }
  async function checkHealth(owner: string, contacts: Awaited<ReturnType<MailCampaignsRepository["contactsDueForCheck"]>>) {
    const changed: Record<string, number> = {};
    for (const contact of contacts) {
      const result = await checkContactHealth(contact, receives);
      await repository.updateContactHealth(owner, contact.id, { health: result.health, reasons: result.reasons.length ? result.reasons : contact.healthReasons });
      if (result.health !== contact.health) changed[result.health] = (changed[result.health] ?? 0) + 1;
    }
    if (Object.keys(changed).length) await event(owner, "HEALTH", `Health checked for ${contacts.length} address${contacts.length === 1 ? "" : "es"}: ${Object.entries(changed).map(([health, count]) => `${count} now ${health}`).join(", ")}.`, { changed });
    return { checked: contacts.length, changed };
  }
  /** Raw messages from a sender's mailbox (bounces, complaints, replies): only those naming our own Message-IDs change anything. */
  async function signals(owner: string, raws: Buffer[], source: string) {
    const outcome = { read: raws.length, ours: 0, applied: 0 };
    for (const raw of raws) {
      const signal = parseCampaignSignal(raw);
      if (!signal) continue;
      outcome.ours++;
      outcome.applied += await applySignal(owner, signal, source);
    }
    return outcome;
  }
  const engine = createCampaignEngine({ repository, transports: options.transports, now, event: (...args) => event(...args), unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, classify: options.classify, ...options.campaigns });

  async function event(owner: string, type: MailCampaignEventType, message: string, payload: Record<string, unknown> = {}, campaignId: string | null = null) {
    const row = await repository.addEvent({ ownerUserId: owner, campaignId, type, message: message.slice(0, 2000), payload });
    options.changed?.(owner, row);
    return row;
  }
  async function contactOwner(contactId: string) {
    for (const owner of await repository.contactOwners()) if (await repository.getContact(owner, contactId)) return owner;
    return null;
  }
  async function template(owner: string, id: string) {
    const found = await repository.getTemplate(owner, id);
    if (!found) throw new SpaceNotFoundError(`Mail template ${id} was not found.`);
    return found;
  }
  async function list(owner: string, id: string) {
    const found = await repository.getList(owner, id);
    if (!found) throw new SpaceNotFoundError(`Mail list ${id} was not found.`);
    return found;
  }
  async function templateView(owner: string, id: string, version?: number) {
    const row = await template(owner, id);
    const content = await repository.getTemplateVersion(owner, id, version ?? row.currentVersion);
    if (!content) throw new SpaceNotFoundError(`Version ${version} of mail template ${id} was not found.`);
    const versions = (await repository.listTemplateVersions(owner, id)).map(({ version: number, fingerprint, madeBy, createdAt }) => ({ version: number, fingerprint, madeBy, createdAt }));
    // Readers get each file's name, type and size; the bytes stay on the server (they can be most of a megabyte).
    return { template: row, version: { ...content, attachments: content.attachments.map(mailAttachmentInfo) }, versions };
  }
  function parse(source: ImportSource): ParsedContacts | null {
    try {
      if ("csv" in source) return contactsFromCsv(source.csv, source.columns);
      if ("text" in source) return contactsFromText(source.text);
      if ("rows" in source) return contactsFromRows(source.rows);
      return null;
    } catch (error) { throw new SpaceConflictError(error instanceof Error ? error.message : String(error)); }
  }

  const api = {
    ...engine,
    signals,
    /** DMARC aggregate and TLS-RPT reports (plan vxtgxdSGE586 step 6a/6b) that scripts/space-mail-dmarc.mjs --save read on public-host: class-B checks, each report once. */
    async deliveryReports(owner: string, reports: MailDeliveryReport[]) {
      const known = new Set((await repository.listChecks(owner, {})).map((check) => check.fingerprint));
      let stored = 0;
      for (const report of reports) {
        const fingerprint = createHash("sha256").update(`${report.kind}|${report.org}|${report.id}`).digest("hex");
        if (known.has(fingerprint)) continue;
        known.add(fingerprint);
        // DMARC: messages that passed neither aligned DKIM nor SPF; TLS: failed sessions.
        const [total, failed] = report.kind === "dmarc"
          ? [report.records.reduce((n, r) => n + r.count, 0), report.records.reduce((n, r) => n + (r.dkim !== "pass" && r.spf !== "pass" ? r.count : 0), 0)]
          : [report.policies.reduce((n, p) => n + p.ok + p.failed, 0), report.policies.reduce((n, p) => n + p.failed, 0)];
        await repository.addCheck({ ownerUserId: owner, campaignId: null, senderId: null, kind: report.kind === "dmarc" ? "DMARC_REPORT" : "TLS_REPORT",
          status: failed ? "FAIL" : "PASS", score: total ? Math.round(100 * (total - failed) / total) : null, details: report, fingerprint });
        stored++;
      }
      return { received: reports.length, stored };
    },
    /** Check now: a list's members, given contacts, or (default) the owner's 200 checked longest ago (the rest follow on the job's passes). */
    async checkHealth(owner: string, scope: { listId?: string; contactIds?: string[] }) {
      const contacts = scope.listId ? await repository.listContacts(owner, { listId: scope.listId })
        : scope.contactIds ? (await Promise.all(scope.contactIds.map((id) => repository.getContact(owner, id)))).filter((row) => row !== null)
          : await repository.contactsDueForCheck(owner, now(), 200);
      return checkHealth(owner, contacts);
    },
    /** The health job's pass (instance job mail-campaign-health, every 10 minutes): SMTP senders' bounce notices, due contacts (30 days), then Gmail senders' mailboxes. */
    async healthTick() {
      const monthAgo = new Date(Date.parse(now()) - 30 * 86_400_000).toISOString();
      for (const owner of await repository.contactOwners()) {
        const senders = await repository.listSenders(owner);
        const smtpPaths = new Set(senders.flatMap((sender) => sender.config.route === "SMTP" && options.transports?.returnPath ? [options.transports.returnPath(sender).toLowerCase()] : []));
        // SMTP senders (operator 29/11): the relay (public-host Exim -> Hetzner postfix-out; SMTP2GO retired 3/12) sends bounce notices to the Return-Path, whose domain forwards to a connected Gmail.
        // Read what reached those addresses there; signals apply only to our sends and contacts, so another account's mail changes nothing.
        // Read first (4/12): the Gmail senders' backfill below outlasted the API's 4-20 min restarts, so day 6's bounces never reached the 2 % pause.
        if (smtpPaths.size) for (const { address, gmail } of await options.transports?.connectedGmails?.(owner).catch(() => []) ?? []) {
          const key = `connected:${owner}:${address}`;
          const q = `in:anywhere -in:sent -in:drafts {${[...smtpPaths].map((path) => `to:${path}`).join(" ")}}`;
          // First pass after a start: a week (a health-job outage up to 7 days), then 3 days. Re-reading every notice ever at each start (13/12:
          // 128 of 135 space_mailbox_2 calls in the boot minute Gmail refused) changed nothing; the whole history: `space-mail-lab.mjs signals --days 3650`.
          const window = `${q} newer_than:${bouncesRead.has(key) ? 3 : 7}d`;
          bouncesRead.add(key);
          seenGmail.set(key, await readNotices(owner, address, gmail, window, seenGmail.get(key) ?? new Set()));
        }
        // Technical: each pass probes at most 300 addresses (DNS and SMTP of other people's servers); the rest are due on the next pass.
        const due = await repository.contactsDueForCheck(owner, monthAgo, 300);
        if (due.length) await checkHealth(owner, due);
        for (const sender of senders) {
          const gmail = await options.transports?.gmailFor(owner, sender)?.catch(() => null);
          if (!gmail) continue;
          // First pass after a start: a week of bounce notices (a health-job outage up to 7 days); the whole-history backfill of 6/11 ran
          // at every start since and changed nothing more (13/12, the same boot-minute pattern as the connected Gmail above); then 3 days.
          if (!bouncesRead.has(sender.id)) {
            await readNotices(owner, sender.address, gmail, "in:anywhere (from:mailer-daemon OR from:postmaster) newer_than:7d", new Set());
            bouncesRead.add(sender.id);
          }
          const known = threadsGmail.get(sender.id) ?? new Map<string, { historyId: string; ids: string[] }>();
          threadsGmail.set(sender.id, known);
          seenGmail.set(sender.id, await readMailbox(owner, sender.address, gmail, "newer_than:3d -in:sent -in:drafts", seenGmail.get(sender.id) ?? new Set(), known));
        }
      }
      // Operator 13/12 (was pane tasks _Q4daX-78-rt, M_omYacyxNFD): public-host's catch-all and SMTP senders' Hestia mailboxes, then the one-click
      // tokens; the claimed queue is deleted only after Space took every token. A first pass after a start reads a week, then a day.
      if (options.vm_lab_f && Date.parse(now()) - mailVmReadAt >= MAIL_VM_EVERY_MS) {
        const days = mailVmReadAt ? 1 : 7;
        const tokens = new Map<string, Set<string>>();
        let messages = 0;
        // One line per read, success or failure (operator 13/12): the proof that replaced the old pane task.
        try {
          for (const owner of await repository.contactOwners()) {
            const maildirs = mailVmMaildirs(await repository.listSenders(owner));
            const read = await options.vm_lab_f.read(days, maildirs);
            messages += read.messages.length;
            if (read.messages.length) await signals(owner, read.messages, `public-host ${maildirs.map((maildir) => maildir.split("/").slice(4, 6).reverse().join("@")).join(", ")}`);
            for (const [domain, list] of read.tokens) tokens.set(domain, new Set([...(tokens.get(domain) ?? []), ...list]));
          }
          for (const [domain, list] of tokens) await this.unsubscribe([...list], `${domain} one-click`);
          await options.vm_lab_f.ack();
          mailVmReadAt = Date.parse(now());
          options.log?.info({ at: now(), days, messages, tokens: [...tokens.values()].reduce((sum, list) => sum + list.size, 0) }, "public-host read done.");
        } catch (error) {
          options.log?.warn({ at: now(), days, err: error }, "public-host read failed.");
          throw error;
        }
      }
    },
    /**
     * Unsubscribe tokens collected by the public one-click endpoint (or read from a List-Unsubscribe click): each valid one suppresses its
     * address everywhere, marks the contact UNSUBSCRIBED and the send. A forged or unknown token does nothing.
     */
    async unsubscribe(tokens: string[], source: string, feedback = "") {
      let done = 0;
      let invalid = 0;
      for (const token of tokens) {
        const parsed = readUnsubscribeToken(options.campaigns?.unsubscribeKey ?? Buffer.alloc(32), token);
        if (!parsed) invalid++;
        const campaignOwner = parsed ? await repository.campaignOwner(parsed.campaignId) : null;
        // A deleted campaign's delivered links still unsubscribe (REV1130-001): the signed token names the contact, whose owner is found through it.
        const owner = campaignOwner ?? (parsed ? await contactOwner(parsed.contactId) : null);
        const contact = owner && parsed ? await repository.getContact(owner, parsed.contactId) : null;
        if (!owner || !parsed || !contact) continue;
        const campaignId = campaignOwner ? parsed.campaignId : null; // events reference the campaign; a deleted one would fail the insert
        // The same click twice (or a page and a mail client's one-click) changes nothing more.
        if (contact.health === "UNSUBSCRIBED" && (await repository.suppressedAmong(owner, [contact.address])).size) {
          // the page's reason can follow a mail client's one-click: keep it in the feed
          if (feedback) await event(owner, "SUPPRESSION", `${contact.address} said why they left (${source}): ${feedback}`, { contactId: contact.id }, campaignId);
          done++; continue;
        }
        await repository.addSuppressions(owner, [{ pattern: contact.address, reason: "UNSUBSCRIBE", source, note: `campaign ${parsed.campaignId}${feedback ? ` · ${feedback}` : ""}` }]);
        await repository.updateContactHealth(owner, contact.id, { health: "UNSUBSCRIBED", reasons: [`unsubscribed from ${parsed.campaignId}`] });
        await repository.updateSend(owner, parsed.campaignId, contact.id, { unsubscribedAt: now() });
        await event(owner, "SUPPRESSION", `${contact.address} unsubscribed (${source}).${feedback ? ` ${feedback}` : ""}`, { contactId: contact.id }, campaignId);
        done++;
      }
      // invalid: not signed by this instance's key (forged, changed, or the other instance's: dev and stable keys differ).
      return { unsubscribed: done, ignored: tokens.length - done, invalid };
    },
    // ---- templates ----------------------------------------------------------------------------------
    async templates(owner: string, includeArchived = false) {
      const rows = await repository.listTemplates(owner, includeArchived);
      return Promise.all(rows.map(async (row) => {
        const version = await repository.getTemplateVersion(owner, row.id, row.currentVersion);
        return { ...row, subject: version?.subject ?? "", fingerprint: version?.fingerprint ?? null };
      }));
    },
    template: templateView,
    async createTemplate(owner: string, input: MailTemplateCreate, madeBy: MailMadeBy, paneId: string | null) {
      const { name, language, ...raw } = input;
      const { content, fingerprint } = prepareTemplate(raw);
      const created = await repository.createTemplate({ ownerUserId: owner, name, language, paneId, content, fingerprint, madeBy });
      await event(owner, "NOTE", `Template "${name}" created (version 1).`, { templateId: created.template.id, fingerprint });
      return { ...created, version: { ...created.version, attachments: created.version.attachments.map(mailAttachmentInfo) } };
    },
    /** A change to what recipients see is a new version (the old ones stay, a campaign keeps the one it names); a rename is not. */
    async updateTemplate(owner: string, id: string, patch: Partial<MailTemplateContent> & { name?: string }, madeBy: MailMadeBy) {
      const row = await template(owner, id);
      const { name, ...given } = patch;
      const contentPatch = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) as Partial<MailTemplateContent>;
      if (name && name !== row.name) await repository.updateTemplate(owner, id, { name });
      const current = (await repository.getTemplateVersion(owner, id, row.currentVersion))!;
      if (!Object.keys(contentPatch).length) return templateView(owner, id);
      const { content, fingerprint } = prepareTemplate({ subject: current.subject, preheader: current.preheader, html: current.html, text: current.text, variables: current.variables,
        attachments: current.attachments, ...contentPatch });
      if (fingerprint === current.fingerprint) return templateView(owner, id);
      const added = (await repository.addTemplateVersion(owner, id, { content, fingerprint, madeBy }))!;
      await event(owner, "NOTE", `Template "${added.template.name}" changed: version ${added.version.version}.`, { templateId: id, version: added.version.version, fingerprint });
      return templateView(owner, id);
    },
    async archiveTemplate(owner: string, id: string, archived: boolean) {
      await template(owner, id);
      return repository.updateTemplate(owner, id, { archivedAt: archived ? new Date().toISOString() : null });
    },
    /** The template with sample values; a variable without one shows as [name]. */
    async previewTemplate(owner: string, id: string, version: number | undefined, values: Record<string, string>) {
      const { version: content } = await templateView(owner, id, version);
      const filled = Object.fromEntries(content.variables.map((variable) => [variable.name, values[variable.name] ?? variable.default ?? `[${variable.name}]`]));
      return { version: content.version, fingerprint: content.fingerprint, ...renderMailTemplate(content, filled), attachments: content.attachments };
    },

    // ---- lists and contacts -------------------------------------------------------------------------
    async lists(owner: string, includeArchived = false) {
      const rows = await repository.listLists(owner, includeArchived);
      return Promise.all(rows.map(async (row) => ({ ...row, health: await repository.listHealth(owner, row.id) })));
    },
    async list(owner: string, id: string) { return { list: await list(owner, id), health: await repository.listHealth(owner, id) }; },
    async createList(owner: string, input: MailListCreate) {
      if ((await repository.listLists(owner, true)).some((row) => row.name.toLowerCase() === input.name.toLowerCase())) throw new SpaceConflictError(`A list named "${input.name}" exists.`);
      const created = await repository.createList({ ownerUserId: owner, ...input });
      await event(owner, "LIST", `List "${created.name}" created (${created.consentBasis}).`, { listId: created.id });
      return created;
    },
    async updateList(owner: string, id: string, patch: MailListPatch) {
      await list(owner, id);
      return repository.updateList(owner, id, patch);
    },
    async contacts(owner: string, filter: Parameters<MailCampaignsRepository["listContacts"]>[1]) {
      if (filter.listId) await list(owner, filter.listId);
      return repository.listContacts(owner, filter);
    },
    async contact(owner: string, idOrAddress: string) {
      const found = await repository.getContact(owner, idOrAddress.trim().toLowerCase().startsWith("mcontact:") ? idOrAddress.trim() : idOrAddress.trim().toLowerCase());
      if (!found) throw new SpaceNotFoundError(`Contact ${idOrAddress} was not found.`);
      const suppressed = (await repository.suppressedAmong(owner, [found.address])).size > 0;
      return { contact: found, suppressed, lastMailedAt: await repository.lastMailedAt(owner, found.id) };
    },
    /** Adds contacts to a list: invalid and suppressed addresses are left out and counted; known contacts keep their health. */
    async importContacts(owner: string, listId: string, source: ImportSource, by: string): Promise<ImportResult> {
      const target = await list(owner, listId);
      let parsed = parse(source);
      if (!parsed && "thread" in source) {
        if (!options.threadParticipants) throw new SpaceConflictError("Thread imports need the Mail Copilot.");
        const own = new Set((await repository.listSenders(owner)).map((sender) => sender.address).concat(source.thread.account.toLowerCase()));
        parsed = contactsFromRows((await options.threadParticipants(owner, source.thread.account, source.thread.threadId)).filter((person) => !own.has(person.address.toLowerCase())));
      }
      const { contacts, invalid, duplicates } = parsed!;
      const suppressedSet = await repository.suppressedAmong(owner, contacts.map((row) => row.address));
      const allowed = contacts.filter((row) => !suppressedSet.has(row.address));
      // overwrite: a corrected import replaces names and fields (merge fields such as a per-shop observation); otherwise known facts win.
      const upserted = await repository.upsertContacts(owner, allowed, "overwrite" in source && source.overwrite === true);
      const added = upserted.length ? await repository.addMembers(owner, listId, upserted.map((row) => row.id), by) : 0;
      const result: ImportResult = { received: contacts.length + invalid + duplicates, invalid, duplicates, suppressed: suppressedSet.size, added, alreadyMembers: upserted.length - added };
      await event(owner, "IMPORT", `Imported into "${target.name}": ${added} added, ${result.alreadyMembers} already there, ${invalid} invalid, ${suppressedSet.size} suppressed.`, { listId, ...result, by });
      return result;
    },
    /** Everyone a connected account wrote to (its sent mail) into a CONTACT list: people we already correspond with. */
    async importMailbox(owner: string, listId: string, input: { account: string; days: number }, by: string): Promise<ImportResult> {
      const target = await list(owner, listId);
      if (target.consentBasis !== "CONTACT") throw new SpaceConflictError(`Correspondents go only into a CONTACT list; "${target.name}" is ${target.consentBasis}.`);
      if (!options.mailboxCorrespondents) throw new SpaceConflictError("Mailbox imports need Google access on this server.");
      const own = new Set([input.account.toLowerCase(), ...(await repository.listSenders(owner)).map((sender) => sender.address)]);
      const people = (await options.mailboxCorrespondents(owner, input.account, input.days)).filter((person) => !own.has(person.address.toLowerCase()));
      return api.importContacts(owner, listId, { rows: people.map((person) => ({ address: person.address, name: person.name })) }, `${by} (sent mail of ${input.account}, ${input.days} days)`);
    },
    async removeMembers(owner: string, listId: string, contactIds: string[]) {
      await list(owner, listId);
      return { removed: await repository.removeMembers(owner, listId, contactIds) };
    },

    // ---- suppressions -------------------------------------------------------------------------------
    suppressions: (owner: string, filter: { q?: string; limit?: number }) => repository.listSuppressions(owner, filter),
    async addSuppressions(owner: string, inputs: MailSuppressionInput[]) {
      const added = await repository.addSuppressions(owner, inputs);
      if (added) await event(owner, "SUPPRESSION", `${added} address${added === 1 ? "" : "es"} or domain${added === 1 ? "" : "s"} suppressed (${[...new Set(inputs.map((input) => input.reason))].join(", ")}).`, { added });
      return { added, alreadySuppressed: inputs.length - added };
    },
    /** The operator lifts any suppression (the route checks a person's session); Nous (operator 29/11) only a HARD_BOUNCE, never a recipient's own opt-out or complaint. */
    async removeSuppression(owner: string, pattern: string, by = "the operator", onlyReason?: MailSuppressionInput["reason"]) {
      if (onlyReason) {
        const row = (await repository.listSuppressions(owner, { q: pattern })).find((item) => item.pattern === pattern);
        if (!row) return { removed: false };
        if (row.reason !== onlyReason) throw new SpaceConflictError(`${pattern} is suppressed as ${row.reason}: only the operator lifts that, in Mail Copilot → Campaigns.`);
      }
      const removed = await repository.deleteSuppression(owner, pattern);
      if (removed) await event(owner, "SUPPRESSION", `Suppression of ${pattern} lifted by ${by}.`, { pattern });
      return { removed };
    },
    events: (owner: string, filter: { campaignId?: string; limit?: number }) => repository.listEvents(owner, filter),

    // ---- senders ------------------------------------------------------------------------------------
    senders: (owner: string) => repository.listSenders(owner),
    /** A sender starts in SETUP; its check (a sign-in or Send-as proof, no mail) makes it ACTIVE. Consumer Gmail is never bulk by default. */
    async createSender(owner: string, input: MailSenderCreate, by: string) {
      const domain = mailAddressDomain(input.address);
      if ((await repository.listSenders(owner)).some((row) => row.address === input.address)) throw new SpaceConflictError(`A sender for ${input.address} exists.`);
      if (input.config.route === "GMAIL_DELEGATED" && mailAddressDomain(input.config.subject) !== domain) throw new SpaceConflictError("A delegated sender sends as a mailbox of its own domain.");
      if (input.config.route === "SMTP" && !mailSite().smtpHosts.has(input.config.host)) throw new SpaceConflictError(`${input.config.host} is not our own mail server; another relay or provider needs the operator's EXTERNAL decision.`);
      const consumer = consumerMailDomain(domain);
      const sender = await repository.createSender({ ownerUserId: owner, address: input.address, displayName: input.displayName, domain, config: input.config, replyTo: input.replyTo,
        footerAddress: input.footerAddress, status: "SETUP", warmup: { stage: 0, since: now() }, caps: input.caps, bulk: !consumer,
        bulkNote: consumer ? "Consumer Gmail: Google caps it near 500 mails a day and the operator's rule of 21/10 keeps bulk mail off @gmail.com; only the operator turns bulk on." : null, createdBy: by });
      await event(owner, "SENDER", `Sender ${sender.address} added (${sender.config.route}); it is used once its check passes.`, { senderId: sender.id });
      return sender;
    },
    /** Proves the route without sending: SMTP signs in, Gmail confirms the Send-as address. Passing makes a SETUP sender ACTIVE. */
    async checkSender(owner: string, id: string) {
      const sender = await repository.getSender(owner, id);
      if (!sender) throw new SpaceNotFoundError(`Sender ${id} was not found.`);
      if (!options.transports) throw new SpaceConflictError("Sending is not available on this server.");
      let detail: string;
      try { detail = await options.transports.for(owner, sender).check(); } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await event(owner, "SENDER", `Check of ${sender.address} failed: ${message}`.slice(0, 2000), { senderId: id, ok: false });
        throw new SpaceConflictError(`Check of ${sender.address} failed: ${message}`);
      }
      const updated = sender.status === "SETUP" ? await repository.updateSender(owner, id, { status: "ACTIVE" }) : sender;
      await event(owner, "SENDER", `Check of ${sender.address} passed: ${detail}`, { senderId: id, ok: true });
      return { sender: updated!, detail };
    },
    /** One transactional mail the server itself writes (a sign-in password reset), outside campaigns and their review: only through an
     *  ACTIVE sender of `owner`, 7-bit plain text so the mail readers' masking sees the text as written. */
    /** Whether sendTransactional could send through this sender at all (the SMTP server may still refuse it). */
    async canSendTransactional(owner: string, senderId: string) {
      return Boolean(options.transports) && (await repository.getSender(owner, senderId))?.status === "ACTIVE";
    },
    /** `utf8` (the site's opt-in confirmation, Greek): UTF-8 subject, From name and base64 body; without it the mail stays 7-bit ASCII. */
    async sendTransactional(owner: string, senderId: string, input: { to: string; subject: string; text: string; fromName?: string; utf8?: boolean }) {
      const sender = await repository.getSender(owner, senderId);
      if (sender?.status !== "ACTIVE" || !options.transports) throw new SpaceConflictError(`Sender ${senderId} cannot send on this server.`);
      if ((!input.utf8 && /[^\x20-\x7e\n]/.test(input.text + input.subject)) || /[\r\n]/.test(input.to + input.subject)) throw new SpaceConflictError("A transactional mail is plain ASCII text.");
      const body = input.utf8 ? ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(Buffer.from(input.text.replace(/\n/g, "\r\n"), "utf8").toString("base64"))]
        : ["Content-Type: text/plain; charset=us-ascii", "Content-Transfer-Encoding: 7bit", "", ...input.text.split("\n")];
      const raw = Buffer.from([`From: ${input.fromName ? mailbox(input.fromName, sender.address) : `SpaceApp <${sender.address}>`}`, `To: <${input.to}>`, `Subject: ${encodeHeader(input.subject)}`, `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${randomUUID()}@${mailAddressDomain(sender.address)}>`, "MIME-Version: 1.0", ...body].join("\r\n"), "ascii");
      await options.transports.for(owner, sender).send(raw, { from: sender.address, to: input.to });
    },
    /** Name, reply-to, footer, caps, DKIM, its Vault key, pause or disable; ACTIVE again only through a passing check. */
    async updateSender(owner: string, id: string, patch: MailSenderUpdate) {
      const sender = await repository.getSender(owner, id);
      if (!sender) throw new SpaceNotFoundError(`Sender ${id} was not found.`);
      if (patch.status === "ACTIVE" && sender.status !== "ACTIVE") throw new SpaceConflictError("Run the sender's check to make it active.");
      const { dkim, vaultKeyId, caps: capsPatch, ...rest } = patch;
      // A caps change that leaves providerPerMinute out keeps the sender's ({} goes back to the defaults).
      const caps = capsPatch && mailSenderCapsSchema.safeParse({ ...(sender.caps.providerPerMinute ? { providerPerMinute: sender.caps.providerPerMinute } : {}), ...capsPatch });
      if (caps && !caps.success) throw new SpaceConflictError(caps.error.issues.map((issue) => issue.message).join(" "));
      let config = sender.config;
      if (vaultKeyId !== undefined) {
        if (config.route === "GMAIL_CONNECTOR") throw new SpaceConflictError("A Gmail connector sender keeps no Vault key.");
        config = { ...config, vaultKeyId };
      }
      if (dkim !== undefined) {
        if (config.route !== "SMTP") throw new SpaceConflictError("Space signs only SMTP senders' mail; Gmail signs its own.");
        const unsigned = { ...config };
        delete unsigned.dkim;
        config = dkim ? { ...unsigned, dkim } : unsigned;
      }
      const rebound = vaultKeyId !== undefined && sender.config.route !== "GMAIL_CONNECTOR" && vaultKeyId !== sender.config.vaultKeyId;
      // The new key is unproven: an ACTIVE sender is SETUP (its campaigns pause) until its check passes.
      const status = rebound && (rest.status ?? sender.status) === "ACTIVE" ? "SETUP" : rest.status;
      const updated = await repository.updateSender(owner, id, { ...rest, ...(caps ? { caps: caps.data } : {}), ...(config === sender.config ? {} : { config }), ...(status ? { status } : {}) });
      if (rebound) await event(owner, "SENDER", `Vault key of ${sender.address} changed to ${vaultKeyId}; run its check.`, { senderId: id, vaultKeyId });
      return updated;
    },
    /** An established mailbox may start above the first warm-up stage; `by` is who set it (operator, a pane, Nous). */
    async setSenderWarmup(owner: string, id: string, stage: number, by = "operator") {
      const sender = await repository.updateSender(owner, id, { warmup: { stage, since: now() } });
      if (!sender) throw new SpaceNotFoundError(`Sender ${id} was not found.`);
      await event(owner, "SENDER", `Warm-up of ${sender.address} set to stage ${stage} by ${by}.`, { senderId: id, stage, by });
      return sender;
    },
    /** Bulk on a consumer address, or off for any sender; `by` is who set it. */
    async setSenderBulk(owner: string, id: string, bulk: boolean, by = "operator") {
      const sender = await repository.updateSender(owner, id, { bulk, bulkNote: bulk ? null : `Bulk turned off by ${by}.` });
      if (!sender) throw new SpaceNotFoundError(`Sender ${id} was not found.`);
      await event(owner, "SENDER", `Bulk ${bulk ? "allowed" : "turned off"} for ${sender.address} by ${by}.`, { senderId: id, bulk, by });
      return sender;
    },

    // ---- campaign IP routes (plan clipboard:1XhFY2UzckV2 step 4) -----------------------------------------
    egressRoutes: (owner: string) => repository.listEgressRoutes(owner),
    /** A new route is ACTIVE at once: from then on every SMTP sender's campaign mail rotates over the active routes. */
    async createEgressRoute(owner: string, input: MailEgressRouteCreate, by: string) {
      if ((await repository.listEgressRoutes(owner)).some((row) => row.ip === input.ip)) throw new SpaceConflictError(`A campaign route for ${input.ip} exists.`);
      const route = await repository.createEgressRoute({ ownerUserId: owner, label: input.label, ip: input.ip, heloName: input.heloName, status: "ACTIVE",
        warmup: { stage: input.stage, since: now() }, caps: { perDay: input.perDay }, pauseReason: null });
      await event(owner, "ROUTE", `Campaign route ${route.label} (${route.ip}, ${route.heloName}) added by ${by} at warm-up stage ${route.warmup.stage}.`, { routeId: route.id, by });
      return route;
    },
    /** Rename, re-cap, set the warm-up stage (its two clean days start again), pause, resume (its bad-signal window starts again) or retire. */
    async updateEgressRoute(owner: string, id: string, patch: MailEgressRouteUpdate, by: string) {
      const route = (await repository.listEgressRoutes(owner)).find((row) => row.id === id);
      if (!route) throw new SpaceNotFoundError(`Campaign route ${id} was not found.`);
      const resumed = patch.status === "ACTIVE" && route.status !== "ACTIVE";
      const updated = await repository.updateEgressRoute(owner, id, { label: patch.label, status: patch.status, caps: patch.perDay === undefined ? undefined : { perDay: patch.perDay },
        ...(patch.status && patch.status !== "PAUSED" ? { pauseReason: null } : patch.status === "PAUSED" ? { pauseReason: `paused by ${by}` } : {}),
        ...(patch.stage !== undefined || resumed ? { warmup: { stage: patch.stage ?? route.warmup.stage, since: now() } } : {}) });
      if (resumed) await options.campaigns?.notify?.resolve(owner, `mail-copilot:route-paused:${id}`, `the route was resumed by ${by}`);
      await event(owner, "ROUTE", `Campaign route ${route.label} (${route.ip}) changed by ${by}: ${JSON.stringify(patch)}.`, { routeId: id, by, ...patch });
      return updated!;
    }
  };
  return api;
}
export type MailCampaignsService = ReturnType<typeof createMailCampaignsService>;
