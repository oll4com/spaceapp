import { nousContactFreeMail, nousContactRegistrable, type NousProgram, type SiteSignin } from "@space/contracts";
import { mapLimited, type GmailClient, type GmailJson } from "./gmail-client.js";
import { header, parseParticipants } from "./gmail-mime.js";
import { kindOf } from "./mail-reads.js";
import type { TextClassify } from "../text-classifier.js";

/**
 * The address a counterpart knows us by (operator 3/12, nous_msg:b8dd0b77): the one we applied or registered with, even a wrong one,
 * until a newer registration with them shows the change; else the one we wrote to them from; else the one their mail in this thread reached.
 */
export interface SenderEvidence { address: string; kind: "APPLICATION" | "REGISTRATION" | "CORRESPONDENCE" | "INBOUND"; source: string; at: string;
  /** CORRESPONDENCE: whom that mail of ours went to. */ to?: string[];
  /** APPLICATION: the program matched only because its page is on the recipient's domain. */ byPage?: boolean
  /** CORRESPONDENCE: our own earlier mail in the very thread being answered. */ inThread?: boolean
  /** APPLICATION: the operator ordered mail from the program's account (nous_programs.account_order). */ ordered?: boolean }
export interface SenderResolution { from: string | null; reason: string; candidates: string[] }

const RANK: Record<SenderEvidence["kind"], number> = { APPLICATION: 3, REGISTRATION: 3, CORRESPONDENCE: 2, INBOUND: 1 };
// shortcut: a short list of shared mail providers (the domain's first label, any suffix), whose domain says nothing about the recipient; add one when a decision's recipient is on another.
const SHARED_MAIL_LABELS = new Set(["gmail", "googlemail", "yahoo", "outlook", "hotmail", "live", "msn", "icloud", "me", "aol", "proton", "protonmail", "pm", "gmx", "yandex", "zoho", "mail"]);
export const sharedMail = (address: string) => { const domain = address.slice(address.lastIndexOf("@") + 1); return domain.includes(".") && SHARED_MAIL_LABELS.has(domain.split(".")[0]!); };
const EMAILS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const addressOf = (value: string) => (parseParticipants(value)[0]?.address ?? value).trim().toLowerCase();
const time = (at: string) => Date.parse(at) || 0;

// nous_msg:c54df151 (11/12): "Verify your email for Azure Monitor action group" to info@example.invalid outranked our Microsoft for Startups thread from founders@nouscloud.example.
// Φ3 (23): the classifier's typed kind of the subject, never its words; no answer or unsure is no registration.
const REGISTRATION_KINDS = ["APPLICATION", "REGISTRATION", "SYSTEM_NOTICE", "OTHER"] as const;
const registrationKinds = new Map<string, "APPLICATION" | "REGISTRATION" | null>(); // one read per subject; bounded by the subjects of the counterparts' mail.
export async function registrationKind(subject: string, classify?: TextClassify): Promise<"APPLICATION" | "REGISTRATION" | null> {
  if (registrationKinds.has(subject)) return registrationKinds.get(subject)!;
  const kind = await kindOf(classify, "What does this subject of a mail a company sent us say? APPLICATION: it confirms an application we submitted (received, submitted, thanks for applying). "
    + "REGISTRATION: it asks to verify or confirm our email, registration or account, or says an account was created or activated. "
    + "SYSTEM_NOTICE: an alert, action group, invoice, billing, payment, receipt, subscription, quota or budget notice, even when it asks to verify an email. OTHER: anything else.", REGISTRATION_KINDS, subject);
  const answer = kind === "APPLICATION" || kind === "REGISTRATION" ? kind : null;
  if (kind) registrationKinds.set(subject, answer);
  return answer;
}

