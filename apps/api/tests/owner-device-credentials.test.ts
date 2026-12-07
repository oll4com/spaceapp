import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemorySpaceStore } from "@space/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { cookieName, createCsrfToken, hashPassword, renewSessionIfDue, signedSessionPayload, signSession, verifySession } from "../src/auth.js";
import { getApiConfig } from "../src/config.js";
import { matchOwnerDeviceSecret, noteOwnerDeviceCredentials, OWNER_DEVICE_REFRESH_MS, ownerDeviceSessionId, ownerDeviceSessionLive, watchOwnerDeviceCredentials } from "../src/owner-device-credentials.js";

// Nous Cloud second phone (plan clipboard:-5Mce2Hy6JSm step 3): a phone slot's own secret signs in as the owner; revoking the slot ends only its sessions.
const secret = "owner-device-test-secret-1234567890";
const ownerPassword = "phone one secret words";
const phoneTwo = randomBytes(32).toString("base64url");
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "space-owner-device-"));
const keyFile = join(dir, "connector.key");
writeFileSync(keyFile, "c".repeat(48));
const as = (token: string) => ({ cookie: `${cookieName}=${token}`, "x-space-csrf-token": createCsrfToken(token, secret)! });

async function ownerApp() {
  const store = new InMemorySpaceStore();
  store.initializeOwnerSetup({ tokenHash: "a".repeat(64), expiresAt: "2099-01-01T00:00:00.000Z" });
  const owner = store.claimOwnerSetup({ tokenHash: "a".repeat(64), email: "owner@example.test", passwordHash: await hashPassword(ownerPassword), now: new Date().toISOString() }).user;
  store.ownerDeviceCredentials = [{ slot: 2, id: "odc_slot2_a", secretSha256: sha(phoneTwo) }];
  const app = await createApp({ store, config: getApiConfig({ SPACE_LOG_LEVEL: "silent", SPACE_CONNECTOR_KEY_FILE: keyFile }),
    auth: { sessionSecret: secret, devLogin: false, secureCookies: false } });
  const login = (email: string, password: string) => app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
  const me = async (token: string) => (await app.inject({ method: "GET", url: "/api/auth/me", headers: as(token) })).json().isAuthenticated as boolean;
  const cookie = (response: Awaited<ReturnType<typeof login>>) => response.cookies.find((entry) => entry.name === cookieName)!.value;
  return { store, owner, app, login, me, cookie };
}

afterEach(() => vi.useRealTimers());

