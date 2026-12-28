import { describe, expect, it, vi } from "vitest";
import { sealToVaultPublicKey, vaultBase64url, vaultRandomBytes, newVaultHandle, VAULT_ADB_HANDLES, VAULT_ADB_ORIGIN, type VaultUseClaims } from "@space/contracts";
import { keyboardPayload, runAdbFill } from "../src/vault/adb-fill.js";
import type { SealedFillBroker } from "../src/vault/sealed-fill.js";

// Synthetic values only. The device is a fake that answers like the Space Vault keyboard (deploy/space-vault-android-ime).
const VALUE = "SYNTHETIC p'w\"%s$(x)`y`\\;&|ü";

describe("keyboardPayload", () => {
  it("carries the value verbatim on its own line, special characters too", () => {
    expect(keyboardPayload("PASSWORD", VALUE, false)).toBe(`PASSWORD\n${VALUE}\n0\n`);
    expect(keyboardPayload("USERNAME", "a", true)).toBe("USERNAME\na\n1\n");
  });
  it("refuses a value one line cannot carry", () => {
    expect(keyboardPayload("PASSWORD", "a\nb", false)).toBeNull();
    expect(keyboardPayload("PASSWORD", "a\rb", false)).toBeNull();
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
    const device = vi.fn(async (...call: [serial: string, payload: string]): Promise<string | null> => call.length ? "OK" : null);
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
  it("sends the value only to the device and maps the keyboard's refusals", async () => {
    const { broker, request, device } = harness();
    await runAdbFill(broker, request, now, device);
    expect(device.mock.calls[0]![1]).toBe(`PASSWORD\n${VALUE}\n0\n`);
    for (const [word, status, reason] of [["WRONG_APP", "ORIGIN_MISMATCH", "FOCUS_NOT_GOOGLE_SIGNIN"], ["WRONG_FIELD", "BLOCKED", "FIELD_TYPE_MISMATCH"],
      ["NO_FIELD", "BLOCKED", "NO_FOCUSED_FIELD"], ["NO_KEYBOARD", "BLOCKED", "DEVICE_KEYBOARD_MISSING"], [null, "BLOCKED", "DEVICE_UNAVAILABLE"]] as const) {
      expect(await runAdbFill(broker, harness().request, now, async () => word)).toMatchObject({ status, reason });
    }
  });
});
