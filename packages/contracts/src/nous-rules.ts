import { z } from "zod";

/**
 * What the rule review (apps/api/src/nous/rule-review.ts) finds in the operator's rules; TOO_BROAD: a rule for one case applied to every case;
 * NEW: a rule just given, written in the rule format; RESTATE: a sound rule restated in the format, its meaning unchanged.
 */
export const NOUS_RULE_FINDING_KINDS = ["CONFLICT", "DUPLICATE", "UNCLEAR", "TOO_BROAD", "NOT_A_RULE", "OUTDATED", "HARMFUL", "MISAPPLIED", "NEW", "RESTATE"] as const;
export type NousRuleFindingKind = typeof NOUS_RULE_FINDING_KINDS[number];
/** Operator 17/12: the agent applies these itself (Opus-checked, undoable in Nous › Rules); a conflict, an outdated or a harmful rule asks the operator. */
export const NOUS_RULE_AGENT_KINDS: ReadonlySet<NousRuleFindingKind> = new Set(["DUPLICATE", "UNCLEAR", "TOO_BROAD", "NOT_A_RULE", "MISAPPLIED", "NEW", "RESTATE"]);
/**
 * Operator 17/12: a rule saved outside the rule review (Nous's space_memory_save, an agent's space-memory-save) waits under this tag, not yet a rule,
 * until the review writes it in the rule format (or keeps it as a record, or asks the operator).
 */
export const NOUS_RULE_PENDING_TAG = "operator-rule-pending";
const RULE_TAGS: ReadonlySet<string> = new Set(["operator-rule", "operator-rules", "operator-order", "operator-orders"]);
export const isNousRuleTag = (tag: string): boolean => RULE_TAGS.has(tag.toLowerCase());
/** The tags a save outside the rule review keeps: its rule tags become the pending tag. */
export const pendingRuleTags = (tags: readonly string[]): string[] =>
  tags.some((tag) => isNousRuleTag(tag)) ? [...new Set(tags.map((tag) => (isNousRuleTag(tag) ? NOUS_RULE_PENDING_TAG : tag)))] : [...tags];

export const nousRuleFindingSchema = z.object({
  id: z.string(), at: z.string(), kind: z.enum(NOUS_RULE_FINDING_KINDS), ruleIds: z.array(z.string()).min(1),
  problem: z.string(), question: z.string(),
  /** The corrected rule replacing every rule in ruleIds; null: no wording proposed (the operator writes it, or keeps them). */
  fix: z.object({ title: z.string(), body: z.string() }).nullable(),
  /** NOT_A_RULE: the entries stay in memory as records, no longer as rules. */
  untag: z.boolean(),
  status: z.enum(["OPEN", "APPLIED", "KEPT", "REWORDED", "UNDONE"]), outcome: z.string().nullable(), decisionId: z.string().nullable(),
  /** Who applied it: the operator, or the review's agent (NOUS_RULE_AGENT_KINDS). */
  appliedBy: z.enum(["OPERATOR", "AGENT"]).nullable().optional()
});
export type NousRuleFinding = z.infer<typeof nousRuleFindingSchema>;

export interface NousRule { id: string; date: string; title: string; body: string; tags: string[]; /** Waiting for the review (NOUS_RULE_PENDING_TAG). */ pending?: boolean }
export interface NousRulesView {
  rules: NousRule[]; findings: NousRuleFinding[];
  review: { at: string | null; status: "DONE" | "FAILED" | null; error: string | null; reviewed: number; running: boolean };
  /** Only the operator's own Nous reviews and changes the rules (Space Memory is shared by every owner). */
  canReview: boolean;
}

export const nousRuleAnswerSchema = z.object({
  /** UNDO: an applied change reversed, its old rules saved again in their place and never changed again by the review. */
  choice: z.enum(["APPLY", "KEEP", "WORDING", "UNDO"]),
  /** WORDING: the operator's own rule, saved verbatim in place of the finding's rules. */
  text: z.string().trim().min(1).max(10_000).optional()
}).strict().refine((input) => input.choice !== "WORDING" || Boolean(input.text), { message: "Write the rule's wording.", path: ["text"] });
export type NousRuleAnswer = z.infer<typeof nousRuleAnswerSchema>;
