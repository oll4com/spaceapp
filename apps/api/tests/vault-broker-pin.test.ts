import { appendFile, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  generateVaultSigningKey, newVaultHandle, sealToVaultPublicKey, signVaultMessage, splitVaultRootKey, vaultBase64url, vaultOperatorRequestMessage, vaultRandomBytes
} from "@space/contracts";
import { rootGuardCommand, rootGuardHost } from "../src/root-guard.js";
import { createVaultBroker, type VaultBrokerCore } from "../src/vault/broker-server.js";

// The protection PIN in the broker (plan clipboard:5YphHIZpETUW step 5). Synthetic keys and PINs only.
const b64 = vaultBase64url;
const HOUR = 3_600_000;
const PIN = "482915", OTHER = "730264", WRONG = "111222";
const ACTION = "backups.delete", TARGETS = ["b2:vm-101", "b2:vm-102"];
type Body = Record<string, unknown>;
let state: string, at: number, core: VaultBrokerCore, operator: Body, unlock: Awaited<ReturnType<typeof generateVaultSigningKey>>;
const ark = vaultRandomBytes(32);
const scope = { ownerUserId: "user:alice", vaultId: newVaultHandle("vault") };

const boot = async () => { core = await createVaultBroker({ ark, stateDir: state, now: () => new Date(at), movePeerOwnerUid: process.getuid!(), pinResetPath: join(state, "pin-reset.json") }); };
const post = async (path: string, body: Body, channel: "api" | "host" = "api") => (await core.handle("POST", `/v1/${path}`, { ...scope, ...body }, channel)).body as Body;
const status = () => post("pin-challenge", {});
const seal = async (payload: Body) => sealToVaultPublicKey(core.transportPublicKey, new TextEncoder().encode(JSON.stringify(payload)), { ...scope, keyVersion: 1 });
const signed = async (kind: "pin-set" | "pin-reset", body: Body, key = unlock.privateKey) =>
  ({ ...body, operator: { ...operator, operatorSignature: await signVaultMessage(key, vaultOperatorRequestMessage(kind, { ...scope, ...body })) } });
const setBody = async (pin: string, oldPin?: string) =>
  ({ sealedPin: await seal({ purpose: "SET", challenge: (await status()).challenge, pin, ...(oldPin ? { oldPin } : {}) }) });
const set = async (pin: string) => post("pin-set", await signed("pin-set", await setBody(pin)));
const verifyBody = async (pin: string, targets = TARGETS, action = ACTION) =>
  ({ sealedPin: await seal({ purpose: "GRANT", challenge: (await status()).challenge, pin, action, targets }) });
const verify = async (pin: string) => post("pin-verify", await verifyBody(pin));
const use = (grant: unknown, targets = TARGETS, action = ACTION) => post("pin-use", { grant, action, targets });
const reset = async (cancel = false) => post("pin-reset", await signed("pin-reset", { challenge: (await status()).challenge, cancel }));

beforeEach(async () => {
  state = await mkdtemp(join(tmpdir(), "space-vault-pin-"));
  at = Date.parse("2026-12-23T12:00:00Z");
  await boot();
  unlock = await generateVaultSigningKey();
  const unlockPublicKey = b64.encode(unlock.publicKey);
  const { serverShare } = splitVaultRootKey(vaultRandomBytes(32));
  const share = await post("server-share", { keyVersion: 1, unlockPublicKey, sealedServerShare: await sealToVaultPublicKey(core.transportPublicKey, serverShare, { ...scope, keyVersion: 1 }) });
  operator = { unlockPublicKey, serverShareEnvelope: share.serverShareEnvelope };
});
afterEach(() => rm(state, { recursive: true, force: true }));

