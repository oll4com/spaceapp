// Plan clipboard:eGnPLOrIPPAU step 21 (47): what a copilot's rule memory forbids, requires or lifts is one typed answer of the model, never read from its words.
import type { RuleReader, RuleReading } from "@space/db";
import { z } from "zod";
import { mapLimited } from "./map-limited.js";
import type { TextRead } from "./text-classifier.js";

const strings = { type: "array", items: { type: "string" } };
const RULE_SCHEMA = { type: "object", additionalProperties: false, required: ["forbids", "missingAttachmentOnly", "replySays", "reviewKinds", "reviewOnly", "lifts"], properties: {
  forbids: { type: "array", items: { type: "string", enum: ["REVIEW", "QUESTION"] } }, missingAttachmentOnly: { type: "boolean" }, replySays: strings, reviewKinds: strings, reviewOnly: strings, lifts: { type: "boolean" } } };
const ruleReading: z.ZodType<RuleReading> = z.object({ forbids: z.array(z.enum(["REVIEW", "QUESTION"])), missingAttachmentOnly: z.boolean(), replySays: z.array(z.string()),
  reviewKinds: z.array(z.string()), reviewOnly: z.array(z.string()), lifts: z.boolean() });

const RULE_QUESTION = "The text is one memory of an assistant that writes mails, posts and job applications for its operator: a rule, a habit or a note, in English or Greek. Say what it orders. "
  + "forbids: REVIEW when it orders the assistant not to reply, not to draft, not to send or post, not to notify the operator, or not to ask for a review or an approval of something (\"never ask for a review\" is REVIEW); "
  + "QUESTION when it orders the assistant not to ask the operator something, or to bring no question, card or notification to the operator. A general order that no question or card reaches the operator, with few exceptions, forbids both. "
  + "Never to ask the operator for one fact or choice (a grade, a salary, a day or time) forbids QUESTION alone, also when the rule says the operator approves something else. "
  + "Empty when it orders neither: a status (\"no reply yet\"), a description of mails that need no reply, a rule about tone or form (\"never reply with emojis\"), or a rule that something is always reviewed first, or never goes out without the operator, forbids nothing. "
  + "Leave out of forbids what the memory itself says it does not forbid, also when the rest of it is a general order (\"this does not forbid a draft or a review\" leaves REVIEW out). "
  + "A memory that says it was itself replaced or no longer holds forbids nothing; one that says it replaces another (\"Replaces: supersedes=<id>\") holds and is read as any other. "
  + "missingAttachmentOnly: true only when all it forbids is a draft that claims an attachment it does not carry. "
  + "replySays: only for a rule about people who answer our mail with one given word or short phrase (replies of «no»/«stop»): that answer, each spelling apart. "
  + "Empty for every other rule: one about a kind of mail (rejections, thank-yous, order notices, receipts) names no such answer, even when it quotes what such mails say. "
  + "reviewKinds: when it orders that the operator always reads, reviews or approves certain mail before it goes out (also as an exception inside another rule), the words that tell such mail apart: "
  + "every kind it names, with the usual synonyms and short forms of each, in English and in Greek, each entry ONE word, never a phrase, in every usual spelling (startup, start-up), as the beginning its inflected forms share (invest, vc, grant, επενδυτ). "
  + "Never a word any mail may hold, and never a kind it only forbids; empty when it orders no such review. "
  + "reviewOnly: the mail addresses and item ids that review order is limited to; empty when it also holds for other mail and names them only as an example. "
  + "lifts: true only when it says that an earlier ban or stop was lifted, cancelled or revoked.";
const CLAIM_QUESTION = "The text is a mail about to be sent. claims: true when it says or implies that a file, image, screenshot or document is attached or enclosed with it; false when it does not.";

/** `read` is asked once per memory text: the wiring keeps its answers (rememberReads). */
export const ruleReader = (read: TextRead | undefined): RuleReader => ({
  // shortcut: 6 at a time, so the first check over about 100 unread memories takes some model calls; read each memory when it is saved if that ever shows.
  rules: (texts) => mapLimited(texts, 6, async (text) => await read?.({ name: "rule_memory", question: RULE_QUESTION, schema: RULE_SCHEMA, parse: ruleReading, text }).catch(() => null) ?? null),
  claimsAttachment: async (text) => (await read?.({ name: "attachment_claim", question: CLAIM_QUESTION, text, parse: z.object({ claims: z.boolean() }),
    schema: { type: "object", additionalProperties: false, required: ["claims"], properties: { claims: { type: "boolean" } } } }).catch(() => null))?.claims ?? null
});
