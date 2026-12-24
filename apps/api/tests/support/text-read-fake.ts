import type { RuleReading } from "@space/db";
import type { TextClassify, TextRead } from "../../src/text-classifier.js";

/** A model that reads the listed findings (claims, scam signs) in any text and answers only those the question allows. */
export const findingRead = (...found: string[]): TextRead => async ({ parse, schema, text }) => {
  const allowed = (schema.properties as { found: { items: { enum: string[] } } }).found.items.enum;
  return parse.parse({ found: allowed.filter((kind) => found.includes(kind) && text.toLowerCase().includes(kind.split("-")[0]!)) });
};

/** A model that read the memories holding a listed text as given and every other one as no rule; a draft claims an attachment when it says "attached". */
export const ruleRead = (rules: Record<string, Partial<RuleReading>>): TextRead => async ({ parse, name, text }) => {
  if (name === "attachment_claim") return parse.parse({ claims: text.includes("attached") });
  const reading = Object.entries(rules).find(([part]) => text.includes(part))?.[1];
  return parse.parse({ forbids: [], missingAttachmentOnly: false, replySays: [], reviewKinds: [], reviewOnly: [], lifts: false, ...reading });
};
/** Haiku's own reading of these rules (23/12). */
export const NO_REPLY: Partial<RuleReading> = { forbids: ["REVIEW", "QUESTION"] };

/** A model that finds the listed form labels personal. */
export const personalRead = (...labels: string[]): TextRead => async ({ parse, text }) =>
  parse.parse({ personal: text.split("\n").flatMap((line, index) => labels.includes(line.replace(/^\d+\. /, "")) ? [index + 1] : []) });
/** A model that finds the first listed line in a note or a draft; a payment outside the platform only where a listed line names it. */
export const unfinishedRead = (...lines: string[]): TextRead => async ({ parse, name, text }) =>
  parse.parse(name === "unfinished_line" ? { line: lines.find((line) => text.includes(line)) ?? null } : { found: [] });
/** A model that reads a text holding a listed part as `kind` where the question knows it, and any other as OTHER. */
export const kindRead = (kind: string, ...parts: string[]): TextClassify => async ({ kinds, text }) =>
  ({ kind: kinds.find((known) => known === kind && parts.some((part) => text.includes(part))) ?? kinds.find((known) => (known as string) === "OTHER")!, confidence: 1 });
/** A model that puts each numbered posting in the lists of the parts its line holds. */
export const workplaceRead = (parts: { remote?: string[]; office?: string[]; closed?: string[] }): TextRead => async ({ parse, text }) => {
  const holding = (wanted: string[] = []) => text.split("\n").flatMap((line, index) => wanted.some((part) => line.includes(part)) ? [index + 1] : []);
  return parse.parse({ remote: holding(parts.remote), office: holding(parts.office), closed: holding(parts.closed) });
};
/** A model that takes the first pay passage holding `pay` (any, by default), and names the job's plain title and its market position. */
export const salaryRead = ({ pay = "", period = "YEAR", title = "Software Engineer", position }: { pay?: string | null; period?: "YEAR" | "MONTH" | "HOUR"; title?: string; position?: string } = {}): TextRead => async ({ parse, name, text }) => {
  const at = (part: string | null | undefined) => part == null ? null : text.split("\n").slice(1).findIndex((line) => line.includes(part)) + 1 || null;
  const line = name === "posting_pay" ? at(pay) : at(position);
  return parse.parse(name === "posting_pay" ? { line, period: line && period } : { line, title });
};
/** A model that finds an application confirmed in each mail line holding a listed part, for the company given with it. */
export const confirmationRead = (companies: Record<string, string>): TextRead => async ({ parse, text }) =>
  parse.parse({ confirmed: text.split("\n").flatMap((line, index) => Object.entries(companies).filter(([part]) => line.includes(part)).map(([, company]) => ({ line: index + 1, company }))) });
/** A model that finds each listed account in a rule for the sites given with it. */
export const accountsRead = (sites: Record<string, string[]>): TextRead => async ({ parse, text }) =>
  parse.parse({ accounts: Object.entries(sites).flatMap(([account, named]) => { const at = new RegExp(`^(\\d+)\\. ${account.replace(/[.+/]/g, "\\$&")}$`, "mi").exec(text); return at ? [{ number: Number(at[1]), sites: named }] : []; }) });
