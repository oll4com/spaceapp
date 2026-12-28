import type { FastifyInstance } from "fastify";
import { MAIL_COPILOT_MEMORY_KINDS, type MailCopilotMemory, type MailCopilotMemoryCreate, type MailCopilotMemoryKind, type MailCopilotMemoryQuery } from "@space/contracts";
import { registerNousRuleRoutes, RULE_REVIEW_OWNER, ruleReviewOn, wireRuleReview, type RuleReview, type RuleReviewEnv } from "../nous/rule-review.js";
import type { MemoryEntryLite } from "../nous/operator-facts.js";

/**
 * Operator 19/12 («να ελέγξεις τους γενικούς κανόνες… ένα tab στο copilot που να δείχνει όλους τους κανόνες όπως στο Nous»): the Mail Copilot's
 * memories are its rules (mailmem:ayKBBtka7V3t, written for placed orders, answered a stock question). Nous's rule review runs on them too.
 */
export const MAIL_RULES_BASE = "/api/mail-copilot/rule-review";
const RECORD = "operator-record";
// Audit 19/12 (reports/mail-rules-audit): the code's own case logs (a fix report, an operator's edit of one reply) are not rules; ~70 NOT_A_RULE rows.
const CASE_LOGS = ["fix", "review-edit"];
type MailMemories = {
  listMemory(owner: string, query: MailCopilotMemoryQuery): Promise<MailCopilotMemory[]>;
  rememberMemory(owner: string, input: MailCopilotMemoryCreate): Promise<MailCopilotMemory>;
  forgetMemory(owner: string, id: string): Promise<boolean>;
};
const kinds = new Set<string>(MAIL_COPILOT_MEMORY_KINDS);

/** Every memory but contacts, the entries the review kept as records and the case logs; its kind rides as a tag, so a fix keeps it. */
export const mailRules = (memories: MailCopilotMemory[]): MemoryEntryLite[] => memories
  .filter((memory) => memory.kind !== "CONTACT" && !memory.tags.some((tag) => tag === RECORD || CASE_LOGS.includes(tag)))
  .map((memory) => ({ id: memory.id, date: memory.updatedAt.slice(0, 10), createdAt: memory.createdAt, title: memory.key ?? memory.text.split("\n")[0]!.slice(0, 160),
    body: memory.text, tags: [...memory.tags.filter((tag) => !kinds.has(tag)), memory.kind] }));

/** A fix as a new memory in the first replaced one's scope, then the replaced ones dropped (their text stays in the review's Undo). */
export async function saveMailRule(mail: MailMemories, owner: string, input: { title: string; body: string; tags: string[]; replaces: string[] }): Promise<{ id: string }> {
  const all = await mail.listMemory(owner, {});
  const old = all.filter((memory) => input.replaces.includes(memory.id));
  const first = old[0];
  const kind = input.tags.includes(RECORD) ? "FACT" : (input.tags.find((tag) => kinds.has(tag)) ?? first?.kind ?? "PREFERENCE") as MailCopilotMemoryKind;
  const saved = await mail.rememberMemory(owner, { kind, key: input.title.slice(0, 300), text: input.body, contactEmail: first?.contactEmail ?? null, domain: first?.domain ?? null,
    accountEmail: first?.accountEmail ?? null, tags: [...new Set(input.tags.filter((tag) => !kinds.has(tag) && tag.length <= 40))].slice(0, 20), source: "USER",
    confidence: Math.max(0.8, ...old.map((memory) => memory.confidence)), pinned: old.some((memory) => memory.pinned) });
  // One memory per key and scope: the fix may have landed on a replaced row, which then stays.
  for (const memory of old) if (memory.id !== saved.id) await mail.forgetMemory(owner, memory.id);
  return { id: saved.id };
}

/** Wiring's one line: the review on the Mail Copilot's memories, with its routes (Mail Copilot › Rules). */
export function wireMailRuleReview(app: FastifyInstance, env: RuleReviewEnv, mail: MailMemories | undefined): RuleReview | null {
  const review = mail ? ruleReviewOn(env, { dir: "mail-rule-review", place: "Mail Copilot › Rules",
    rules: async () => mailRules(await mail.listMemory(RULE_REVIEW_OWNER, {})), save: (input) => saveMailRule(mail, RULE_REVIEW_OWNER, input) }) : null;
  registerNousRuleRoutes(app, { review, routeOptions: env.routeOptions, owner: env.owner, assertPerson: env.assertPerson }, MAIL_RULES_BASE);
  return review;
}

/** Nous's wiring line: both reviews, their ticks, and each rule-review card answered by the review that raised it. */
export function wireRuleReviews(app: FastifyInstance, env: Parameters<typeof wireRuleReview>[1], mail: MailMemories | undefined) {
  const nous = wireRuleReview(app, env);
  const own = wireMailRuleReview(app, env, mail);
  const decisions = nous || own ? { answerDecision: async (owner: string, ids: string[], status: string, text: string | null) =>
    (own && await own.has(owner, ids[0] ?? "") ? own : (nous ?? own)!).answerDecision(owner, ids, status, text) } : null;
  return {
    decisions,
    tick(owner: string, warn: (error: unknown, message: string) => void) {
      void nous?.tick(owner).catch((error) => warn(error, "Nous rule review failed."));
      void own?.tick(owner).catch((error) => warn(error, "Mail Copilot rule review failed."));
    }
  };
}
