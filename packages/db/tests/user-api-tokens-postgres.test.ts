// Personal API tokens (migration 0437) on a real, disposable PostgreSQL: create, lookup by hash with its owner, expiry, revoke by owner only,
// and the table refusing a token without read or with an unknown scope. Skips without Docker.
import { createHash } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`User API tokens on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("api-tokens");
    await server.createDatabase("space_api_tokens");
    pool = server.pool("space_api_tokens", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("creates, finds by hash with its owner, expires and revokes only for its owner", async () => {
    const store = new PostgresSpaceStore(pool);
    const owner = await store.upsertUser({ id: "user:tokenowner", email: "owner@example.test", role: "ADMIN" });
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const created = await store.createUserApiToken({ id: "apitoken:one", userId: owner.id, name: "Laptop", tokenSha256: sha("one"), scopes: ["read", "send_prompt"], expiresAt: future });
    expect(created).toMatchObject({ id: "apitoken:one", name: "Laptop", scopes: ["read", "send_prompt"], expiresAt: future, lastUsedAt: null });
    const used = await store.useUserApiToken(sha("one"));
    expect(used?.user).toEqual({ id: owner.id, email: owner.email, role: "ADMIN" });
    expect(used?.token.lastUsedAt).not.toBeNull();
    expect(await store.useUserApiToken(sha("other"))).toBeNull();
    expect((await store.listUserApiTokens(owner.id)).map((row) => row.id)).toEqual(["apitoken:one"]);
    await store.createUserApiToken({ id: "apitoken:old", userId: owner.id, name: "Old", tokenSha256: sha("old"), scopes: ["read"], expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(await store.useUserApiToken(sha("old"))).toBeNull();
    const insert = (id: string, scopes: string[]) => pool.query("INSERT INTO user_api_tokens (id, user_id, name, token_sha256, scopes, expires_at) VALUES ($1, $2, 'x', $3, $4, $5)", [id, owner.id, sha(id), scopes, future]);
    await expect(insert("apitoken:noread", ["send_prompt"])).rejects.toThrow();
    await expect(insert("apitoken:admin", ["read", "admin"])).rejects.toThrow();
    expect(await store.deleteUserApiToken("user:someoneelse", "apitoken:one")).toBe(false);
    expect(await store.deleteUserApiToken(owner.id, "apitoken:one")).toBe(true);
    expect(await store.useUserApiToken(sha("one"))).toBeNull();
  });
});
