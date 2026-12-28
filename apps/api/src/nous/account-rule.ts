import { z } from "zod";
import type { TextRead } from "../text-classifier.js";
import { ACCOUNT_NAMED } from "./tool-guards.js";

const ACCOUNTS_QUESTION = `The text is one standing rule or note of an operator, then the accounts it names, numbered. List each account the text tells us to use as our own on a website or service: to sign in, sign up, apply, enrol, post, reply or write to it from. With each, list every website, service and company it is for, written as the text writes them: those listed in brackets after the account, those named only in the title, and the domain of our own company or product when the text says the account is for that company's accounts or applications ("accounts of shop.example use this" gives "shop.example"). A subreddit is "Reddit". Leave out an account that only receives something (a proof, a bounce, a report), one that is somebody else's, one the text says not to use, and one it only reports on: a log of what was sent, tested, opened or fixed is no instruction. A mailbox is not for its own mail provider (Gmail, Google) unless the text says to sign in there with it.`;
const accountsSchema = z.object({ accounts: z.array(z.object({ number: z.number().int(), sites: z.array(z.string()) })) });

/** The accounts a rule tells us to use on one of `sites`: read per rule text (kept), matched to the sites here. Unread, it names none and holds nothing. */
export async function ruleAccountNames(
  rule: { title: string; body: string },
  sites: string[],
  namesSite: (site: string, text: string) => boolean,
  read?: TextRead
): Promise<string[]> {
  const text = `${rule.title}\n${rule.body}`;
  const accounts = [...new Set([...text.matchAll(ACCOUNT_NAMED)].map((match) => match[0]))];
  if (!accounts.length || !sites.some((site) => namesSite(site, text))) return [];
  const found = await read?.({ question: ACCOUNTS_QUESTION, name: "rule_accounts", parse: accountsSchema,
    text: `${text}\n\nAccounts:\n${accounts.map((account, index) => `${index + 1}. ${account}`).join("\n")}`,
    schema: { type: "object", additionalProperties: false, required: ["accounts"], properties: { accounts: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["number", "sites"], properties: { number: { type: "integer", minimum: 1, maximum: accounts.length }, sites: { type: "array", items: { type: "string" } } } } } } } }).catch(() => null);
  return (found?.accounts ?? []).filter((account) => account.sites.some((written) => sites.some((site) => namesSite(site, written))))
    .flatMap((account) => accounts[account.number - 1] ?? []);
}
