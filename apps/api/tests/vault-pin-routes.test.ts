import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "@space/contracts";
import { VaultBrokerRefusedError } from "../src/vault/broker-client.js";
import { registerVaultPinRoutes } from "../src/vault/pin-routes.js";

// The API's side of the protection PIN: who may call, what is relayed, and who hears about it. The broker's rules: vault-broker-pin.test.ts.
const user = { id: "user:alice", email: "alice@example.invalid", role: "ADMIN" } as AuthUser;
const sealedPin = { v: 1, alg: "X25519-HKDF-A256GCM", purpose: "TRANSPORT", keyVersion: 1, epk: "e".repeat(59), nonce: "n".repeat(16), ct: "c".repeat(80) };
const signature = "s".repeat(86);
const apps: Array<{ close(): Promise<unknown> }> = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

async function setup(options: { person?: boolean; fresh?: boolean; wrongTries?: number; refuse?: string; started?: boolean } = {}) {
  const app = Fastify();
  apps.push(app);
  app.decorateRequest("user", null as never);
  app.addHook("onRequest", async (request) => { request.user = user; });
  const pin = vi.fn(async (op: string) => {
    if (op === "challenge") return { challenge: "c".repeat(43), mode: "ON", state: "SET", wrongTries: options.wrongTries ?? 0, lockedUntil: null, resetAt: null };
    if (options.refuse) throw new VaultBrokerRefusedError(options.refuse);
    return op === "reset" ? { resetAt: "2026-12-24T12:00:00.000Z", started: options.started ?? true } : { set: true };
  });
  const raise = vi.fn(async () => undefined), mail = vi.fn(async () => ({ result: "SENT" as const, from: user.email })), audit = vi.fn(async () => undefined);
  registerVaultPinRoutes(app, {
    store: { upsertUser: async () => user, recordAuditEvent: audit } as never, routeOptions: {},
    assertPerson: () => { if (options.person === false) throw Object.assign(new Error("person"), { statusCode: 403 }); },
    stepUp: { fresh: () => options.fresh ?? true }, notifications: { raise } as never, mail: mail as never,
    vault: () => ({ repository: { getVault: async () => ({ vaultId: "vault:aaaaaaaaaaaaaaaaaaaaaa", unlockPublicKey: "u", serverShareEnvelope: "share" }) }, broker: { pin } }) as never
  });
  const post = (path: string, body: unknown = {}) => app.inject({ method: "POST", url: `/api/space-vault/pin/${path}`, payload: body as object });
  return { post, pin, raise, mail };
}
const resetBody = { challenge: "c".repeat(43), cancel: false, operatorSignature: signature };

describe("protection PIN routes", () => {
  it("answers only a person", async () => {
    const { post, pin } = await setup({ person: false });
    for (const [path, body] of [["challenge", {}], ["set", { sealedPin }], ["mode", { sealedPin }], ["verify", { sealedPin }], ["reset", resetBody]] as const) expect((await post(path, body)).statusCode, path).toBe(403);
    expect(pin).not.toHaveBeenCalled();
  });

  it("names the owner and Vault the digits are sealed to", async () => {
    expect((await (await setup()).post("challenge")).json()).toMatchObject({ state: "SET", ownerUserId: user.id, vaultId: "vault:aaaaaaaaaaaaaaaaaaaaaa" });
  });

  it("starts a reset only after a fresh sign-in and tells the owner by card and mail, once", async () => {
    const stale = await setup({ fresh: false });
    expect((await stale.post("reset", resetBody)).statusCode).toBe(401);
    expect(stale.pin).not.toHaveBeenCalled();
    // Stopping a reset never waits for a sign-in.
    expect((await stale.post("reset", { ...resetBody, cancel: true })).statusCode).toBe(200);

    const { post, pin, raise, mail } = await setup();
    expect((await post("reset", resetBody)).json()).toEqual({ resetAt: "2026-12-24T12:00:00.000Z" });
    expect(pin).toHaveBeenCalledWith("reset", expect.objectContaining({ ownerUserId: user.id, operator: { operatorSignature: signature, unlockPublicKey: "u", serverShareEnvelope: "share" } }));
    expect(raise).toHaveBeenCalledWith(expect.objectContaining({ kind: "VAULT_PIN_RESET", severity: "URGENT" }));
    expect(mail).toHaveBeenCalledWith(expect.objectContaining({ to: user.email }));
    const repeat = await setup({ started: false });
    await repeat.post("reset", resetBody);
    expect(repeat.raise).not.toHaveBeenCalled();
  });

  it("passes the broker's reason on and reports the third wrong PIN", async () => {
    for (const [path, wrongTries, notices] of [["set", 2, 0], ["set", 3, 1], ["mode", 3, 1], ["verify", 3, 1]] as const) {
      const { post, raise, mail } = await setup({ refuse: "PIN_WRONG", wrongTries });
      const answer = await post(path, { sealedPin });
      expect([answer.statusCode, answer.json().code]).toEqual([409, "PIN_WRONG"]);
      expect(raise).toHaveBeenCalledTimes(notices);
      expect(mail).toHaveBeenCalledTimes(notices);
    }
    const { post, raise } = await setup({ refuse: "PIN_LOCKED", wrongTries: 5 });
    expect((await post("set", { sealedPin })).json().code).toBe("PIN_LOCKED");
    expect(raise).not.toHaveBeenCalled();
  });
});
