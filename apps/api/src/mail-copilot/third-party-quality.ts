import type { TextClassify } from "../text-classifier.js";
import { sharedMail } from "./sender-resolution.js";

/**
 * Operator corrections 18/12 (Nous goal 401b115b, slice 34): a «probe» mail went to Microsoft and Greek mail went to foreign recipients.
 * Before an agent's mail or draft leaves for someone outside the sending account, it must be no test and be in the recipient's language.
 */
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const GREEK_DOMAIN = /\.(?:gr|cy)$/i;
const PROBE_KINDS = ["PROBE", "REAL"] as const;

/** The share of a text's letters that are Greek; null under 20 letters, too few to tell. */
export function greekShare(text: string): number | null {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.length < 20 ? null : letters.filter((letter) => /\p{Script=Greek}/u.test(letter)).length / letters.length;
}

const domainOf = (address: string) => address.split("@")[1] ?? "";

/** Recipients outside the sending account: another domain, or another address on a shared domain such as gmail.com. */
export function externalRecipients(account: string, recipients: readonly string[]): string[] {
  const own = account.toLowerCase();
  return recipients.flatMap((value) => value.toLowerCase().match(ADDRESS) ?? [])
    .filter((address) => address !== own && (sharedMail(own) || domainOf(address) !== domainOf(own)));
}

/**
 * Why this mail may not go to its external recipients as a test or probe, else null. Plan 3.2: the classifier's typed kind decides, never its words.
 * shortcut: an unsure or unanswered check lets the mail go (a guess must not stop real replies); refuse on null too if a probe slips through again.
 */
export async function mailProbeIssue(draft: { account: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string },
  classify?: TextClassify): Promise<string | null> {
  const external = externalRecipients(draft.account, [...draft.to, ...(draft.cc ?? []), ...(draft.bcc ?? [])]);
  if (!external.length || !classify) return null;
  const verdict = await classify({ kinds: PROBE_KINDS, text: `Subject: ${draft.subject}\n\n${draft.text}`,
    question: "Is this outgoing mail a test or probe (written only to try sending, with no real message for its recipient), or a real message?" });
  return verdict?.kind === "PROBE" && verdict.confidence >= 0.8
    ? `it reads as a test or probe ("${draft.subject.slice(0, 80)}") and goes to ${external.join(", ")}, outside our accounts; a test mail goes only to one of our own addresses` : null;
}

/**
 * Why this mail may not go to its external recipients, else null: a language other than the recipient's. `threadText`
 * is the mail it answers (the recipient's own words); a new mail in Greek is foreign to a recipient on a non-Greek company domain.
 * shortcut: a Greek company on a .com domain that never wrote to us reads as foreign (service.ts reads its last mail first); the operator's order on a review lets it through.
 */
export function thirdPartyMailIssue(draft: { account: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string; text: string },
  threadText?: string | null, checkLanguage = true): string | null {
  const external = externalRecipients(draft.account, [...draft.to, ...(draft.cc ?? []), ...(draft.bcc ?? [])]);
  if (!external.length) return null;
  if (!checkLanguage) return null;
  const mine = greekShare(`${draft.subject}\n${draft.text}`);
  if (mine === null) return null;
  // A reply follows the mail it answers; one too short to tell is not judged by the domain either.
  if (threadText?.trim()) {
    const theirs = greekShare(threadText);
    if (theirs !== null && mine >= 0.5 && theirs < 0.2) return "it is written in Greek, but the mail it answers is not; answer in the language the recipient wrote in";
    if (theirs !== null && mine < 0.2 && theirs >= 0.5) return "the mail it answers is in Greek, but this reply is not; answer in Greek";
    return null;
  }
  const foreign = external.filter((address) => !GREEK_DOMAIN.test(domainOf(address)) && !sharedMail(address));
  if (mine >= 0.5 && foreign.length === external.length) return `it is written in Greek to ${foreign.join(", ")}, a recipient on a non-Greek company domain; write it in English (plain, not in an AI style)`;
  return null;
}
