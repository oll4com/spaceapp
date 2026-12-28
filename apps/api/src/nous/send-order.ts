import { FREELANCE_CHANNELS, FREELANCE_CHANNEL_HOSTS, FREELANCE_CHANNEL_LABELS, freelanceOffPlatformIssues } from "@space/contracts";
import { readOffPlatformPayment } from "../copilot-wording.js";
import type { TextClassify, TextRead } from "../text-classifier.js";
import { LINKED_FILE, unfinishedLine } from "./request-done.js";

/**
 * Operator corrections 26/11 (Daily Nous errors, corrections ×30): Nous ordered panes to send marketplace replies from draft files nobody
 * checked: decision 873d21ed (06:49Z) sent Michael-Luchetta-reply-26-11-v2.md with "[CONFIRM month/year]" to Upwork, and the 12:35Z order
 * to Work/Jack sent …-final.md with spaceapp.dev, LinkedIn and oll4.com links (Upwork Policy Warning). An order naming a marketplace, a send
 * and a draft file is held while the draft's text to send breaks a rule code can check: an unfilled placeholder, off-platform contact or payment.
 */
const ORDER_QUESTION = "The text is an order to an agent, in English or Greek; it names a draft file and a marketplace. SENDS: it orders the agent to send, post or submit the draft to a client or the marketplace. "
  + "FILLS_FIRST: it orders the agent to fill the draft's gaps first and then send it. OTHER: it orders no send now (write, read, fix or log a draft, or send it only to the one giving the order).";
/** Square brackets that are no link: how the drafts write a placeholder. Holds a draft the model could not read. */
const BRACKETS = /^.*\[[^\]\n]{2,}\](?!\().*$/m;

function marketplace(order: string) {
  const lower = order.toLowerCase();
  // Short labels (Arc, Guru) are common words: only their hosts name them. So is "freelancer": its host or exact upper-case id names it.
  return FREELANCE_CHANNELS.find((channel) => (FREELANCE_CHANNEL_LABELS[channel].length >= 5 && new RegExp(`\\b${FREELANCE_CHANNEL_LABELS[channel].replaceAll(".", "\\.")}\\b`, "i").test(order))
    || (channel.length >= 5 && new RegExp(`\\b${channel}\\b`).test(order)) || FREELANCE_CHANNEL_HOSTS[channel].some((host) => lower.includes(host)));
}
const TEXT_TO_SEND = "---- TEXT TO SEND ----";
/** A draft's "---- TEXT TO SEND ----" section (the drafts' own layout), up to the next such heading; else all of it. */
function textToSend(body: string): string {
  const lines = body.split("\n").map((line) => line.trimEnd());
  const at = lines.indexOf(TEXT_TO_SEND);
  if (at < 0) return body;
  const end = lines.findIndex((line, index) => index > at && line.startsWith("----") && line.endsWith("----"));
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n");
}

export async function sendOrderIssue(order: string, readFiles: (refs: string[]) => Promise<Array<{ ref: string; text: string | null }>>, by: { classify?: TextClassify; read?: TextRead }): Promise<string | null> {
  const files = [...new Set(order.match(LINKED_FILE) ?? [])];
  const channel = files.length ? marketplace(order) : undefined;
  if (!channel) return null;
  // An order the model did not read is checked as a send: what goes to a client cannot be taken back.
  const kind = await by.classify?.({ question: ORDER_QUESTION, kinds: ["SENDS", "FILLS_FIRST", "OTHER"], text: order }).then((answer) => answer && answer.confidence >= 0.8 ? answer.kind : null, () => null);
  if (kind === "OTHER") return null;
  const label = FREELANCE_CHANNEL_LABELS[channel];
  for (const file of await readFiles(files)) {
    if (!file.text) continue;
    const text = textToSend(file.text);
    const [line, payment] = await Promise.all([kind === "FILLS_FIRST" ? null : unfinishedLine(by.read, text, true), readOffPlatformPayment(by.read, text)]);
    const placeholder = line === undefined ? BRACKETS.exec(text)?.[0] : line;
    if (placeholder) return `${file.ref} still has an unfilled placeholder: "${placeholder.slice(0, 160)}". Nothing sent. Fill it in the file (ask the operator for the fact if only they know it), then send the order again.`;
    const issues = [...freelanceOffPlatformIssues(text, channel), ...(payment ?? [])];
    if (issues.length) {
      return `${file.ref} breaks the operator's marketplace rule (26/11, Upwork Policy Warning): ${label} messages carry no link outside ${label}, email, phone, other contact or payment outside it `
        + `(found: ${issues.join(", ")}). Nothing sent. Remove them from the text to send (a portfolio or proof goes as an attachment on ${label}), then send the order again.`;
    }
  }
  return null;
}
