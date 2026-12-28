import type { TextClassify } from "../text-classifier.js";

/** The words that name a recipient in the operator's line: the address, its domain, and the domain's name when it reads as one (civo.com → civo). */
export function recipientNames(address: string): string[] {
  const domain = address.toLowerCase().split("@")[1] ?? "";
  const labels = domain.split(".");
  const name = labels.length >= 2 ? labels[labels.length - 2]! : "";
  // A short label (co.uk, gr.com) names nothing on its own.
  return [address.toLowerCase(), domain, ...(name.length >= 4 ? [name] : [])].filter(Boolean);
}

/**
 * Operator 1/12 (CLI pane: «στειλε εμαιλσ την civo», then «γιατι να υπαρχει δευτερη εγγριση σε κατι που εγω σου ζητησα»): `lines` (operatorLinesSince:
 * what the operator in person typed into that pane, within OPERATOR_ORDER_MS and while they prompted it last) name every recipient.
 */
export function namesEveryRecipient(lines: string[], recipients: string[]): boolean {
  const said = lines.join("\n");
  const names = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(said);
  return recipients.length > 0 && recipients.every((address) => recipientNames(address).some(names));
}

const PANE_MAIL_QUESTION = "The text is what a person typed lately to the AI agent in one pane, one message per line, oldest first, in Greek or English. HOLD: they want to see or approve a mail before it goes out, or tell the agent to stop or not send mail, and no later line lifts that. APPROVES: they approve the agent's mails in general, or say its mails need no approval. OTHER: anything else, also an order to write or send one mail, and an approval of something other than mail.";

/**
 * Operator 17/12 («δεν θελω εγκρισεις στα εμαιλ, μονο αν εχω ζητησει για κατι συγκεκριμενο και αυτο προσωρινα»): a mail a CLI pane hands over goes
 * out at once unless those lines hold it (HOLD); APPROVES (2/12: «εγκριση για τα εμαιλ … αυτου του πλανου») orders any recipient.
 * Lines the model could not read hold the mail, as does any HOLD, sure or not: a sent mail cannot be taken back.
 */
export async function paneMailOrder(lines: string[], recipients: string[], classify?: TextClassify): Promise<"HOLD" | "ORDERED" | "NONE"> {
  if (!lines.length) return "NONE";
  const read = await classify?.({ question: PANE_MAIL_QUESTION, kinds: ["HOLD", "APPROVES", "OTHER"], text: lines.join("\n") }).catch(() => null);
  if (!read || read.kind === "HOLD") return "HOLD";
  return (read.kind === "APPROVES" && read.confidence >= 0.8) || namesEveryRecipient(lines, recipients) ? "ORDERED" : "NONE";
}
