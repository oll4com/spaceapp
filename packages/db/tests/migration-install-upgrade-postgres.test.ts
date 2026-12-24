// Migration CI on a real, disposable PostgreSQL (same image as production):
// a clean install applies every migration to an empty database, and each
// supported release upgrades to HEAD while keeping its applied history. Both
// paths must converge on the same schema. Skips with a reason when Docker or
// the image is unavailable; a skipped run is not migration evidence.
import { execFileSync } from "node:child_process";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations, migrationDirectory, type MigrationFile } from "../src/migrations.js";
import {
  SCHEMA_CATEGORIES,
  catalogFingerprintQueries,
  compareCatalogs,
  migrationHistorySql
} from "./support/catalog-fingerprint.mjs";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

/** Released versions a self-hosted install can upgrade from: platform releases
 * recorded in version.json (platform.gitCommit) and the latest release tag.
 * Add each new release here; never remove one that is still supported. */
const upgradeSources = [
  { label: "platform 0.2.0", commit: "b9706d9b7e802657ad9eae1f3e2cc09f880632e0" },
  { label: "platform 0.2.5", commit: "16936bdf76c9b319eebc22c0f0f4b796908d21bc" },
  { label: "tag v2026.10.10.1", commit: "71f5dc7b2172cbc1550099aefabc8c1bf430f011" }
] as const;

/** Applied on live, file removed before any release (reverted in a346161aa0).
 * Upgrades must keep such history rows instead of failing or deleting them. */
const removedButAppliedId = "0094_ui_feature_visibility";

// Read on first use, so the clean-install case also runs in a tree that is not a git checkout (its upgrades then skip).
let repositoryRoot: string | undefined;
const migrationPath = "packages/db/migrations";

function git(args: string[], input?: string): Buffer {
  repositoryRoot ??= execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: migrationDirectory, encoding: "utf8" }).trim();
  return execFileSync("git", args, { cwd: repositoryRoot, input, maxBuffer: 64 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
}

function commitAvailable(commit: string): boolean {
  try {
    git(["cat-file", "-e", `${commit}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** The migration files exactly as they were at a release, in runner order. */
function migrationsAt(commit: string): MigrationFile[] {
  const filenames = git(["ls-tree", "--name-only", `${commit}:${migrationPath}`]).toString("utf8")
    .split("\n").filter((name) => name.endsWith(".sql")).sort();
  const batch = git(["cat-file", "--batch"], filenames.map((name) => `${commit}:${migrationPath}/${name}`).join("\n") + "\n");
  const migrations: MigrationFile[] = [];
  let offset = 0;
  for (const filename of filenames) {
    const headerEnd = batch.indexOf(0x0a, offset);
    const [, type, size] = batch.subarray(offset, headerEnd).toString("utf8").split(" ");
    if (type !== "blob") throw new Error(`Unexpected git object for ${filename}: ${type}`);
    const start = headerEnd + 1;
    const end = start + Number(size);
    migrations.push({ id: filename.replace(/\.sql$/, ""), filename, sql: batch.subarray(start, end).toString("utf8") });
    offset = end + 1;
  }
  return migrations;
}

async function schemaFingerprint(pool: pg.Pool): Promise<Record<string, string[]>> {
  const fingerprint: Record<string, string[]> = {};
  for (const category of SCHEMA_CATEGORIES) {
    const { rows } = await pool.query<{ value: string }>(catalogFingerprintQueries[category as keyof typeof catalogFingerprintQueries]);
    fingerprint[category] = JSON.parse(rows[0]!.value) as string[];
  }
  return fingerprint;
}

async function historyRows(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ value: string }>(migrationHistorySql());
  return (JSON.parse(rows[0]!.value) as { rows: string[] }).rows;
}

async function migrate(pool: pg.Pool, migrations: readonly MigrationFile[]): Promise<string[]> {
  const client = await pool.connect();
  try {
    return (await applyPendingMigrations(client, migrations)).applied;
  } finally {
    client.release();
  }
}

const unavailable = disposablePostgresUnavailableReason();
if (unavailable) process.stderr.write(`[migration CI] skipped: ${unavailable}\n`);

describe.skipIf(unavailable !== null)(`migration CI on disposable PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let head: MigrationFile[];
  let cleanFingerprint: Record<string, string[]>;

  beforeAll(async () => {
    head = await loadMigrations();
    server = await startDisposablePostgres("migration-ci");
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  }, 120_000);

  it("clean install applies every migration once, in filename order, to an empty database", async () => {
    await server.createDatabase("clean_install");
    const pool = server.pool("clean_install");
    const applied = await migrate(pool, head);
    expect(applied).toEqual(head.map((migration) => migration.id));
    expect(applied).toEqual([...applied].sort());
    expect((await historyRows(pool)).map((row) => row.split("|")[0])).toEqual(applied);
    expect(await migrate(pool, head)).toEqual([]);
    cleanFingerprint = await schemaFingerprint(pool);
    expect(cleanFingerprint.columns!.length).toBeGreaterThan(0);
  }, 240_000);

  for (const [index, source] of upgradeSources.entries()) {
    it(`upgrades from ${source.label} to HEAD keeping applied history`, async (context) => {
      if (!commitAvailable(source.commit)) {
        context.skip(`${source.label}: commit ${source.commit} is not in this clone (shallow clone?)`);
      }
      expect(cleanFingerprint, "clean install must run first").toBeDefined();
      const released = migrationsAt(source.commit);
      const headIds = new Set(head.map((migration) => migration.id));
      // Shipped migration files are never removed, renamed or edited: an
      // installed system never re-runs an edited file (0056 was edited after it
      // shipped, so live keeps the old CHECK while clean installs get the new one).
      expect(released.filter((migration) => !headIds.has(migration.id)).map((migration) => migration.id)).toEqual([]);
      const headSql = new Map(head.map((migration) => [migration.id, migration.sql]));
      expect(released.filter((migration) => headSql.get(migration.id) !== migration.sql).map((migration) => migration.id)).toEqual([]);

      const database = `upgrade_${index}`;
      await server.createDatabase(database);
      const pool = server.pool(database);
      expect(await migrate(pool, released)).toEqual(released.map((migration) => migration.id));
      await pool.query("INSERT INTO space_schema_migrations (id, filename) VALUES ($1, $2)", [removedButAppliedId, `${removedButAppliedId}.sql`]);
      const before = await historyRows(pool);

      const releasedIds = new Set(released.map((migration) => migration.id));
      const applied = await migrate(pool, head);
      expect(applied).toEqual(head.filter((migration) => !releasedIds.has(migration.id)).map((migration) => migration.id));
      const after = await historyRows(pool);
      expect(after.filter((row) => before.includes(row))).toEqual(before);
      expect(new Set(after.map((row) => row.split("|")[0]))).toEqual(new Set([...headIds, removedButAppliedId]));
      expect(await migrate(pool, head)).toEqual([]);

      expect(compareCatalogs(cleanFingerprint, await schemaFingerprint(pool), SCHEMA_CATEGORIES)).toEqual([]);

      // The comparison is not vacuous: one drifted column is reported.
      await pool.query("ALTER TABLE rooms ADD COLUMN migration_ci_drift integer");
      expect(compareCatalogs(cleanFingerprint, await schemaFingerprint(pool), SCHEMA_CATEGORIES)).toEqual([
        expect.objectContaining({ category: "columns", onlyInSource: [], onlyInRestored: [expect.stringContaining("|rooms|r|")] })
      ]);
    }, 240_000);
  }
});