describe("owner device credentials", () => {
  it("signs a phone slot in as the owner with its own secret, and only for the owner's email", async () => {
    const { store, owner, app, login, me, cookie } = await ownerApp();
    try {
      const two = await login(owner.email, phoneTwo);
      expect(two.statusCode).toBe(200);
      expect(two.json().user.id).toBe(owner.id);
      const token = cookie(two);
      expect(signedSessionPayload(token, secret)?.dc).toBe(`odc_slot2_a:${sha(phoneTwo).slice(0, 16)}`);
      expect(await me(token)).toBe(true);
      const one = await login(owner.email, ownerPassword);
      expect(signedSessionPayload(cookie(one), secret)?.dc).toBeUndefined();
      expect((await login(owner.email, phoneTwo + "x")).statusCode).toBe(401);
      expect((await login("someone@example.test", phoneTwo)).statusCode).toBe(401);
      const audits = (await store.listAuditEvents()).filter((event) => event.action === "auth.login.succeeded");
      expect(audits.some((event) => (event.metadata as { deviceSlot?: number }).deviceSlot === 2)).toBe(true);
      expect(JSON.stringify(audits)).not.toContain(phoneTwo);
    } finally {
      await app.close();
    }
  });

  it("ends a revoked slot's sessions and keeps the first phone's", async () => {
    const { store, owner, app, login, me, cookie } = await ownerApp();
    try {
      const two = cookie(await login(owner.email, phoneTwo)), one = cookie(await login(owner.email, ownerPassword));
      store.ownerDeviceCredentials = [];
      noteOwnerDeviceCredentials(await store.listOwnerDeviceCredentials()); // what the 30 s re-read does
      expect(await me(two)).toBe(false);
      expect(await me(one)).toBe(true);
      expect((await login(owner.email, phoneTwo)).statusCode).toBe(401);
      // A new phone on slot 2 gets a new id: the old phone's session stays ended.
      const phoneThree = randomBytes(32).toString("base64url");
      store.ownerDeviceCredentials = [{ slot: 2, id: "odc_slot2_b", secretSha256: sha(phoneThree) }];
      expect(cookie(await login(owner.email, phoneThree))).toBeTruthy();
      expect(await me(two)).toBe(false);
      // Even a provisioner that reused the old id would not revive the old phone's session (review finding 2).
      store.ownerDeviceCredentials = [{ slot: 2, id: "odc_slot2_a", secretSha256: sha(phoneThree) }];
      expect(cookie(await login(owner.email, phoneThree))).toBeTruthy();
      expect(await me(two)).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("refuses a phone slot's session everything that gives or changes sign-in to the owner account", async () => {
    const { owner, app, login, cookie } = await ownerApp();
    try {
      const two = cookie(await login(owner.email, phoneTwo)), one = cookie(await login(owner.email, ownerPassword));
      const change = await app.inject({ method: "POST", url: "/api/auth/password", headers: as(two), payload: { currentPassword: phoneTwo, newPassword: "a brand new staple phrase" } });
      expect(change.statusCode).toBe(403);
      expect((await login(owner.email, ownerPassword)).statusCode).toBe(200);
      const refused = [["POST", "/api/auth/google/configure"], ["POST", "/api/auth/google/unlink"], ["POST", "/api/auth/google/credential"], ["GET", "/api/auth/google/start?mode=link"],
        ["GET", "/api/auth/google/accounts/link"], ["DELETE", "/api/auth/google/accounts/x"], ["POST", "/api/mobile/pairing"], ["POST", "/api/admin/users/invites"], ["POST", "/api/instance-links/status/take-back"]] as const;
      for (const [method, url] of refused) {
        const answer = await app.inject({ method, url, headers: as(two), payload: method === "GET" ? undefined : {} });
        expect([url, answer.statusCode, answer.json().error?.message]).toEqual([url, 403, "This phone cannot change how the owner account signs in."]);
        const first = await app.inject({ method, url, headers: as(one), payload: method === "GET" ? undefined : {} });
        expect([url, first.statusCode === 403 && /signs in/.test(first.body)]).toEqual([url, false]);
      }
      expect((await app.inject({ method: "GET", url: "/api/auth/google/accounts", headers: as(two) })).statusCode).not.toBe(403);
    } finally {
      await app.close();
    }
  });

  it("signs the first phone in when the device table cannot be read", async () => {
    const { store, owner, app, login } = await ownerApp();
    try {
      store.listOwnerDeviceCredentials = () => { throw new Error("relation \"owner_device_credentials\" does not exist"); };
      expect((await login(owner.email, ownerPassword)).statusCode).toBe(200);
      expect((await login(owner.email, phoneTwo)).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it("keeps the slot on renewal and refuses a malformed or unknown slot", () => {
    const row = { slot: 2, id: "odc_live", secretSha256: sha("x") };
    noteOwnerDeviceCredentials([row]);
    const user = { id: "user:owner", email: "owner@example.test", role: "ADMIN" as const };
    const old = signSession(user, secret, Date.now() - 20 * 24 * 3600 * 1000, { dc: ownerDeviceSessionId(row) });
    const renewed = renewSessionIfDue(old, secret)!;
    expect(signedSessionPayload(renewed, secret)?.dc).toBe(ownerDeviceSessionId(row));
    expect(verifySession(renewed, secret)?.id).toBe("user:owner");
    expect(verifySession(signSession(user, secret, Date.now(), { dc: "odc_live" }), secret)).toBeNull();
    expect(verifySession(signSession(user, secret), secret)?.id).toBe("user:owner");
  });

  it("matches only the exact secret and re-reads the live slots every 30 s", async () => {
    const rows = [{ slot: 2, id: "a", secretSha256: sha("s2") }, { slot: 3, id: "b", secretSha256: sha("s3") }, { slot: 4, id: "c", secretSha256: "bad" }];
    expect(matchOwnerDeviceSecret(rows, "s3")?.slot).toBe(3);
    expect(matchOwnerDeviceSecret(rows, "s4")).toBeNull();
    vi.useFakeTimers();
    let current = rows;
    const stop = watchOwnerDeviceCredentials(() => current, () => {});
    await vi.advanceTimersByTimeAsync(0);
    const [a, b] = rows.map(ownerDeviceSessionId);
    expect(ownerDeviceSessionLive(b)).toBe(true);
    current = rows.slice(0, 1);
    await vi.advanceTimersByTimeAsync(OWNER_DEVICE_REFRESH_MS);
    expect(ownerDeviceSessionLive(b)).toBe(false);
    expect(ownerDeviceSessionLive(a)).toBe(true);
    // A database that stays unreadable ends every slot's sessions after 4 missed reads (review finding 3).
    let failing = true;
    const stopFailing = watchOwnerDeviceCredentials(() => { if (failing) throw new Error("down"); return current; }, () => {});
    stop();
    await vi.advanceTimersByTimeAsync(4 * OWNER_DEVICE_REFRESH_MS);
    expect(ownerDeviceSessionLive(a)).toBe(true);
    await vi.advanceTimersByTimeAsync(OWNER_DEVICE_REFRESH_MS + 1);
    expect(ownerDeviceSessionLive(a)).toBe(false);
    failing = false;
    await vi.advanceTimersByTimeAsync(OWNER_DEVICE_REFRESH_MS);
    expect(ownerDeviceSessionLive(a)).toBe(true);
    stopFailing();
  });
});
