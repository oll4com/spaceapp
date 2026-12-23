import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { isSqliteReadonlyError } from "../src/shared-state.js";

const sqlite3 = (...args: string[]) => promisify(execFile)("sqlite3", args).then(() => null, (error: unknown) => error);

it("knows a read-only database by SQLite's result code, from the CLI and from node:sqlite, never by the message", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sqlite-ro-"));
  try {
    const path = join(dir, "a.db");
    await sqlite3(path, "create table t(x)");
    expect(isSqliteReadonlyError(await sqlite3("-readonly", path, "insert into t values(1)"))).toBe(true);
    expect(isSqliteReadonlyError(await sqlite3(path, "select nope"))).toBe(false);
    const db = new DatabaseSync(path, { readOnly: true });
    try { db.exec("insert into t values(1)"); expect.unreachable(); } catch (error) { expect(isSqliteReadonlyError(error)).toBe(true); } finally { db.close(); }
    expect(isSqliteReadonlyError(new Error("attempt to write a readonly database"))).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
