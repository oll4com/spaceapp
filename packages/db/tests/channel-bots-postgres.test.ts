// Dot channel bots on a real, disposable PostgreSQL (migration 0453, plan coWUp step 9α): one bot per owner and provider, one owner per
// bot, the sealed token kept by row id on replace, the offset kept for the same bot, Only-me linking, TELEGRAM identities. Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresChannelsRepository } from "../src/channels-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Channel bots on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("channel-bots");
    await server.createDatabase("space_channel_bots");
    pool = server.pool("space_channel_bots", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    for (const id of ["user:1", "user:2"]) await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'USER')", [id, `${id.replace(":", ".")}@space.local`]);
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("connects, replaces, refuses a bot owned by someone else, updates and disconnects", async () => {
    const repo = new PostgresChannelsRepository(pool);
    const first = await repo.saveBot({ ownerUserId: "user:1", provider: "TELEGRAM", externalBotId: "777", username: "orbit_bot", seal: (botId) => `sealed:${botId}` });
    expect(first).toMatchObject({ provider: "TELEGRAM", externalBotId: "777", senderMode: "OWNER", pollingOffset: 0, sealedToken: `sealed:${first!.botId}` });
    await repo.updateBot(first!.botId, { pollingOffset: 42, senderMode: "LINKED", lastError: "TELEGRAM_TIMEOUT" });
    const again = await repo.saveBot({ ownerUserId: "user:1", provider: "TELEGRAM", externalBotId: "777", username: "orbit_bot", seal: (botId) => `resealed:${botId}` });
    expect(again).toMatchObject({ botId: first!.botId, pollingOffset: 42, senderMode: "LINKED", lastError: null, sealedToken: `resealed:${first!.botId}` });
    const other = await repo.saveBot({ ownerUserId: "user:1", provider: "TELEGRAM", externalBotId: "888", username: "nova_bot", seal: () => "s" });
    expect(other).toMatchObject({ botId: first!.botId, externalBotId: "888", pollingOffset: 0 });
    expect(await repo.saveBot({ ownerUserId: "user:2", provider: "TELEGRAM", externalBotId: "888", username: "x", seal: () => "s" })).toBeNull();
    expect(await repo.bots("TELEGRAM")).toHaveLength(1);
    expect(await repo.deleteBot("user:2", "TELEGRAM")).toBe(false);
    expect(await repo.deleteBot("user:1", "TELEGRAM")).toBe(true);
    expect(await repo.bots("TELEGRAM")).toEqual([]);
  });

  it("links a TELEGRAM account only with the bot owner's code when onlyOwner is set", async () => {
    const repo = new PostgresChannelsRepository(pool);
    const expires = new Date(Date.now() + 600_000).toISOString();
    await repo.createLinkCode("user:2", "ABCDEFGH", expires);
    const account = { provider: "TELEGRAM" as const, tenantId: "777", externalUserId: "42", displayName: "@maria", replyAddress: "42" };
    expect(await repo.linkIdentity("ABCDEFGH", account, "user:1")).toBeNull();
    await repo.createLinkCode("user:1", "HJKLMNPQ", expires);
    expect(await repo.linkIdentity("HJKLMNPQ", account, "user:1")).toMatchObject({ provider: "TELEGRAM", ownerUserId: "user:1" });
    expect(await repo.markEvent("TELEGRAM", "777:1")).toBe(true);
    expect(await repo.markEvent("TELEGRAM", "777:1")).toBe(false);
  });
});
