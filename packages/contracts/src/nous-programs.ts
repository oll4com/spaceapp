import { z } from "zod";
import { GATEWAY_PROGRAM_PROVIDERS } from "./gateway.js";

// Startup programs (operator 3/11 20:09 BKK, plan clipboard:17yLAnH5ZpyF, brief nous/briefs/20261103-programs-pages.md):
// every program applied to, one row each under its parent (NVIDIA › Inception), with its status, amounts, dates, every mail and whether
// to apply again. The second page, "oll4-funding", is gone (operator 7/11, nous_msg:e9c06cd838de45f4bccda467); its rows were moved to startup.
// Affiliate (operator 14/11 00:07 BKK, nous_msg:de448bc711204fdb832cf926): every affiliate application and what each approval gives.
// Investors (operator 1/12, Vercel for Startups needs a partner investor): VC funds, accelerators, angels and pre-seed funds, linked to the programs they unlock.
export const NOUS_PROGRAM_PAGES = ["startup", "affiliate", "investors"] as const;
export const NOUS_PROGRAM_STATUSES = ["APPROVED", "REJECTED", "IN_PROGRESS", "APPLIED", "DRAFT", "NOT_APPLIED", "EXPIRED", "CANCELLED"] as const;
export type NousProgramPage = (typeof NOUS_PROGRAM_PAGES)[number];
export type NousProgramStatus = (typeof NOUS_PROGRAM_STATUSES)[number];
/** The grouped tags the programs files carry (operator 6/11 21:42 BKK, nous_msg:f0287998): the pages' tag chips, in this order (cash first, 7/11). */
// choose (operator 13/11 08:39 BKK, plan clipboard:mmmeF0-e3x4G): worth joining: AI tokens or servers SpaceApp uses, over $1,000, nothing to pay.
export const NOUS_PROGRAM_TAGS = ["cash-grants", "ai-tokens", "server-access", "dev-tools", "perks", "choose"] as const;
export type NousProgramTag = (typeof NOUS_PROGRAM_TAGS)[number];
const CASH_WORDS = /\b(grants?|cash|equity|invest\w*|funding|non-dilutive|prizes?|awards?|bount(?:y|ies)|seed|loans?|subsid\w*|stipends?)\b/i;
const TAG_WORDS: Array<[NousProgramTag, RegExp]> = [
  ["ai-tokens", /\b(api credits?|tokens?|llms?|inference|openai|anthropic|claude|gemini|mistral|cohere|groq|ai credits?)\b/i],
  ["server-access", /\b(cloud|gpus?|compute|aws|azure|gcp|servers?|hosting|vps|kubernetes|digitalocean|hetzner|ovh)\b/i],
  ["cash-grants", CASH_WORDS],
  ["dev-tools", /\b(saas|github|gitlab|sentry|algolia|datadog|jetbrains|figma|notion|licen[cs]es?|software|dev tools?|ide|monitoring)\b/i]
];
const AI_TOKENS_ONLY = /\b(codex|claude for startups)\b/i;
const CLOUD = /\b(aws|amazon web services|azure|upcloud|google cloud|gcp|digitalocean|hetzner|ovh\w*|oracle|scaleway|vultr|linode|akamai|ibm cloud|alibaba cloud|tencent cloud|outscale|cloudflare|backblaze)\b/i;
const CONTEST = /\b(bug bounty|bount(?:y|ies)|hackathons?|prizes?|competitions?|challenges?|arena)\b/i;
const PERK = /\b(credits?|tokens?|seats?|membership|vouchers?|coupons?|vps|hosting|licen[cs]es?|subscriptions?|plans?|tiers?|free|discounts?|off|value|equivalent|allocation|premium|minutes|mentor\w*|workshops?)\b/i;
/**
 * A program's categories as the pages show them (operator 7/11 14:26 BKK, nous_msg:02ad746e), read from its stored tags (else its words) and
 * never written back: Cash is only money paid into our account (grants, prizes, bounties paid, investment), never credits, tokens, seats, plans
 * or perks; the Gateway pools, Claude for Startups and Codex are AI tokens only; a cloud provider's program is Servers/Cloud only.
 */
