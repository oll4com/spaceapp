// REV1128-014: migration 0426 moves Nous Cloud keys on the old ['codex'] default to Claude, Antigravity, Codex; other keys and choices stay.
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();

describe.skipIf(unavailable !== null)(`Nous Cloud key providers migration${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  beforeAll(async () => { server = await startDisposablePostgres("nous-cloud-key-providers"); }, 120_000);
  afterAll(async () => { await server?.stop(); }, 120_000);

  it("adds claude and antigravity only to Nous Cloud keys on the exact old default", async () => {
    await server.createDatabase("nous_cloud_keys");
    const pool = server.pool("nous_cloud_keys", 2);
    try {
      await pool.query("CREATE TABLE space_gateway_api_keys (name text PRIMARY KEY, allowed_providers text[] NOT NULL DEFAULT '{}')");
      await pool.query(`INSERT INTO space_gateway_api_keys VALUES ('Nous Cloud old', '{codex}'), ('Nous Cloud admin', '{codex,anthropic}'),
        ('Nous Cloud new', '{claude,antigravity,codex}'), ('Other', '{codex}'), ('Nous Cloud all', '{}')`);
      await pool.query(await readFile(new URL("../migrations/0426_nous_cloud_key_providers.sql", import.meta.url), "utf8"));
      const rows = (await pool.query<{ name: string; allowed_providers: string[] }>("SELECT name, allowed_providers FROM space_gateway_api_keys ORDER BY name")).rows;
      expect(Object.fromEntries(rows.map((row) => [row.name, row.allowed_providers]))).toEqual({
        "Nous Cloud admin": ["codex", "anthropic"], "Nous Cloud all": [], "Nous Cloud new": ["claude", "antigravity", "codex"],
        "Nous Cloud old": ["claude", "antigravity", "codex"], Other: ["codex"]
      });
    } finally { await pool.end(); }
  });

  it("0450 adds the free pools only to Nous Cloud keys on the exact Claude, Antigravity, Codex default (operator 8/12)", async () => {
    await server.createDatabase("nous_cloud_free_pools");
    const pool = server.pool("nous_cloud_free_pools", 2);
    try {
      await pool.query("CREATE TABLE space_gateway_api_keys (name text PRIMARY KEY, allowed_providers text[] NOT NULL DEFAULT '{}')");
      await pool.query(`INSERT INTO space_gateway_api_keys VALUES ('Nous Cloud box', '{claude,antigravity,codex}'), ('Nous Cloud narrowed', '{claude}'),
        ('Other', '{claude,antigravity,codex}'), ('Nous Cloud all', '{}')`);
      await pool.query(await readFile(new URL("../migrations/0450_nous_cloud_keys_free_pools.sql", import.meta.url), "utf8"));
      const rows = (await pool.query<{ name: string; allowed_providers: string[] }>("SELECT name, allowed_providers FROM space_gateway_api_keys ORDER BY name")).rows;
      expect(Object.fromEntries(rows.map((row) => [row.name, row.allowed_providers]))).toEqual({
        "Nous Cloud all": [], "Nous Cloud box": ["claude", "antigravity", "codex", "adaption", "zai", "nvidia", "ovh", "gemini", "groq"],
        "Nous Cloud narrowed": ["claude"], Other: ["claude", "antigravity", "codex"]
      });
    } finally { await pool.end(); }
  });
});
