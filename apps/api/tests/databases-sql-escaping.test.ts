// Code scanning js/sql-injection triage (goal e803a663): SQL exports quote stored values safely and read-only connections stay read-only.
import { describe, expect, it } from "vitest";
import { MySqlAdapter } from "../src/databases/mysql-adapter.js";
import { PostgresAdapter } from "../src/databases/postgres-adapter.js";

const evil = "x\\'); DROP TABLE t; --";

function fakePool(rows: Record<string, unknown>[], sent: string[], mysql = false) {
  const query = async (sql: string) => {
    sent.push(sql);
    if (sql.startsWith("SELECT pg_backend_pid")) return { rows: [{ pid: 1 }] };
    if (sql.startsWith("SELECT * FROM")) return [rows];
    return mysql ? [[], []] : { rows: [], fields: [] };
  };
  const client = { query, release: () => undefined, threadId: 1 };
  return { query, connect: async () => client, getConnection: async () => client, end: async () => undefined };
}

describe("SQL export literal escaping", () => {
  it("MySQL escapes backslashes so a stored \\' cannot close the string", async () => {
    const adapter = new MySqlAdapter({ host: "127.0.0.1", database: "d" });
    await adapter.close();
    (adapter as unknown as { pool: unknown }).pool = fakePool([{ a: evil }], []);
    const dump = await adapter.exportData({ format: "SQL", table: "t", includeStructure: false });
    expect(dump).toContain("VALUES ('x\\\\\\'); DROP TABLE t; --');");
  });

  it("Postgres uses E'' with doubled backslashes for values that hold one", async () => {
    const adapter = new PostgresAdapter({ host: "127.0.0.1", database: "d" });
    const sent: string[] = [];
    (adapter as unknown as { pool: unknown }).pool = { query: async (sql: string) => { sent.push(sql); return { rows: [{ a: evil, b: "it's" }] }; }, end: async () => undefined };
    const dump = await adapter.exportData({ format: "SQL", table: "t", includeStructure: false });
    expect(dump).toContain(`VALUES ( E'x\\\\''); DROP TABLE t; --', 'it''s');`);
  });
});

describe("read-only connections in executeSql", () => {
  it("Postgres sets the session read-only (SET TRANSACTION outside BEGIN was a no-op)", async () => {
    const sent: string[] = [];
    const adapter = new PostgresAdapter({ host: "127.0.0.1", database: "d", isReadOnly: true });
    (adapter as unknown as { pool: unknown }).pool = fakePool([], sent);
    await adapter.executeSql({ sql: "DELETE FROM t" });
    expect(sent.indexOf("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")).toBeGreaterThan(-1);
    expect(sent.indexOf("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")).toBeLessThan(sent.indexOf("DELETE FROM t"));
  });

  it("MySQL sets the session read-only before the user's SQL, and a writable connection does not", async () => {
    for (const isReadOnly of [true, false]) {
      const sent: string[] = [];
      const adapter = new MySqlAdapter({ host: "127.0.0.1", database: "d", isReadOnly });
      await adapter.close();
      (adapter as unknown as { pool: unknown }).pool = fakePool([], sent, true);
      await adapter.executeSql({ sql: "DELETE FROM t" });
      expect(sent.includes("SET SESSION TRANSACTION READ ONLY")).toBe(isReadOnly);
      expect(sent.at(-1)).toBe("DELETE FROM t");
    }
  });
});
