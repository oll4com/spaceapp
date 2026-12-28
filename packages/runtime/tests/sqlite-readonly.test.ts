import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import { createCodexGoalsAdapter, isSqliteReadonlyError } from "../src/shared-state.js";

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

it("lists and updates Codex goals on a computer without the sqlite3 program (Windows)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sqlite-goals-")), path = join(dir, "goals.db");
  vi.stubEnv("PATH", dir);
  try {
    const db = new DatabaseSync(path);
    db.exec(`create table thread_goals(thread_id, goal_id, objective, status, token_budget, tokens_used, time_used_seconds, created_at_ms, updated_at_ms);
      insert into thread_goals values('t1', 'g1', 'Ship it', 'active', null, 5, 6, 1000, 2000)`);
    db.close();
    const goals = createCodexGoalsAdapter(path);
    expect(await goals.list()).toMatchObject([{ threadId: "t1", title: "Ship it", tokensUsed: 5 }]);
    expect(await goals.update("t1", { objective: "It's done" })).toMatchObject({ title: "It's done", status: "active" });
    expect(await goals.update("other", { objective: "x" })).toBeNull();
  } finally { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); }
});