type CategorySource = Pick<NousProgram, "id" | "parent" | "program" | "amount" | "tags" | "whatItIs" | "howWeUse" | "notes" | "benefits">;
export function nousProgramCategories(program: CategorySource): string[] {
  // choose is a mark on top of the type, never a type itself: the stored tag rides along every path.
  const chosen = program.tags.includes("choose"), types = categories(chosen ? { ...program, tags: program.tags.filter((tag) => tag !== "choose") } : program);
  return chosen ? [...types, "choose"] : types;
}
function categories(program: CategorySource): string[] {
  const name = `${program.parent} ${program.program}`;
  if (GATEWAY_PROGRAM_PROVIDERS[program.id] || AI_TOKENS_ONLY.test(`${program.id} ${name}`)) return ["ai-tokens"];
  if (CLOUD.test(name) && !CONTEST.test(name)) return ["server-access"];
  const raw = program.amount?.text ?? "", amount = raw.replace(/\b(?:no|zero)\b[\w ]*?\b(?:cash|equity|funding)\b/gi, "");
  const text = [name, amount, program.whatItIs, program.howWeUse, program.notes, ...program.benefits.map((line) => line.what)].filter(Boolean).join(" ");
  const tags = program.tags.length ? program.tags : TAG_WORDS.filter(([, words]) => words.test(text)).map(([tag]) => tag);
  // A cash tag stays unless the amount's lead names a perk and the amount (outside brackets) no money: "$10,000 in API credits" from a
  // "Grant Program" is not cash, "$20,000 Cash and AWS credits", "$500k on a SAFE" or "accelerator; EUR 12,500 investment" is.
  const lead = raw.split(/;|\(|\s(?:plus|and|\+)\s/i)[0] ?? "";
  const perk = PERK.test(lead) || (!/[$€£]|\b(?:usd|eur|gbp)\b/i.test(lead) && PERK.test(raw));
  const bare = amount.replace(/\([^)]*\)/g, "");
  const cash = CASH_WORDS.test(bare) || /\bSAFE\b/.test(bare) || !perk;
  const kept = tags.filter((tag) => tag !== "cash-grants" || cash);
  return kept.length ? kept : ["perks"];
}

