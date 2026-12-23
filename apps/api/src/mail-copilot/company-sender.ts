import type { NousProgram } from "@space/contracts";
import { companiesNamed } from "./company-mix.js";
import type { SenderEvidence } from "./sender-resolution.js";

/**
 * Operator 19/12 (BytePlus, mailrev:y_l72zfyJa8p): a EXAMPLECO/Nous application was answered from space_owner@spaceapp.example, CONTOSO's address, because our older
 * SpaceApp mail to the same person outranked the thread's own address. Each company writes only from its own domains; a domain not listed binds no company.
 */
// Operator 21/12 (reverses 19/12): the Nous app is mainly EXAMPLECO's (the first company on nouscloud.example); EXAMPLE IMPORTS speaks from it only where its program or mail names it
// (Huawei, GreenAI, Scaleway: the under-5-years programs EXAMPLECO fails); Exampleco.gr (no site) sends nothing.
export const COMPANY_DOMAINS: Record<string, readonly string[]> = { "spaceapp.dev": ["CONTOSO"], "contoso.gr": ["CONTOSO"], "nouscloud.example": ["EXAMPLECO", "EXAMPLE IMPORTS"] };
export const NEVER_FROM = ["Exampleco.gr"];
export const OUR_COMPANIES = ["CONTOSO", "EXAMPLECO", "EXAMPLE IMPORTS"];
const companyOf = (name: string | null | undefined) => name?.replace(/\(.*?\)/g, "").trim().toUpperCase() ?? "";
export const domainCompanies = (address: string) => COMPANY_DOMAINS[address.toLowerCase().split("@")[1] ?? ""] ?? [];
const mainCompany = (address: string) => domainCompanies(address).slice(0, 1);

/** Which of our companies a mail speaks for: its thread's program, else the companies it names, else the addresses the counterpart wrote to in this thread, else the ones we wrote it from
 * (`threadEvidence`: historyEvidence, whose INBOUND rows come only from the thread answered). */
export function mailCompanies(programs: NousProgram[], threadId: string | undefined, text: string, threadEvidence: SenderEvidence[]): string[] {
  const ofThread = threadId ? [...new Set(programs.filter((program) => program.mails.some((mail) => mail.threadId === threadId)).map((program) => companyOf(program.company)).filter((company) => OUR_COMPANIES.includes(company)))] : [];
  if (ofThread.length) return ofThread;
  const named = companiesNamed(text, programs, OUR_COMPANIES).filter((company) => OUR_COMPANIES.includes(company));
  if (named.length) return named;
  const reached = [...new Set(threadEvidence.filter((row) => row.kind === "INBOUND").flatMap((row) => mainCompany(row.address)))];
  // A thread they never wrote into (our SpaceApp follow-ups to BytePlus, program company unset) speaks for the company we already wrote it from.
  return reached.length ? reached : [...new Set(threadEvidence.filter((row) => row.inThread).flatMap((row) => mainCompany(row.address)))];
}

/** The domains `companies` may write from; none for a company without a domain of its own. */
export const companyDomains = (companies: readonly string[]) => Object.keys(COMPANY_DOMAINS).filter((domain) => COMPANY_DOMAINS[domain]!.some((company) => companies.includes(company)));
/** Whether `address` may speak for `companies`: never from a NEVER_FROM domain, never for a company with no domain, else a domain binding none of ours or one of theirs. */
export const fitsCompanies = (address: string, companies: readonly string[]) => {
  const domain = address.toLowerCase().split("@")[1] ?? "";
  if (NEVER_FROM.some((never) => never.toLowerCase() === domain)) return false;
  if (!companies.length) return true;
  if (!companyDomains(companies).length) return false;
  const bound = domainCompanies(address);
  return !bound.length || bound.some((company) => companies.includes(company));
};
