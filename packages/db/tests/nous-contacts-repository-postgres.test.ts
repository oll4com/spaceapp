// Nous › Contacts on a real, disposable PostgreSQL (migration 0431, plan clipboard:D-VJNPQKyV41): a message seen in two accounts counts
// once, one address's mail pages newest first by its cursor, a kept domain is not taken over, and a merge moves domains and addresses.
// Skips when Docker or the image is missing.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nousContactCursor, PostgresNousContactsRepository, type NousContactMessageRow } from "../src/nous-contacts-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:operator";
const stamp = "2026-12-03T06:00:00.000Z";

describe.skipIf(unavailable !== null)(`Nous contacts on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresNousContactsRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("nous-contacts");
    await server.createDatabase("space_nous_contacts");
    pool = server.pool("space_nous_contacts", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    repository = new PostgresNousContactsRepository(pool);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await server?.stop();
  });

  it("keeps companies, domains, addresses, message links and sync cursors", async () => {
    await repository.putCompany(owner, { id: "registry:anthropic", name: "Anthropic", category: "AI_PROVIDER", pinned: false, note: null, source: "PROGRAMS", createdAt: stamp, updatedAt: stamp });
    await repository.putCompany(owner, { id: "manual:claude", name: "Claude", category: "AI_PROVIDER", pinned: true, note: "x", source: "MANUAL", createdAt: stamp, updatedAt: stamp });
    expect(await repository.putDomain(owner, "anthropic.com", "registry:anthropic", false)).toBe(true);
    expect(await repository.putDomain(owner, "claude.ai", "manual:claude", false)).toBe(true);
    // A domain another company holds stays with it unless replaced.
    expect(await repository.putDomain(owner, "anthropic.com", "manual:claude", false)).toBe(false);
    await repository.putAddress(owner, { address: "someone30@example.invalid", name: "John Robison", role: null, note: null, companyId: null, manual: false, createdAt: stamp, updatedAt: stamp });
    await repository.putAddress(owner, { address: "team@claude.ai", name: null, role: "Team", note: null, companyId: "manual:claude", manual: true, createdAt: stamp, updatedAt: stamp });

    const row = (account: string, messageId: string, direction: "IN" | "OUT", sentAt: string, threadId: string, rfc: string | null): NousContactMessageRow =>
      ({ account, messageId, address: "someone30@example.invalid", threadId, direction, subject: `s ${messageId}`, from: direction === "IN" ? "someone30@example.invalid" : account, rfcMessageId: rfc, sentAt });
    const rows = [row("crew@spaceapp.dev", "m2", "IN", "2026-12-02T19:36:00.000Z", "1a235f0a0e57ecf5", "<m2@x>"),
      row("lab@nouscloud.example", "lab-m2", "IN", "2026-12-02T19:36:00.000Z", "lab-t1", "<m2@x>"),
      row("crew@spaceapp.dev", "m3", "OUT", "2026-12-03T04:55:00.000Z", "1a235f0a0e57ecf5", "<m3@x>"),
      row("crew@spaceapp.dev", "m4", "OUT", "2026-12-03T05:47:00.000Z", "1a23a7170f2538d4", null)];
    expect(await repository.addMessages(owner, rows)).toBe(4);
    expect(await repository.addMessages(owner, rows)).toBe(0);
    const accounts = ["crew@spaceapp.dev", "lab@nouscloud.example"];
    expect(await repository.stats(owner, accounts)).toEqual([{ address: "someone30@example.invalid", messagesIn: 1, messagesOut: 2, firstAt: "2026-12-02T19:36:00.000Z", lastAt: "2026-12-03T05:47:00.000Z" }]);
    const all = await repository.messages(owner, "someone30@example.invalid", accounts);
    expect(all.map((message) => [message.messageId, message.direction])).toEqual([["m4", "OUT"], ["m3", "OUT"], ["m2", "IN"]]);
    const next = await repository.messages(owner, "someone30@example.invalid", accounts, nousContactCursor(all[0]!), 1);
    expect(next.map((message) => message.messageId)).toEqual(["m3"]);
    expect(await repository.messages("user:other", "someone30@example.invalid", accounts)).toEqual([]);
    // An account no longer readable: its rows stay stored but out of every answer.
    expect(await repository.stats(owner, ["lab@nouscloud.example"])).toEqual([{ address: "someone30@example.invalid", messagesIn: 1, messagesOut: 0, firstAt: "2026-12-02T19:36:00.000Z", lastAt: "2026-12-02T19:36:00.000Z" }]);
    expect((await repository.messages(owner, "someone30@example.invalid", ["lab@nouscloud.example"])).map((message) => message.messageId)).toEqual(["lab-m2"]);
    expect(await repository.messages(owner, "someone30@example.invalid", [])).toEqual([]);
    // Same millisecond, a long account and mixed case: the cursor pages without a gap or a repeat.
    const long = `${"A".repeat(60)}@${"b".repeat(60)}.example.com`;
    const same = Array.from({ length: 5 }, (_, index) => ({ ...row(index % 2 ? long : "crew@spaceapp.dev", `s${index}`, "IN", "2026-12-04T05:47:00.123Z", `ts${index}`, null), address: "same@anthropic.com" }));
    await repository.addMessages(owner, same);
    const seen: string[] = [];
    for (let before: string | undefined, page = 0; page < 10; page += 1) {
      const chunk = await repository.messages(owner, "same@anthropic.com", [...accounts, long], before, 2);
      seen.push(...chunk.map((message) => message.messageId));
      if (chunk.length < 2) break;
      before = nousContactCursor(chunk.at(-1)!);
    }
    expect(seen.sort()).toEqual(["s0", "s1", "s2", "s3", "s4"]);

    await repository.mergeCompany(owner, "manual:claude", "registry:anthropic");
    expect((await repository.companies(owner)).map((company) => company.id)).toEqual(["registry:anthropic"]);
    expect((await repository.domains(owner)).sort((a, b) => a.domain.localeCompare(b.domain))).toEqual([{ domain: "anthropic.com", companyId: "registry:anthropic" },
      { domain: "claude.ai", companyId: "registry:anthropic" }]);
    expect((await repository.addresses(owner)).find((address) => address.address === "team@claude.ai")?.companyId).toBe("registry:anthropic");

    await repository.putSync(owner, { account: "crew@spaceapp.dev", historyId: "500", lastSyncedAt: stamp, lastError: null, failures: 0 });
    await repository.putBackfill(owner, "crew@spaceapp.dev", { target: "sent", pageToken: "abc", done: false });
    await repository.putBackfill(owner, "crew@spaceapp.dev", { target: "sent", pageToken: null, done: true });
    expect(await repository.sync(owner, "crew@spaceapp.dev")).toEqual({ account: "crew@spaceapp.dev", historyId: "500", lastSyncedAt: stamp, lastError: null, failures: 0 });
    expect(await repository.backfills(owner, "crew@spaceapp.dev")).toEqual([{ target: "sent", pageToken: null, done: true }]);
    expect(await repository.syncOwners()).toEqual([owner]);
  });
});
