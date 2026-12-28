// Nous app «Σύνδεσμοι» on a real, disposable PostgreSQL (migration 0508): one row per owner and link, one worker per due row, and a late
// result never overwrites a newer change.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresNousLinkLibraryRepository } from "../src/nous-link-library-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const link = { ownerUserId: "user:one", url: "https://example.com/a", linkKey: "//example.com/a", platform: "WEB" as const, note: null, notify: false };

describe("Nous link library on PostgreSQL", () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresNousLinkLibraryRepository;
  beforeAll(async () => {
    server = await startDisposablePostgres("nous-link-library");
    await server.createDatabase("space_nous_link_library");
    pool = server.pool("space_nous_link_library", 4);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    repository = new PostgresNousLinkLibraryRepository(pool);
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("saves a link once per owner, claims it once, and refuses a write on a row that changed", async () => {
    const { row, created } = await repository.save(link);
    expect([created, row.status, row.note]).toEqual([true, "PENDING", null]);
    expect(await repository.save({ ...link, note: "Why", notify: true })).toMatchObject({ created: false, row: { id: row.id, note: "Why", notify: true } });
    expect((await repository.save({ ...link, note: "Why" })).row.note).toBe("Why");
    expect((await repository.save({ ...link, note: "Also" })).row.note).toBe("Why\nAlso");
    expect((await repository.save({ ...link, note: "Al" })).row.note).toBe("Why\nAlso\nAl");
    expect((await repository.save({ ...link, ownerUserId: "user:two" })).created).toBe(true);
    expect(await repository.get("user:two", row.id)).toBeNull();

    const now = new Date(Date.now() + 1_000).toISOString(), lease = new Date(Date.now() + 900_000).toISOString();
    const claimed = await Promise.all([repository.claim(now, lease), repository.claim(now, lease), repository.claim(now, lease)]);
    expect(claimed.map((entry) => entry?.ownerUserId ?? "none").sort()).toEqual(["none", "user:one", "user:two"]);
    const mine = claimed.find((entry) => entry?.ownerUserId === "user:one")!;
    expect(mine).toMatchObject({ status: "ANALYZING", dueAt: lease, attempts: 1 });
    expect(await repository.update(row, { status: "FAILED" })).toBeNull();
    const points = [{ text: "One", at: "1:05" }], messages = [{ id: "m1", role: "USER" as const, content: "?", createdAt: now }];
    expect(await repository.update(mine, { status: "READY", source: "PAGE", sourceText: "Text", sourceChars: 4, points, messages, dueAt: null })).toMatchObject({ status: "READY", points, messages, dueAt: null });
    expect(await repository.update(mine, { status: "FAILED" })).toBeNull();
    expect(await repository.list("user:one")).toEqual([expect.objectContaining({ id: row.id, status: "READY" })]);
    expect(await repository.list("user:one").then(([entry]) => entry)).not.toHaveProperty("sourceText");

    expect(await repository.remove("user:two", row.id)).toBe(false);
    expect(await repository.remove("user:one", row.id)).toBe(true);
    expect([await repository.get("user:one", row.id), (await repository.list("user:two")).length]).toEqual([null, 1]);
  });
});
