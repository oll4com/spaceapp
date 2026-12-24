import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  VAULT_PIN_MODE_ACTION, deriveVaultKey, vaultBase64url, vaultCanonicalJson, vaultPinActionSchema, vaultPinGrantSchema, vaultPinModeSchema, vaultPinPayloadSchema, vaultPinTargetsSchema, vaultRandomBytes,
  vaultSymmetricEnvelopeSchema, vaultTransportEnvelopeSchema, type VaultPinGrantClaims
} from "@space/contracts";
import { z } from "zod";

// The protection PIN (plan clipboard:5YphHIZpETUW): six digits that let one irreversible action run. Kept as an HMAC under an
// ARK key, so its file is worth nothing without the ARK; the PIN arrives only sealed by the operator's browser, never leaves,
// and never reaches the audit (that records the outer request's ids and a result code).

const MINUTE = 60_000;
export const VAULT_PIN = { freeTries: 5, firstWaitMs: 15 * MINUTE, maxWaitMs: 24 * 60 * MINUTE, challengeMs: 5 * MINUTE, grantMs: 5 * MINUTE,
  resetWaitMs: 24 * 60 * MINUTE, rootResetWaitMs: 72 * 60 * MINUTE, resetUsableMs: 7 * 24 * 60 * MINUTE } as const;

const scopeShape = { ownerUserId: z.string().min(1).max(200), vaultId: z.string().regex(/^vault:[A-Za-z0-9_-]{16,64}$/) };
const operatorShape = { operatorSignature: z.string().length(86), unlockPublicKey: z.string().regex(/^[A-Za-z0-9_-]{40,120}$/), serverShareEnvelope: vaultSymmetricEnvelopeSchema };
const schemas = {
  challenge: z.object(scopeShape).strict(),
  sealed: z.object({ ...scopeShape, sealedPin: vaultTransportEnvelopeSchema }).strict(),
  /** The operator fields are for a set without the old PIN: the first one, or after a reset's wait. */
  set: z.object({ ...scopeShape, sealedPin: vaultTransportEnvelopeSchema, operator: z.object(operatorShape).strict().optional() }).strict(),
  /** Without the operator fields it stands only on root's file (nothing left: no PIN, no master password, no recovery key). */
  reset: z.object({ ...scopeShape, challenge: z.string().max(64), cancel: z.boolean(), operator: z.object(operatorShape).strict().optional() }).strict(),
  use: z.object({ ...scopeShape, grant: vaultPinGrantSchema, action: vaultPinActionSchema, targets: vaultPinTargetsSchema }).strict()
};
const recordSchema = z.object({ mac: z.string().length(43).nullable(), tries: z.number().int().min(0), lockedUntil: z.number(), resetAt: z.number().nullable(),
  /** The pending reset was root's: the new PIN then needs no signature either. */
  byRoot: z.boolean(), mode: vaultPinModeSchema }).strict();
type PinRecord = z.infer<typeof recordSchema>;
type Scope = { ownerUserId: string; vaultId: string };
type Operator = z.infer<z.ZodObject<typeof operatorShape>>;

const obvious = (pin: string) => /^(\d{1,3})\1+$/.test(pin) || "012345678901234".includes(pin) || "987654321098765".includes(pin);
const sameTargets = (a: string[], b: string[]) => vaultCanonicalJson([...new Set(a)].sort()) === vaultCanonicalJson([...new Set(b)].sort());