const blankToNull = (value: unknown) => typeof value === "string" && !value.trim() ? null : value;
const upper = (value: unknown) => typeof value === "string" ? value.trim().toUpperCase().replace(/[\s-]+/g, "_") : value;
const list = (value: unknown) => typeof value === "string" ? (value.trim() ? [value] : []) : value ?? [];
/** Any date the data gives (a date alone too), kept as an ISO instant. */
const instant = z.string().trim().refine((value) => !Number.isNaN(Date.parse(value)), "Not a date").transform((value) => new Date(value).toISOString());
const date = z.preprocess(blankToNull, instant.nullable());
const text = z.preprocess(blankToNull, z.string().trim().nullable());
// Only web addresses: the page opens it as a link.
const webUrl = z.preprocess(blankToNull, z.string().trim().url().refine((value) => /^https?:\/\//i.test(value), "Only http(s) links").nullable());
const texts = z.preprocess(list, z.array(z.string().trim().min(1)));
// The applying company (operator 16/11 12:39 BKK, nous_msg:52aab2695d1e421ca1c71928): its short name, so the page's company chips group
// ("INTRATRADE SINGLE MEMBER P.C." is INTRATRADE): the legal form at the end is dropped, the rest upper-cased.
// The lookbehind starts a match only at a run's first space or comma (CodeQL js/polynomial-redos: a long run of tabs was quadratic).
const LEGAL_FORM = /(?<![\s,])[\s,]+(?:single[- ]member\s+)?(?:p\.?\s?c\.?|i\.?\s?k\.?\s?e\.?|ltd\.?|llc|inc\.?|gmbh|s\.?a\.?|(?:μονοπρόσωπη\s+)?ι\.?\s?κ\.?\s?ε\.?|α\.?\s?ε\.?|ο\.?\s?ε\.?)$/iu;
export const nousProgramCompanyName = (value: string) => value.trim().replace(LEGAL_FORM, "").trim().toLocaleUpperCase("el");
/** The "Εταιρεία αίτησης: …" (or "Applicant company: …") line a program's notes carry, as a company name; null without one. */
export function nousProgramCompanyFromNotes(notes: string | null | undefined): string | null {
  // The name ends at the line's end, a comma, a semicolon, a bracket or a sentence's full stop ("P.C. (SpaceApp)", "EXAMPLECO. Applied 16/11").
  // Cut in code, not with a lazy group and lookahead: that regex took seconds on a long note's run of spaces (CodeQL js/polynomial-redos).
  const line = /(?:εταιρεία αίτησης|εταιρεια αιτησης|applicant company)\s*:\s*([^\n;,(]+)/iu.exec(notes ?? "")?.[1];
  const name = line?.split(/\.(?:\s|$)/)[0]!.trimEnd().replace(/\.$/, "");
  return name ? nousProgramCompanyName(name) || null : null;
}

// A provider's yes in another word is APPROVED (operator 7/11: every approved record under Approved; tailscale-for-startups came as REDEEMED).
const APPROVED_WORDS = new Set(["REDEEMED", "ACCEPTED", "GRANTED", "AWARDED", "ACTIVATED", "ACTIVE"]);
export const nousProgramStatusSchema = z.preprocess((value) => { const word = upper(value); return APPROVED_WORDS.has(word as string) ? "APPROVED" : word; },
  z.enum(NOUS_PROGRAM_STATUSES));
// A writer still naming the old "oll4-funding" page lands on startup (an oll4 project's program keeps its project there).
export const nousProgramPageSchema = z.preprocess((value) => typeof value === "string" ? value.trim().toLowerCase().replace(/^oll4-funding$/, "startup") : value, z.enum(NOUS_PROGRAM_PAGES));

export const nousProgramMailSchema = z.object({
  date: instant,
  direction: z.preprocess(upper, z.enum(["SENT", "RECEIVED"])),
  from: z.string().trim().min(1),
  to: texts,
  subject: z.preprocess((value) => value ?? "", z.string()),
  gmailAccount: text.optional().default(null),
  // Gmail's own id: it goes into the "Open in Gmail" link.
  threadId: z.preprocess(blankToNull, z.string().trim().regex(/^[A-Za-z0-9_-]+$/, "Gmail thread ids are letters and digits").nullable()).optional().default(null)
}).passthrough();
export type NousProgramMail = z.infer<typeof nousProgramMailSchema>;

export const nousProgramAmountSchema = z.preprocess((value) => typeof value === "string" ? { text: value } : value, z.object({
  text: z.string().trim().min(1),
  value: z.number().nullable().optional().default(null),
  currency: text.optional().default(null)
}));
const amountOrNull = z.preprocess(blankToNull, nousProgramAmountSchema.nullable()).optional().default(null);

// One thing a program gives (operator 3/11 21:41 BKK: what each program gave, per account, per month): a credit grant, a seat, a listing.
// The shared shape for usage too (plan clipboard:MUFqsrKfQtAt): `used`/`remaining` as of `usageAt`, written by whoever measures them.
export const NOUS_PROGRAM_BENEFIT_STATUSES = ["ACTIVE", "PENDING", "USED_UP", "EXPIRED", "NOT_VERIFIED"] as const;
export const nousProgramBenefitSchema = z.object({
  what: z.string().trim().min(1),
  account: text.optional().default(null),
  perMonth: amountOrNull,
  total: amountOrNull,
  used: amountOrNull,
  remaining: amountOrNull,
  usageAt: date.optional().default(null),
  validUntil: date.optional().default(null),
  // A recurring line's first day (a seat or subscription worth perMonth, operator 7/11): its total and used follow from perMonth on every read. Never on a credit grant.
  since: date.optional(),
  status: z.preprocess(upper, z.enum(NOUS_PROGRAM_BENEFIT_STATUSES)).optional().default("NOT_VERIFIED"),
  source: text.optional().default(null),
  notes: text.optional().default(null),
  // Which project uses it, and for what (the usage report's split; percent of this line).
  allocations: z.preprocess((value) => value ?? [], z.array(z.object({
    project: z.string().trim().min(1),
    percent: z.number().min(0).max(100).nullable().optional().default(null),
    purpose: text.optional().default(null)
  }))).optional().default([])
});
export type NousProgramBenefit = z.output<typeof nousProgramBenefitSchema>;

export const nousProgramUsageSchema = z.object({
  state: z.preprocess(upper, z.enum(["USED", "UNUSED"])),
  evidence: z.string().trim().min(1),
  checkedAt: instant
});
export type NousProgramUsage = z.output<typeof nousProgramUsageSchema>;

// A program's levels (OpenAI Partner Network: Registered, then the tiers above): REACHED, PENDING (applied, under review), NEXT (what comes
// if approved), LATER.
export const NOUS_PROGRAM_TIER_STATUSES = ["REACHED", "PENDING", "NEXT", "LATER"] as const;
export const nousProgramTierSchema = z.object({
  name: z.string().trim().min(1),
  status: z.preprocess(upper, z.enum(NOUS_PROGRAM_TIER_STATUSES)),
  requires: text.optional().default(null),
  gives: text.optional().default(null),
  amount: amountOrNull,
  source: text.optional().default(null)
});
export type NousProgramTier = z.output<typeof nousProgramTierSchema>;

// What an affiliate approval gives (the Affiliate page); terms go in commitments, the approval mail in mails. Replaced whole when given.
export const nousProgramAffiliateSchema = z.object({
  network: text.optional().default(null),
  publisherId: text.optional().default(null),
  commission: text.optional().default(null),
  cookieDays: z.number().int().min(0).nullable().optional().default(null),
  // The link or deep-link format with our id, e.g. https://www.banggood.com/?p=<id>.
  trackingLink: text.optional().default(null),
  couponFeed: text.optional().default(null),
  payout: text.optional().default(null),
  // Only a Vault handle: a password or token never enters the registry.
  signIn: z.preprocess(blankToNull, z.string().trim().regex(/^vault_item:[A-Za-z0-9_-]+$/, "Only a Vault handle such as vault_item:abc").nullable()).optional().default(null)
});
export type NousProgramAffiliate = z.output<typeof nousProgramAffiliateSchema>;

// What an investor is (the Investors page); partnerOf names the startup programs its backing unlocks (vercel-for-startups). Replaced whole when given.
export const NOUS_INVESTOR_KINDS = ["VC", "ACCELERATOR", "ANGEL", "ANGEL_NETWORK", "INCUBATOR", "CORPORATE_VC", "STUDIO", "PUBLIC_FUND"] as const;
export const nousProgramInvestorSchema = z.object({
  kind: z.preprocess(upper, z.enum(NOUS_INVESTOR_KINDS)),
  stages: texts.optional().default([]),
  checkSize: text.optional().default(null),
  geography: text.optional().default(null),
  focus: text.optional().default(null),
  partnerOf: texts.optional().default([]),
  fit: z.preprocess(upper, z.enum(["HIGH", "MEDIUM", "LOW"]).nullable()).optional().default(null)
});
export type NousProgramInvestor = z.output<typeof nousProgramInvestorSchema>;

export const nousProgramReapplySchema = z.object({
  needed: z.boolean(),
  why: text.optional().default(null),
  when: date.optional().default(null)
});

/**
 * One program as the data files, the API and space_programs give it. Every field but the id may be left out: an upsert keeps what it does
 * not name (null clears), and a new program needs parent, program and status (page defaults to startup). Mails are added, never replaced (mailKey).
 */
export const nousProgramInputSchema = z.object({
  id: z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, "A stable slug such as nvidia-inception"),
  page: nousProgramPageSchema.optional(),
  parent: z.string().trim().min(1).optional(),
  program: z.string().trim().min(1).optional(),
  project: text.optional(),
  url: webUrl.optional(),
  // Which company applied (INTRATRADE, TOP IMPORTS, EXAMPLECO...); without it an upsert reads the notes' "Εταιρεία αίτησης: …" line.
  company: z.preprocess(blankToNull, z.string().trim().transform(nousProgramCompanyName).nullable()).optional(),
  status: nousProgramStatusSchema.optional(),
  statusReason: text.optional(),
  appliedAt: date.optional(),
  decidedAt: date.optional(),
  expectedReplyBy: date.optional(),
  validUntil: date.optional(),
  amount: z.preprocess(blankToNull, nousProgramAmountSchema.nullable()).optional(),
  commitments: text.optional(),
  account: text.optional(),
  contacts: texts.optional(),
  mails: z.preprocess((value) => value ?? [], z.array(nousProgramMailSchema)).optional(),
  nextAction: text.optional(),
  reapply: nousProgramReapplySchema.nullable().optional(),
  sources: texts.optional(),
  notes: text.optional(),
  // Gives money: cash, investment or spendable credits with a value (API usage, cloud, GPU, storage); not courses, memberships, free
  // tiers, free services or seats only (operator 3/11, nous_msg:c85c7a41). A program with mixed benefits that include money counts.
  givesMoney: z.boolean().nullable().optional(),
  // APPROVED whose completion still waits on the provider (credit, activation, code, card verification; operator 11/11, nous_msg:a5e13d01):
  // the page lists it under Waiting too. null clears it (false).
  awaitingCompletion: z.boolean().nullable().transform((value) => value ?? false).optional(),
  // Verified usage (operator 26/11, nous_msg:2d0eb603): USED or UNUSED from evidence read (a server, a bucket, a live key, a gateway call),
  // with that evidence in one line; it wins over the usage the page derives from benefit lines. null clears it.
  usage: nousProgramUsageSchema.nullable().optional(),
  // Grouped tags (NOUS_PROGRAM_TAGS; another slug is kept and shown as written). Replaced whole when given.
  tags: z.preprocess(list, z.array(z.string().trim().min(1).transform((tag) => tag.toLowerCase()))).optional(),
  // Operator 4/11 15:09 BKK (R73): what the service or program is, in one line, and how SpaceApp/oll4 uses it with what that needs (a card, a
  // paid plan, a DSN, a deadline). The operator's report leads with them and waits for them; an approval without them is still saved (7/11).
  whatItIs: text.optional(),
  howWeUse: text.optional(),
  // Replaced whole when given (unlike mails).
  benefits: z.preprocess((value) => value ?? [], z.array(nousProgramBenefitSchema)).optional(),
  tiers: z.preprocess((value) => value ?? [], z.array(nousProgramTierSchema)).optional(),
  affiliate: nousProgramAffiliateSchema.nullable().optional(),
  investor: nousProgramInvestorSchema.nullable().optional(),
  // Fields the operator locked (9/11 20:59 BKK: UpCloud's €5,000 went back to €1,000 with a file rewrite): a data file never changes them,
  // space_programs only with a new source in sources. Replaced whole when given; set by space_programs only.
  locked: texts.optional()
});
export type NousProgramInput = z.input<typeof nousProgramInputSchema>;
export type NousProgramFields = z.output<typeof nousProgramInputSchema>;

export interface NousProgram {
  id: string; page: NousProgramPage; parent: string; program: string; project: string | null; url: string | null;
  status: NousProgramStatus; statusReason: string | null;
  appliedAt: string | null; decidedAt: string | null; expectedReplyBy: string | null; validUntil: string | null;
  amount: { text: string; value: number | null; currency: string | null } | null;
  commitments: string | null; account: string | null; contacts: string[]; mails: NousProgramMail[]; nextAction: string | null;
  reapply: { needed: boolean; why: string | null; when: string | null } | null;
  sources: string[]; notes: string | null; givesMoney: boolean | null; tags: string[]; whatItIs: string | null; howWeUse: string | null; benefits: NousProgramBenefit[]; tiers: NousProgramTier[]; affiliate?: NousProgramAffiliate | null; investor?: NousProgramInvestor | null; company?: string | null; locked?: string[]; awaitingCompletion?: boolean; usage?: NousProgramUsage | null; createdAt: string; updatedAt: string;
}

/** The usage report's file (plan clipboard:MUFqsrKfQtAt): `{ generatedAt, entries: [{ id, benefits }] }`, merged into the stored lines. */
export const nousProgramUsageEntrySchema = z.object({ id: z.string().trim().min(1), benefits: z.array(nousProgramBenefitSchema) });
/** One benefit line once: the same thing for the same account (or none). */
export const nousProgramBenefitKey = (line: Pick<NousProgramBenefit, "what" | "account">) => `${line.what.trim().toLowerCase()}|${(line.account ?? "").trim().toLowerCase()}`;

/** The data panes' file: `{ generatedAt, entries }` (~/agent-workspace/active/20261103-programs/*.json). Entries are checked one by one. */
export const nousProgramsFileSchema = z.object({ generatedAt: date.optional(), entries: z.array(z.unknown()) });

/** One mail once: the same direction, time, thread and subject is the same mail. */
export const nousProgramMailKey = (mail: Pick<NousProgramMail, "direction" | "date" | "threadId" | "subject">) =>
  `${mail.direction}|${mail.date}|${mail.threadId ?? ""}|${mail.subject.trim().toLowerCase()}`;

/** The Gmail link of a mail's thread, when the mail names both its account and its thread. */
export const nousProgramGmailUrl = (mail: Pick<NousProgramMail, "gmailAccount" | "threadId">): string | null =>
  mail.gmailAccount && mail.threadId ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(mail.gmailAccount)}#all/${mail.threadId}` : null;

// Investor tags (operator 3/12, nous_msg:afe845ab): the ticket an investor starts at, the stages it backs and whether it replied or met us,
// read at display time from what each entry already holds (investor.checkSize, investor.stages, kind, status, mails) and never written back.
export const NOUS_INVESTOR_TICKETS = ["under-100k", "100k-250k", "250k-500k", "500k-1m", "1m-5m", "5m-plus", "unpublished"] as const;
export type NousInvestorTicket = (typeof NOUS_INVESTOR_TICKETS)[number];
export const NOUS_INVESTOR_STAGES = ["idea", "angel", "pre-seed", "seed", "series-a", "series-b-plus", "growth"] as const;
export type NousInvestorStage = (typeof NOUS_INVESTOR_STAGES)[number];
export const NOUS_INVESTOR_CONTACTS = ["meeting", "replied", "no-reply", "not-contacted"] as const;
export type NousInvestorContact = (typeof NOUS_INVESTOR_CONTACTS)[number];

const MULTIPLIER: Record<string, number> = { k: 1e3, m: 1e6, mm: 1e6, b: 1e9 };
/** The smallest first cheque the check size names, in its own currency (€, £ and $ are taken as one scale); null when it names none. */
export function nousInvestorTicketFrom(checkSize: string | null | undefined): number | null {
  if (!checkSize || /\bno(ne)? investment\b|^none\b/i.test(checkSize)) return null;
  const text = checkSize.replace(/,(?=\d{3}\b)/g, "");
  // "$1-5M", "€0.5m-€5m", "250-500K": a number whose unit only follows the range's end takes that unit.
  const match = /(?:[$€£]|\b(?:usd|eur|gbp)\s*)?(\d+(?:\.\d+)?)\s*(k|mm|m|b)?\b(?:\s*(?:-|–|to)\s*[$€£]?\s*(\d+(?:\.\d+)?)\s*(k|mm|m|b)?\b)?/i.exec(text.replace(/\b(fund|cohort|batch|w|s)\s*\d+\b/gi, ""));
  if (!match) return null;
  const unit = (match[2] ?? match[4] ?? "").toLowerCase();
  const value = Number(match[1]) * (MULTIPLIER[unit] ?? 1);
  // "0-€100k" starts at nothing; a bare small number is no amount (a count, a percent).
  return value >= 1000 || (value === 0 && match[3]) ? value : null;
}
export function nousInvestorTicket(checkSize: string | null | undefined): NousInvestorTicket {
  const from = nousInvestorTicketFrom(checkSize);
  if (from === null) return "unpublished";
  return from < 100e3 ? "under-100k" : from < 250e3 ? "100k-250k" : from < 500e3 ? "250k-500k" : from < 1e6 ? "500k-1m" : from < 5e6 ? "1m-5m" : "5m-plus";
}
const STAGE_WORDS: Array<[NousInvestorStage, RegExp]> = [
  ["idea", /\b(idea|inception|pre-?incubation|pre-?idea)\b/i], ["angel", /\bangels?\b/i], ["pre-seed", /\bpre-?seed\b/i],
  ["seed", /(?<!pre-?)\bseed\b|\bearly(?:[- ]stage)?$/i], ["series-a", /\b(pre-)?series[- ]?a\b/i],
  ["series-b-plus", /\bseries[- ]?[b-z]\+?|\blater?[- ]stage\b|\bipo\b/i], ["growth", /\bgrowth\b/i]
];
/** The stages an investor backs, one canonical tag each in NOUS_INVESTOR_STAGES order; an angel or angel network backs angel rounds. */
export function nousInvestorStages(investor: Pick<NousProgramInvestor, "stages" | "kind"> | null | undefined): NousInvestorStage[] {
  if (!investor) return [];
  const found = new Set<NousInvestorStage>(investor.kind === "ANGEL" || investor.kind === "ANGEL_NETWORK" ? ["angel"] : []);
  for (const stage of investor.stages) for (const [tag, words] of STAGE_WORDS) if (words.test(stage.trim())) found.add(tag);
  return NOUS_INVESTOR_STAGES.filter((tag) => found.has(tag));
}
const MEETING = /^invitation:|\b(meeting|zoom|google meet|calendly|cal\.com|intro call|catch(?:ing)? up)\b|\bcall\b.*@|ραντεβού/i;
/** Meeting: a calendar invitation or meeting mail with them; replied: a mail from them or a decision; no reply: we applied or wrote; else not contacted. */
export function nousInvestorContact(program: Pick<NousProgram, "status" | "mails">): NousInvestorContact {
  if (program.mails.some((mail) => MEETING.test(mail.subject))) return "meeting";
  if (program.mails.some((mail) => mail.direction === "RECEIVED") || ["APPROVED", "REJECTED", "IN_PROGRESS"].includes(program.status)) return "replied";
  if (program.mails.some((mail) => mail.direction === "SENT") || program.status === "APPLIED") return "no-reply";
  return "not-contacted";
}
