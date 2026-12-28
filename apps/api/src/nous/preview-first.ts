import type { NousDecision, NousMessage } from "@space/contracts";
import type { NousRepository } from "@space/db";
import type { TextClassify } from "../text-classifier.js";
import { readsAs } from "./held-once-reads.js";
import { maySendKind } from "./allowances.js";
import { autoAnswered } from "./predictions.js";
import { NO_SUBJECT, NOT_THEIR_WORDS } from "./decision-checks.js";
import { cardStems, foldText } from "./pane-notices.js";
import { PREVIEW_ONLY } from "./tool-guards.js";

/**
 * 3/12 REVIEW (metric:tool:space_ask_operator): the operator wrote «Να δω το κείμενο πριν σταλεί» about ElevenLabs (2/12 17:20Z) and maySend
 * sent Nous's ask 15 min later (decision 37e8a9cd); «Να δω το εμαιλ πριν φυγει αυστηρά!!» about HeyGen (18:12Z) was followed 8.5 h later by an
 * ask without the flag. A preview the operator asked for in the dialogue holds every send on that subject for their read until they approve one.
 */
// Scope of the check, not a read limit: a preview asked for longer ago was answered or dropped (HeyGen's ask came 665 messages after the words).
export const PREVIEW_SCOPE_MS = 7 * 86_400_000;
// Page size of the reads; every page within the scope is read.
const PAGE = 500;

// The operator's order to send after a preview (3/12 07:36Z «Κανε τα ολα aprove μόνο το πρώτο εμαιλ ήθελα να δω»).
const SEND_ORDER_QUESTION = "The text is one message a person sent their AI assistant, in Greek or English. SEND: it orders a mail or message to be sent, or approves what waits for their yes, without asking to see it first. OTHER: anything else: they want to see it first, forbid or stop sending, ask for a draft, ask whether something was sent, or it is about other work.";

type Said = { message: NousMessage; replies: NousMessage[] };
export interface PreviewRequests { requests: Said[]; orders: Said[]; approved: NousDecision[] }

/** The operator's preview-first words within the scope and their later messages (an order to send among them is read when it is about the send), each with Nous's answers to it (they name what «it» was), and the decisions approved since. */
export async function loadPreviewRequests(repository: Pick<NousRepository, "listOperatorMessages" | "listReplies" | "listDecisions">, owner: string, now = Date.now()): Promise<PreviewRequests> {
  const since = new Date(now - PREVIEW_SCOPE_MS).toISOString();
  const asked: NousMessage[] = [], later: NousMessage[] = [];
  for (let before: string | undefined; ;) {
    const page = await repository.listOperatorMessages(owner, { since, limit: PAGE, ...(before ? { before } : {}) });
    for (const row of page.filter((row) => !NOT_THEIR_WORDS.test(row.content))) {
      const words = row.content.split("[[Attachments")[0]!;
      if (PREVIEW_ONLY.test(words)) asked.push(row);
      else later.push(row);
    }
    if (page.length < PAGE) break;
    before = page.at(-1)!.id;
  }
  if (!asked.length) return { requests: [], orders: [], approved: [] };
  const first = asked.at(-1)!.createdAt;
  const orders = later.filter((row) => row.createdAt > first);
  const replies = await repository.listReplies(owner, [...asked, ...orders].map((row) => row.id), first);
  const approved: NousDecision[] = [];
  for (let before: string | undefined; ;) {
    const page = await repository.listDecisions(owner, { statuses: ["APPROVED"], limit: PAGE, ...(before ? { before } : {}) });
    approved.push(...page.filter((decision) => decision.createdAt >= first));
    if (page.length < PAGE || page.at(-1)!.createdAt < first) break;
    before = page.at(-1)!.createdAt;
  }
  const replyTo = (reply: NousMessage) => Array.isArray(reply.meta.replyTo) ? reply.meta.replyTo : [];
  const said = (message: NousMessage) => ({ message, replies: replies.filter((reply) => replyTo(reply).includes(message.id)) });
  return { requests: asked.map(said), orders: orders.map(said), approved };
}

