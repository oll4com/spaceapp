import { spawn } from "../safe-child-process.js";
import {
  openWithVaultPrivateKey, parseVaultOtp, generateVaultTransportKey, vaultBase64url, vaultHostAdbFillRequestSchema, vaultTotp, wipeVaultBytes,
  SPACE_INSTALL_ROOT, VAULT_ADB_HANDLES, VAULT_ADB_ORIGIN, type VaultHostFillResult, type VaultUseClaims
} from "@space/contracts";
import { childProcessEnv } from "../child-process-env.js";
import type { SealedFillBroker } from "./sealed-fill.js";

// The Vault's fill into an Android lab device (operator 15/12: phone tests run on the public-host emulator, never the operator's phone).
// Runs in the Browser Host only, like the sealed browser fill: the broker seals the field to this process, which types it into
// the device's focused field through `adb shell` over ssh. The value goes only through ssh's stdin (never an argv on this host or
// public-host) and is never logged or returned; the answer is a status and a reason code.
// shortcut: agents drive the emulator, so one bent on it can read a typed value there (`input text`'s argv, a shown password);
// hence only the lab account's items (VAULT_ADB_HANDLES). An IME that checks the field type is the upgrade if more must go there.

/**
 * The allowlisted devices: the public-host emulator, reached with the Browser Host's own key (secrets/android-lab-adb.key), whose
 * authorized_keys line on public-host forces this same command. `adb` is relative to the remote user's home.
 */
export const VAULT_ADB_DEVICES: Record<string, { host: string; adb: string }> = {
  "emulator-5554": { host: "android@192.0.2.222", adb: "android-sdk/platform-tools/adb" }
};
/** The capability's pane and frame for a device fill: no browser pane carries these ids. */
export const VAULT_ADB_PANE = "android-lab";
export const VAULT_ADB_FRAME = "adb";
const SECRETS = `${SPACE_INSTALL_ROOT}/secrets`;
/** Exit code of the device script when the focused window is not Google's sign-in (Google Play services). */
const FOCUS_REFUSED = 3;

/**
 * The script `adb shell` reads from stdin: refuse unless Google Play services has focus, then type the value. `input text` turns
 * "%s" into a space and has no escape for it, so the value is split between "%" and "s" and typed in pieces; each piece is
 * single-quoted for the device's sh. Null for a value `input text` cannot type (anything outside printable ASCII).
 */
export function adbTypeScript(value: string, submit: boolean): string | null {
  if (!/^[\x20-\x7e]+$/.test(value)) return null;
  const quote = (chunk: string) => `'${chunk.replace(/'/g, "'\\''")}'`;
  return [
    `dumpsys window | grep -q 'mCurrentFocus=Window{[^ ]* u0 com\\.google\\.android\\.gms/' || exit ${FOCUS_REFUSED}`,
    ...value.split(/(?<=%)(?=s)/).map((chunk) => `input text ${quote(chunk)} || exit 4`),
    ...(submit ? ["input keyevent 66 || exit 4"] : []),
    "exit 0", ""
  ].join("\n");
}

/** Runs the script on the device; resolves to its exit code (null: ssh or adb failed to finish). Output is discarded unread. */
export function runOnDevice(serial: string, script: string): Promise<number | null> {
  const device = VAULT_ADB_DEVICES[serial]!;
  return new Promise((resolve) => {
    const child = spawn("ssh", ["-F", "/dev/null", "-i", `${SECRETS}/android-lab-adb.key`, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
      "-o", `UserKnownHostsFile=${SECRETS}/android-lab.known_hosts`, "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
      device.host, `${device.adb} -s ${serial} shell`], { stdio: ["pipe", "ignore", "ignore"], env: childProcessEnv() });
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("error", () => { clearTimeout(timer); resolve(null); });
    child.on("close", (code) => { clearTimeout(timer); resolve(code); });
    child.stdin.on("error", () => undefined);
    child.stdin.end(script);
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
  const script = adbTypeScript(value, claims.submit);
  if (!script) return answer("BLOCKED", "UNSUPPORTED_CHARACTERS");
  const code = await run(claims.targetId, script);
  if (code === 0) return answer(claims.submit ? "SUBMITTED" : "FILLED", null, true);
  if (code === FOCUS_REFUSED) return answer("ORIGIN_MISMATCH", "FOCUS_NOT_GOOGLE_SIGNIN");
  // Anything else may have typed part of the value: the agent clears the field before it fills again.
  return answer("BLOCKED", "DEVICE_UNAVAILABLE");
}
