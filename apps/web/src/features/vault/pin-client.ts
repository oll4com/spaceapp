import { VAULT_PIN_MODE_ACTION, sealToVaultPublicKey, vaultBase64url, vaultPinRequestTargets, type VaultPinMode, type VaultPinPayload } from "@space/contracts";
import { api } from "../../api.js";
import type { SpaceApiError } from "../../live-api.js";
import { plainError } from "../../runtime/SpaceRuntime.js";
import { signVaultOperatorRequest } from "./vault-client.js";
import { vaultSessionKeys } from "./vault-session.js";

// The browser side of the protection PIN (docs/agents/protection-pin.md): six digits sealed to the Vault broker with a one-time
// challenge and what they allow, so neither the API nor an agent ever reads them.

type Unsealed = VaultPinPayload extends infer P ? P extends VaultPinPayload ? Omit<P, "challenge"> : never : never;

async function sealPin(payload: Unsealed) {
  const [state, broker, { challenge }] = await Promise.all([api.vaultState(), api.vaultBroker(), api.vaultPinStatus()]);
  if (!state.vault) throw new Error("Set up the Vault first.");
  return sealToVaultPublicKey(vaultBase64url.decode(broker.publicKey), new TextEncoder().encode(JSON.stringify({ ...payload, challenge })),
    { ownerUserId: state.ownerUserId, vaultId: state.vault.vaultId, keyVersion: 1 });
}

/** The old PIN replaces it at once; without it the unlocked Vault signs, and a locked one stands only on root's reset file. */
export async function setPin(pin: string, oldPin?: string): Promise<void> {
  const body = { sealedPin: await sealPin({ purpose: "SET", pin, ...(oldPin ? { oldPin } : {}) }) };
  const keys = vaultSessionKeys();
  await api.vaultPinSet(keys && !oldPin ? await signVaultOperatorRequest(keys, "pin-set", body) : body);
}

export async function resetPin(cancel: boolean): Promise<void> {
  const body = { challenge: (await api.vaultPinStatus()).challenge, cancel };
  const keys = vaultSessionKeys();
  await api.vaultPinReset(keys ? await signVaultOperatorRequest(keys, "pin-reset", body) : body);
}

export async function setPinMode(pin: string, mode: VaultPinMode): Promise<void> {
  await api.vaultPinMode({ sealedPin: await sealPin({ purpose: "GRANT", pin, action: VAULT_PIN_MODE_ACTION, targets: [mode] }) });
}

/** A grant for exactly the named targets, else for this very request, as the header value that carries it. */
export async function pinGrant(pin: string, held: { action: string; targets?: string[]; method: string; url: string; body: unknown }): Promise<string> {
  const targets = held.targets ?? await vaultPinRequestTargets(held.method, new URL(held.url, window.location.origin).href, held.body);
  const { grant } = await api.vaultPinVerify({ sealedPin: await sealPin({ purpose: "GRANT", pin, action: held.action, targets }) });
  return vaultBase64url.encode(new TextEncoder().encode(JSON.stringify(grant)));
}

const REASONS: Record<string, string> = {
  PIN_WRONG: "The PIN is not correct.",
  PIN_LOCKED: "Too many wrong tries: the PIN waits.",
  PIN_NOT_SET: "No protection PIN is set for your account.",
  PIN_STATE_LOST: "The server lost the PIN. Reset it in Vault, Settings, Protection PIN.",
  PIN_TOO_SIMPLE: "This PIN is too easy to guess. Choose one without repeats or sequences.",
  PIN_RESET_REQUIRED: "A PIN is already set. Type the current one, or reset it.",
  OPERATOR_SIGNATURE_REFUSED: "Unlock the Vault first. With the master password and the recovery key lost too, use the server command below.",
  VAULT_BROKER_UNAVAILABLE: "The Vault's key service is not running or needs its update.",
  VAULT_NOT_ENROLLED: "Only the owner's PIN allows this, and your account has none."
};
export const pinErrorText = (error: unknown): string => REASONS[(error as Partial<SpaceApiError> | null)?.code ?? ""] ?? plainError(error);