/** Strongest kind wins; within it the newest (a later registration is the changed address); the others stay named in the reason. */
export function resolveSender(all: SenderEvidence[], recipients: string[] = [], account?: string): SenderResolution {
  // Operator 18/12 (azure-foundry-quota-Exampleco): an account the operator ordered for a program reaching these recipients decides when we compose from it, free mail included;
  // a plain free-mail account stays refused (95 programs name the sign-up Gmail, the Pharos breach of 3/12).
  const ordered = account ? all.find((row) => row.ordered && !row.byPage && row.address === account.toLowerCase()) : undefined;
  if (ordered) return { from: ordered.address, candidates: [ordered.address], reason: `operator order in the registry: ${ordered.source}` };
  // Temu seller mail to someone@example.invalid (8/12) was refused for partners@examplestore.example, the Temu affiliate programs' account: a program matched only by its
  // page's domain says nothing about a recipient we already wrote to from a corporate address, so that correspondence decides for them.
  const exact = new Set(recipients.map(addressOf));
  const written = all.some((row) => row.kind === "CORRESPONDENCE" && !sharedMail(row.address) && row.to?.some((address) => exact.has(address)));
  // Operator 3/12 (the Pharos reply went out from space_mailbox_2@gmail.com, the mailbox a program's account named): we never send from free mail (rule f5bcfe1b).
  const evidence = all.filter((row) => !sharedMail(row.address) && !(written && row.byPage));
  if (!evidence.length) return { from: null, reason: "No application, registration or earlier mail with this counterpart names our address.", candidates: [] };
  // The address we already answered this very thread from is the one this counterpart knows us by, whatever any other registration says.
  const thread = evidence.filter((row) => row.inThread).sort((left, right) => time(right.at) - time(left.at))[0];
  if (thread) return { from: thread.address, candidates: [thread.address], reason: `our earlier mail in this thread: ${thread.source}${thread.at ? ` (${thread.at.slice(0, 10)})` : ""}` };
  const top = Math.max(...evidence.map((row) => RANK[row.kind]));
  const strongest = evidence.filter((row) => RANK[row.kind] === top).sort((left, right) => time(right.at) - time(left.at));
  const candidates = [...new Set(strongest.map((row) => row.address))];
  const newest = [...new Set(strongest.filter((row) => time(row.at) === time(strongest[0]!.at)).map((row) => row.address))];
  if (newest.length > 1) return { from: null, candidates, reason: `Equally recent ${strongest[0]!.kind.toLowerCase()} evidence names ${newest.join(" and ")}: ${strongest.filter((row) => newest.includes(row.address)).map((row) => row.source).join("; ")}.` };
  const chosen = strongest[0]!;
  const older = candidates.filter((address) => address !== chosen.address);
  return { from: chosen.address, candidates, reason: `${chosen.kind.toLowerCase()}: ${chosen.source}${chosen.at ? ` (${chosen.at.slice(0, 10)})` : ""}${older.length ? `; older: ${older.join(", ")}` : ""}` };
}

/** What a counterpart is matched by: the registrable domain of each recipient, or the whole address at a free-mail provider. */
export function counterparts(to: string[]): string[] {
  return [...new Set(to.map(addressOf).map((address) => {
    const domain = nousContactRegistrable(address.split("@").at(-1) ?? "");
    return nousContactFreeMail(domain) ? address : domain;
  }).filter(Boolean))];
}
const reaches = (address: string, targets: string[]) => targets.some((target) => target.includes("@") ? address === target
  : address.endsWith(`@${target}`) || address.endsWith(`.${target}`));

/** The address each matching program was applied with (`account` is free text: every address in it counts). */
export function programEvidence(programs: NousProgram[], targets: string[], threadId?: string): SenderEvidence[] {
  const host = (url: string | null) => { try { return url ? nousContactRegistrable(new URL(url).hostname) : ""; } catch { return ""; } };
  const direct = (program: NousProgram) => Boolean(threadId && program.mails.some((mail) => mail.threadId === threadId))
    || program.contacts.some((contact) => (contact.toLowerCase().match(EMAILS) ?? []).some((address) => reaches(address, targets)));
  return programs.filter((program) => program.account && (direct(program) || targets.includes(host(program.url))))
    .flatMap((program) => (program.account!.toLowerCase().match(EMAILS) ?? []).map((address) => ({ address, kind: "APPLICATION" as const,
      source: `program ${program.id} (${program.program}) applied with ${program.account}`, at: program.appliedAt ?? program.createdAt,
      ...(program.accountOrder ? { ordered: true } : {}), ...(direct(program) ? {} : { byPage: true }) })));
}

/** The address a stored site sign-in uses for a recipient's domain. */
export function signinEvidence(signin: SiteSignin | null): SenderEvidence[] {
  const address = signin?.lastSuccessAt ? (signin.siteAccountEmail ?? signin.googleAccountEmail)?.toLowerCase() : null;
  return address ? [{ address, kind: "REGISTRATION", source: `site sign-in ${signin!.site} (${signin!.accountLabel})`, at: signin!.lastSuccessAt! }] : [];
}

