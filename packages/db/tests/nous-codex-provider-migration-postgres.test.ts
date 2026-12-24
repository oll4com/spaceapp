import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

describe("Nous Codex provider migration on PostgreSQL", () => {
  let server: DisposablePostgres;
  const original = { uiZoom: 110, nous: { enabled: true, mayPromote: false, models: { operator: { model: "claude-opus-5-5", effort: "xhigh" } },
    lowSpend: { mode: "ON", cheaperModel: false, maxTurnsPerHour: 3 } } };
  const migration = () => readFile(new URL("../migrations/0267_nous_codex_provider.sql", import.meta.url), "utf8");
  beforeAll(async () => { server = await startDisposablePostgres("nous-codex"); }, 120_000);
  // Keep cleanup failures separate from SQL assertion failures. The shared fixture
  // clears the container-owned socket directory's sticky bit before removing it.
  afterAll(async () => { await server?.stop(); }, 120_000);

  async function settingsPool(database: string, operatorEmail: string) {
    await server.createDatabase(database);
    const pool = server.pool(database, 2);
    await pool.query("CREATE TABLE users (id text PRIMARY KEY, email text NOT NULL UNIQUE)");
    await pool.query("CREATE TABLE user_settings (user_id text PRIMARY KEY REFERENCES users(id), settings jsonb NOT NULL)");
    await pool.query("INSERT INTO users VALUES ('user:operator', $1), ('other', 'other@example.test')", [operatorEmail]);
    await pool.query("INSERT INTO user_settings VALUES ('user:operator', $1), ('other', $1)", [JSON.stringify(original)]);
    return pool;
  }

  it("moves the operator's legacy choices to Astra once, preserving other settings and explicit provider choices", async () => {
    const sql = await migration();
    // The migration's own operator address, capitalised so its lower() match stays tested.
    const email = /lower\(u\.email\)\s*=\s*'([^']+)'/.exec(sql)![1];
    const pool = await settingsPool("nous_operator", email[0].toUpperCase() + email.slice(1));
    await pool.query(sql);
    const read = async (id: string) => (await pool.query("SELECT settings FROM user_settings WHERE user_id=$1", [id])).rows[0].settings;
    const changed = await read("user:operator");
    expect(changed).toMatchObject({ uiZoom: 110, nous: { enabled: true, mayPromote: false, provider: "codex", fallbackModel: "none",
      lowSpend: { mode: "ON", cheaperModel: false, maxTurnsPerHour: 3, models: { inbox: { model: "gpt-6.1-sol", effort: "medium" } }, criticalModels: { inbox: { model: "gpt-6-luna", effort: "medium" } } } } });
    expect(Object.keys(changed.nous.models)).toHaveLength(6);
    for (const choice of Object.values(changed.nous.models)) expect(choice).toEqual({ model: "gpt-6-astra", effort: "high" });
    expect(await read("other")).toEqual(original);
    await pool.query("UPDATE user_settings SET settings=jsonb_set(settings, '{nous,models,operator}', $1) WHERE user_id='user:operator'", [JSON.stringify({ model: "gpt-6.1-terra", effort: "low" })]);
    await pool.query(sql);
    expect((await read("user:operator")).nous.models.operator).toEqual({ model: "gpt-6.1-terra", effort: "low" });
    const explicit = { ...original, nous: { ...original.nous, provider: "claude" } };
    await pool.query("UPDATE user_settings SET settings=$1 WHERE user_id='user:operator'", [JSON.stringify(explicit)]);
    await pool.query(sql);
    expect(await read("user:operator")).toEqual(explicit);
  }, 60_000);

  it("preserves an unrelated legacy install whose operator has the same user id", async () => {
    const pool = await settingsPool("nous_other_operator", "owner@example.test");
    await pool.query(await migration());
    const rows = await pool.query("SELECT settings FROM user_settings ORDER BY user_id");
    expect(rows.rows.map((row) => row.settings)).toEqual([original, original]);
  }, 60_000);
});
