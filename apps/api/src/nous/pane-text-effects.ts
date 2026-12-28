import { z } from "zod";
import { EFFECTS, effectsPolicy, type Effect } from "../effects.js";
import { classifyNousOutgoing, type NousAllowances, type NousCriticalVerdict } from "./guardrails.js";

/** Φ1.6 (plan clipboard:eGnPLOrIPPAU): what a prompt to a pane asks its agent to do that is the operator's, declared by Nous with the text. */
export const paneTextEffectsSchema = z.array(z.enum(EFFECTS)).max(EFFECTS.length).optional()
  .describe("What the text asks the pane to do that is the operator's: DESTRUCTIVE (delete files or data, rewrite git history, show a secret), IRREVERSIBLE (beside DESTRUCTIVE, when nothing brings it back: delete backups, a whole site, database, server, disk or account, or everything of a kind; only the operator's press on its card allows it, with their protection PIN when that is on: never ask for the PIN), EXTERNAL_SEND (mail, post or publish to a third party), PAYMENT, PURCHASE, ACCOUNT_CHANGE. [] when none. A declared effect holds the text for the operator's decision.");

/** What a dispatch says of the operator's order, so no code reads it from their words (Φ6 (23)): tool-guards.ts scopeHoldText and signUpIdentityHold note what the text leaves out. */
export const briefScopeSchema = z.object({
  limits: z.array(z.string().trim().min(1)).describe("The operator's own words that limit this order (\"μονο για το azure server\", \"nothing else\"), quoted exactly; [] when they set none. The text must hold each in their words."),
  everywhere: z.string().trim().min(1).optional().describe("Only when the text acts on every host, service, page or account: the operator's exact words that say so."),
  createsAccount: z.boolean().optional().describe("true when the text has the pane sign up or create an account; the text then names the address it uses."),
  focusAt: z.string().trim().min(1).optional().describe("Only when the text tells the pane to give the operator focus at a time of day or after an event: that time.")
}).optional().describe("Give it on every order of the operator you pass on: their limits on it, and how far the text reaches.");
export type BriefScope = z.infer<typeof briefScopeSchema>;

const DECLARED: Readonly<Record<Effect, string>> = {
  DESTRUCTIVE: "a destructive action (declared)", IRREVERSIBLE: "an action nothing brings back (declared)", EXTERNAL_SEND: "a send to third parties (declared)", PAYMENT: "a payment (declared)",
  PURCHASE: "a purchase (declared)", ACCOUNT_CHANGE: "an account change (declared)"
};

const promptsPane = (tool: string, args: Record<string, unknown> | undefined) => tool === "space_send_to_pane" || (tool === "space_execute" && Array.isArray(args?.actions)
  && (args.actions as Array<Record<string, unknown> | null>).some((action) => action?.kind === "pane" && ["prompt", "continue"].includes(String(action.operation)) && typeof action.text === "string"));
/** The model's prompt to a pane or ask of the operator without its effects, or its outcome report without its claims, refused where its calls enter (mcp.ts); Space's own sends and asks carry none. */
export const effectsMissing = (tool: string, args: Record<string, unknown> | undefined): string | null => tool === "space_nous_outcome" ? args?.requests === undefined || args.claims !== undefined ? null
  : 'Not recorded: this call has no claims. Call it again with "claims": every statement of its kinds your answer makes to the operator, or [] when none.'
  : args?.effects !== undefined ? null
  : tool === "space_ask_operator" ? 'Not asked: this call has no effects. Call it again with "effects": what a yes does (DESTRUCTIVE, IRREVERSIBLE, EXTERNAL_SEND, PAYMENT, PURCHASE, ACCOUNT_CHANGE), or [] when none.'
  : promptsPane(tool, args)
  ? 'Not sent: this call has no effects. Call it again with "effects": what the text asks the pane to do that is the operator\'s (DESTRUCTIVE, IRREVERSIBLE, EXTERNAL_SEND, PAYMENT, PURCHASE, ACCOUNT_CHANGE), or [] when none.' : null;

/** The operator's part of a prompt: its declared effects through effectsPolicy, plus the outgoing word rules until Φ1.6 removes them. */
export function paneTextVerdict(text: string, effects: readonly Effect[] | undefined, allow?: NousAllowances): (NousCriticalVerdict & { refused?: true }) | null {
  const words = classifyNousOutgoing(text, allow);
  const decision = effectsPolicy(effects ?? [], allow);
  if (!decision) return words;
  const reasons = [...new Set([...(words?.reasons ?? []), ...effects!.map((effect) => DECLARED[effect])])];
  return { category: words?.category ?? decision.category, reasons, ...(decision.level === "REFUSE" ? { refused: true as const } : {}) };
}