const HEADERS = ["From", "To", "Cc", "Bcc", "Delivered-To", "X-Original-To", "Subject", "Date"] as const;
/** Our mail to the counterpart (Exim sends live only as their Bcc copy in the inbox) and their registration mail to us, in one mailbox; `threadId`'s own inbound mail counts as INBOUND too. */
export async function historyEvidence(client: GmailClient, account: string, ours: ReadonlySet<string>, targets: string[], threadId?: string, classify?: TextClassify): Promise<SenderEvidence[]> {
  const any = (...fields: string[]) => `{${fields.flatMap((field) => targets.map((target) => `${field}:${target}`)).join(" ")}}`;
  const threads = new Set(threadId ? [threadId] : []);
  for (const q of [any("to", "cc", "bcc"), `${any("from")} subject:(application OR applying OR verify OR confirm OR registration OR created OR activated)`]) {
    let pageToken: string | null = null;
    do {
      const page: Awaited<ReturnType<GmailClient["listThreads"]>> = await client.listThreads({ q, maxResults: 100, ...(pageToken ? { pageToken } : {}) });
      for (const id of page.ids) threads.add(id);
      pageToken = page.nextPageToken;
    } while (pageToken);
  }
  const evidence: SenderEvidence[] = [];
  const read = await mapLimited([...threads], 8, async (id) => ({ id, thread: await client.thread(id, "metadata", HEADERS).catch(() => null) }));
  for (const { id, thread } of read) {
    for (const message of (thread?.messages as GmailJson[] | undefined) ?? []) {
      const headers = (message.payload as { headers?: unknown } | undefined)?.headers;
      const list = (...names: string[]) => parseParticipants(names.map((name) => header(headers, name)).filter(Boolean).join(", ")).map((entry) => entry.address.toLowerCase());
      const from = addressOf(header(headers, "From"));
      const sentHere = id === threadId && (ours.has(from) || ((message.labelIds as string[] | undefined) ?? []).includes("SENT"));
      const at = new Date(Number(message.internalDate) || Date.parse(header(headers, "Date")) || 0).toISOString();
      const source = `${account} mail "${header(headers, "Subject")}"`;
      // A past send from a free-mail address is a breach of rule f5bcfe1b, never an identity to keep.
      if (!sharedMail(from) && (sentHere || (ours.has(from) && list("To", "Cc", "Bcc").some((address) => reaches(address, targets)))))
        evidence.push({ address: from, kind: "CORRESPONDENCE", source, at, to: list("To", "Cc", "Bcc"), ...(sentHere ? { inThread: true } : {}) });
      else if (reaches(from, targets)) {
        const kind = await registrationKind(header(headers, "Subject"), classify) ?? (id === threadId ? "INBOUND" : null);
        if (kind) for (const address of new Set(list("To", "Cc", "Delivered-To", "X-Original-To").filter((address) => ours.has(address)))) evidence.push({ address, kind, source, at });
      }
    }
  }
  return evidence;
}


/** The recorded mail history (sender-identities.json `counterparts[]`, rebuilt by ~/agent-workspace/reports/20261203-sender-identities/scripts). */
type CatalogRow = { kind?: string; address?: unknown; date?: string; ref?: string; subject?: string; to?: unknown };
// The catalog is a rebuilt JSON file: `to`/`address` may be a string or a list of strings (nous_decision:58acad75 failed on an array `to`).
const strings = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string" && item.trim() !== "");
export interface SenderCatalog { counterparts?: Array<{ id?: string; name?: string; domains?: unknown; counterpartAddresses?: unknown; evidence?: CatalogRow[];
  inboundEvidence?: { sample?: CatalogRow[] } }> }
// Registry and sign-in rows are read live (programs, siteSignin); SIGNIN_MAILBOX is the mailbox codes land in and FREE_SENT a breach, neither an identity.
export const CATALOG_KIND: Record<string, SenderEvidence["kind"]> = { REG_MAIL: "REGISTRATION", CORRESP: "CORRESPONDENCE", INBOUND: "INBOUND" };

/** Operator 3/12 (nous_msg:b8dd0b77): our recorded history with a counterpart (Exim sends, older mail, every mailbox) that a live Gmail search can miss. */
export async function catalogEvidence(catalog: SenderCatalog | null, targets: string[], kinds = CATALOG_KIND, classify?: TextClassify): Promise<SenderEvidence[]> {
  const domains = targets.filter((target) => !target.includes("@"));
  // 18/12: nvidia's entry lists Microsoft support addresses, so its AWS mail decided a Microsoft From; a domain another entry owns matches only that entry.
  const owned = new Set((catalog?.counterparts ?? []).flatMap((entry) => strings(entry.domains).map((domain) => domain.toLowerCase())));
  const loose = targets.filter((target) => target.includes("@") || !owned.has(target));
  const rows = (catalog?.counterparts ?? []).filter((entry) => strings(entry.domains).some((domain) => domains.some((target) => domain === target || domain.endsWith(`.${target}`)))
    || strings(entry.counterpartAddresses).some((address) => reaches(address.toLowerCase(), loose)))
    .flatMap((entry) => [...(entry.evidence ?? []), ...(entry.inboundEvidence?.sample ?? []).map((row) => ({ ...row, kind: "INBOUND", address: row.to }))]
      .flatMap((row) => strings(row.address).map((address) => ({ ...row, address, entry })))
      .filter((row) => row.kind && kinds[row.kind]));
  // REG_MAIL is any mail of theirs in an application's thread: only a real registration mail (registrationKind) outranks correspondence.
  return Promise.all(rows.map(async ({ entry, ...row }) => ({ address: row.address.toLowerCase(),
    kind: row.kind === "REG_MAIL" ? await registrationKind(row.subject ?? "", classify) ?? "INBOUND" : kinds[row.kind!]!, at: row.date ?? "",
    ...(row.kind === "CORRESP" && strings(row.to).length ? { to: strings(row.to).join(", ").toLowerCase().match(EMAILS) ?? [] } : {}),
    source: `history ${entry.name ?? entry.id} ${row.kind} ${row.ref ?? ""}${row.subject ? ` "${row.subject}"` : ""}`.trim() })));
}
