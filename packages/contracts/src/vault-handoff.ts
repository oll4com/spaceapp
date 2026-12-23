import { z } from "zod";
import { GATEWAY_FREE_KEY_PROVIDERS } from "./gateway.js";
import { vaultAgentPageTarget, vaultAuditIdSchema } from "./vault.js";

// Vault API key handoff (operator request 2026-10-22, plan clipboard:-qvpC_Q0rAVg): the operator pastes a key into the Vault
// dock and gets an id to give an agent; the agent's space_vault_key_install writes the key into the file it belongs in without
// the key ever entering the agent's context, and the value is deleted once that succeeded. Unlike a login, the API can read
// the sealed value (an agent's own file must receive it); the dock says so.

export const vaultHandoffKeyIdSchema = z.string().regex(/^vault_key:[A-Za-z0-9_-]{16,64}$/);
export const VAULT_HANDOFF_KEY_LIMITS = { valueMax: 4_096, labelMax: 80, defaultHours: 168, maxHours: 720 } as const;

const keyLabel = z.string().trim().min(1).max(VAULT_HANDOFF_KEY_LIMITS.labelMax);
const keyValue = z.string().min(1).max(VAULT_HANDOFF_KEY_LIMITS.valueMax).refine((value) => !/[\r\n]/.test(value), "A key is one line.");
const gatewayProvider = z.enum(GATEWAY_FREE_KEY_PROVIDERS).nullable()
  .describe("The Space Gateway pool this API key joins at once: the free or granted provider that issued it; null for a password or any other key.");

/**
 * What the operator pastes: a label, the key and how long an agent has to take it (null: never expires). `kept` (operator
 * request 2026-10-26): the key stays after an agent wrote it, any of the owner's panes may write it again, and agents find it
 * by label (space_vault_key_list): server, VM and admin passwords live here instead of in memory or chat.
 */
export const vaultHandoffKeyCreateRequestSchema = z.object({
  label: keyLabel,
  value: keyValue,
  expiresInHours: z.number().int().min(1).max(VAULT_HANDOFF_KEY_LIMITS.maxHours).nullable().default(VAULT_HANDOFF_KEY_LIMITS.defaultHours),
  kept: z.boolean().default(false),
  gatewayProvider: gatewayProvider.default(null)
}).strict();

/** The operator's edit of a key that still holds a value (operator request 2026-11-12); without gatewayProvider the stored one stays. */
export const vaultHandoffKeyUpdateRequestSchema = z.object({ label: keyLabel, value: keyValue, kept: z.boolean(), gatewayProvider: gatewayProvider.optional() }).strict();
/** Showing a key's value in the dock: signed by the unlocked dock at the current epoch (vaultOperatorRequestMessage "key-reveal"). */
export const vaultHandoffKeyRevealRequestSchema = z.object({
  id: vaultHandoffKeyIdSchema, epoch: z.number().int().min(1), operatorSignature: z.string().length(86).regex(/^[A-Za-z0-9_-]+$/)
}).strict();

/** A key as the dock lists it: never its value. */
export const vaultHandoffKeySchema = z.object({
  id: vaultHandoffKeyIdSchema, label: z.string().max(VAULT_HANDOFF_KEY_LIMITS.labelMax), createdAt: z.string().datetime(), expiresAt: z.string().datetime().nullable(),
  takenAt: z.string().datetime().nullable(), takenByPaneId: z.string().max(200).nullable(), usedAt: z.string().datetime().nullable(), usedByPaneId: z.string().max(200).nullable(),
  hasValue: z.boolean(),
  /** Stays after use; agents list it. */
  kept: z.boolean(),
  /** The pane (or "nous") that saved it; null: the operator. */
  savedBy: z.string().max(200).nullable(),
  gatewayProvider
}).strict();
export type VaultHandoffKey = z.infer<typeof vaultHandoffKeySchema>;

// Agent side (bridge /api/cli/space-vault/key-take and key-used, through the space_vault MCP only): the relay takes the value,
// writes the file itself and confirms; the agent sees ids and statuses.
export const vaultAgentKeyRequestSchema = z.object({ id: vaultHandoffKeyIdSchema }).strict();
/** key-take's answer: the one place a value crosses, to the relay that writes the file (never into the agent's context). */
export const vaultAgentKeyTakeResultSchema = z.object({
  status: z.literal("TAKEN"), auditId: vaultAuditIdSchema.nullable(), reason: z.null(), value: z.string().min(1).max(VAULT_HANDOFF_KEY_LIMITS.valueMax)
}).strict();
/** space_vault_key_list: the kept keys, by words in their label (all must match, any case). */
export const vaultAgentKeyListRequestSchema = z.object({ q: z.string().trim().min(1).max(200).optional() }).strict();
export const vaultAgentKeyListResultSchema = z.object({
  status: z.literal("LISTED"), auditId: vaultAuditIdSchema.nullable(),
  keys: z.array(z.object({ id: vaultHandoffKeyIdSchema, label: z.string().max(VAULT_HANDOFF_KEY_LIMITS.labelMax), savedBy: z.string().max(200).nullable() }).strict()).max(1_000)
}).strict();
/** space_vault_key_save: a password or key that reached the agent (a mail, the operator, a service), kept for agents. A pane on an older tool list sends no gatewayProvider: the key is kept all the same. */
export const vaultAgentKeySaveRequestSchema = z.object({ label: keyLabel, value: keyValue, gatewayProvider: gatewayProvider.default(null) }).strict();
export const vaultAgentKeySaveResultSchema = z.object({ status: z.literal("SAVED"), auditId: vaultAuditIdSchema.nullable(), reason: z.null(), id: vaultHandoffKeyIdSchema }).strict();
/**
 * space_vault_capture_key (operator 18/12, Max/Bruno: Stripe's "Your new secret key" shows once): the Browser Host reads the key
 * off the pane's page by a CSS selector, or next to a text on the page, and it is kept like key-save; the agent never sees it.
 */
export const vaultAgentKeyCaptureRequestSchema = z.object({
  label: keyLabel, selector: z.string().trim().min(1).max(500).optional(), near: z.string().trim().min(1).max(200).optional(), gatewayProvider: gatewayProvider.default(null), ...vaultAgentPageTarget
}).strict().refine((body) => (body.selector === undefined) !== (body.near === undefined), "Pass selector or near, one of them.");
/** The placeholder the relay replaces in the file content the agent composes. */
export const VAULT_HANDOFF_KEY_PLACEHOLDER = "{{SPACE_VAULT_KEY}}";
