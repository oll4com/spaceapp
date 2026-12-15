import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { newVaultHandle, sealToVaultPublicKey, vaultBase64url, vaultRandomBytes, VAULT_ADB_HANDLES, VAULT_ADB_ORIGIN, type VaultUseClaims } from "@space/contracts";
import { adbTypeScript, runAdbFill } from "../src/vault/adb-fill.js";
import type { SealedFillBroker } from "../src/vault/sealed-fill.js";

// Synthetic values only. The device script runs in a local sh with fake dumpsys/input, so the quoting is checked by a real shell.
const VALUE = "SYNTHETIC p'w\"%s$(x)`y`\\;&|%%s%";

function onFakeDevice(script: string, focus = "com.google.android.gms/.auth.uiflows.minutemaid.MinuteMaidActivity") {
  const fakes = `dumpsys() { echo "  mCurrentFocus=Window{6e0944 u0 ${focus}}"; }\ninput() { [ "$1" = text ] && printf '%s\\036' "$2"; [ "$1" = keyevent ] && printf 'KEY%s\\036' "$2"; return 0; }\n`;
  try { return { code: 0, typed: execFileSync("sh", ["-s"], { input: fakes + script }).toString().split("\x1e").slice(0, -1) }; }
  catch (error) { return { code: (error as { status: number }).status, typed: [] }; }
}

describe("adbTypeScript", () => {
  it("types the exact value through the device's sh, with no piece input text would turn into a space", () => {
    const run = onFakeDevice(adbTypeScript(VALUE, false)!);
    expect(run.code).toBe(0);
    expect(run.typed.join("")).toBe(VALUE);
    expect(run.typed.every((piece) => !piece.includes("%s"))).toBe(true);
  });
  it("presses Enter only when submitting", () => {
    expect(onFakeDevice(adbTypeScript("abc", true)!).typed).toEqual(["abc", "KEY66"]);
  });
  it("types nothing unless Google Play services has focus", () => {
    expect(onFakeDevice(adbTypeScript("abc", false)!, "com.oll4.spaceapp.nous/com.oll4.spaceapp.nous.MainActivity")).toEqual({ code: 3, typed: [] });
  });
  it("refuses what input text cannot type", () => {
    expect(adbTypeScript("pässword", false)).toBeNull();
    expect(adbTypeScript("a\nb", false)).toBeNull();
  });
});

describe("runAdbFill", () => {
  function harness(overrides: Partial<VaultUseClaims> = {}) {
    const claims: VaultUseClaims = {
      v: 1, kind: "USE", certId: newVaultHandle("vault_delegation"), ownerUserId: "user:alice", vaultId: newVaultHandle("vault"), generation: 1, epoch: 1,
      handle: VAULT_ADB_HANDLES[0]!, origin: VAULT_ADB_ORIGIN, fields: ["PASSWORD"], submit: false, paneId: "android-lab", targetId: "emulator-5554",
      pageId: "emulator-5554", frameId: "adb", nonce: vaultBase64url.encode(vaultRandomBytes(32)), issuedAt: "2026-12-15T00:00:00.000Z", expiresAt: "2026-12-15T01:00:00.000Z", ...overrides
    };
    const broker: SealedFillBroker = {
      verifyUse: async () => claims,
      openFill: async ({ replyPublicKey }) => sealToVaultPublicKey(vaultBase64url.decode(replyPublicKey),
        new TextEncoder().encode(JSON.stringify({ USERNAME: "lab@example.invalid", PASSWORD: VALUE })), { ownerUserId: claims.ownerUserId, vaultId: claims.vaultId, keyVersion: 1 }),
      signup: async () => { throw new Error("not used"); }
    };
    const envelope = { v: 1, alg: "A256GCM", purpose: "FILL_FIELD", keyVersion: 1, nonce: "A".repeat(16), ct: "B".repeat(40) } as const;
    const request = { mode: "ADB", totp: false, capability: { claims, sig: "s".repeat(86), keyVersion: 1 }, keyEnvelope: { ...envelope, purpose: "FILL_KEY" }, fieldEnvelopes: { PASSWORD: envelope } };
    const device = vi.fn(async (_serial: string, script: string) => onFakeDevice(script).code);
    return { broker, request, device };
  }
  const now = new Date("2026-12-15T00:30:00.000Z");

  it("types the stored field on the allowlisted device and answers only a status", async () => {
    const { broker, request, device } = harness();
    const result = await runAdbFill(broker, request, now, device);
    expect(result).toEqual({ status: "FILLED", reason: null, sealedGenerated: null, typed: true });
    expect(device).toHaveBeenCalledWith("emulator-5554", expect.any(String));
    expect(JSON.stringify(result)).not.toContain("SYNTHETIC");
  });
  it.each([
    [{ targetId: "emulator-5556", pageId: "emulator-5556" }, "BLOCKED", "DEVICE_NOT_ALLOWED"],
    [{ paneId: "pane:browser" }, "BLOCKED", "DEVICE_NOT_ALLOWED"],
    [{ handle: "vault_item:AnotherGoogleLogin00" }, "BLOCKED", "NOT_LAB_ITEM"],
    [{ origin: "https://login.example" }, "ORIGIN_MISMATCH", "ORIGIN_NOT_GOOGLE"],
    [{ fields: ["USERNAME", "PASSWORD"] }, "BLOCKED", "MODE_MISMATCH"]
  ] as const)("refuses %j before any value is opened", async (overrides, status, reason) => {
    const { broker, request, device } = harness(overrides as Partial<VaultUseClaims>);
    const open = vi.spyOn(broker, "openFill");
    expect(await runAdbFill(broker, request, now, device)).toMatchObject({ status, reason });
    expect(open).not.toHaveBeenCalled();
    expect(device).not.toHaveBeenCalled();
  });
  it("answers the focus refusal and a device failure by code", async () => {
    const { broker, request } = harness();
    expect(await runAdbFill(broker, request, now, async () => 3)).toMatchObject({ status: "ORIGIN_MISMATCH", reason: "FOCUS_NOT_GOOGLE_SIGNIN" });
    expect(await runAdbFill(broker, harness().request, now, async () => null)).toMatchObject({ status: "BLOCKED", reason: "DEVICE_UNAVAILABLE" });
  });
});