// A mail provider's domain names nobody: the address's own name does.
const PROVIDERS = new Set(["gmail", "googlemail", "outlook", "hotmail", "live", "yahoo", "icloud", "proton", "protonmail", "gmx", "aol", "yandex", "zoho"]);

/** The names recipients go by: their domain's own label (elevenlabs of startups@elevenlabs.io), or a provider address's first name. */
export function recipientNames(addresses: readonly string[]): string[] {
  return [...new Set(addresses.flatMap((address) => {
    const [local = "", domain = ""] = address.toLowerCase().trim().split("@");
    const labels = domain.split(".").filter(Boolean);
    // example.co.uk: the label before a two-letter-or-less second level.
    const label = labels.length >= 3 && labels.at(-2)!.length <= 3 ? labels.at(-3)! : labels.at(-2) ?? "";
    const name = PROVIDERS.has(label) ? local.split(/[._+-]/)[0]! : label;
    return name.length >= 4 ? [name] : [];
  }))];
}

// "\-" is an invalid escape under the u flag (space_ask_operator FAILED on example-labs, 9/12); a hyphen outside a class needs none.
const named = (text: string, name: string) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(foldText(text));

/**
 * The operator message that asked to see this send first and still holds it, or null. It is about the send when it or Nous's answers to it
 * name a recipient, when it shares the title's subject words (operatorSaidHold's measure) or when the ask names it; it holds until the operator
 * approved a decision on the same recipients or subject themselves (an allowance's or rule's "Approved by …" is not their yes) or ordered the send
 * in the dialogue, their order or Nous's answer to it naming the same subject.
 */
export async function previewAskedFor(found: PreviewRequests, ask: { title: string; body: string; recipients: readonly string[] }, classify?: TextClassify): Promise<string | null> {
  const names = recipientNames(ask.recipients);
  const stems = new Set([...cardStems(ask.title)].filter((stem) => !NO_SUBJECT.has(stem)));
  const shared = (text: string) => [...cardStems(text)].filter((stem) => stems.has(stem)).length;
  const words = (text: string) => { const count = shared(text); return count >= 2 && count >= stems.size / 4; };
  const about = (text: string, recipients: readonly string[] = []) => names.some((name) => named(text, name) || recipientNames(recipients).includes(name));
  const onSubject = ({ message, replies }: Said) => {
    const said = message.content.split("[[Attachments")[0]!;
    return about([said, ...replies.map((reply) => reply.content)].join("\n")) || words(said);
  };
  for (const request of found.requests) {
    const at = request.message.createdAt;
    if (!`${ask.title}\n${ask.body}`.includes(request.message.id) && !onSubject(request)) continue;
    let yes = found.approved.some((decision) => decision.createdAt > at && !autoAnswered(decision)
      && (about(decision.title, decision.refs.recipients ?? []) || (!names.length && words(decision.title))));
    for (const order of found.orders) {
      if (yes) break;
      yes = order.message.createdAt > at && onSubject(order) && await readsAs("SEND", SEND_ORDER_QUESTION, order.message.content.split("[[Attachments")[0]!, classify);
    }
    if (!yes) return request.message.id;
  }
  return null;
}

/** The operator message holding a send ask for their read, or null when it sends nothing or nothing holds it; a dialogue that cannot be read holds it, since a sent mail cannot be taken back. */
export async function previewHold(load: () => Promise<PreviewRequests>, ask: Pick<NousDecision, "category" | "title" | "body" | "refs" | "action">, classify?: TextClassify): Promise<string | null> {
  if (!ask.refs.sendKind && !(ask.action && maySendKind(ask))) return null;
  const recipients = [...(ask.refs.recipients ?? []), ...(ask.action?.type === "MAIL_SEND" ? ask.action.mail.to : [])];
  return load().then((found) => previewAskedFor(found, { title: ask.title, body: ask.body, recipients }, classify), () => "the dialogue, which could not be read");
}
