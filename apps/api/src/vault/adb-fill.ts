import { spawn } from "../safe-child-process.js";
import {
  openWithVaultPrivateKey, parseVaultOtp, generateVaultTransportKey, vaultBase64url, vaultHostAdbFillRequestSchema, vaultTotp, wipeVaultBytes,
  SPACE_INSTALL_ROOT, VAULT_ADB_FRAME, VAULT_ADB_HANDLES, VAULT_ADB_ORIGIN, VAULT_ADB_PANE, type VaultHostFillResult, type VaultUseClaims
} from "@space/contracts";
import { childProcessEnv } from "../child-process-env.js";
import type { SealedFillBroker } from "./sealed-fill.js";

// The Vault's fill into an Android lab device (operator 15/12: phone tests run on the public-host emulator, never the operator's phone).
// Runs in the Browser Host only, like the sealed browser fill: the broker seals the field to this process, which sends it over
// ssh's stdin to public-host, whose forced command (deploy/space-vault-android-ime/fill.sh) pipes it to the Space Vault keyboard on the
// emulator. That keyboard commits it only into Google sign-in's field of the role's type (a masked password field for PASSWORD), so
// the value is never an argv anywhere nor shown in clear text, and is never logged or returned; the answer is a status word.
// Only the lab account's items go there (VAULT_ADB_HANDLES): agents drive the emulator and could still unmask a field themselves.

/** The allowlisted devices: the public-host emulator, reached with the Browser Host's own key (secrets/android-lab-adb.key), pinned there to fill.sh. */
export const VAULT_ADB_DEVICES: Record<string, { host: string }> = { "emulator-5554": { host: "android@192.0.2.222" } };
const SECRETS = `${SPACE_INSTALL_ROOT}/secrets`;
/** The keyboard's answers (VaultIme.java, fill.sh) and what each becomes. */
const KEYBOARD_ANSWERS: Record<string, [VaultHostFillResult["status"], string]> = {
  WRONG_APP: ["ORIGIN_MISMATCH", "FOCUS_NOT_GOOGLE_SIGNIN"], WRONG_FIELD: ["BLOCKED", "FIELD_TYPE_MISMATCH"],
  NO_FIELD: ["BLOCKED", "NO_FOCUSED_FIELD"], NO_KEYBOARD: ["BLOCKED", "DEVICE_KEYBOARD_MISSING"]
};

/** The keyboard's request: one line each for role, value and submit. Null for a value one line cannot carry. */
export function keyboardPayload(role: string, value: string, submit: boolean): string | null {
  return value && [...value].every((char) => char >= " " && char !== "\x7f") ? `${role}\n${value}\n${submit ? 1 : 0}\n` : null;
}

/** Sends the payload to the device; resolves to the keyboard's status word, or null (ssh or adb failed, or anything else came back). */
export function runOnDevice(serial: string, payload: string): Promise<string | null> {
  const device = VAULT_ADB_DEVICES[serial]!;
  return new Promise((resolve) => {
    const child = spawn("ssh", ["-F", "/dev/null", "-i", `${SECRETS}/android-lab-adb.key`, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
      "-o", `UserKnownHostsFile=${SECRETS}/android-lab.known_hosts`, "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
      device.host, "space-vault-ime-fill"], { stdio: ["pipe", "pipe", "ignore"], env: childProcessEnv() });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => { if (out.length < 200) out += chunk.toString("utf8"); });
    const timer = setTimeout(() => child.kill("SIGKILL"), 45_000);
    child.on("error", () => { clearTimeout(timer); resolve(null); });
    child.on("close", () => { clearTimeout(timer); const word = out.trim().split("\n").pop() ?? ""; resolve(/^[A-Z_]{2,40}$/.test(word) ? word : null); });
    child.stdin.on("error", () => undefined);
    child.stdin.end(payload);
  });
}

export async function runAdbFill(broker: SealedFillBroker, rawRequest: unknown, now = new Date(), run = runOnDevice): Promise<VaultHostFillResult> {
  const answer = (status: VaultHostFillResult["status"], reason: string | null, typed = false): VaultHostFillResult => ({ status, reason, sealedGenerated: null, typed });
  const parsed = vaultHostAdbFillRequestSchema.safeParse(rawRequest);
  if (!parsed.success) return answer("BLOCKED", "BAD_REQUEST");
  const request = parsed.data;
  let claims: VaultUseClaims;
  try { claims = await broker.verifyUse(request.capability, now); } catch { return answer("BLOCKED", "CAPABILITY_INVALID"); }
  if (claims.paneId !== VAULT_ADB_PANE || claims.frameId !== VAULT_ADB_FRAME || !Object.hasOwn(VAULT_ADB_DEVICES, claims.targetId)) return answer("BLOCKED", "DEVICE_NOT_ALLOWED");
  if (!VAULT_ADB_HANDLES.includes(claims.handle)) return answer("BLOCKED", "NOT_LAB_ITEM");
  if (claims.origin !== VAULT_ADB_ORIGIN) return answer("ORIGIN_MISMATCH", "ORIGIN_NOT_GOOGLE");
  const role = request.totp ? "OTP" : claims.fields[0];
  if (claims.generate || claims.fields.length !== 1 || (request.totp ? role !== "OTP" : role !== "USERNAME" && role !== "PASSWORD")) return answer("BLOCKED", "MODE_MISMATCH");

  const reply = await generateVaultTransportKey();
  let value: string;
  try {
    const sealed = await broker.openFill({ capability: request.capability, keyEnvelope: request.keyEnvelope, fieldEnvelopes: request.fieldEnvelopes, replyPublicKey: vaultBase64url.encode(reply.publicKey) });
    const opened = await openWithVaultPrivateKey(reply.privateKey, reply.publicKey, sealed, { ownerUserId: claims.ownerUserId, vaultId: claims.vaultId, keyVersion: 1 });
    const stored = (JSON.parse(new TextDecoder().decode(opened)) as Record<string, string | undefined>)[role!] ?? "";
    wipeVaultBytes(opened);
    if (request.totp) {
      const otp = parseVaultOtp(stored);
      if (!otp) return answer("BLOCKED", "OTP_SEED_INVALID");
      value = await vaultTotp(otp.secret, now, otp);
      wipeVaultBytes(otp.secret);
    } else value = stored;
  } catch { return answer("BLOCKED", "BROKER_REFUSED"); } finally { wipeVaultBytes(reply.privateKey); }
  if (!value) return answer("BLOCKED", "FIELD_EMPTY");
  const payload = keyboardPayload(role!, value, claims.submit);
  if (!payload) return answer("BLOCKED", "UNSUPPORTED_CHARACTERS");
  const word = await run(claims.targetId, payload);
  if (word === "OK") return answer(claims.submit ? "SUBMITTED" : "FILLED", null, true);
  const [status, reason] = KEYBOARD_ANSWERS[word ?? ""] ?? ["BLOCKED", "DEVICE_UNAVAILABLE"];
  return answer(status, reason);
}