export function createVaultPinHandlers(broker: {
  ark: Uint8Array; stateDir: string; now: () => Date; refusal: (reason: string) => Error;
  /** The vaults (owner|vault) the audit says once had a PIN: one missing from the state file is lost, not new. */
  everSet: ReadonlySet<string>;
  open: (scope: Scope, sealed: unknown) => Promise<Uint8Array>;
  /** Throws unless the enrolled unlock key signed exactly this request. */
  requireOperator: (kind: "pin-set" | "pin-reset", request: Scope & Record<string, unknown>, operator: Operator) => Promise<void>;
  /** Throws unless root named this vault in its file within the last hour. */
  requireRoot: (scope: Scope) => void;
  sign: (claims: VaultPinGrantClaims) => Promise<unknown>;
  verify: (grant: unknown) => Promise<VaultPinGrantClaims>;
}) {
  const { refusal } = broker;
  const time = () => broker.now().getTime();
  const path = join(broker.stateDir, "pins.json");
  let pins: Record<string, PinRecord> = {};
  // A missing or damaged file falls through to everSet below, so it never reads as "no PIN yet".
  try { pins = z.record(z.string(), recordSchema).parse(JSON.parse(readFileSync(path, "utf8"))); } catch { /* first start, or lost */ }
  const idOf = (scope: Scope) => `${scope.ownerUserId}|${scope.vaultId}`;
  const recordOf = (scope: Scope): PinRecord | null => pins[idOf(scope)] ?? (broker.everSet.has(idOf(scope)) ? { mac: null, tries: 0, lockedUntil: 0, resetAt: null, byRoot: false, mode: "ON" } : null);
  const save = (scope: Scope, record: PinRecord) => {
    pins = { ...pins, [idOf(scope)]: record };
    writeFileSync(`${path}.tmp`, JSON.stringify(pins), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  };
  const macOf = async (scope: Scope, pin: string) => createHmac("sha256", await deriveVaultKey(broker.ark, `space-vault/pin/v1|${idOf(scope)}`)).update(pin).digest();

  const challenges = new Map<string, { id: string; until: number }>();
  const grants = new Map<string, VaultPinGrantClaims>();
  const takeChallenge = (scope: Scope, challenge: string) => {
    const known = challenges.get(challenge);
    challenges.delete(challenge);
    if (!known || known.id !== idOf(scope) || known.until <= time()) throw refusal("CHALLENGE_REFUSED");
  };
  const openPayload = async (scope: Scope, sealed: unknown) => {
    const bytes = await broker.open(scope, sealed);
    let payload;
    try { payload = vaultPinPayloadSchema.parse(JSON.parse(new TextDecoder().decode(bytes))); } catch { throw refusal("BAD_REQUEST"); } finally { bytes.fill(0); }
    takeChallenge(scope, payload.challenge);
    return payload;
  };
  /** One try. Counted and on disk before the comparison, with no await between them: a crash or parallel tries win nothing. */
  const tryPin = async (scope: Scope, pin: string) => {
    const mac = await macOf(scope, pin);
    const record = recordOf(scope);
    if (!record) throw refusal("PIN_NOT_SET");
    if (!record.mac) throw refusal("PIN_STATE_LOST");
    if (record.lockedUntil > time()) throw refusal("PIN_LOCKED");
    const tries = record.tries + 1;
    const wait = tries < VAULT_PIN.freeTries ? 0 : Math.min(VAULT_PIN.firstWaitMs * 2 ** (tries - VAULT_PIN.freeTries), VAULT_PIN.maxWaitMs);
    save(scope, { ...record, tries, lockedUntil: wait ? time() + wait : 0 });
    if (!timingSafeEqual(mac, vaultBase64url.decode(record.mac))) throw refusal("PIN_WRONG");
    // The right PIN also cancels a pending reset: whoever asked for it did not need one.
    save(scope, { ...record, tries: 0, lockedUntil: 0, resetAt: null, byRoot: false });
  };

  return {
    /** A one-time challenge, and what the dialog shows. */
    async "POST /v1/pin-challenge"(raw: unknown) {
      const scope = schemas.challenge.parse(raw);
      const at = time();
      for (const [challenge, { until }] of challenges) if (until <= at) challenges.delete(challenge);
      const challenge = vaultBase64url.encode(vaultRandomBytes(32));
      challenges.set(challenge, { id: idOf(scope), until: at + VAULT_PIN.challengeMs });
      const record = recordOf(scope);
      const iso = (value: number | null | undefined) => (value ? new Date(value).toISOString() : null);
      return { challenge, mode: record?.mode ?? "SHADOW", state: !record ? "NOT_SET" : record.mac ? "SET" : "LOST", wrongTries: record?.tries ?? 0,
        lockedUntil: record && record.lockedUntil > at ? iso(record.lockedUntil) : null, resetAt: iso(record?.resetAt) };
    },

    async "POST /v1/pin-set"(raw: unknown) {
      const { operator, ...input } = schemas.set.parse(raw);
      const payload = await openPayload(input, input.sealedPin);
      if (payload.purpose !== "SET") throw refusal("BAD_REQUEST");
      if (obvious(payload.pin)) throw refusal("PIN_TOO_SIMPLE");
      const mac = (await macOf(input, payload.pin)).toString("base64url");
      if (payload.oldPin) await tryPin(input, payload.oldPin);
      else {
        if (operator) await broker.requireOperator("pin-set", input, operator);
        const record = recordOf(input);
        if (!operator && !record?.byRoot) throw refusal("OPERATOR_SIGNATURE_REFUSED");
        if (record && (!record.resetAt || time() < record.resetAt || time() >= record.resetAt + VAULT_PIN.resetUsableMs)) throw refusal("PIN_RESET_REQUIRED");
      }
      save(input, { mac, tries: 0, lockedUntil: 0, resetAt: null, byRoot: false, mode: recordOf(input)?.mode ?? "SHADOW" });
      return { set: true };
    },

    /** Forgotten PIN: the unlock key starts a 24 hour wait, root a 72 hour one (a repeat keeps it), then pin-set works without the old one. */
    async "POST /v1/pin-reset"(raw: unknown) {
      const { operator, ...input } = schemas.reset.parse(raw);
      takeChallenge(input, input.challenge);
      if (operator) await broker.requireOperator("pin-reset", input, operator); else broker.requireRoot(input);
      const record = recordOf(input);
      if (!record) throw refusal("PIN_NOT_SET");
      const pending = record.resetAt && time() < record.resetAt + VAULT_PIN.resetUsableMs ? record.resetAt : null;
      const started = !input.cancel && !pending;
      const resetAt = input.cancel ? null : pending ?? time() + (operator ? VAULT_PIN.resetWaitMs : VAULT_PIN.rootResetWaitMs);
      save(input, { ...record, resetAt, byRoot: started ? !operator : resetAt !== null && record.byRoot });
      return { resetAt: resetAt && new Date(resetAt).toISOString(), started };
    },

    /** Only the right PIN changes the mode, OFF included. */
    async "POST /v1/pin-mode"(raw: unknown) {
      const input = schemas.sealed.parse(raw);
      const payload = await openPayload(input, input.sealedPin);
      if (payload.purpose !== "GRANT" || payload.action !== VAULT_PIN_MODE_ACTION) throw refusal("BAD_REQUEST");
      const mode = vaultPinModeSchema.parse(payload.targets[0]);
      await tryPin(input, payload.pin);
      save(input, { ...recordOf(input)!, mode });
      return { mode };
    },

    /** The right PIN buys one grant for the action and targets the browser sealed with it, so the API cannot swap them. */
    async "POST /v1/pin-verify"(raw: unknown) {
      const input = schemas.sealed.parse(raw);
      const payload = await openPayload(input, input.sealedPin);
      if (payload.purpose !== "GRANT") throw refusal("BAD_REQUEST");
      await tryPin(input, payload.pin);
      const at = time();
      const claims: VaultPinGrantClaims = { v: 1, kind: "PIN_GRANT", ownerUserId: input.ownerUserId, vaultId: input.vaultId, action: payload.action, targets: payload.targets,
        nonce: vaultBase64url.encode(vaultRandomBytes(32)), issuedAt: new Date(at - 1000).toISOString(), expiresAt: new Date(at + VAULT_PIN.grantMs).toISOString() };
      for (const [nonce, open] of grants) if (Date.parse(open.expiresAt) <= at) grants.delete(nonce);
      grants.set(claims.nonce, claims);
      return { grant: await broker.sign(claims) };
    },

    /** The executor spends the grant right before it acts. Any use ends it, a mismatched one too; a restart voids them all. */
    async "POST /v1/pin-use"(raw: unknown) {
      const input = schemas.use.parse(raw);
      const claims = await broker.verify(input.grant);
      if (!grants.delete(claims.nonce)) throw refusal("GRANT_USED");
      if (idOf(claims) !== idOf(input) || claims.action !== input.action || !sameTargets(claims.targets, input.targets)) throw refusal("GRANT_MISMATCH");
      return { used: true };
    }
  };
}