describe("protection PIN", () => {
  it("sets the first PIN only with the unlock key's signature and refuses obvious ones", async () => {
    expect(await verify(PIN)).toEqual({ error: "PIN_NOT_SET" });
    expect(await post("pin-set", await setBody(PIN))).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
    const forged = await signed("pin-set", await setBody(PIN), (await generateVaultSigningKey()).privateKey);
    expect(await post("pin-set", forged)).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
    for (const pin of ["000000", "123456", "654321", "890123", "121212", "407407"]) expect(await set(pin), pin).toEqual({ error: "PIN_TOO_SIMPLE" });
    expect(await set(PIN)).toEqual({ set: true });
    expect(await status()).toMatchObject({ state: "SET", wrongTries: 0, lockedUntil: null, resetAt: null });
    // The signature alone never replaces a PIN; the old PIN does, at once.
    expect(await set(OTHER)).toEqual({ error: "PIN_RESET_REQUIRED" });
    expect(await post("pin-set", await setBody(OTHER, WRONG))).toEqual({ error: "PIN_WRONG" });
    expect(await post("pin-set", await setBody(OTHER, PIN))).toEqual({ set: true });
    expect(await verify(PIN)).toEqual({ error: "PIN_WRONG" });
    expect((await verify(OTHER)).grant).toBeDefined();
  });

  it("grants one action on exact targets, once, for five minutes, in this process only", async () => {
    await set(PIN);
    const { grant } = await verify(PIN);
    expect(await use(grant, [...TARGETS].reverse())).toEqual({ used: true });
    expect(await use(grant)).toEqual({ error: "GRANT_USED" });
    for (const [targets, action] of [[[...TARGETS, "b2:vm-103"], ACTION], [TARGETS.slice(1), ACTION], [TARGETS, "sites.delete"]] as const) {
      const other = (await verify(PIN)).grant;
      expect(await use(other, [...targets], action)).toEqual({ error: "GRANT_MISMATCH" });
      expect(await use(other)).toEqual({ error: "GRANT_USED" });
    }
    const tampered = structuredClone((await verify(PIN)).grant) as { claims: { targets: string[] } };
    tampered.claims.targets.push("b2:vm-103");
    expect(await use(tampered, tampered.claims.targets)).toEqual({ error: "CERTIFICATE_REFUSED" });
    const late = (await verify(PIN)).grant;
    at += 5 * 60_000;
    expect(await use(late)).toEqual({ error: "EXPIRED" });
    const before = (await verify(PIN)).grant;
    await boot();
    expect(await use(before)).toEqual({ error: "GRANT_USED" });
    expect(await post("pin-verify", await verifyBody(PIN), "host")).toEqual({ error: "NOT_FOUND" });
  });

  it("changes when the PIN is asked only with the right PIN, and keeps it across a new PIN; a lost file reads as ON", async () => {
    expect(await status()).toMatchObject({ mode: "SHADOW" });
    await set(PIN);
    const mode = async (pin: string, target: string, action = "pin.mode") =>
      post("pin-mode", { sealedPin: await seal({ purpose: "GRANT", challenge: (await status()).challenge, pin, action, targets: [target] }) });
    expect(await mode(WRONG, "OFF")).toEqual({ error: "PIN_WRONG" });
    expect(await mode(PIN, "OFF", ACTION)).toEqual({ error: "BAD_REQUEST" });
    expect(await mode(PIN, "MAYBE")).toEqual({ error: "BAD_REQUEST" });
    expect(await status()).toMatchObject({ mode: "SHADOW", wrongTries: 1 });
    expect(await mode(PIN, "ON")).toEqual({ mode: "ON" });
    expect(await post("pin-set", await setBody(OTHER, PIN))).toEqual({ set: true });
    await boot();
    expect(await status()).toMatchObject({ mode: "ON", state: "SET" });
    expect(await mode(OTHER, "OFF")).toEqual({ mode: "OFF" });
    await rm(join(state, "pins.json"));
    await boot();
    expect(await status()).toMatchObject({ mode: "ON", state: "LOST" });
  });

  it("refuses a replayed, expired or cross-purpose sealed PIN", async () => {
    await set(PIN);
    const body = await verifyBody(PIN);
    expect((await post("pin-verify", body)).grant).toBeDefined();
    expect(await post("pin-verify", body)).toEqual({ error: "CHALLENGE_REFUSED" });
    const old = await verifyBody(PIN);
    at += 5 * 60_000;
    expect(await post("pin-verify", old)).toEqual({ error: "CHALLENGE_REFUSED" });
    expect(await post("pin-set", await signed("pin-set", await verifyBody(PIN)))).toEqual({ error: "BAD_REQUEST" });
    expect(await post("pin-verify", await setBody(PIN))).toEqual({ error: "BAD_REQUEST" });
    expect(await status()).toMatchObject({ wrongTries: 0 });
  });

  it("allows five wrong tries, then waits 15 minutes doubling to a day, across restarts and parallel tries", async () => {
    await set(PIN);
    const bodies = await Promise.all(Array.from({ length: 8 }, () => verifyBody(WRONG)));
    const answers = await Promise.all(bodies.map((body) => post("pin-verify", body)));
    expect(answers.map(({ error }) => error).sort()).toEqual([...Array(3).fill("PIN_LOCKED"), ...Array(5).fill("PIN_WRONG")]);
    for (const minutes of [15, 30, 60, 120, 240, 480, 960, 1440, 1440]) {
      await boot();
      expect((await status()).lockedUntil).toBe(new Date(at + minutes * 60_000).toISOString());
      at += minutes * 60_000 - 1;
      expect(await verify(PIN)).toEqual({ error: "PIN_LOCKED" });
      at += 1;
      expect(await verify(WRONG)).toEqual({ error: "PIN_WRONG" });
    }
    at += 24 * HOUR;
    expect((await verify(PIN)).grant).toBeDefined();
    expect(await status()).toMatchObject({ wrongTries: 0, lockedUntil: null });
  });

  it("replaces a forgotten PIN only a day after the unlock key asked, and the right PIN or a cancel stops it", async () => {
    await set(PIN);
    const { resetAt } = await reset();
    expect(resetAt).toBe(new Date(at + 24 * HOUR).toISOString());
    at += 24 * HOUR - 1;
    expect(await reset()).toEqual({ resetAt, started: false });
    expect(await set(OTHER)).toEqual({ error: "PIN_RESET_REQUIRED" });
    expect((await verify(PIN)).grant).toBeDefined();
    at += 1;
    expect(await set(OTHER)).toEqual({ error: "PIN_RESET_REQUIRED" });
    await reset();
    expect(await reset(true)).toEqual({ resetAt: null, started: false });
    at += 24 * HOUR;
    expect(await set(OTHER)).toEqual({ error: "PIN_RESET_REQUIRED" });
    await reset();
    at += 8 * 24 * HOUR;
    expect(await set(OTHER)).toEqual({ error: "PIN_RESET_REQUIRED" });
    await reset();
    at += 24 * HOUR;
    await boot();
    expect(await set(OTHER)).toEqual({ set: true });
    expect((await verify(OTHER)).grant).toBeDefined();
  });

  it("lets root's fresh file start a three day reset when nothing else is left", async () => {
    at = Date.now();
    await set(PIN);
    const byRoot = async () => post("pin-reset", { challenge: (await status()).challenge, cancel: false });
    const file = join(state, "pin-reset.json");
    expect(await byRoot()).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
    await writeFile(file, JSON.stringify({ ...scope, vaultId: newVaultHandle("vault") }));
    expect(await byRoot()).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
    await writeFile(file, JSON.stringify(scope));
    await chmod(file, 0o666);
    expect(await byRoot()).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
    await chmod(file, 0o644);
    const { resetAt } = await byRoot();
    expect(resetAt).toBe(new Date(at + 72 * HOUR).toISOString());
    at += 72 * HOUR - 1;
    expect(await post("pin-set", await setBody(OTHER))).toEqual({ error: "PIN_RESET_REQUIRED" });
    at += 1;
    expect(await post("pin-set", await setBody(OTHER))).toEqual({ set: true });
    // The file left behind starts nothing more, and a set without a signature is over.
    expect(await byRoot()).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
    expect(await post("pin-set", await setBody(PIN))).toEqual({ error: "OPERATOR_SIGNATURE_REFUSED" });
  });

  it("stays closed when its state is lost or damaged, and the day's wait opens it again", async () => {
    await set(PIN);
    for (const damage of [() => rm(join(state, "pins.json")), () => writeFile(join(state, "pins.json"), "{")]) {
      await damage();
      await boot();
      expect(await status()).toMatchObject({ state: "LOST" });
      expect(await verify(PIN)).toEqual({ error: "PIN_STATE_LOST" });
      expect(await set(PIN)).toEqual({ error: "PIN_RESET_REQUIRED" });
      await reset();
      at += 24 * HOUR;
      expect(await set(PIN)).toEqual({ set: true });
    }
  });

  it("stays closed when the state is lost and a crash cut an audit line short", async () => {
    await set(PIN);
    await appendFile(join(state, "audit.jsonl"), "{\"at\":\"2026-12\n");
    await rm(join(state, "pins.json"));
    await boot();
    expect(await status()).toMatchObject({ state: "LOST", mode: "ON" });
    expect(await set(PIN)).toEqual({ error: "PIN_RESET_REQUIRED" });
  });

  it("keeps the PIN out of its state, its audit and every answer", async () => {
    const answers = [await set(PIN), await verify(PIN), await verify(WRONG), await status()];
    const files = await Promise.all(["pins.json", "audit.jsonl"].map((file) => readFile(join(state, file), "utf8")));
    // A digit run inside a base64 or hash value can match by chance, so only a whole value counts.
    for (const text of [JSON.stringify(answers), ...files]) for (const pin of [PIN, WRONG]) expect(text).not.toContain(`"${pin}"`);
  });
});
